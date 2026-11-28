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

Not confirmed, to be checked in game first (step 1 of the plan):
- whether every building has a roof collider (a building without one would
  give no hit and keep its current footprint);
- which collision flags roofs carry across base-game and mod buildings.

## Decisions

1. **Where to look**: the bounding box of all the placeable's areas (indoor,
   clear, level, test, tip-occlusion), plus 2 m. The areas are kept for that
   only; they no longer draw the outline.
2. **Coarse pass**: one vertical ray per cell of a 2 m grid, cast down from
   50 m above the terrain, keeping the first hit whose node belongs to the
   placeable (a descendant of its root node). Trees, vehicles and other
   placeables are thus ignored. A cell is "roof" when that hit is at least
   2.0 m above the terrain height at that point.
3. **Edge refinement**: along every grid edge between a roof cell and a
   non-roof cell, bisect three times (2 m → 0.25 m) to place the edge
   crossing. The outline is traced through these crossings (marching
   squares), then simplified (Douglas-Peucker, 0.3 m), so straight walls stay
   straight without a 0.25 m grid everywhere.
4. **Simple shapes**: the traced roof is then fitted with simple shapes,
   kept only when they cover it well:
   - rectangles aligned with the building (its yaw is known from the
     placeable, so only position and size are fitted), at most 3 per
     building, unioned (an L-shaped barn, a barn and its annex);
   - circles, for round tanks and silos (at least 12 edge points);
   - no ellipse until one is met in game.
   The fit is kept when its intersection over union with the traced roof is
   at least 0.92; otherwise the traced outline is exported as is.
5. **Budget**: at most 300 rays per frame, run from `update()`, one building
   after the other, results cached by uniqueId for the session. The barn
   needs about 1 300 coarse rays plus about 400 for the edges: under 10
   frames.
6. **Fallback**: a building with no roof hit keeps today's footprint, with
   `source` unchanged. A building with roofs gets `source: "roof"`.
7. **Export**: in `buildings.json`, each building gains `roofs`: a list of
   shapes, each `{"rect": [x1, z1, …, x4, z4]}`, `{"circle": [cx, cz, r]}` or
   `{"ring": [x1, z1, …]}` (traced outline, when no fit passes), in metres
   rounded to 0.1. `areas` and
   `yards` stay as they are. The dashboard draws `roofs` when present, else
   the current union of areas.
8. **Pens** (fences) are not concerned: they keep their own segments.

## Acceptance criteria

- Lua unit tests, with a stub raycast over a known shape: a rotated
  rectangle comes out as one `rect` within 0.25 m; an L-shape as two
  `rect`s; a disc of radius 6 m as one `circle` with r within 0.2 m; a shape
  no fit covers at 0.92 as one `ring`; hits on a foreign node are ignored; a
  building without hits keeps its areas and its source.
- Lua unit test: the per-frame budget is never exceeded and the scan resumes
  where it stopped.
- JS unit test: the dashboard draws rings and circles from `roofs`, and the
  areas' union when `roofs` is missing.
- Offline check (scratchpad only, never shipped): on `cowBarnBigGea` the roof
  outline overlaps the decoded body meshes' footprint with an IoU of at
  least 0.9.
- In game, with Géraud: the GEA barn shows its red roof and its grey annex
  and nothing else; a round silo shows a circle; the scan does not drop the
  frame rate visibly.

## Out of scope

- Roof shape or height on the map (only the outline is drawn).
- Decoding `.i3d.shapes` in the product, or shipping footprints derived from
  GIANTS' model files.
- Re-scanning a building edited in place during a session.
