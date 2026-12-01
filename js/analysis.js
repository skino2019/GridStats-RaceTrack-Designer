// ─────────────────────────────────────────────────────────────
//  Track analysis: start line, corner numbering, sectors, DRS,
//  speed profile (lap simulation), speed trap, lap time.
// ─────────────────────────────────────────────────────────────
import { pointAt } from './geometry.js';

export const PHYS = {
  vMax: 93,          // m/s  (~335 km/h)
  latG: 4.0,         // lateral grip in g for corner speed
  accel: 13,         // m/s² low-speed traction
  brake: 40,         // m/s² (~4g)
};

const KPH = 3.6;
export const kph = (v) => Math.round(v * KPH);

export function analyse(geo, track) {
  if (!geo) return null;
  const L = geo.length;
  const straights = geo.prims.filter((p) => p.type === 'straight' && p.len > 1);
  const arcs = geo.prims.filter((p) => p.type === 'arc');

  // ── start / finish line
  let startPrim = null;
  if (track.startEdge != null) startPrim = straights.find((p) => p.edge === track.startEdge) || null;
  if (!startPrim) startPrim = straights.slice().sort((a, b) => b.len - a.len)[0] || geo.prims[0];
  const sStart = geo.closed ? startPrim.s0 + startPrim.len * (track.startFrac ?? 0.42) : 0;
  const lap = (s) => (geo.closed ? (((s - sStart) % L) + L) % L : s);
  const pathS = (d) => (geo.closed ? (sStart + d) % L : d);

  // ── corner groups (merge same-direction arcs separated by a tiny straight)
  const MIN_TURN = (12 * Math.PI) / 180;
  const corners = [];
  const sig = arcs.filter((a) => Math.abs(a.turn) >= MIN_TURN);
  for (const a of sig) {
    const prev = corners[corners.length - 1];
    if (prev) {
      const lastArc = prev.arcs[prev.arcs.length - 1];
      const gap = a.s0 - lastArc.s1;
      if (Math.sign(a.turn) === Math.sign(lastArc.turn) && gap >= 0 && gap < 55 && Math.min(a.R, lastArc.R) < 60) {
        prev.arcs.push(a); continue;
      }
    }
    corners.push({ arcs: [a] });
  }
  // merge wrap-around group (last + first) on closed tracks
  if (geo.closed && corners.length > 1) {
    const first = corners[0], last = corners[corners.length - 1];
    const la = last.arcs[last.arcs.length - 1], fa = first.arcs[0];
    const gap = fa.s0 + L - la.s1;
    if (Math.sign(fa.turn) === Math.sign(la.turn) && gap < 55 && Math.min(fa.R, la.R) < 60) {
      first.arcs = [...last.arcs, ...first.arcs]; corners.pop();
    }
  }
  for (const c of corners) {
    c.s0 = c.arcs[0].s0; c.s1 = c.arcs[c.arcs.length - 1].s1;
    if (c.s1 < c.s0) c.s1 += L;
    c.turn = c.arcs.reduce((t, a) => t + a.turn, 0);
    c.R = Math.min(...c.arcs.map((a) => a.R));
    c.dir = c.turn > 0 ? 'R' : 'L'; // y-down screen: positive = clockwise = right-hander
    c.apexS = (c.s0 + c.s1) / 2;
    c.node = c.arcs[Math.floor(c.arcs.length / 2)].node;
  }
  corners.sort((a, b) => lap(a.apexS) - lap(b.apexS));
  corners.forEach((c, i) => (c.num = i + 1));

  // ── speed profile
  const S = geo.samples;
  const N = geo.closed ? S.length - 1 : S.length;
  const vlim = new Float64Array(N);
  const latA = PHYS.latG * 9.81;
  for (let i = 0; i < N; i++) {
    const p = geo.prims[S[i].prim];
    vlim[i] = p.type === 'arc' ? Math.min(PHYS.vMax, Math.sqrt(latA * p.R)) : PHYS.vMax;
  }
  const v = Float64Array.from(vlim);
  const ds = (i, j) => { let d = S[j].s - S[i].s; if (d < 0) d += L; return d || 0.01; };
  const passes = geo.closed ? 2 : 1;
  if (!geo.closed) v[0] = 0;
  for (let pass = 0; pass < passes; pass++) {
    for (let k = geo.closed ? 0 : 1; k < N; k++) {
      const pi = (k - 1 + N) % N;
      const a = PHYS.accel * Math.max(0.15, 1 - v[pi] / (PHYS.vMax * 1.05));
      v[k] = Math.min(v[k], Math.sqrt(v[pi] * v[pi] + 2 * a * ds(pi, k)));
    }
  }
  for (let pass = 0; pass < passes; pass++) {
    for (let k = N - (geo.closed ? 1 : 2); k >= 0; k--) {
      const ni = (k + 1) % N;
      v[k] = Math.min(v[k], Math.sqrt(v[ni] * v[ni] + 2 * PHYS.brake * ds(k, ni)));
    }
  }
  let lapTime = 0, top = 0, topIdx = 0;
  for (let k = 0; k < (geo.closed ? N : N - 1); k++) {
    const nk = (k + 1) % N;
    lapTime += ds(k, nk) / Math.max(1, (v[k] + v[nk]) / 2);
    if (v[k] > top + 0.05) { top = v[k]; topIdx = k; }
  }
  // speed trap: the fastest point on the longest straight is the classic spot
  const longest = straights.slice().sort((a, b) => b.len - a.len)[0];
  let trapIdx = topIdx;
  if (longest) {
    let best = -1;
    for (let k = 0; k < N; k++) if (S[k].prim === longest.idx && v[k] > best) { best = v[k]; trapIdx = k; }
  }

  for (const c of corners) {
    let vmin = Infinity, vin = 0;
    for (let k = 0; k < N; k++) {
      let s = S[k].s; if (s < c.s0 && c.s1 > L) s += L;
      if (s >= c.s0 && s <= c.s1) vmin = Math.min(vmin, v[k]);
      let d = c.s0 - S[k].s; if (d < 0) d += L;
      if (d >= 0 && d < 220) vin = Math.max(vin, v[k]);
    }
    c.vMin = isFinite(vmin) ? vmin : Math.sqrt(latA * c.R);
    c.vIn = Math.max(vin, c.vMin);
    c.speedClass = c.vMin < 33 ? 'slow' : c.vMin < 58 ? 'medium' : 'fast';
  }

  // ── sectors: aim for thirds, snapped to the middle of a nearby straight
  let sectorBounds = [0, L / 3, (2 * L) / 3, L];
  if (geo.closed && L > 300) {
    const cands = straights.filter((p) => p.len > 60).map((p) => lap(p.s0 + p.len / 2));
    const snap = (target, minV) => {
      let best = target, bd = L * 0.12;
      for (const c of cands) { const d = Math.abs(c - target); if (d < bd && c > minV + L * 0.15 && c < L - L * 0.15) { bd = d; best = c; } }
      return best;
    };
    const b1 = snap(L / 3, 0);
    const b2 = snap((2 * L) / 3, b1);
    sectorBounds = [0, b1, Math.max(b2, b1 + L * 0.1), L];
  }
  const sectors = [0, 1, 2].map((k) => ({ num: k + 1, d0: sectorBounds[k], d1: sectorBounds[k + 1], s0: pathS(sectorBounds[k]), s1: pathS(sectorBounds[k + 1]), len: sectorBounds[k + 1] - sectorBounds[k] }));
  // sector times
  for (const sec of sectors) sec.time = 0;
  if (geo.closed) {
    for (let k = 0; k < N; k++) {
      const nk = (k + 1) % N;
      const t = ds(k, nk) / Math.max(1, (v[k] + v[nk]) / 2);
      const d = lap(S[k].s);
      const sec = sectors.find((x) => d >= x.d0 && d < x.d1) || sectors[2];
      sec.time += t;
    }
  }

  // ── DRS zones
  const drs = [];
  if (geo.closed) {
    const maxZones = track.drsZones ?? 2;
    const longS = straights.filter((p) => p.len >= 320).sort((a, b) => b.len - a.len).slice(0, maxZones);
    for (const p of longS) {
      const act = p.s0 + Math.min(80, p.len * 0.12);
      const end = p.s1 - Math.min(90, p.len * 0.12);
      // detection point: just before the corner that leads onto this straight
      const before = corners.filter((c) => lap(c.s1) <= lap(p.s0) + 1).pop() || corners[corners.length - 1];
      let det = before ? before.s0 - 45 : act - 150;
      if (det < 0) det += L;
      drs.push({ prim: p, act, end, det, len: end - act });
    }
    drs.sort((a, b) => lap(a.act) - lap(b.act));
    drs.forEach((z, i) => (z.num = i + 1));
  }

  return {
    L, sStart, lap, pathS, startPrim, corners, sectors, drs,
    speed: v, vlim, lapTime, topSpeed: v[trapIdx], trap: pointAt(geo, S[trapIdx].s),
    longestStraight: longest ? longest.len : 0,
    lefts: corners.filter((c) => c.dir === 'L').length,
    rights: corners.filter((c) => c.dir === 'R').length,
  };
}

export function fmtTime(t) {
  if (!isFinite(t) || t <= 0) return '–';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}
