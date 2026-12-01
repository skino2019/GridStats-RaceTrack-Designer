# GridStats · Race Track Designer

A top-down, Scalextric-style Formula 1 circuit designer. Draw a loop, drop in parts, and it auto-generates
turn numbers, sectors, DRS zones, speed trap, a lap-time estimate and full scenery (gravel traps, run-off,
kerbs, pit lane, grandstands, trees). Export as SVG or PNG in three looks:

| Style | Looks like |
|---|---|
| **Official map** | F1 TV-style white map, red / blue / yellow sectors, numbered turns, DRS + speed-trap call-outs |
| **Poster (dark)** | "Circuit collection" poster: white track, red/white kerbs, gravel, buildings on black |
| **Satellite** | Grass, asphalt, sand traps, trees |

No build step, no dependencies. Plain ES modules + SVG.

## Run it

### With Docker (recommended)

```bash
cp .env.example .env          # optional: change TRACK_PORT if 8090 is taken
docker compose up -d
# open http://localhost:8090
```

Files are mounted live, so edit and refresh. Stop with `docker compose down`.

### Without Docker

ES modules need to be served over HTTP (not `file://`):

```bash
php -S localhost:8000        # then open http://localhost:8000
# or: python3 -m http.server 8000
```

In PhpStorm you can also right-click `index.html` → **Open in Browser** (built-in server).
It also works as-is on **GitHub Pages** (Settings → Pages → deploy from `main`, root).

## How to build a track

1. **Draw** (`D`): click to place corner points. The road between two points is always a dead-straight
   straight; each point gets a circular corner fitted into it (its *radius*). Hold `Shift` for 15° angles;
   *Straight snap* locks the next straight onto the previous one's line or onto horizontal/vertical.
2. Click the green first point (or `Enter`) to **close the loop**. Turns, sectors, DRS and lap time appear.
3. **Select** (`V`): drag points, `Alt`+wheel or `[` `]` to change a corner's radius, double-click a straight to add
   a point, right-click a point to delete it. Click a straight to make it the start/finish straight.
4. **Parts**: drag a hairpin, chicane, esses, carousel… onto any straight. It bulges towards the side your
   cursor is on. *Part size* scales it.
5. Press **🏁 Generate scenery**. 🎲 *Reroll* reshuffles trees/stands, *Flip pits* swaps the pit-lane side.
6. **Export SVG / PNG**, or **Save** the `.track.json` to keep editing later.

### Tracing a real circuit
Load a circuit map under *Reference image*, drag the *Scale* slider until the main straight is about the
right length (watch the m readout while drawing), tick *Move image* to position it, then trace it with
points. Usually 15–25 points are enough for a full F1 track.

## How it works

```
js/
  geometry.js   nodes → straights + filleted arcs → sampled centreline, offsets, spatial hash
  analysis.js   start line, corner grouping & numbering, lap simulation (grip/accel/brake),
                sectors snapped to straights, DRS zones + detection points, speed trap
  scenery.js    gravel/run-off sized by corner entry speed, kerbs, apexes, pit lane, garages,
                start grid, grandstands, tree clusters (seeded, deterministic)
  render.js     SVG for the three themes + export with title block and sector legend
  parts.js      drag-and-drop parts, starter loops, templates
  main.js       editor: tools, snapping, undo/redo, drag-and-drop, reference image, save/export
```

Units are metres. The track is stored as `{ nodes: [{x, y, r}], closed, width, … }` so it's easy to
store in a database later (e.g. a `tracks` table with a JSON column in Laravel).

The physics are deliberately simple (constant lateral grip, speed-dependent acceleration, constant braking),
good enough for believable lap times, speed traps and scenery sizing.

## Tests

```bash
node tests/smoke.mjs   # builds every template, checks for NaN, prints length / turns / lap time
```

## Ideas / roadmap
- Racing line + braking boards
- Elevation & banking
- Named corners, custom labels
- Mobile / touch gestures
- Laravel API to save tracks to GridStats
