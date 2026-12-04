// ─────────────────────────────────────────────────────────────
//  Scenery generator: gravel traps, asphalt run-off, kerbs, apex
//  markers, pit lane + garages, start grid, grandstands, trees.
//  Deterministic for a given seed so it re-flows as you edit.
// ─────────────────────────────────────────────────────────────
import { rangeSamples, offsetPts, pointAt, SpatialHash, rng, bounds, clamp } from './geometry.js';

export function generateScenery(geo, an, track) {
  if (!geo || !geo.closed || !an) return null;
  const seed = track.scenery?.seed ?? 1;
  const rand = rng(seed * 9973 + 17);
  const L = geo.length;
  const hw = track.width / 2;
  const hash = new SpatialHash(geo.samples, 40);
  const out = { runoff: [], gravel: [], kerbs: [], apexes: [], pit: null, garages: [], stands: [], trees: [], grid: [], walls: [] };
  const insideSign = geo.area >= 0 ? 1 : -1; // left-normal side that points into the loop

  // amount: light / normal / heavy
  const AMT = { light: 0.55, normal: 1, heavy: 1.5 }[track.scenery?.amount || 'normal'] ?? 1;

  // ── kerbs: apex (inside) + exit (outside) on real corners only
  const KW = 2.4;
  for (const p of geo.prims) {
    if (p.type !== 'arc' || Math.abs(p.turn) < 0.35) continue; // ignore gentle bends (< ~20°)
    const si = p.turn > 0 ? 1 : -1;
    const mid = (p.s0 + p.s1) / 2;
    const half = clamp(p.len * 0.28, 8, 45);
    out.kerbs.push(offsetPts(rangeSamples(geo, mid - half, mid + half), si * (hw + KW / 2)));
    out.kerbs.push(offsetPts(rangeSamples(geo, p.s0 + p.len * 0.7, p.s1 + clamp(p.R * 0.3, 10, 30)), -si * (hw + KW / 2)));
    const ap = pointAt(geo, mid);
    out.apexes.push({ x: ap.x - ap.ty * si * (hw + KW), y: ap.y + ap.tx * si * (hw + KW), node: p.node });
  }

  // ── gravel + run-off on the outside of corners that need it
  // March outwards from the track edge and stop before reaching any other part of the circuit.
  const freeDepth = (pt, so, want) => {
    const sNorm = ((pt.s % L) + L) % L;
    let t = 0;
    for (; t < want; t += 3) {
      const off = hw + 1.5 + t;
      const qx = pt.x - pt.ty * so * off, qy = pt.y + pt.tx * so * off;
      const near = hash.nearest(qx, qy, hw + 30, sNorm, Math.max(40, off * 1.6), L);
      if (near < hw + 10) return Math.max(0, t - 6);
    }
    return want;
  };
  for (const c of an.corners) {
    const so = c.turn > 0 ? -1 : 1; // outside
    const braking = c.vIn - c.vMin;
    const angle = Math.abs(c.turn);
    // flat-out kinks and gentle bends get nothing
    if (angle < 0.5 || (braking < 6 && c.vMin > 60)) { c._D = 0; c._so = so; continue; }
    const D = clamp((10 + braking * 0.75 + c.vMin * 0.15) * AMT, 10, 70 * AMT);
    const fast = c.vMin > 52;
    const s0 = c.s0 - D * 0.3, s1 = c.s1 + D * 0.6 + 15;
    const base = rangeSamples(geo, s0, s1);
    const n = base.length;
    let depth = base.map((pt, i) => {
      const f = n > 1 ? i / (n - 1) : 0;
      const shape = Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.05)), 0.8);
      return freeDepth(pt, so, D * shape);
    });
    // smooth: take local minimum then average, so blocked spots don't leave spikes
    const mn = depth.map((_, i) => Math.min(...depth.slice(Math.max(0, i - 3), i + 4)));
    depth = mn.map((_, i) => { const w = mn.slice(Math.max(0, i - 2), i + 3); return w.reduce((a, b) => a + b, 0) / w.length; });
    if (Math.max(...depth) < 4) { c._D = 0; c._so = so; continue; }
    const inner = offsetPts(base, so * (hw + 1.5));
    const outerG = offsetPts(base, (i) => so * (hw + 1.5 + depth[i]));
    const outerR = offsetPts(base, (i) => so * (hw + 1.5 + depth[i] * (fast ? 0.6 : 0.3)));
    out.gravel.push([...inner, ...outerG.reverse()]);
    out.runoff.push([...inner, ...outerR.reverse()]);
    c._D = Math.max(...depth); c._so = so;
  }

  // a building is "clear" if none of its corners / centre sit on or right next to the track
  const clear = (r) => [...r.pts, { x: r.cx, y: r.cy }].every((v) => hash.nearest(v.x, v.y, 60) > hw + 6);

  // ── pit lane: on the chosen straight (default = start/finish straight)
  const straights = geo.prims.filter((p) => p.type === 'straight');
  let sp = null;
  if (track.pitEdge !== 'none') {
    sp = (track.pitEdge != null && straights.find((p) => p.edge === track.pitEdge)) || an.startPrim;
  }
  if (sp && sp.type === 'straight' && sp.len > 60) {
    const ps = (track.pitFlip ? -1 : 1) * insideSign;
    const off = hw + 18;
    const a = sp.s0 + Math.min(25, sp.len * 0.04), b = sp.s1 - Math.min(25, sp.len * 0.04);
    const ramp = Math.min(70, sp.len * 0.2);
    const ent = a + ramp, ext = b - ramp;
    const lane = [
      offsetPts([pointAt(geo, a)], ps * hw)[0],
      ...offsetPts(rangeSamples(geo, ent, ext), ps * off),
      offsetPts([pointAt(geo, b)], ps * hw)[0],
    ];
    out.pit = { lane, width: 8, prim: sp };
    out.walls.push(offsetPts(rangeSamples(geo, ent - 10, ext + 10), ps * (hw + 8)));
    const gStart = ent + (ext - ent) * 0.1, gEnd = ext - (ext - ent) * 0.1;
    const boxes = Math.max(3, Math.floor((gEnd - gStart) / 16));
    for (let k = 0; k < boxes; k++) {
      const s = gStart + ((gEnd - gStart) * (k + 0.5)) / boxes;
      const g = rectAt(pointAt(geo, s), ps * (off + 5 + 8), (gEnd - gStart) / boxes - 1.5, 16);
      if (clear(g)) out.garages.push(g);
    }
    const mainB = rectAt(pointAt(geo, (gStart + gEnd) / 2), ps * (off + 5 + 16 + 12), gEnd - gStart, 20);
    if (clear(mainB)) out.garages.push({ ...mainB, main: true });
    // grandstands opposite the pits, only where there's room
    const standCount = Math.max(1, Math.floor(sp.len / 260));
    for (let k = 0; k < standCount; k++) {
      const r = rectAt(pointAt(geo, sp.s0 + sp.len * ((k + 0.6) / (standCount + 0.2))), -ps * (hw + 26), Math.min(120, sp.len / standCount - 30), 18);
      if (clear(r)) out.stands.push(r);
    }
  }

  // ── start grid (20 slots, staggered)
  for (let k = 0; k < 20; k++) {
    const s = an.sStart - 10 - k * 8;
    const pt = pointAt(geo, s);
    const side = k % 2 ? -1 : 1;
    out.grid.push(rectAt(pt, side * hw * 0.42, 5, 2.2));
  }

  // ── grandstands at the slowest corners (behind the gravel)
  const slow = AMT < 1 ? [] : an.corners.filter((c) => c._D > 0).sort((a, b) => a.vMin - b.vMin).slice(0, AMT > 1 ? 4 : 2);
  for (const c of slow) {
    const pt = pointAt(geo, c.apexS);
    const off = hw + (c._D || 20) + 20;
    const q = { x: pt.x - pt.ty * c._so * off, y: pt.y + pt.tx * c._so * off };
    const r = rectAt(pt, c._so * off, 70, 18);
    if ([...r.pts, { x: r.cx, y: r.cy }].every((v) => hash.nearest(v.x, v.y, 60) > hw + 25)) out.stands.push(r);
  }

  // ── trees in clusters around (not on) the circuit
  const bb = bounds(geo.samples);
  const pad = 220;
  const clusters = AMT < 1 ? 0 : Math.round((8 + Math.floor(rand() * 6)) * AMT);
  const blocked = [...out.gravel, ...out.runoff].map((poly) => bounds(poly));
  for (let c = 0; c < clusters; c++) {
    const cx = bb.x0 - pad + rand() * (bb.w + pad * 2);
    const cy = bb.y0 - pad + rand() * (bb.h + pad * 2);
    const count = 8 + Math.floor(rand() * 26);
    const spread = 30 + rand() * 90;
    for (let k = 0; k < count; k++) {
      const x = cx + (rand() - 0.5) * spread * 2, y = cy + (rand() - 0.5) * spread * 2;
      if (hash.nearest(x, y, 80) < hw + 40) continue;
      if (blocked.some((b) => x > b.x0 - 8 && x < b.x1 + 8 && y > b.y0 - 8 && y < b.y1 + 8)) continue;
      out.trees.push({ x, y, r: 4 + rand() * 5 });
    }
  }
  return out;
}

/** rectangle aligned with the track at point pt, centred at sideways offset off */
function rectAt(pt, off, length, depth) {
  const nx = -pt.ty, ny = pt.tx;
  const cx = pt.x + nx * off, cy = pt.y + ny * off;
  const hl = length / 2, hd = depth / 2;
  const P = (u, v) => ({ x: cx + pt.tx * u + nx * v, y: cy + pt.ty * u + ny * v });
  return { pts: [P(-hl, -hd), P(hl, -hd), P(hl, hd), P(-hl, hd)], cx, cy, angle: Math.atan2(pt.ty, pt.tx) };
}
