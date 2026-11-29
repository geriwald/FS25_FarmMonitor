# Building roofs from in-game raycasts

Follows `2026-11-28-map-buildings-design.md` (buildings layer) and replaces
its footprint source for the building outline.

## Problem

The building outline is today the union of a placeable's indoor areas, else
its clear and level areas, else test or tip-occlusion areas. These areas are
gameplay zones, not the building. On `cowBarnBigGea` (checked against the
game files and the decoded meshes on 2026-11-28):

- 21 areas over 6 sources; only indoor area 1 (50.8 × 27.6 m) matches the
  barn's roof (meshes `cowBarnBig01_vis` / `02_vis`, 53.6 × 27.7 m, 9 m high).
- Three indoor areas reuse paint-area nodes (gravel ground), and one of them
  mixes two paint areas' nodes into a slanted 34.5 × 4.4 m strip.
- Every area lies on the ground (0 to 0.13 m): height cannot sort them.

Silos are worse: their areas form a star of rectangles around a round tank.

The model files cannot be used: `.i3d.shapes` is encrypted, and decoding it
in the product would go against GIANTS' terms. The mod runs inside the
engine, which already knows the real geometry through its colliders.

## Facts checked before design

- `raycastClosest(x, y, z, dx, dy, dz, maxDist, "callback", target, mask)`
  and `raycastAll(…)` exist in FS25 scripts (`VehicleCamera.lua`,
  `VehicleDebug.lua`, Dukefarming/FS25-lua-scripting).
  `RaycastUtil.raycastClosest(x, y, z, dx, dy, dz, dist, mask)` returns
  `objectId, x, y, z, …` (`VehicleSystem.lua:842`).
- The raycast callback runs synchronously, inside the call:
  `VehicleCamera.lua` reads its result right after `raycastClosest`. With
  `raycastAll`, returning true from the callback goes on down the ray.
- `CollisionFlag.BUILDING`, `STATIC_OBJECT`, `TERRAIN` exist
  (`HumanSounds.lua:49`, `PlaceableHusbandryAnimals.lua:1096`).
- The GEA barn's collision mesh covers the whole building, walls and roof,
  up to 7.8 m (decoded offline, for this check only).

Checked in game on 2026-11-28 with the roof probe v1 (49 placeables, 17 060
rays, 115 frames, at most 4.05 ms per frame, 458 ms in all; 14 buildings
readable, the dump being truncated, see decision 9):
- every building with a roof has roof colliders: placeables' own ones, and
  for buildings preplaced by the map, the map's own geometry (their walls
  and roofs are not children of the placeable);
- the collision groups met under the rays, with their nodes and median
  height above the terrain:

  | Group | Nodes | Median height | Role |
  |---|---|---|---|
  | `0x1034` | LOD1, coli, collision, placeableBuildingCollision | 6.3 m | placeable buildings |
  | `0x3e` | LOD1, col, interiorRoomsLOD, containers | 1.9 m | map buildings and props |
  | `0x20000000` | infoTrigger, palletTrigger, siloAreaTrigger | 4.5 m | triggers (a trap: high up) |
  | `0x40000000` | exactFillRootNode, unloadTrigger | 0 m | fill roots |
  | `0x8`, `0x80000` | tipCollision | 0 to 0.5 m | tipping surfaces |
  | `0x17` | floorCollision | 0 m | floors |

## Decisions

1. **Where to look**: the bounding box of all the placeable's areas (indoor,
   clear, level, test, tip-occlusion), plus 2 m. The areas also confine the
   map's own geometry (rule below); they no longer draw the outline.
