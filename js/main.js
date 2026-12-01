// ─────────────────────────────────────────────────────────────
//  GridStats Track Designer – editor / UI wiring
// ─────────────────────────────────────────────────────────────
import { buildGeometry, bounds, segDist, sub, dist, cross, norm, DEFAULT_RADIUS } from './geometry.js';
import { analyse, fmtTime, kph } from './analysis.js';
import { generateScenery } from './scenery.js';
import { renderWorld, renderExport, THEMES, SECTOR_COLOURS, miniPath } from './render.js';
import { PARTS, STARTERS, TEMPLATES, partNodes } from './parts.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const svg = $('#svg'), camG = $('#cam'), worldG = $('#world'), overlayG = $('#overlay'), refG = $('#refLayer'), stage = $('#stage');
const STORE = 'gridstats-trackdesigner-v1';
const STORE_REF = 'gridstats-trackdesigner-ref-v1';

const LAYERS = [
  ['sectors', 'Sectors'], ['corners', 'Turn numbers'], ['drs', 'DRS zones'], ['speedTrap', 'Speed trap'],
  ['gravel', 'Gravel / run-off'], ['kerbs', 'Kerbs'], ['apex', 'Apex markers'], ['pit', 'Pit lane'],
  ['stands', 'Buildings'], ['trees', 'Trees'], ['grid', 'Start grid'],
];

// ── state ─────────────────────────────────────────────────────
let _id = 1;
const nid = () => _id++;
const newTrack = () => ({
  name: 'New Circuit', nodes: [], closed: false, width: 14, defaultRadius: DEFAULT_RADIUS,
  startId: null, startFrac: 0.42, drsZones: 2, scenery: { enabled: false, seed: 1, amount: 'normal' }, pitFlip: false, pitId: null,
});

const state = {
  track: newTrack(),
  theme: 'official',
  layers: Object.fromEntries(LAYERS.map(([k]) => [k, k !== 'apex'])),
  tool: 'draw',
  sel: null,       // selected node index
  selEdge: null,   // selected edge index
  hoverNode: null, hoverEdge: null,
  cursor: null,    // world coords
  snapGrid: true, snapStraight: true, snapAngle: false, gridSize: 5,
  partScale: 1,
  cam: { tx: 0, ty: 0, s: 0.5 },
  ref: null,
  dragGhost: null,
};
let geo = null, an = null, scen = null;
const undoStack = [], redoStack = [];

// ── helpers ───────────────────────────────────────────────────
const clone = (o) => JSON.parse(JSON.stringify(o));
function checkpoint() { undoStack.push(clone(state.track)); if (undoStack.length > 200) undoStack.shift(); redoStack.length = 0; }
function undo() { if (!undoStack.length) return; redoStack.push(clone(state.track)); state.track = undoStack.pop(); afterLoad(false); }
function redo() { if (!redoStack.length) return; undoStack.push(clone(state.track)); state.track = redoStack.pop(); afterLoad(false); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200); }
function startEdgeIdx() { const i = state.track.nodes.findIndex((n) => n.id === state.track.startId); return i >= 0 ? i : null; }
function trackForCalc() {
  const T = state.track;
  let pitEdge = null;
  if (T.pitId === 'none') pitEdge = 'none';
  else if (T.pitId != null) { const i = T.nodes.findIndex((n) => n.id === T.pitId); pitEdge = i >= 0 ? i : null; }
  return { ...T, startEdge: startEdgeIdx(), pitEdge };
}

// ── recompute + render ────────────────────────────────────────
let raf = 0, needWorld = true;
function invalidate(world = true) { needWorld = needWorld || world; if (!raf) raf = requestAnimationFrame(frame); }
function frame() {
  raf = 0;
  if (needWorld) {
    needWorld = false;
    const t = trackForCalc();
    geo = buildGeometry(t);
    an = geo ? analyse(geo, t) : null;
    scen = geo && geo.closed && t.scenery.enabled ? generateScenery(geo, an, t) : null;
    worldG.innerHTML = renderWorld({ geo, an, scen, track: t, theme: state.theme, layers: state.layers });
    updatePanels();
    persist();
  }
  renderOverlay();
  renderHud();
}

function applyCam() {
  const { tx, ty, s } = state.cam;
  camG.setAttribute('transform', `translate(${tx} ${ty}) scale(${s})`);
  const th = THEMES[state.theme];
  const major = 100 * s, minor = 20 * s;
  stage.style.backgroundColor = th.bg;
  stage.style.backgroundImage = `linear-gradient(${th.grid} 1px, transparent 1px), linear-gradient(90deg, ${th.grid} 1px, transparent 1px)` +
    (minor > 8 ? `, linear-gradient(${th.grid}80 1px, transparent 1px), linear-gradient(90deg, ${th.grid}80 1px, transparent 1px)` : '');
  stage.style.backgroundSize = `${major}px ${major}px, ${major}px ${major}px` + (minor > 8 ? `, ${minor}px ${minor}px, ${minor}px ${minor}px` : '');
  stage.style.backgroundPosition = `${tx}px ${ty}px`;
  invalidate(false);
}

function toWorld(e) {
  const r = svg.getBoundingClientRect();
  return { x: (e.clientX - r.left - state.cam.tx) / state.cam.s, y: (e.clientY - r.top - state.cam.ty) / state.cam.s };
}

function fit(pad = 0.82) {
  const r = svg.getBoundingClientRect();
  let pts = geo ? geo.samples : state.track.nodes;
  if (!pts.length && state.ref) pts = [{ x: state.ref.x, y: state.ref.y }, { x: state.ref.x + state.ref.w * state.ref.scale, y: state.ref.y + state.ref.h * state.ref.scale }];
  if (!pts.length) pts = [{ x: -800, y: -500 }, { x: 800, y: 500 }];
  const b = bounds(pts);
  const bw = Math.max(b.w, 200), bh = Math.max(b.h, 200);
  const s = Math.min(r.width / bw, r.height / bh) * pad;
  state.cam = { s, tx: r.width / 2 - (b.x0 + b.w / 2) * s, ty: r.height / 2 - (b.y0 + b.h / 2) * s };
  applyCam();
}

