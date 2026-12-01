// ─────────────────────────────────────────────────────────────
//  SVG renderer with three looks:
//   official  – white F1 TV style map, sector colours, numbered turns
//   poster    – dark "circuit collection" poster style
//   satellite – top-down grass / asphalt / gravel look
// ─────────────────────────────────────────────────────────────
import { pathD, rangeSamples, offsetPts, pointAt, bounds, SpatialHash } from './geometry.js';
import { kph, fmtTime } from './analysis.js';

export const SECTOR_COLOURS = ['#e10600', '#2f9ee0', '#f5c400'];
export const THEMES = {
  official: { bg: '#ffffff', grid: '#eef0f3', ink: '#15151e' },
  poster: { bg: '#0c0c10', grid: '#17171d', ink: '#ffffff' },
  satellite: { bg: '#3e6a33', grid: '#477639', ink: '#ffffff' },
};

const FONT = "'Titillium Web', 'Arial Narrow', Arial, sans-serif";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');

/** Main entry: returns SVG markup for the world layer */
export function renderWorld({ geo, an, scen, track, theme, layers }) {
  if (!geo) return '';
  const T = theme;
  const L = geo.length;
  const w = track.width;
  const bb = bounds(geo.samples);
  const U = Math.max(10, Math.min(34, Math.hypot(bb.w, bb.h) / 110)); // label unit
  const centre = pathD(geo.samples, geo.closed);
  const parts = [];
  const P = (s) => parts.push(s);
  const showScen = scen && track.scenery?.enabled;

  // ── background halos / terrain (only once the loop is closed and scenery is generated,
  //    so it never hides a reference image while you're tracing)
  if (showScen && geo.closed && T === 'poster') {
    P(`<path d="${centre}" fill="none" stroke="#18181e" stroke-width="${w + 120}" stroke-linejoin="round" stroke-linecap="round"/>`);
    P(`<path d="${centre}" fill="none" stroke="#1e1e25" stroke-width="${w + 60}" stroke-linejoin="round" stroke-linecap="round"/>`);
  }
  if (showScen && geo.closed && T === 'satellite') {
    P(`<path d="${centre}" fill="none" stroke="#4f7d3f" stroke-width="${w + 90}" stroke-linejoin="round" stroke-linecap="round" opacity=".55"/>`);
  }

  // ── scenery underlay
  if (showScen) {
    const gravelFill = T === 'official' ? '#efe6cf' : T === 'poster' ? '#6e5f45' : '#d9c48f';
    const runoffFill = T === 'official' ? '#e6e8ec' : T === 'poster' ? '#3a3a42' : '#7d8087';
    if (layers.gravel) {
      for (const g of scen.gravel) P(`<path d="${pathD(g, true)}" fill="${gravelFill}" stroke="${gravelFill}" stroke-width="3" stroke-linejoin="round"/>`);
      for (const r of scen.runoff) P(`<path d="${pathD(r, true)}" fill="${runoffFill}" stroke="${runoffFill}" stroke-width="3" stroke-linejoin="round"/>`);
    }
    if (layers.trees && T === 'satellite') {
      for (const t of scen.trees) P(`<circle cx="${t.x.toFixed(1)}" cy="${t.y.toFixed(1)}" r="${t.r.toFixed(1)}" fill="#24451f"/><circle cx="${(t.x - t.r * 0.25).toFixed(1)}" cy="${(t.y - t.r * 0.25).toFixed(1)}" r="${(t.r * 0.6).toFixed(1)}" fill="#2f5a28"/>`);
    }
    if (layers.pit && scen.pit) {
      const pc = T === 'official' ? '#9aa0a8' : T === 'poster' ? '#d8d8d8' : '#45484e';
      const pw = T === 'official' ? Math.max(5, w * 0.35) : scen.pit.width;
      if (T !== 'official') P(`<path d="${pathD(scen.pit.lane)}" fill="none" stroke="${T === 'poster' ? '#000' : '#eee'}" stroke-width="${pw + 2}" stroke-linejoin="round" stroke-linecap="round"/>`);
      P(`<path d="${pathD(scen.pit.lane)}" fill="none" stroke="${pc}" stroke-width="${pw}" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (T !== 'official') for (const wl of scen.walls) P(`<path d="${pathD(wl)}" fill="none" stroke="${T === 'poster' ? '#888' : '#ddd'}" stroke-width="1.2"/>`);
    }
    if (layers.stands) {
      const bf = T === 'official' ? '#d4d7dd' : T === 'poster' ? '#33333b' : '#c9cbd0';
      const bs = T === 'official' ? '#b9bdc5' : T === 'poster' ? '#4a4a54' : '#8e9198';
      for (const g of scen.garages) P(`<path d="${pathD(g.pts, true)}" fill="${bf}" stroke="${bs}" stroke-width="1"/>`);
      for (const s of scen.stands) P(`<path d="${pathD(s.pts, true)}" fill="${T === 'satellite' ? '#5d6b85' : bf}" stroke="${bs}" stroke-width="1.2"/>`);
    }
  }

  // ── track surface
  if (T === 'official') {
    const VW = Math.max(w * 1.6, U * 1.3);
    P(`<path d="${centre}" fill="none" stroke="#15151e" stroke-width="${VW}" stroke-linejoin="round" stroke-linecap="round"/>`);
    if (layers.sectors && geo.closed) {
      for (const sec of an.sectors) {
        P(`<path d="${pathD(rangeSamples(geo, sec.s0, sec.s1))}" fill="none" stroke="${SECTOR_COLOURS[sec.num - 1]}" stroke-width="${VW * 0.32}" stroke-linejoin="round"/>`);
      }
    } else {
      P(`<path d="${centre}" fill="none" stroke="#3a3a48" stroke-width="${VW * 0.32}" stroke-linejoin="round"/>`);
    }
  } else if (T === 'poster') {
    P(`<path d="${centre}" fill="none" stroke="#000" stroke-width="${w + 7}" stroke-linejoin="round" stroke-linecap="round"/>`);
    P(`<path d="${centre}" fill="none" stroke="#f4f4f4" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`);
    if (layers.sectors && geo.closed) for (const sec of an.sectors) P(`<path d="${pathD(rangeSamples(geo, sec.s0, sec.s1))}" fill="none" stroke="${SECTOR_COLOURS[sec.num - 1]}" stroke-width="${w * 0.18}" stroke-linejoin="round" opacity=".9"/>`);
  } else {
    P(`<path d="${centre}" fill="none" stroke="#f2f2f2" stroke-width="${w + 2}" stroke-linejoin="round" stroke-linecap="round"/>`);
    P(`<path d="${centre}" fill="none" stroke="#3b3d43" stroke-width="${w - 0.6}" stroke-linejoin="round" stroke-linecap="round"/>`);
    if (layers.sectors && geo.closed) for (const sec of an.sectors) P(`<path d="${pathD(rangeSamples(geo, sec.s0, sec.s1))}" fill="none" stroke="${SECTOR_COLOURS[sec.num - 1]}" stroke-width="1.6" stroke-dasharray="10 14" opacity=".85"/>`);
  }

  // ── kerbs & apexes
  if (showScen && layers.kerbs && T !== 'official') {
    for (const k of scen.kerbs) {
      const d = pathD(k);
      P(`<path d="${d}" fill="none" stroke="#e10600" stroke-width="2.6"/><path d="${d}" fill="none" stroke="#fff" stroke-width="2.6" stroke-dasharray="2.5 2.5"/>`);
    }
  }
  if (showScen && layers.apex) {
    for (const a of scen.apexes) P(`<circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="${(U * 0.28).toFixed(1)}" fill="#ffd400" stroke="#000" stroke-width="${(U * 0.06).toFixed(2)}"/>`);
  }
  if (showScen && layers.grid && T !== 'official') {
    for (const g of scen.grid) P(`<path d="${pathD(g.pts, true)}" fill="none" stroke="#fff" stroke-width=".7" opacity="${T === 'poster' ? 0.5 : 0.9}"/>`);
  }

  if (!geo.closed) return parts.join('');

  // ── start / finish line (chequered)
  {
    const p = pointAt(geo, an.sStart);
    const nx = -p.ty, ny = p.tx;
    const ww = T === 'official' ? Math.max(w * 1.6, U * 1.3) : w;
    const cells = 6, cw = ww / cells, ch = Math.max(2, cw);
    let sq = '';
    for (let r = 0; r < 2; r++) for (let c = 0; c < cells; c++) {
      const v = -ww / 2 + c * cw, u = (r - 1) * ch;
      const pt = (uu, vv) => `${(p.x + p.tx * uu + nx * vv).toFixed(2)},${(p.y + p.ty * uu + ny * vv).toFixed(2)}`;
      sq += `<polygon points="${pt(u, v)} ${pt(u + ch, v)} ${pt(u + ch, v + cw)} ${pt(u, v + cw)}" fill="${(r + c) % 2 ? '#111' : '#fff'}"/>`;
    }
    P(sq);
  }

  // ── labels: turn numbers, DRS and speed trap call-outs.
  // Every label is placed with placeLabel(), which never lets it sit on the track
  // or on another label.
  const outsideSign = geo.area >= 0 ? -1 : 1; // left-normal multiplier that points out of the loop
  const trackHalf = T === 'official' ? Math.max(w * 1.6, U * 1.3) / 2 : w / 2 + 3.5;
  const hash = new SpatialHash(geo.samples, 40);
  const placed = [];
  // pit lane + buildings are obstacles too
  let obs = null;
  if (showScen) {
    if (layers.stands) for (const b of [...scen.garages, ...scen.stands]) {
      const bb = bounds(b.pts);
      placed.push({ x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2, w: bb.w, h: bb.h });
    }
    if (layers.pit && scen.pit) {
      const lane = scen.pit.lane, dense = [];
      for (let i = 0; i < lane.length - 1; i++) {
        const a = lane[i], b = lane[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3));
        for (let k = 0; k < n; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, s: 0 });
      }
      obs = { hash: new SpatialHash(dense, 40), r: (T === 'official' ? Math.max(5, w * 0.35) : scen.pit.width) / 2 + 2 };
    }
  }
  const place = (pt, side, bw, bh, d0, leader = false) => placeLabel(pt, side, bw, bh, d0, { hash, placed, trackHalf, gap: U * 0.35, U, leader, L, obs });

  // corner numbers first – they sit closest to the track
  const cornerMarks = [];
  if (layers.corners) {
    const r = U * 0.82;
    for (const c of an.corners) {
      const p = pointAt(geo, c.apexS);
      const so = c.turn > 0 ? -1 : 1;
      const extra = showScen && T !== 'official' && c._D ? Math.min(c._D * 0.6, U * 1.5) : 0;
      const pos = place(p, so, r * 2, r * 2, trackHalf + U * 1.0 + extra);
      cornerMarks.push({ c, ...pos });
    }
  }

  // DRS zones
  if (layers.drs) {
    const green = '#21c021';
    const off = trackHalf + U * 1.3;
    for (const z of an.drs) {
      const line = offsetPts(rangeSamples(geo, z.act, z.end), outsideSign * off);
      P(`<path d="${pathD(line)}" fill="none" stroke="${green}" stroke-width="${U * 0.32}" stroke-dasharray="${U * 0.25} ${U * 0.3}" opacity=".9"/>`);
      const dp = pointAt(geo, z.det);
      const lines = ['DRS', 'DETECTION', `ZONE ${z.num}`];
      const sz = labelSize(lines, U * 0.9);
      const pos = place(dp, outsideSign, sz.w, sz.h, trackHalf + U * 3, true);
      P(`<line x1="${dp.x.toFixed(1)}" y1="${dp.y.toFixed(1)}" x2="${pos.x.toFixed(1)}" y2="${pos.y.toFixed(1)}" stroke="${green}" stroke-width="${U * 0.12}"/>`);
      P(`<circle cx="${dp.x.toFixed(1)}" cy="${dp.y.toFixed(1)}" r="${U * 0.45}" fill="${green}" stroke="#0b4" stroke-width="${U * 0.1}"/>`);
      P(labelBox(pos.x, pos.y, lines, U * 0.9, green, '#fff'));
    }
  }

  // speed trap
  if (layers.speedTrap && an.trap) {
    const tp = an.trap;
    const lines = ['SPEED', 'TRAP'];
    const sz = labelSize(lines, U * 0.9);
    const pos = place(tp, -outsideSign, sz.w, sz.h, trackHalf + U * 2.5, true);
    P(`<line x1="${tp.x.toFixed(1)}" y1="${tp.y.toFixed(1)}" x2="${pos.x.toFixed(1)}" y2="${pos.y.toFixed(1)}" stroke="#ff2bd6" stroke-width="${U * 0.12}"/>`);
    P(`<circle cx="${tp.x.toFixed(1)}" cy="${tp.y.toFixed(1)}" r="${U * 0.42}" fill="#ff2bd6" stroke="#fff" stroke-width="${U * 0.1}"/>`);
    P(labelBox(pos.x, pos.y, lines, U * 0.9, '#ff2bd6', '#fff'));
  }

  // draw turn numbers (on top)
  if (layers.corners) {
    const ink = T === 'official' ? '#15151e' : T === 'poster' ? '#ffffff' : '#111';
    const txt = T === 'official' ? '#fff' : T === 'poster' ? '#0c0c10' : '#fff';
    for (const { c, x, y } of cornerMarks) {
      P(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${U * 0.82}" fill="${ink}" stroke="${T === 'official' ? '#fff' : ink}" stroke-width="${U * 0.12}"/>`);
      P(`<text x="${x.toFixed(1)}" y="${(y + U * 0.33).toFixed(1)}" font-family="${FONT}" font-weight="700" font-size="${U * 0.92}" fill="${txt}" text-anchor="middle">${pad2(c.num)}</text>`);
    }
  }
  return parts.join('');
}

