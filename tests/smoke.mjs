import { buildGeometry } from '../js/geometry.js';
import { analyse, fmtTime, kph } from '../js/analysis.js';
import { generateScenery } from '../js/scenery.js';
import { renderWorld, renderExport } from '../js/render.js';
import { TEMPLATES } from '../js/parts.js';
for (const t of TEMPLATES) {
  const tr = { defaultRadius:60, scenery:{enabled:true, seed:3}, ...structuredClone(t.track), closed:true };
  const t0=performance.now();
  const g = buildGeometry(tr); const a = analyse(g, tr); const s = generateScenery(g, a, tr);
  const svg = renderWorld({geo:g, an:a, scen:s, track:tr, theme:'poster', layers:{sectors:1,corners:1,drs:1,speedTrap:1,gravel:1,kerbs:1,apex:1,pit:1,stands:1,trees:1,grid:1}});
  const ms = performance.now()-t0;
  console.log(t.id, (a.L/1000).toFixed(3)+'km', 'turns', a.corners.length, 'lap', fmtTime(a.lapTime), 'top', kph(a.topSpeed), 'drs', a.drs.length, 'sectors', a.sectors.map(x=>Math.round(x.len)).join('/'), 'trees', s.trees.length, 'svgKB', (svg.length/1024).toFixed(0), ms.toFixed(1)+'ms', (svg.includes('NaN')? (process.exitCode=1,'NaN!!') : 'ok'));
}