function zoomAt(f, sx, sy) {
  const c = state.cam;
  const ns = Math.min(40, Math.max(0.02, c.s * f));
  const k = ns / c.s;
  c.tx = sx - (sx - c.tx) * k; c.ty = sy - (sy - c.ty) * k; c.s = ns;
  applyCam();
}

// ── snapping ──────────────────────────────────────────────────
let guide = null;
function snapPoint(p, from, prevDir, shift) {
  guide = null;
  let q = { ...p };
  const angleSnap = state.snapAngle !== !!shift;
  if (from) {
    const d = sub(q, from);
    let L = Math.hypot(d.x, d.y);
    let ang = Math.atan2(d.y, d.x);
    let snapped = false;
    if (angleSnap) {
      const st = Math.PI / 12; ang = Math.round(ang / st) * st; snapped = true;
    } else if (state.snapStraight && prevDir) {
      const pa = Math.atan2(prevDir.y, prevDir.x);
      let da = Math.atan2(Math.sin(ang - pa), Math.cos(ang - pa));
      if (Math.abs(da) < 0.045) { ang = pa; snapped = true; guide = { from, dir: prevDir, kind: 'straight' }; }
      else {
        for (const k of [0, 1, 2, 3]) { // horizontal / vertical
          const ta = (k * Math.PI) / 2;
          const dd = Math.atan2(Math.sin(ang - ta), Math.cos(ang - ta));
          if (Math.abs(dd) < 0.03) { ang = ta; snapped = true; guide = { from, dir: { x: Math.cos(ta), y: Math.sin(ta) }, kind: 'axis' }; break; }
        }
      }
    }
    if (snapped) {
      if (state.snapGrid) L = Math.round(L / state.gridSize) * state.gridSize;
      q = { x: from.x + Math.cos(ang) * L, y: from.y + Math.sin(ang) * L };
      return q;
    }
  }
  if (state.snapGrid) { const g = state.gridSize; q = { x: Math.round(q.x / g) * g, y: Math.round(q.y / g) * g }; }
  return q;
}

// ── hit testing ───────────────────────────────────────────────
function hitNode(p, px = 11) {
  const r = px / state.cam.s;
  let best = null, bd = r;
  state.track.nodes.forEach((n, i) => { const d = dist(n, p); if (d < bd) { bd = d; best = i; } });
  return best;
}
// curve handles: one per corner, sitting on the middle of the arc.
// Dragging it along the corner's bisector sets the radius.
function curveHandles() {
  if (!geo) return [];
  const out = [];
  geo.fillets.forEach((f, i) => {
    if (!f || !f.R || !f.center) return;
    const P = state.track.nodes[i];
    if (!P) return;
    const u = norm(sub(f.center, P));
    const k = 1 / Math.cos(Math.abs(f.turn) / 2) - 1; // distance(P → arc mid) = R * k
    if (k < 1e-4) return;
    const d = f.R * k;
    out.push({ node: i, P, u, k, M: { x: P.x + u.x * d, y: P.y + u.y * d }, R: f.R });
  });
  return out;
}
function hitHandle(p, px = 11) {
  const r = px / state.cam.s;
  let best = null, bd = r;
  for (const h of curveHandles()) { const d = dist(h.M, p); if (d < bd) { bd = d; best = h; } }
  return best;
}
function edges() {
  const N = state.track.nodes; const n = N.length;
  const out = [];
  const cnt = state.track.closed ? n : n - 1;
  for (let i = 0; i < cnt; i++) out.push({ i, a: N[i], b: N[(i + 1) % n] });
  return out;
}
function hitEdge(p, px = 10) {
  let best = null, bd = px / state.cam.s;
  for (const e of edges()) { const h = segDist(p, e.a, e.b); if (h.d < bd) { bd = h.d; best = { ...e, t: h.t, q: h.q, d: h.d }; } }
  return best;
}
function nearestEdge(p) {
  let best = null, bd = Infinity;
  for (const e of edges()) { const h = segDist(p, e.a, e.b); if (h.d < bd) { bd = h.d; best = { ...e, t: h.t, q: h.q, d: h.d }; } }
  return best;
}

// ── track mutations ───────────────────────────────────────────
function addNode(p) {
  checkpoint();
  state.track.nodes.push({ id: nid(), x: p.x, y: p.y, r: state.track.defaultRadius });
  state.sel = state.track.nodes.length - 1;
  invalidate();
}
function closeLoop() {
  if (state.track.nodes.length < 3 || state.track.closed) return;
  checkpoint();
  state.track.closed = true;
  state.tool = 'select'; syncTool();
  toast('Loop closed – sectors, turns and DRS generated');
  invalidate();
}
function deleteNode(i) {
  if (i == null) return;
  checkpoint();
  state.track.nodes.splice(i, 1);
  if (state.track.nodes.length < 3) state.track.closed = false;
  state.sel = null;
  invalidate();
}
function insertNodeOnEdge(e, p) {
  checkpoint();
  state.track.nodes.splice(e.i + 1, 0, { id: nid(), x: p.x, y: p.y, r: state.track.defaultRadius });
  state.sel = e.i + 1; state.selEdge = null;
  invalidate();
}
function setRadius(i, r) { const n = state.track.nodes[i]; if (n) { n.r = Math.max(5, Math.min(2000, r)); invalidate(); } }

