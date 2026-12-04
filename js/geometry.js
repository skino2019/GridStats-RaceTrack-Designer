// ─────────────────────────────────────────────────────────────
//  Geometry engine
//  A track is a list of control nodes {x, y, r}. Between nodes the
//  road is a straight line; at every node a circular arc of radius r
//  is "filleted" in (tangent to both straights). Straights therefore
//  can never bend – exactly like Scalextric pieces.
//  All units are metres. Screen is y-down.
// ─────────────────────────────────────────────────────────────

export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
export const perp = (a) => ({ x: -a.y, y: a.x }); // left normal (math sense)
export const rot = (a, t) => ({ x: a.x * Math.cos(t) - a.y * Math.sin(t), y: a.x * Math.sin(t) + a.y * Math.cos(t) });
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const DEFAULT_RADIUS = 60;

/**
 * Build full geometry for a track.
 * @returns {null | {prims, samples, length, closed, fillets, edges, area}}
 */
export function buildGeometry(track, step = 4) {
  const pts = track.nodes;
  const n = pts.length;
  if (n < 2) return null;
  const closed = !!track.closed && n >= 3;
  const edgeCount = closed ? n : n - 1;

  // ── edges
  const edges = [];
  for (let i = 0; i < edgeCount; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const d = sub(b, a);
    const l = len(d);
    edges.push({ i, a, b, len: l, dir: l > 1e-6 ? mul(d, 1 / l) : { x: 1, y: 0 } });
  }

  // ── desired fillet tangent lengths
  const fil = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { fil[i] = { node: i, t: 0, turn: 0, R: 0 }; continue; }
    const ein = edges[(i - 1 + edgeCount) % edgeCount];
    const eout = edges[i % edgeCount];
    const turn = Math.atan2(cross(ein.dir, eout.dir), dot(ein.dir, eout.dir));
    const abs = Math.abs(turn);
    if (abs < 0.004 || ein.len < 1e-3 || eout.len < 1e-3) { fil[i] = { node: i, t: 0, turn: 0, R: 0, din: ein.dir, dout: eout.dir }; continue; }
    const half = Math.tan(Math.min(abs, 3.1) / 2);
    const r = Math.max(2, pts[i].r ?? track.defaultRadius ?? DEFAULT_RADIUS);
    fil[i] = { node: i, t: r * half, half, turn, din: ein.dir, dout: eout.dir };
  }

  // ── make fillets fit on their edges (scale down where they overlap)
  const edgeScale = edges.map((e) => {
    const tA = fil[e.i].t, tB = fil[(e.i + 1) % n].t;
    const need = tA + tB;
    return need > e.len ? e.len / need : 1;
  });
  for (let i = 0; i < n; i++) {
    const f = fil[i];
    if (!f.t) continue;
    const sIn = edgeScale[(i - 1 + edgeCount) % edgeCount];
    const sOut = edgeScale[i % edgeCount];
    f.t *= Math.min(sIn, sOut);
  }

  // ── final fillet geometry
  for (let i = 0; i < n; i++) {
    const f = fil[i];
    const p = pts[i];
    if (!f.t) { f.T1 = { x: p.x, y: p.y }; f.T2 = { x: p.x, y: p.y }; f.R = 0; f.length = 0; continue; }
    f.R = f.t / f.half;
    f.T1 = sub(p, mul(f.din, f.t));
    f.T2 = add(p, mul(f.dout, f.t));
    const sign = f.turn > 0 ? 1 : -1;
    f.center = add(f.T1, mul(perp(f.din), f.R * sign));
    f.a0 = Math.atan2(f.T1.y - f.center.y, f.T1.x - f.center.x);
    f.length = f.R * Math.abs(f.turn);
  }

  // ── primitives in driving order: edge0, arc1, edge1, arc2, ... (closed: ..., edge n-1, arc0)
  const prims = [];
  for (let i = 0; i < edgeCount; i++) {
    const e = edges[i];
    const a = fil[i].T2, b = fil[(i + 1) % n].T1;
    prims.push({ type: 'straight', edge: i, a, b, len: Math.max(0, dist(a, b)), dir: e.dir });
    const nf = fil[(i + 1) % n];
    if (nf.R > 0 && (closed || i + 1 < n - 1)) {
      prims.push({ type: 'arc', node: nf.node, center: nf.center, R: nf.R, a0: nf.a0, turn: nf.turn, din: nf.din, len: nf.length, T1: nf.T1, T2: nf.T2 });
    }
  }
  let s = 0;
  prims.forEach((p, k) => { p.idx = k; p.s0 = s; s += p.len; p.s1 = s; });
  const L = s;

  // ── sampling
  const samples = [];
  for (const p of prims) {
    if (p.len <= 1e-6) continue;
    if (p.type === 'straight') {
      const c = Math.max(1, Math.ceil(p.len / step));
      for (let k = 0; k < c; k++) {
        const f = k / c;
        samples.push({ x: p.a.x + p.dir.x * p.len * f, y: p.a.y + p.dir.y * p.len * f, tx: p.dir.x, ty: p.dir.y, s: p.s0 + p.len * f, prim: p.idx });
      }
    } else {
      const c = Math.max(6, Math.ceil(p.len / (step * 0.6)));
      const sg = p.turn > 0 ? 1 : -1;
      for (let k = 0; k < c; k++) {
        const f = k / c;
        const ang = p.a0 + p.turn * f;
        samples.push({ x: p.center.x + p.R * Math.cos(ang), y: p.center.y + p.R * Math.sin(ang), tx: -Math.sin(ang) * sg, ty: Math.cos(ang) * sg, s: p.s0 + p.len * f, prim: p.idx });
      }
    }
  }
  if (!samples.length) return null;
  if (closed) {
    const f0 = samples[0];
    samples.push({ ...f0, s: L });
  } else {
    const last = prims[prims.length - 1];
    samples.push({ x: last.b.x, y: last.b.y, tx: last.dir.x, ty: last.dir.y, s: L, prim: last.idx });
  }

  // signed area of control polygon (sign tells which side is "inside")
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a.x * b.y - b.x * a.y; }
  area *= 0.5;

  return { prims, samples, length: L, closed, fillets: fil, edges, area };
}

