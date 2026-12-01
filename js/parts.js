// ─────────────────────────────────────────────────────────────
//  Drag-and-drop parts + starter loops + full templates.
//  Part nodes are [u, v, radius] in metres: u along the straight
//  they are dropped on, v sideways (towards the cursor side).
// ─────────────────────────────────────────────────────────────

export const PARTS = [
  { id: 'hairpin', name: 'Hairpin', hint: '180° tongue', nodes: [[-45, 0, 35], [-30, 220, 20], [30, 220, 20], [45, 0, 35]] },
  { id: 'chicane', name: 'Chicane', hint: 'Left-right flick', nodes: [[-70, 0, 30], [-22, 24, 22], [22, 24, 22], [70, 0, 30]] },
  { id: 'busstop', name: 'Bus stop', hint: 'Tight & slow', nodes: [[-38, 0, 12], [-16, 15, 10], [16, 15, 10], [38, 0, 12]] },
  { id: 'esses', name: 'Esses', hint: 'Flowing S-bends', nodes: [[-220, 0, 110], [-110, 60, 110], [110, -60, 110], [220, 0, 110]] },
  { id: 'kink', name: 'Kink', hint: 'Flat-out bend', nodes: [[0, 22, 320]] },
  { id: 'sweeper', name: 'Sweeper', hint: 'Long fast curve', nodes: [[-260, 0, 220], [0, 120, 260], [260, 0, 220]] },
  { id: 'carousel', name: 'Carousel', hint: 'Long constant arc', nodes: [[-80, 0, 40], [-120, 120, 90], [0, 190, 90], [120, 120, 90], [80, 0, 40]] },
  { id: 'box', name: '90° Box', hint: 'Two 90° pairs', nodes: [[-80, 0, 30], [-80, 170, 30], [80, 170, 30], [80, 0, 30]] },
  { id: 'hook', name: 'Hook', hint: 'Out, round, back', nodes: [[-60, 0, 30], [-140, 160, 40], [40, 230, 45], [60, 0, 35]] },
];

export const STARTERS = [
  { id: 'oval', name: 'Oval', nodes: [[-600, -260, 230], [600, -260, 230], [600, 260, 230], [-600, 260, 230]] },
  { id: 'rect', name: 'Rectangle', nodes: [[-550, -300, 60], [550, -300, 60], [550, 300, 60], [-550, 300, 60]] },
  { id: 'tri', name: 'Triangle', nodes: [[-600, 300, 70], [0, -400, 50], [600, 300, 70]] },
];

// Template coordinates traced in "image pixels" then scaled.
const px = (pts, scale, r) => pts.map(([x, y, rr]) => ({ x: x * scale, y: y * scale, r: rr ?? r }));

export const TEMPLATES = [
  {
    id: 'gridstats', name: 'GridStats International (15 turns)', track: {
      name: 'GridStats International', width: 14, drsZones: 2,
      nodes: px([
        [118, 318, 22], [182, 248, 35], [112, 182, 45], [8, 30, 22], [40, 12, 22], [212, 155, 70], [268, 222, 55], [345, 262, 55],
        [382, 368, 40], [530, 432, 18], [548, 410, 18], [318, 28, 20], [348, 12, 20], [445, 82, 90], [540, 128, 60], [600, 322, 30],
        [568, 372, 30], [602, 492, 45], [560, 540, 60],
      ], 2.05),
      startEdge: 18,
    },
  },
  {
    id: 'desert', name: 'Desert Grand Prix', track: {
      name: 'Desert Grand Prix', width: 15, drsZones: 3,
      nodes: [[0, 0, 40], [1500, 0, 30], [1700, 200, 60], [1650, 800, 25], [1500, 850, 25], [1150, 450, 50], [950, 500, 70], [750, 900, 25], [550, 900, 25], [300, 400, 60], [100, 500, 40]]
        .map(([x, y, r]) => ({ x, y, r })),
      startEdge: 0,
    },
  },
  {
    id: 'valley', name: 'Valley Circuit', track: {
      name: 'Valley Circuit', width: 13, drsZones: 2,
      nodes: [[0, 0, 60], [1300, 0, 45], [1450, 180, 60], [1250, 420, 80], [1050, 300, 80], [850, 520, 80], [650, 300, 80], [450, 520, 50], [150, 560, 40], [-80, 300, 50]]
        .map(([x, y, r]) => ({ x, y, r })),
      startEdge: 0,
    },
  },
  {
    id: 'bowl', name: 'Speed Bowl (oval)', track: {
      name: 'Speed Bowl', width: 16, drsZones: 2,
      nodes: [[0, 0, 300], [1400, 0, 300], [1400, 700, 300], [0, 700, 300]].map(([x, y, r]) => ({ x, y, r })),
      startEdge: 0,
    },
  },
];

/**
 * Compute nodes that a part would insert on edge (a→b).
 * @param side +1 / -1 (left normal side)  @param u0 projection along the edge (m)
 */
export function partNodes(part, a, b, u0, side, scale = 1) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  const nx = -uy, ny = ux;
  const us = part.nodes.map((p) => p[0] * scale);
  const minU = Math.min(...us), maxU = Math.max(...us);
  let k = scale;
  const span = maxU - minU;
  if (span > L - 30) k *= Math.max(0.15, (L - 30) / span);
  const lo = -minU / scale * k + 15, hi = L - maxU / scale * k - 15;
  const uc = hi > lo ? Math.min(hi, Math.max(lo, u0)) : L / 2;
  return part.nodes.map(([u, v, r]) => ({
    x: a.x + ux * (uc + u * k) + nx * v * k * side,
    y: a.y + uy * (uc + u * k) + ny * v * k * side,
    r: Math.max(6, r * k),
  }));
}