// ── pointer interaction ───────────────────────────────────────
let drag = null; let spaceDown = false;
svg.addEventListener('pointerdown', (e) => {
  svg.setPointerCapture(e.pointerId);
  const p = toWorld(e);
  state.cursor = p;
  if (e.button === 1 || e.button === 2 && !hitNode(p) || spaceDown) { drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...state.cam } }; stage.classList.add('panning'); return; }
  if (e.button !== 0) return;
  if (state.ref && $('#refMove').checked) { drag = { kind: 'ref', start: p, orig: { x: state.ref.x, y: state.ref.y } }; return; }

  const hh = hitHandle(p);
  if (hh) {
    state.sel = hh.node; state.selEdge = null;
    drag = { kind: 'curve', node: hh.node, P: { x: hh.P.x, y: hh.P.y }, u: hh.u, k: hh.k, moved: false };
    invalidate(false); updateSelPanel(); return;
  }

  const ni = hitNode(p);
  const T = state.track;
  if (state.tool === 'draw' && !T.closed) {
    if (ni === 0 && T.nodes.length >= 3) { closeLoop(); return; }
    if (ni != null) { state.sel = ni; drag = { kind: 'node', i: ni, moved: false }; invalidate(false); return; }
    const last = T.nodes[T.nodes.length - 1];
    const prev = T.nodes[T.nodes.length - 2];
    const q = snapPoint(p, last, last && prev ? norm(sub(last, prev)) : null, e.shiftKey);
    addNode(q);
    return;
  }
  if (ni != null) { state.sel = ni; state.selEdge = null; drag = { kind: 'node', i: ni, moved: false }; invalidate(false); updateSelPanel(); return; }
  const he = hitEdge(p);
  if (he) { state.selEdge = he.i; state.sel = null; updateSelPanel(); invalidate(false); drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...state.cam }, click: true }; return; }
  state.sel = null; state.selEdge = null; updateSelPanel();
  drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam: { ...state.cam } };
  stage.classList.add('panning');
  invalidate(false);
});

svg.addEventListener('pointermove', (e) => {
  const p = toWorld(e);
  state.cursor = p; state.shift = e.shiftKey;
  if (drag?.kind === 'pan') {
    state.cam.tx = drag.cam.tx + (e.clientX - drag.sx);
    state.cam.ty = drag.cam.ty + (e.clientY - drag.sy);
    applyCam(); return;
  }
  if (drag?.kind === 'ref') {
    state.ref.x = drag.orig.x + p.x - drag.start.x; state.ref.y = drag.orig.y + p.y - drag.start.y; renderRef(); return;
  }
  if (drag?.kind === 'curve') {
    if (!drag.moved) { checkpoint(); drag.moved = true; }
    const along = (p.x - drag.P.x) * drag.u.x + (p.y - drag.P.y) * drag.u.y;
    let R = Math.max(0.5, along) / drag.k;
    if (state.snapGrid) R = Math.round(R / 5) * 5;
    setRadius(drag.node, R);
    return;
  }
  if (drag?.kind === 'node') {
    if (!drag.moved) { checkpoint(); drag.moved = true; }
    const N = state.track.nodes; const i = drag.i; const n = N.length;
    const prevI = state.track.closed ? (i - 1 + n) % n : i - 1;
    const pp = N[prevI], ppp = N[state.track.closed ? (prevI - 1 + n) % n : prevI - 1];
    const q = snapPoint(p, pp && pp !== N[i] ? pp : null, pp && ppp && ppp !== N[i] ? norm(sub(pp, ppp)) : null, e.shiftKey);
    N[i].x = q.x; N[i].y = q.y;
    invalidate(); return;
  }
  const hh = hitHandle(p);
  state.hoverHandle = hh ? hh.node : null;
  state.hoverNode = hh ? null : hitNode(p);
  state.hoverEdge = hh || state.hoverNode != null ? null : hitEdge(p);
  stage.classList.toggle('over-handle', !!hh);
  invalidate(false);
});

svg.addEventListener('pointerup', () => {
  const wasCurve = drag?.kind === 'curve';
  drag = null; stage.classList.remove('panning'); guide = null;
  if (wasCurve) updateSelPanel();
  invalidate(false);
});
svg.addEventListener('dblclick', (e) => {
  const p = toWorld(e);
  const hh = hitHandle(p);
  if (hh) { checkpoint(); setRadius(hh.node, state.track.defaultRadius); updateSelPanel(); toast('Corner reset to default radius'); return; }
  if (hitNode(p) != null) return;
  const he = hitEdge(p, 14);
  if (he) insertNodeOnEdge(he, he.q);
});
svg.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const ni = hitNode(toWorld(e));
  if (ni != null) deleteNode(ni);
});
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  if (e.altKey && (state.hoverNode ?? state.sel) != null) {
    const i = state.hoverNode ?? state.sel; const n = state.track.nodes[i];
    setRadius(i, (n.r ?? state.track.defaultRadius) * (e.deltaY < 0 ? 1.1 : 0.9)); updateSelPanel(); return;
  }
  zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });
svg.addEventListener('pointerleave', () => { state.cursor = null; invalidate(false); });

// ── keyboard ──────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=text], input:not([type]), textarea, select')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  if (k === ' ') { spaceDown = true; stage.classList.add('space'); e.preventDefault(); return; }
  if (k === 'd') setTool('draw');
  else if (k === 'v') setTool('select');
  else if (k === 'f') fit();
  else if (k === 'enter') closeLoop();
  else if (k === 'delete' || k === 'backspace') { if (state.sel != null) deleteNode(state.sel); }
  else if (k === 'escape') { if (state.tool === 'draw') setTool('select'); state.sel = null; state.selEdge = null; updateSelPanel(); invalidate(false); }
  else if ((k === '[' || k === ']') && state.sel != null) {
    checkpoint(); const n = state.track.nodes[state.sel];
    setRadius(state.sel, (n.r ?? state.track.defaultRadius) * (k === ']' ? 1.15 : 1 / 1.15)); updateSelPanel();
  }
  if (e.key === 'Shift') invalidate(false);
});
window.addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; stage.classList.remove('space'); } if (e.key === 'Shift') invalidate(false); });

