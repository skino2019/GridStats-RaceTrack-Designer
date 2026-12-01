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

  // ── kerbs on every real corner arc
  const KW = 2.4;
  for (const p of geo.prims) {
    if (p.type !== 'arc' || Math.abs(p.turn) < 0.12) continue;
    const si = p.turn > 0 ? 1 : -1;
    const mid = (p.s0 + p.s1) / 2;
    const half = Math.max(p.len * 0.32, 10);
    out.kerbs.push(offsetPts(rangeSamples(geo, mid - half, mid + half), si * (hw + KW / 2)));
    out.kerbs.push(offsetPts(rangeSamples(geo, p.s0 + p.len * 0.55, p.s1 + clamp(p.R * 0.4, 12, 40)), -si * (hw + KW / 2)));
    if (p.len > 25) out.kerbs.push(offsetPts(rangeSamples(geo, p.s0 - 14, p.s0 + p.len * 0.12), -si * (hw + KW / 2)));
    const ap = pointAt(geo, mid);
    out.apexes.push({ x: ap.x - ap.ty * si * (hw + KW), y: ap.y + ap.tx * si * (hw + KW), node: p.node });
  }

  // ── gravel + run-off on the outside of each corner group
  const clearanceAt = (pt, s, want) => {
    // reduce `want` so the trap stops short of other parts of the track
    let d = want;
    for (let step = 0; step < 6; step++) {
      const q = { x: pt.x - pt.ty * pt._sg * (hw + d), y: pt.y + pt.tx * pt._sg * (hw + d) };
      const near = hash.nearest(q.x, q.y, hw + 20, ((s % L) + L) % L, 90, L);
      if (near > hw + 14) break;
      d *= 0.6;
    }
    return d;
  };
  for (const c of an.corners) {
    const so = c.turn > 0 ? -1 : 1; // outside
    const energy = (c.vIn - c.vMin) + c.vMin * 0.35;
    const D = clamp(14 + energy * 1.5, 22, 150);
    const fast = c.vMin > 52;
    const s0 = c.s0 - D * 0.35, s1 = c.s1 + D * 0.7 + 25;
    const base = rangeSamples(geo, s0, s1);
    const n = base.length;
    const depth = base.map((pt, i) => {
      const f = n > 1 ? i / (n - 1) : 0;
      const shape = Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.08)), 0.65); // bias to exit
      pt._sg = so;
      return clearanceAt(pt, pt.s, D * shape);
    });
    const inner = offsetPts(base, so * (hw + 1.5));
    const outerG = offsetPts(base, (i) => so * (hw + 1.5 + depth[i]));
    const outerR = offsetPts(base, (i) => so * (hw + 1.5 + depth[i] * (fast ? 0.65 : 0.28)));
    out.gravel.push([...inner, ...outerG.reverse()]);
    out.runoff.push([...inner, ...outerR.reverse()]);
    c._D = D; c._so = so;
  }

  // ── pit lane on the start straight, inside the loop
  const sp = an.startPrim;
  if (sp && sp.type === 'straight' && sp.len > 250) {
    const ps = (track.pitFlip ? -1 : 1) * insideSign;
    const off = hw + 22;
    const a = sp.s0 + sp.len * 0.04, b = sp.s1 - sp.len * 0.04;
    const ent = a + Math.min(90, sp.len * 0.12), ext = b - Math.min(90, sp.len * 0.12);
    const lane = [
      offsetPts([pointAt(geo, a)], ps * hw)[0],
      ...offsetPts(rangeSamples(geo, ent, ext), ps * off),
      offsetPts([pointAt(geo, b)], ps * hw)[0],
    ];
    out.pit = { lane, width: 9 };
    out.walls.push(offsetPts(rangeSamples(geo, ent - 20, ext + 20), ps * (hw + 9)));
    // garages: one long building split into boxes
    const gStart = ent + (ext - ent) * 0.12, gEnd = ext - (ext - ent) * 0.12;
    const boxes = Math.max(4, Math.floor((gEnd - gStart) / 16));
    for (let k = 0; k < boxes; k++) {
      const s = gStart + ((gEnd - gStart) * (k + 0.5)) / boxes;
      const pt = pointAt(geo, s);
      out.garages.push({ ...rectAt(pt, ps * (off + 6 + 9), (gEnd - gStart) / boxes - 1.5, 18) });
    }
    const mid = pointAt(geo, (gStart + gEnd) / 2);
    out.garages.push({ ...rectAt(mid, ps * (off + 6 + 18 + 16), gEnd - gStart, 26), main: true });
    // grandstands opposite the pits
    const standCount = Math.max(1, Math.floor(sp.len / 260));
    for (let k = 0; k < standCount; k++) {
      const s = sp.s0 + sp.len * ((k + 0.6) / (standCount + 0.2));
      out.stands.push(rectAt(pointAt(geo, s), -ps * (hw + 30), Math.min(140, sp.len / standCount - 30), 22));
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
  const slow = an.corners.slice().sort((a, b) => a.vMin - b.vMin).slice(0, 3);
  for (const c of slow) {
    const pt = pointAt(geo, c.apexS);
    const off = hw + (c._D || 40) * 0.9 + 25;
    const q = { x: pt.x - pt.ty * c._so * off, y: pt.y + pt.tx * c._so * off };
    const r = rectAt(pt, c._so * off, 70, 18);
    if ([...r.pts, { x: r.cx, y: r.cy }].every((v) => hash.nearest(v.x, v.y, 60) > hw + 25)) out.stands.push(r);
  }

  // ── trees in clusters around (not on) the circuit
  const bb = bounds(geo.samples);
  const pad = 220;
  const clusters = 10 + Math.floor(rand() * 8);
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