function labelSize(lines, size) {
  return { w: Math.max(...lines.map((l) => l.length)) * size * 0.62 + size * 0.9, h: lines.length * size * 1.05 + size * 0.5 };
}

/**
 * Find a spot for a w×h label near track point `pt`.
 * Tries the preferred side first at increasing distances, sliding along the track,
 * then the other side. A spot is accepted only if the whole box is clear of the
 * track surface and doesn't overlap a label already placed.
 */
function placeLabel(pt, side, w, h, d0, { hash, placed, trackHalf, gap, U, leader, L, obs }) {
  const nx = -pt.ty, ny = pt.tx;
  const halfDiag = Math.hypot(w, h) / 2;
  const fits = (cx, cy) => {
    // sample a 4×3 grid over the box (corners, edges, middle)
    for (let i = 0; i <= 3; i++) for (let j = 0; j <= 2; j++) {
      const x = cx - w / 2 + (w * i) / 3, y = cy - h / 2 + (h * j) / 2;
      if (hash.nearest(x, y, trackHalf + gap + 40) < trackHalf + gap) return false;
      if (obs && obs.hash.nearest(x, y, obs.r + gap + 40) < obs.r + gap) return false;
    }
    if (placed.some((b) => Math.abs(b.x - cx) < (b.w + w) / 2 + gap && Math.abs(b.y - cy) < (b.h + h) / 2 + gap)) return false;
    if (leader) {
      // the pointer line from the track point to the label must not cross another part of the track
      const len = Math.hypot(cx - pt.x, cy - pt.y);
      // how steeply the line leaves the track: start checking once it has cleared our own edge
      const sinA = Math.abs((cx - pt.x) * nx + (cy - pt.y) * ny) / len;
      for (let t = (trackHalf + gap) / Math.max(sinA, 0.25); t < len; t += Math.max(2, trackHalf * 0.5)) {
        const x = pt.x + ((cx - pt.x) * t) / len, y = pt.y + ((cy - pt.y) * t) / len;
        if (hash.nearest(x, y, trackHalf + 40, pt.s, trackHalf * 2, L) < trackHalf) return false;
      }
    }
    return true;
  };
  let best = null, bestScore = -Infinity;
  // directions around the point, preferred side first (straight out, then fanning round)
  const base = Math.atan2(ny * side, nx * side);
  const dirs = [0];
  for (let k = 1; k <= 12; k++) dirs.push(k * 15, -k * 15);
  for (let ring = 0; ring < 16; ring++) {
    const d = d0 + halfDiag * 0.6 + ring * U * 0.8;
    for (const deg of dirs) {
      const ang = base + (deg * Math.PI) / 180;
      const cx = pt.x + Math.cos(ang) * d, cy = pt.y + Math.sin(ang) * d;
      if (fits(cx, cy)) { const r = { x: cx, y: cy, w, h }; placed.push(r); return r; }
      const score = hash.nearest(cx, cy, 200) - ring * 0.2;
      if (score > bestScore) { bestScore = score; best = { x: cx, y: cy, w, h }; }
    }
  }
  placed.push(best);
  return best;
}