// ── overlay (editor handles, rubber band, ghosts) ─────────────
function renderOverlay() {
  const k = 1 / state.cam.s;
  const T = state.track, N = T.nodes;
  const o = [];
  if (N.length > 1) {
    const pts = N.map((n) => `${n.x.toFixed(1)},${n.y.toFixed(1)}`).join(' ');
    o.push(`<${T.closed ? 'polygon' : 'polyline'} points="${pts}" fill="none" stroke="#7d7d95" stroke-width="${1.2 * k}" stroke-dasharray="${5 * k} ${4 * k}" opacity=".85"/>`);
  }
  // highlighted edge
  const eh = state.selEdge != null ? edges()[state.selEdge] : state.hoverEdge;
  if (eh) {
    o.push(`<line x1="${eh.a.x}" y1="${eh.a.y}" x2="${eh.b.x}" y2="${eh.b.y}" stroke="#00d2ff" stroke-width="${(state.selEdge != null ? 4 : 2.5) * k}" opacity=".85" stroke-linecap="round"/>`);
  }
  // draw-mode rubber band + ghost
  if (state.tool === 'draw' && !T.closed && state.cursor && !drag) {
    const last = N[N.length - 1];
    const prev = N[N.length - 2];
    let q;
    const closing = N.length >= 3 && dist(state.cursor, N[0]) < 14 * k;
    if (closing) q = N[0];
    else q = snapPoint(state.cursor, last, last && prev ? norm(sub(last, prev)) : null, state.shift);
    if (last) {
      const ghostGeo = buildGeometry({ ...T, nodes: closing ? N : [...N, { x: q.x, y: q.y, r: T.defaultRadius }], closed: closing });
      if (ghostGeo) o.push(`<path d="${miniPath(ghostGeo)}" fill="none" stroke="#e10600" stroke-width="${Math.max(T.width, 3 * k)}" opacity=".25" stroke-linejoin="round"/>`);
      o.push(`<line x1="${last.x}" y1="${last.y}" x2="${q.x}" y2="${q.y}" stroke="#e10600" stroke-width="${1.5 * k}" stroke-dasharray="${6 * k} ${4 * k}"/>`);
      const L = dist(last, q);
      const ang = ((Math.atan2(q.y - last.y, q.x - last.x) * 180) / Math.PI + 360) % 360;
      o.push(tag(q.x + 12 * k, q.y - 12 * k, closing ? 'close loop' : `${Math.round(L)} m · ${Math.round(ang)}°`, k));
    }
    o.push(`<circle cx="${q.x}" cy="${q.y}" r="${4 * k}" fill="#e10600"/>`);
    if (closing) o.push(`<circle cx="${N[0].x}" cy="${N[0].y}" r="${16 * k}" fill="none" stroke="#21c021" stroke-width="${3 * k}"/>`);
  }
  if (guide) {
    const g = guide; const far = 5000;
    o.push(`<line x1="${g.from.x - g.dir.x * far}" y1="${g.from.y - g.dir.y * far}" x2="${g.from.x + g.dir.x * far}" y2="${g.from.y + g.dir.y * far}" stroke="${g.kind === 'straight' ? '#21c021' : '#00d2ff'}" stroke-width="${1 * k}" stroke-dasharray="${3 * k} ${5 * k}"/>`);
  }
  // fillet circle for selected node
  if (state.sel != null && geo) {
    const f = geo.fillets[state.sel];
    if (f && f.R > 0) {
      o.push(`<circle cx="${f.center.x}" cy="${f.center.y}" r="${f.R}" fill="none" stroke="#00d2ff" stroke-width="${1 * k}" stroke-dasharray="${4 * k} ${4 * k}" opacity=".7"/>`);
      o.push(`<line x1="${f.center.x}" y1="${f.center.y}" x2="${f.T1.x}" y2="${f.T1.y}" stroke="#00d2ff" stroke-width="${1 * k}" opacity=".7"/>`);
      o.push(tag(f.center.x, f.center.y, `R ${Math.round(f.R)} m`, k));
    }
  }
  // curve handles (diamonds on each corner)
  for (const h of curveHandles()) {
    const active = (drag?.kind === 'curve' && drag.node === h.node) || state.hoverHandle === h.node;
    const sz = (active ? 7.5 : 5.5) * k;
    o.push(`<line x1="${h.P.x}" y1="${h.P.y}" x2="${h.M.x}" y2="${h.M.y}" stroke="#00d2ff" stroke-width="${1 * k}" opacity="${active ? 0.9 : 0.45}"/>`);
    o.push(`<rect x="${h.M.x - sz}" y="${h.M.y - sz}" width="${sz * 2}" height="${sz * 2}" transform="rotate(45 ${h.M.x} ${h.M.y})" fill="${active ? '#00d2ff' : '#0b2a33'}" stroke="#00d2ff" stroke-width="${1.6 * k}"/>`);
    if (active) {
      const want = state.track.nodes[h.node]?.r ?? state.track.defaultRadius;
      const limited = want > h.R + 1;
      o.push(tag(h.M.x + 12 * k, h.M.y + 22 * k, `R ${Math.round(h.R)} m${limited ? ' · max for these straights' : ''}`, k));
    }
  }
  // nodes
  N.forEach((n, i) => {
    const sel = i === state.sel, hov = i === state.hoverNode;
    const isStart = i === 0 && !T.closed && state.tool === 'draw' && N.length >= 3;
    o.push(`<circle cx="${n.x}" cy="${n.y}" r="${(sel ? 7 : hov ? 6.5 : 5) * k}" fill="${sel ? '#e10600' : isStart ? '#21c021' : '#fff'}" stroke="${sel ? '#fff' : '#e10600'}" stroke-width="${2 * k}"/>`);
  });
  // drag-drop ghost
  if (state.dragGhost) {
    const g = buildGeometry({ ...T, nodes: state.dragGhost.nodes, closed: state.dragGhost.closed });
    if (g) o.push(`<path d="${miniPath(g)}" fill="none" stroke="#00d2ff" stroke-width="${Math.max(T.width, 3 * k)}" opacity=".45" stroke-linejoin="round"/>`);
  }
  overlayG.innerHTML = o.join('');
}
function tag(x, y, text, k) {
  const w = (text.length * 6.4 + 10) * k, h = 18 * k;
  return `<g><rect x="${x}" y="${y - h + 4 * k}" width="${w}" height="${h}" rx="${3 * k}" fill="#15151e" opacity=".9"/><text x="${x + 5 * k}" y="${y}" font-size="${11.5 * k}" fill="#fff" font-family="Titillium Web, Arial">${text}</text></g>`;
}