2. **Hit rule** (`RoofProbe.roofHeight`, pure and unit-tested). Each ray is
   cast down from 50 m above the terrain and records every hit, top down.
   The first hit that passes both tests below decides:
   - solid: its collision group has bit `0x20` (`SOLID_BIT`), shared by
     `0x1034` and `0x3e`, and none of the trigger bits `0x60000000`
     (`TRIGGER_MASK`: `0x20000000` triggers, `0x40000000` fill roots);
   - its own: the hit node descends from the placeable's root node (the
     nearest ancestor, within 64 parents, that is a placeable's root node is
     this placeable). Only for a building preplaced by the map
     (`isPreplaced`), whose walls and roofs are map geometry outside its
     subtree, a hit inside one of its areas also counts, unless the node
     belongs to another placeable.
   Any other solid hit is skipped, the ray going on down, and counted per
   building (`foreignHits` in the building's file and in `status.json`).
   Changed on 2026-11-29: until then any hit inside the areas counted, so
   a building's grid also held its neighbours' roofs where their areas
   overlap (three silos side by side, a hut against a barn). The files
   written before carry no node, so this applies from the next scan only.
   The cell is a roof when that hit stands at least 2 m (`MIN_ROOF_M`) above
   the terrain; a lower one (a floor, a slab) means no roof.
   Values come from the v1 table above.
3. **Grid and edges**: a 2 m grid, finer for a small building (2026-11-29,
   tanks of 3 m lost at 2 m): the finest of 0.5 m and 1 m that keeps its scan
   box within 1 600 cells (`RoofProbe.cellStep`; the file's `step`). Each
   roof cell's height is exported (`heights`). Then every boundary between a
   roof cell and a non-roof neighbour, and between roof neighbours whose
   heights differ by more than max(1.5 m, one step) (a tank beside a lower
   box), is bisected twice (to a quarter step). A building whose
   boundary needs more than 4 000 bisections keeps its grid only.
4. **Simple shapes, in the dashboard** (`lib/roofshapes.js`, pure, tested
   under node; changed from the Lua side on the Lead's decision, since this is
   display geometry and node tests are easier). Each 4-connected roof of at
   least 4 cells and 3 m² is fitted; with `heights`, two neighbour cells are
   one roof only when their heights differ by at most max(1.5 m, one step),
   so a pitched roof stays whole and a taller tank is a part of its own.
   Each roof is fitted with:
   - up to 3 rectangles, unioned: greedy largest rectangle of the part not yet
     covered, its sides moved onto the refined boundary points; orientation =
     the building's yaw (either sign convention), else the tightest bounding
     box's;
   - or a circle (algebraic fit on at least 6 boundary points, mean residual
     under 5 % of the radius or 0.2 m), for round tanks and silos; else two
     to five circles for tanks side by side (cells split by k-means, each
     boundary point given to the circle it lies closest to; centres at least
     0.8 × the sum of their radii apart; a circle at least 1.5 grid steps in
     radius may have a mean residual up to half a step, as small touching
     tanks on a 1 m grid scatter their points by about 0.3 m: Hay Silage
     Production, 2026-11-29); the first count whose circles reach the score
     is kept;
   - when rectangles and circles both reach the score, the circles win only
     when their mean distance to the boundary points is under 0.35 × the
     rectangles', and from 12 boundary points or more, or else (a small tank
     on a fine grid) with every residual under 5 % of the radius without the
     0.2 m floor (a small square's is about 9 %); circles closer to the
     boundary points on average also win when they score higher with no
     more parts, or as high with fewer (round silos whose stair-stepped
     union of three rects scored 0.93 and 0.98 against circles at 1:
     « Silo de ferme alpine. », 2026-11-29);
   - each refined boundary point belongs to the roof of its nearest roof
     cell, so two roofs a cell apart do not share their edges;
   - no ellipse until one is met in game.
   A fit is kept when its agreement score reaches 0.92; otherwise the roof is
   exported as its convex hull (`ring`). The score is the lower of two shares:
   grid cells away from the boundary that the shape classes right (roof
   inside, ground outside), and boundary points within 0.75 m of its outline.
   An IoU against the 2 m cells would punish even a perfect shape for the
   cells' staircase.
5. **Budget**: at most 300 rays and 4 ms per frame (a frame stops before
   the ray that would overrun it, at the last one's duration; a building's
   edge-task build and its file write open a frame of their own), from `update()`, one
   building after the other, once per session 20 s after load (or on demand
   with the console command `fmRoofProbe`).
6. **Size guard**: the grid step grows (2, 3, 4 m…) until the whole scan fits
   150 000 cells. A grid row is one character per cell and the edges a few
   bytes each, so a building file stays in the tens of kilobytes.
7. **Fallback**: a building with no roof keeps today's footprint. So does
   one whose roof is poor (a part scoring under 0.85), and a map building (preplaced) whose scan rejected more rays on other
   placeables than it found roof cells (`foreign`, carried by each shape)
   while its roof covers under half of its areas' union (the Chocolatier, a
   square ring drawn as a bar, 2026-11-29). A part at most 1 m across
   (narrowest width of the rect or hull, `ROOF_MIN_WIDTH`) is a line at the
   map's scale: a lip, a railing, a wall. It is dropped, and the rest drawn
   when it still covers 75 % (`ROOF_MIN_KEPT`) of the roof cells fitted
   (`roofArea`, carried by each shape); otherwise, or when nothing is left,
   the areas are drawn (a bunker silo's 1 m walls, a slurry tank's open rim).
   Changed on 2026-11-29: until then one thin part rejected the whole roof,
   and the width was twice the area over the perimeter, which calls a
   1.7 m square 0.84 m. Four live buildings changed: the tailor's workshop
   (a 0.8 m strip beside its 714 m² roof), the Alpine biogas plant (a 0.3 m
   lip), the concrete plant (0.2 m railing lines; the rest covers 82 %) and
   the charging station (a 1.7 m square, drawn whole). Outline corners are written to
   0.001 map px (0.1 px drew round tanks as staircases).
8. **Output**: `roofs/<uniqueId>.json` per building (id with every character
   outside `[A-Za-z0-9_-]` replaced by `_`), compact:
   `{uniqueId, name, xml, x, z, rot, step, x0, z0, nx, nz, roofH, foreignHits, rows: ["0110…"], heights: [h, …], edges: [x, z, …]}`
   (`heights`: one per roof cell, row by row, metres above the terrain).
   The dashboard turns it into `roofs` shapes: `{rect: [x1, z1, …, x4, z4]}`,
   `{circle: [cx, cz, r]}` or `{ring: [x1, z1, …]}`, each with its `score`,
   `foreign` and `roofArea` (m² of the roof cells fitted).
9. **Checked writing**: the v1 dump was cut at 5.4 MB while its status said
   "done". Every file is now written by `RoofProbe.writeChecked` (the return
   of `write`, then of `close`). `roofs/status.json` lists, per building, the
   file, the bytes written and any error; its state is `done` only when
   every file was written in full, else `error`.
10. **Pens** (fences) are not concerned: they keep their own segments.

## Acceptance criteria

- Lua unit tests (`tests/lua/test_roof_scan.lua`): the hit rule on the v1
  groups (own building, low hit, triggers, fill roots, tip surfaces, floors,
  map building inside and outside the areas, past a foreign object); point in
  quads; the size guard; a write error reported, never `done`; a full stub
  scan with a tree on the roof and map geometry outside an L of areas, edges
  within 0.5 m of the walls, the status carrying the bytes written.
- JS unit tests (`tests/js/roofshapes.test.js`): a rotated rectangle as one
  `rect` within 0.75 m; an L as two `rect`s; a plus sign as three; a disc of
  radius 6 m as one `circle` within 0.3 m; a five-point star as a `ring`; two
  separate roofs as two shapes; specks under 4 cells dropped.
- Offline check (scratchpad only, never shipped): on `cowBarnBigGea` the
  roofs cover indoor area 1 and the decoded body meshes' footprint.
- In game, with Géraud: the GEA barn shows its red roof and its grey annex
  and nothing else; a round silo shows a circle; the scan does not drop the
  frame rate visibly.
- Then (next step, after the in-game check): the Map view draws the roof
  shapes instead of the areas' union.

## Out of scope

- Roof shape or height on the map (only the outline is drawn).
- Decoding `.i3d.shapes` in the product, or shipping footprints derived from
  GIANTS' model files.
- Re-scanning a building edited in place during a session.