function labelBox(x, y, lines, size, bg, fg) {
  const lh = size * 1.05;
  const { w: wdt, h: hgt } = labelSize(lines, size);
  let s = `<rect x="${(x - wdt / 2).toFixed(1)}" y="${(y - hgt / 2).toFixed(1)}" width="${wdt.toFixed(1)}" height="${hgt.toFixed(1)}" rx="${size * 0.2}" fill="${bg}" stroke="#fff" stroke-width="${size * 0.12}"/>`;
  lines.forEach((l, i) => {
    s += `<text x="${x.toFixed(1)}" y="${(y - hgt / 2 + size * 0.25 + lh * (i + 0.82)).toFixed(1)}" font-family="${FONT}" font-weight="800" font-size="${size}" fill="${fg}" text-anchor="middle">${esc(l)}</text>`;
  });
  return s;
}

/** Full standalone SVG for export (fitted, with title block + legend) */
export function renderExport(ctx, opts = {}) {
  const { geo, an, track, theme } = ctx;
  const bb = bounds(geo.samples);
  const margin = Math.max(bb.w, bb.h) * 0.16 + 120;
  const head = Math.max(bb.w, bb.h) * 0.16;
  const x0 = bb.x0 - margin, y0 = bb.y0 - margin - head;
  const W = bb.w + margin * 2, H = bb.h + margin * 2 + head;
  const th = THEMES[theme];
  const F = W / 32;
  const parts = [];
  parts.push(`<rect x="${x0}" y="${y0}" width="${W}" height="${H}" fill="${th.bg}"/>`);
  parts.push(renderWorld(ctx));
  // title block
  const tx = x0 + F * 1.2, ty = y0 + F * 2.2;
  parts.push(`<rect x="${tx}" y="${ty - F * 1.35}" width="${F * 0.32}" height="${F * 2.6}" fill="#e10600" transform="skewX(-12)" transform-origin="${tx} ${ty}"/>`);
  parts.push(`<text x="${tx + F * 0.9}" y="${ty}" font-family="${FONT}" font-style="italic" font-weight="800" font-size="${F * 1.25}" fill="${th.ink}">${esc((track.name || 'Untitled circuit').toUpperCase())}</text>`);
  if (an && geo.closed) {
    const stats = `${(an.L / 1000).toFixed(3)} KM   ·   ${an.corners.length} TURNS   ·   EST. LAP ${fmtTime(an.lapTime)}   ·   TOP SPEED ${kph(an.topSpeed)} KM/H`;
    parts.push(`<text x="${tx + F * 0.9}" y="${ty + F * 1.05}" font-family="${FONT}" font-weight="600" font-size="${F * 0.5}" letter-spacing="${F * 0.08}" fill="${th.ink}" opacity=".75">${stats}</text>`);
    // sector legend
    if (ctx.layers.sectors) {
      let lx = x0 + W - F * 9.5;
      an.sectors.forEach((s, i) => {
        parts.push(`<rect x="${lx}" y="${ty - F * 0.55}" width="${F * 1.3}" height="${F * 0.35}" fill="${SECTOR_COLOURS[i]}"/>`);
        parts.push(`<text x="${lx}" y="${ty + F * 0.45}" font-family="${FONT}" font-weight="700" font-size="${F * 0.42}" fill="${th.ink}">SECTOR ${i + 1}</text>`);
        lx += F * 2.9;
      });
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0.toFixed(1)} ${y0.toFixed(1)} ${W.toFixed(1)} ${H.toFixed(1)}" width="${opts.width || 2400}" height="${Math.round((opts.width || 2400) * H / W)}">${parts.join('')}</svg>`;
}

/** Tiny preview path for palette icons */
export function miniPath(geo) { return geo ? pathD(geo.samples, geo.closed) : ''; }