function renderHud() {
  const T = state.track;
  let h;
  if (state.ref && $('#refMove').checked) h = 'Drag to move the reference image. Untick <b>Move image</b> when done.';
  else if (state.tool === 'draw' && !T.closed) {
    h = T.nodes.length === 0 ? 'Click to place your first corner point – or drag a <b>Starter loop</b> / pick a <b>Template</b>.'
      : T.nodes.length < 3 ? 'Keep clicking to place corner points. Straights stay straight between them.'
      : 'Click the <b style="color:#21c021">green</b> first point (or press <kbd>Enter</kbd>) to close the loop.';
    if (T.nodes.length >= 3) h += ' Drag a <b style="color:#00d2ff">◆</b> to curve a corner.';
    h += ' &nbsp;<kbd>Shift</kbd> 15° snap · <kbd>Space</kbd>+drag pan';
  } else h = 'Drag a <b style="color:#00d2ff">◆</b> to curve a corner out / tighten it (double-click resets) · drag points · double-click a straight to add a point · right-click a point to delete · drag parts onto straights';
  $('#hud').innerHTML = h;
  $('#closeLoop').classList.toggle('hidden', T.closed || T.nodes.length < 3);
  $('#genScenery').classList.toggle('hidden', !T.closed || T.scenery.enabled);
}

// ── panels ────────────────────────────────────────────────────
function stat(label, value) { return `<div class="stat"><b>${value}</b><span>${label}</span></div>`; }
function updatePanels() {
  const T = state.track;
  $('#trackName').value = T.name;
  const st = $('#stats');
  if (an && geo) {
    st.innerHTML = [
      stat('Length', `${(an.L / 1000).toFixed(3)} km`),
      stat('Turns', geo.closed ? `${an.corners.length} <small class="muted">${an.lefts}L ${an.rights}R</small>` : '–'),
      stat('Est. lap', geo.closed ? fmtTime(an.lapTime) : '–'),
      stat('Top speed', geo.closed ? `${kph(an.topSpeed)} km/h` : '–'),
      stat('Longest straight', `${Math.round(an.longestStraight)} m`),
      stat('DRS zones', geo.closed ? an.drs.length : '–'),
    ].join('');
    $('#sectorTable').innerHTML = geo.closed ? `<table class="sectors">${an.sectors.map((s) => `<tr><td><span class="dot" style="background:${SECTOR_COLOURS[s.num - 1]}"></span>S${s.num}</td><td>${(s.len / 1000).toFixed(3)} km</td><td>${s.time.toFixed(3)} s</td></tr>`).join('')}</table>` : '';
  } else {
    st.innerHTML = stat('Length', '0 km') + stat('Points', T.nodes.length);
    $('#sectorTable').innerHTML = '';
  }
  // corners
  const cl = $('#cornerList');
  if (an && geo?.closed && an.corners.length) {
    cl.classList.remove('muted');
    cl.innerHTML = `<table><tr><th>T</th><th></th><th>Radius</th><th>Angle</th><th>Min</th><th></th></tr>${an.corners.map((c) =>
      `<tr class="c" data-node="${c.node}"><td><span class="num">${String(c.num).padStart(2, '0')}</span></td><td>${c.dir}</td><td>${Math.round(c.R)} m</td><td>${Math.round(Math.abs(c.turn) * 180 / Math.PI)}°</td><td>${kph(c.vMin)}</td><td><span class="tag ${c.speedClass}">${c.speedClass}</span></td></tr>`).join('')}</table>`;
  } else { cl.classList.add('muted'); cl.textContent = 'Close the loop to number corners'; }
  // settings
  $('#trackWidth').value = T.width; $('#trackWidthOut').textContent = `${T.width} m`;
  $('#defRadius').value = T.defaultRadius; $('#defRadiusOut').textContent = `${T.defaultRadius} m`;
  $('#drsZones').value = T.drsZones; $('#drsZonesOut').textContent = T.drsZones;
  $('#sceneryToggle').textContent = T.scenery.enabled ? 'Remove scenery' : 'Generate';
  $('#sceneryAmount').value = T.scenery.amount || 'normal';
  $('#pitsToggle').textContent = T.pitId === 'none' ? 'Add pits' : 'No pits';
  updateSelPanel();
}