/** index of the last sample with s <= target (binary search) */
function sampleIndex(samples, s) {
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (samples[m].s <= s) lo = m; else hi = m - 1; }
  return lo;
}

export function wrapS(geo, s) {
  if (!geo.closed) return clamp(s, 0, geo.length);
  const L = geo.length; return ((s % L) + L) % L;
}

/** Interpolated point + tangent at path distance s */
export function pointAt(geo, s) {
  s = wrapS(geo, s);
  const S = geo.samples;
  const i = sampleIndex(S, s);
  const a = S[i], b = S[Math.min(i + 1, S.length - 1)];
  const span = b.s - a.s;
  const f = span > 1e-9 ? (s - a.s) / span : 0;
  const t = norm({ x: a.tx + (b.tx - a.tx) * f, y: a.ty + (b.ty - a.ty) * f });
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, tx: t.x, ty: t.y, s, prim: a.prim };
}

/** Samples between s0 and s1 (wrapping on closed tracks), with exact end points */
export function rangeSamples(geo, s0, s1) {
  const L = geo.length;
  if (geo.closed) {
    let span = s1 - s0;
    if (span < 0) span += L;
    span = Math.min(span, L);
    s0 = wrapS(geo, s0);
    s1 = s0 + span;
  } else { s0 = clamp(s0, 0, L); s1 = clamp(s1, 0, L); }
  const out = [pointAt(geo, s0)];
  const S = geo.samples;
  // walk forward
  const pushBetween = (a, b, offset) => {
    for (let i = 0; i < S.length - 1; i++) {
      const ss = S[i].s + offset;
      if (ss > a && ss < b) out.push({ ...S[i], s: ss });
    }
  };
  if (!geo.closed || s1 <= L) {
    pushBetween(s0, s1, 0);
  } else {
    pushBetween(s0, L, 0);
    pushBetween(L, s1, L);
  }
  const end = pointAt(geo, s1);
  end.s = s1;
  out.push(end);
  return out;
}

/** Offset a list of samples sideways. d > 0 = left normal (-ty, tx). d may be a function(i, f) */
export function offsetPts(arr, d) {
  const n = arr.length;
  return arr.map((p, i) => {
    const dd = typeof d === 'function' ? d(i, n > 1 ? i / (n - 1) : 0, p) : d;
    return { x: p.x - p.ty * dd, y: p.y + p.tx * dd };
  });
}

/** Path data string from points */
export function pathD(pts, close = false, prec = 1) {
  if (!pts.length) return '';
  let d = `M${pts[0].x.toFixed(prec)} ${pts[0].y.toFixed(prec)}`;
  for (let i = 1; i < pts.length; i++) d += `L${pts[i].x.toFixed(prec)} ${pts[i].y.toFixed(prec)}`;
  return close ? d + 'Z' : d;
}

/** Bounds of geometry samples */
export function bounds(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Distance from point to segment ab, with projection parameter */
export function segDist(p, a, b) {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0;
  const q = add(a, mul(ab, t));
  return { d: dist(p, q), t, q };
}

/** Simple spatial hash of track samples for fast proximity checks */
export class SpatialHash {
  constructor(points, cell = 40) {
    this.cell = cell; this.map = new Map(); this.points = points;
    points.forEach((p, i) => {
      const k = this.key(Math.floor(p.x / cell), Math.floor(p.y / cell));
      let a = this.map.get(k); if (!a) this.map.set(k, (a = [])); a.push(i);
    });
  }
  key(cx, cy) { return cx * 73856093 ^ cy * 19349663; }
  /** nearest distance to any point, optionally ignoring points whose s is within `skip` of skipS */
  nearest(x, y, maxR, skipS = null, skip = 0, L = 0) {
    const c = this.cell, r = Math.ceil(maxR / c);
    const cx = Math.floor(x / c), cy = Math.floor(y / c);
    let best = Infinity;
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const a = this.map.get(this.key(cx + i, cy + j)); if (!a) continue;
      for (const idx of a) {
        const p = this.points[idx];
        if (skipS !== null) {
          let ds = Math.abs(p.s - skipS); if (L) ds = Math.min(ds, L - ds);
          if (ds < skip) continue;
        }
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < best) best = d;
      }
    }
    return best;
  }
}

/** Deterministic RNG */
export function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