function updateSelPanel() {
  const b = $('#selBody');
  const T = state.track;
  if (state.sel != null && T.nodes[state.sel]) {
    const n = T.nodes[state.sel];
    const f = geo?.fillets?.[state.sel];
    const eff = f && f.R ? Math.round(f.R) : 0;
    const ang = f && f.turn ? Math.round(Math.abs(f.turn) * 180 / Math.PI) : 0;
    const corner = an?.corners?.find((c) => c.arcs.some((a) => a.node === state.sel));
    b.classList.remove('muted');
    b.innerHTML = `
      <div style="margin-bottom:6px"><b>Point ${state.sel + 1}</b> ${corner ? `· Turn <span class="num">${String(corner.num).padStart(2, '0')}</span> ${corner.dir === 'L' ? 'left' : 'right'}-hander` : ang ? '· kink' : '· straight-through'}</div>
      <label class="row">Corner radius <input type="range" id="selRadius" min="0" max="1" step="0.001" value="${radToSlider(n.r ?? T.defaultRadius)}"><output>${Math.round(n.r ?? T.defaultRadius)} m</output></label>
      <div class="muted" style="font-size:12px">Angle ${ang}° · fitted radius ${eff} m${eff && eff < Math.round(n.r) - 1 ? ' (limited by straight length)' : ''}${corner ? ` · min ${kph(corner.vMin)} km/h` : ''}</div>
      <div class="btnrow"><button id="selDelete">🗑 Delete point</button></div>`;
    const sr = $('#selRadius');
    sr.addEventListener('pointerdown', () => checkpoint());
    sr.addEventListener('input', () => { setRadius(state.sel, sliderToRad(+sr.value)); sr.nextElementSibling.textContent = `${Math.round(T.nodes[state.sel].r)} m`; });
    $('#selDelete').onclick = () => deleteNode(state.sel);
  } else if (state.selEdge != null && edges()[state.selEdge]) {
    const e = edges()[state.selEdge];
    const isStart = T.startId != null && T.nodes[state.selEdge].id === T.startId;
    const pitIdx = trackForCalc().pitEdge;
    const isPits = scen?.pit && (pitIdx === state.selEdge || (pitIdx == null && isStart));
    const prim = geo?.prims.find((p) => p.type === 'straight' && p.edge === state.selEdge);
    b.classList.remove('muted');
    b.innerHTML = `<div><b>Straight ${state.selEdge + 1}</b> · ${prim ? Math.round(prim.len) : Math.round(dist(e.a, e.b))} m usable</div>
      <div class="btnrow"><button id="selStart" ${isStart ? 'disabled' : ''}>🏁 ${isStart ? 'Start / finish straight' : 'Make start / finish'}</button>
      <button id="selPits" ${isPits ? 'disabled' : ''}>🅿 ${isPits ? 'Pits are here' : 'Put pits here'}</button><button id="selSplit">＋ Add point</button></div>
      ${prim && prim.len <= 60 ? '<div class="muted" style="font-size:12px">Too short for pits (needs 60 m+)</div>' : ''}`;
    $('#selStart').onclick = () => { checkpoint(); T.startId = T.nodes[state.selEdge].id; invalidate(); };
    $('#selPits').onclick = () => {
      checkpoint(); T.pitId = T.nodes[state.selEdge].id;
      if (!T.scenery.enabled) T.scenery.enabled = true;
      toast('Pit lane moved – use Flip pits to swap sides'); invalidate();
    };
    $('#selSplit').onclick = () => insertNodeOnEdge(e, { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  } else { b.classList.add('muted'); b.textContent = 'Click a point or a straight'; }
}
const radToSlider = (r) => Math.log(r / 5) / Math.log(1000 / 5);
const sliderToRad = (v) => 5 * Math.pow(1000 / 5, v);

$('#cornerList').addEventListener('click', (e) => {
  const tr = e.target.closest('tr.c'); if (!tr) return;
  state.sel = +tr.dataset.node; state.selEdge = null; setTool('select'); invalidate(false); updateSelPanel();
});

// ── tools / settings wiring ───────────────────────────────────
function setTool(t) { state.tool = t; syncTool(); invalidate(false); }
function syncTool() {
  $$('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === state.tool));
  stage.classList.toggle('tool-draw', state.tool === 'draw');
}
$$('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
$('#snapGrid').onchange = (e) => (state.snapGrid = e.target.checked);
$('#snapStraight').onchange = (e) => (state.snapStraight = e.target.checked);
$('#snapAngle').onchange = (e) => (state.snapAngle = e.target.checked);
$('#trackName').addEventListener('input', (e) => { state.track.name = e.target.value; persist(); });
$('#themeSelect').onchange = (e) => { state.theme = e.target.value; applyCam(); invalidate(); };
const rangeCtl = (id, key, fmt) => {
  const el = $(id);
  el.addEventListener('pointerdown', () => checkpoint());
  el.addEventListener('input', () => { state.track[key] = +el.value; $(id + 'Out').textContent = fmt(+el.value); invalidate(); });
};
rangeCtl('#trackWidth', 'width', (v) => `${v} m`);
rangeCtl('#defRadius', 'defaultRadius', (v) => `${v} m`);
rangeCtl('#drsZones', 'drsZones', (v) => v);
$('#partScale').oninput = (e) => { state.partScale = +e.target.value; $('#partScaleOut').textContent = `${state.partScale.toFixed(1)}×`; };

function toggleScenery(on) {
  checkpoint();
  state.track.scenery.enabled = on ?? !state.track.scenery.enabled;
  if (state.track.scenery.enabled) toast('Scenery generated – gravel, kerbs, pit lane, stands');
  invalidate();
}
$('#genScenery').onclick = () => { if (state.theme === 'official') { state.theme = 'poster'; $('#themeSelect').value = 'poster'; applyCam(); } toggleScenery(true); };
$('#sceneryToggle').onclick = () => toggleScenery();
$('#closeLoop').onclick = closeLoop;
$('#sceneryAmount').onchange = (e) => { checkpoint(); state.track.scenery.amount = e.target.value; if (!state.track.scenery.enabled) state.track.scenery.enabled = true; invalidate(); };

const layersEl = $('#layers');
layersEl.innerHTML = LAYERS.map(([k, l]) => `<label><input type="checkbox" data-layer="${k}" ${state.layers[k] ? 'checked' : ''}> ${l}</label>`).join('');
layersEl.addEventListener('change', (e) => { const k = e.target.dataset.layer; if (k) { state.layers[k] = e.target.checked; invalidate(); } });

// ── action buttons ────────────────────────────────────────────
const actions = {
  new() { if (state.track.nodes.length && !confirm('Start a new blank circuit? (You can undo.)')) return; checkpoint(); state.track = newTrack(); state.sel = null; setTool('draw'); afterLoad(false); },
  undo, redo,
  zoomIn() { const r = svg.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); },
  zoomOut() { const r = svg.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); },
  fit: () => fit(),
  reverse() {
    if (state.track.nodes.length < 2) return; checkpoint();
    const T = state.track;
    const sIdx = startEdgeIdx();
    T.nodes.reverse();
    if (sIdx != null) { const n = T.nodes.length; const newIdx = (n - 2 - sIdx + n) % n; T.startId = T.nodes[newIdx].id; }
    state.sel = null; invalidate();
  },
  reroll() { checkpoint(); state.track.scenery.seed = Math.floor(Math.random() * 1e6); if (!state.track.scenery.enabled) state.track.scenery.enabled = true; invalidate(); },
  flipPit() { checkpoint(); state.track.pitFlip = !state.track.pitFlip; invalidate(); },
  togglePits() { checkpoint(); state.track.pitId = state.track.pitId === 'none' ? null : 'none'; invalidate(); },
  save() {
    download(`${slug()}.track.json`, new Blob([JSON.stringify({ app: 'gridstats-track-designer', version: 1, track: state.track, theme: state.theme, layers: state.layers }, null, 2)], { type: 'application/json' }));
  },
  exportSvg() {
    if (!geo) return toast('Draw a track first');
    download(`${slug()}.svg`, new Blob([exportSvgString()], { type: 'image/svg+xml' }));
  },
  async exportPng() {
    if (!geo) return toast('Draw a track first');
    const svgStr = exportSvgString(3200);
    const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      c.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob((b) => download(`${slug()}.png`, b), 'image/png');
    };
    img.src = url;
  },
};
$$('[data-act]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.act]?.()));
function exportSvgString(width) {
  const t = trackForCalc();
  return renderExport({ geo, an, scen, track: t, theme: state.theme, layers: state.layers }, { width });
}
const slug = () => (state.track.name || 'circuit').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'circuit';
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

$('#openFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const t = data.track || data;
    if (!Array.isArray(t.nodes)) throw new Error('no nodes');
    checkpoint();
    state.track = { ...newTrack(), ...t, scenery: { enabled: false, seed: 1, ...(t.scenery || {}) } };
    if (data.theme) { state.theme = data.theme; $('#themeSelect').value = data.theme; }
    if (data.layers) Object.assign(state.layers, data.layers);
    afterLoad(true); toast(`Loaded ${state.track.name}`);
  } catch (err) { toast('Could not read that file'); }
  e.target.value = '';
});

// ── templates ─────────────────────────────────────────────────
const tsel = $('#templateSelect');
TEMPLATES.forEach((t) => tsel.insertAdjacentHTML('beforeend', `<option value="${t.id}">${t.name}</option>`));
tsel.onchange = () => { const t = TEMPLATES.find((x) => x.id === tsel.value); tsel.value = ''; if (t) { checkpoint(); loadTemplate(t); } };
function loadTemplate(t) {
  const tr = clone(t.track);
  const nodes = tr.nodes.map((n) => ({ id: nid(), x: n.x, y: n.y, r: n.r }));
  state.track = { ...newTrack(), ...tr, nodes, closed: true, startId: tr.startEdge != null ? nodes[tr.startEdge].id : null };
  delete state.track.startEdge;
  state.sel = null; state.selEdge = null;
  setTool('select');
  afterLoad(true);
}

// ── parts palette (drag & drop) ───────────────────────────────
function iconFor(nodesUV, open = true) {
  const nodes = open ? [{ x: -300, y: 0 }, ...nodesUV.map(([u, v, r]) => ({ x: u, y: -v, r })), { x: 300, y: 0 }] : nodesUV.map(([x, y, r]) => ({ x, y, r }));
  const g = buildGeometry({ nodes, closed: !open, defaultRadius: 60 });
  const b = bounds(g.samples);
  const padv = Math.max(b.w, b.h) * 0.12 + 10;
  return `<svg viewBox="${b.x0 - padv} ${b.y0 - padv} ${b.w + padv * 2} ${b.h + padv * 2}" preserveAspectRatio="xMidYMid meet"><path d="${miniPath(g)}" fill="none" stroke="#fff" stroke-width="${Math.max(b.w, b.h) * 0.05}" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
let dragPart = null;
function paletteItem(container, item, kind) {
  const el = document.createElement('div');
  el.className = 'part'; el.draggable = true; el.title = item.hint || item.name;
  el.innerHTML = iconFor(item.nodes, kind === 'part') + `<span>${item.name}</span>`;
  el.addEventListener('dragstart', (e) => { dragPart = { kind, item }; e.dataTransfer.setData('text/plain', item.id); e.dataTransfer.effectAllowed = 'copy'; });
  el.addEventListener('dragend', () => { dragPart = null; state.dragGhost = null; invalidate(false); });
  container.appendChild(el);
}
PARTS.forEach((p) => paletteItem($('#partsGrid'), p, 'part'));
STARTERS.forEach((p) => paletteItem($('#startersGrid'), p, 'starter'));

function dropPlan(p) {
  if (!dragPart) return null;
  const T = state.track;
  if (dragPart.kind === 'starter') {
    const s = state.partScale;
    return { kind: 'starter', nodes: dragPart.item.nodes.map(([x, y, r]) => ({ x: p.x + x * s, y: p.y + y * s, r: r * s })), closed: true };
  }
  if (T.nodes.length < 2) return null;
  const e = nearestEdge(p);
  if (!e) return null;
  const dir = norm(sub(e.b, e.a));
  const side = cross(dir, sub(p, e.a)) >= 0 ? 1 : -1;
  const u0 = e.t * dist(e.a, e.b);
  const ins = partNodes(dragPart.item, e.a, e.b, u0, side, state.partScale);
  const nodes = [...T.nodes.slice(0, e.i + 1), ...ins, ...T.nodes.slice(e.i + 1)];
  return { kind: 'part', edge: e.i, ins, nodes, closed: T.closed };
}
stage.addEventListener('dragover', (e) => {
  if (!dragPart) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
  state.dragGhost = dropPlan(toWorld(e)); invalidate(false);
});
stage.addEventListener('dragleave', (e) => { if (e.target === stage || !stage.contains(e.relatedTarget)) { state.dragGhost = null; invalidate(false); } });
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  const plan = dropPlan(toWorld(e));
  state.dragGhost = null;
  if (!plan) { toast('Draw at least two points first, then drop parts onto a straight'); invalidate(false); return; }
  if (plan.kind === 'starter' && state.track.nodes.length && !confirm('Replace the current circuit with this starter loop? (You can undo.)')) return;
  checkpoint();
  if (plan.kind === 'starter') {
    state.track.nodes = plan.nodes.map((n) => ({ id: nid(), ...n }));
    state.track.closed = true; state.track.startId = state.track.nodes[0].id;
    setTool('select');
    toast(`${dragPart?.item.name || 'Loop'} placed – drag parts onto its straights`);
  } else {
    const newNodes = plan.ins.map((n) => ({ id: nid(), ...n }));
    state.track.nodes.splice(plan.edge + 1, 0, ...newNodes);
    toast(`${dragPart?.item.name} added`);
  }
  dragPart = null;
  invalidate();
});

// ── reference image ───────────────────────────────────────────
function renderRef() {
  const r = state.ref;
  $('#refControls').classList.toggle('hidden', !r);
  if (!r || !r.visible) { refG.innerHTML = ''; return; }
  refG.innerHTML = `<image href="${r.src}" x="${r.x}" y="${r.y}" width="${r.w * r.scale}" height="${r.h * r.scale}" opacity="${r.opacity}" preserveAspectRatio="none"/>`;
  $('#refScaleOut').textContent = `${r.scale.toFixed(2)} m/px`;
}
function saveRef() { try { if (state.ref) localStorage.setItem(STORE_REF, JSON.stringify(state.ref)); else localStorage.removeItem(STORE_REF); } catch { /* too big for storage – fine */ } }
$('#refFile').addEventListener('change', (e) => {
  const f = e.target.files[0]; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const r = svg.getBoundingClientRect();
      const c = { x: (r.width / 2 - state.cam.tx) / state.cam.s, y: (r.height / 2 - state.cam.ty) / state.cam.s };
      state.ref = { src: rd.result, w: img.naturalWidth, h: img.naturalHeight, scale, x: c.x - img.naturalWidth * scale / 2, y: c.y - img.naturalHeight * scale / 2, opacity: 0.5, visible: true };
      $('#refScale').value = Math.log10(scale); $('#refOpacity').value = 0.5; $('#refVisible').checked = true;
      renderRef(); saveRef();
      if (!state.track.nodes.length) fit();
      toast('Reference loaded – set Scale so the main straight is roughly the right length, then trace it');
    };
    img.src = rd.result;
  };
  rd.readAsDataURL(f);
  e.target.value = '';
});
$('#refOpacity').oninput = (e) => { state.ref.opacity = +e.target.value; renderRef(); saveRef(); };
$('#refScale').oninput = (e) => {
  const r = state.ref; const ns = Math.pow(10, +e.target.value);
  const cx = r.x + r.w * r.scale / 2, cy = r.y + r.h * r.scale / 2;
  r.scale = ns; r.x = cx - r.w * ns / 2; r.y = cy - r.h * ns / 2; renderRef(); saveRef();
};
$('#refVisible').onchange = (e) => { state.ref.visible = e.target.checked; renderRef(); saveRef(); };
$('#refMove').onchange = () => invalidate(false);
$('#refClear').onclick = () => { state.ref = null; $('#refMove').checked = false; renderRef(); saveRef(); };

// ── persistence ───────────────────────────────────────────────
let persistT = 0;
function persist() {
  clearTimeout(persistT);
  persistT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify({ track: state.track, theme: state.theme, layers: state.layers })); } catch { /* ignore */ } }, 300);
}
function afterLoad(doFit) {
  _id = Math.max(_id, ...state.track.nodes.map((n) => (n.id || 0) + 1), 1);
  state.track.nodes.forEach((n) => { if (!n.id) n.id = nid(); });
  state.sel = null; state.selEdge = null;
  needWorld = true;
  frame();
  if (doFit) fit();
}

function boot() {
  let loaded = false;
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      const d = JSON.parse(raw);
      if (d.track?.nodes) { state.track = { ...newTrack(), ...d.track }; loaded = true; }
      if (d.theme && THEMES[d.theme]) state.theme = d.theme;
      if (d.layers) Object.assign(state.layers, d.layers);
      LAYERS.forEach(([k]) => { const el = layersEl.querySelector(`[data-layer=${k}]`); if (el) el.checked = state.layers[k]; });
    }
    const rr = localStorage.getItem(STORE_REF);
    if (rr) state.ref = JSON.parse(rr);
  } catch { /* ignore */ }
  $('#themeSelect').value = state.theme;
  if (!loaded) loadTemplate(TEMPLATES[0]);
  else { setTool(state.track.closed ? 'select' : 'draw'); afterLoad(true); }
  if (state.ref) { $('#refScale').value = Math.log10(state.ref.scale); $('#refOpacity').value = state.ref.opacity; $('#refVisible').checked = state.ref.visible; }
  renderRef();
  applyCam();
}
window.addEventListener('resize', () => applyCam());
boot();
