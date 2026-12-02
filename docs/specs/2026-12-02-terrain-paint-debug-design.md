# Terrain paint debug commands

Date: 2026-12-02. Status: approved by the Lead (option B of the research note). Branch: `integration` only (debug module, not for upstream PRs).

## Summary

FarmMonitor gains two debug IPC commands to paint an AutoDrive test area with asphalt and remove its field ground, plus an `on_field` column in the AD trajectory recorder to check the result. `terrain.listLayers` writes the map's terrain layer names to `terrainLayers.json`. `terrain.paintRects` paints axis-aligned world rectangles, tile by tile, and clears the field layers under each tile the way the base game's landscaping paint does. Progress goes to `terrainPaint.json` and the log.

Source: research note `/home/geraud/code/AutoDrive_Course_Editor/docs/notes/2026-12-02-paint-field-asphalt-research.md` (called RN below), sections "Option B" and "What the landscaping paint does".

## Problem

AutoDrive tests on field 14 of savegame3 need the area to be "not field" for `AutoDrive.checkIsOnField`, which reads `FSDensityMapUtil.getFieldDataAtWorldPosition` (RN, "How AutoDrive decides"). Painting by hand covers 146 ha with a 16 m brush and leaves slivers. A scripted paint covers rectangles exactly.

## Decisions

1. **Module.** A new file `FS25_FarmMonitor/TerrainPaint.lua` (global table `FMTerrainPaint`), loaded after `FarmMonitor.lua` like `ADRecorder.lua`. The command handlers and the per-frame tick live there. `FarmMonitor:update` calls `terrainPaintTick(dt)` next to `recorderTick`.
2. **`terrain.listLayers`.** It loops `i = 0 .. getTerrainNumOfLayers(terrain) - 1` and reads `getTerrainLayerName(terrain, i)` and `getTerrainLayerNumOfSubLayers(terrain, i)` (RN, "Layer"; the count function name is [model]). It writes `terrainLayers.json` = `{at, layers: [{index, name, subLayers}]}` and prints one log line per layer. Every engine call is guarded.
3. **`terrain.paintRects` attributes.** `layer` (exact layer name), `rects` (`x0,z0,x1,z1;...`, world metres, corners in any order), `margin` (metres added on every side, default 1, range 0 to 50), `dryRun` (`1` or `true`: validate and report the tile count, paint nothing).
4. **Validation refuses** with an error in the status file and the log when: the process is not the server (`g_server == nil`), a paint job is already running, `rects` is empty or malformed or a rectangle has zero width or height, `margin` is not a number in range, the terrain node is missing, or `layer` is not an exact layer name. The layer error lists every valid name. More than 5000 tiles is refused as a typo guard.
5. **Tiling.** Each rectangle grows by `margin`, then splits into tiles of at most 64 m by 64 m, row by row; the last tile of a row or column is clipped. The tiles of one rectangle cover it exactly, without overlap. Two rectangles may overlap (field 14 does with its margin); painting twice is harmless.
6. **Painting per tile** (RN, "Option B", engine API read in FS25 `PlaceableLeveling.lua`, TerraFarm, WornPaths): `TerrainDeformation.new(terrain)`, `enablePaintingMode()`, `addArea(x0, 0, z0, w, 0, 0, 0, 0, h, layerIndex, false)` (start point and two side vectors), `apply(false, "onPaintApplied", job)`. At most 2 tiles start per frame and only one waits for its callback at a time, so the game never handles more than one 64 m tile at once. A tile without a callback after 15 s fails the job.
7. **Field clear per tile**, on `TerrainDeformation.STATE_SUCCESS` (0 when the constant is missing), with the corners as absolute points `(x0,z0)`, `(x1,z0)`, `(x0,z1)`, exactly the list of the base game's `Landscaping.onSculptingApplied` for PAINT (RN, "What the landscaping paint does"): `FSDensityMapUtil.removeFieldArea(..., false)`, `removeWeedArea`, `removeStoneArea`, `eraseTireTrack`, `DensityMapHeightUtil.clearArea`, `FSDensityMapUtil.clearDecoArea`, then `g_currentMission.aiSystem:setAreaDirty(minX, maxX, minZ, maxZ)`. Each call is guarded. A missing or failing call is noted once in `errors` and the job continues, so the status shows which clear did not run.
8. **A failed tile stops the job** (state `error`, tile number in `errors`). Re-sending the command repaints from the start, which is idempotent.
9. **Status file `terrainPaint.json`**: `state` (`dryRun`, `running`, `done`, `error`), `layer`, `layerIndex`, `margin`, `tileSize`, `rects` (with margin), `tilesTotal`, `tilesDone`, `errors`, `startedAt`, `updatedAt`, `finishedAt`. It is written at the start, every 8 tiles, at the end and on every refusal. The log gets a start line, a line every 50 tiles and an end line.
10. **Map unload or savegame change** stops a running job with the error `aborted: mapUnload`.
11. **Go server.** `/api/command` passes the new attributes `layer`, `rects`, `margin`, `dryRun` through to `commands.xml`. The running server only knows them after a rebuild; until then the command can be written to `commands.xml` directly.
12. **Recorder `on_field` column.** Column 37 of the recorder CSV, `0/1`, is `FSDensityMapUtil.getFieldDataAtWorldPosition(x, y, z)` (first return value) at the pose node, the same engine call as `AutoDrive.checkIsOnField` (RN, "How AutoDrive decides"). The schema becomes `fm-ad-recording/2`. See the recorder spec revision of the same date.

## Acceptance criteria (automated, `tests/run-all.sh`)

1. Tiling: a 100 × 130 m rectangle with margin 1 gives 2 × 3 = 6 tiles whose union is exactly the grown rectangle (area sum equals its area, no overlap, bounds match). Field 14's two rectangles with margin 1 give the tile count computed by hand.
2. Parsing: `rects` with spaces and reversed corners is normalised; a malformed list, a zero-size rectangle, a bad margin and a missing layer are refused with a status `error` and no painting.
3. Layer not found: the error names every valid layer.
4. Not the server: refused.
5. Dry run: status `dryRun` with the tile count; no `TerrainDeformation` is created.
6. A run paints every tile once with the right `addArea` vectors and layer, at most 2 tiles started per frame, and calls the six clears plus `setAreaDirty` once per tile with the tile's corners. The status ends `done` with `tilesDone = tilesTotal`.
7. A failing callback state stops the job with `error`; a missing clear function is noted in `errors` without stopping.
8. `terrain.listLayers` writes every layer name with its index.
9. The recorder writes `on_field` as the last column, `1` on field and `0` off field, empty when the function is missing, listed as unavailable in that case, and the header says `fm-ad-recording/2`.
10. `/api/command` writes `layer`, `rects`, `margin`, `dryRun` to `commands.xml`.

## Scope

In: the two commands, the status and layers files, the recorder column, the Go pass-through.

Out: any dashboard UI, polygons other than rectangles, undo, buying farmland 14 (done by hand in game), deploy.

## Open points [model, checked in game]

- `getTerrainNumOfLayers` is the expected name of the layer count function. If it is missing, the command writes an error saying so.
- The exact `addArea` argument list is taken from the note's reading of FS25 code, not re-read here.
- AutoDrive's own probe point for `checkIsOnField` may differ by a few metres from the recorder's pose node (AI steering node).

## Paint path (2026-12-02, revision)

Status: requested by the Lead. Goal: draw the AutoDrive test lanes on the ground, so a vehicle's deviation from its lane is visible in game.

### Decisions

1. **`terrain.paintPath` attributes.** `layer` (exact layer name), `points` (`x,z;x,z;...`, a polyline in world metres, at least two distinct points; consecutive repeats are dropped), `width` (metres, default 0.6, above 0 and at most 20), `noFieldClear` (default true; only `0`, `false` or `no` turns the field clear of decision 7 on), `dryRun`.
2. **Geometry.** Each segment becomes pieces of at most 16 m along it and `width` across it, centred on the segment. Each piece is one `addArea(sx, 0, sz, ux, 0, uz, vx, 0, vz, layerIndex, false)`: the start corner is the piece start shifted by half the width to the right, `u` runs along the segment, `v` is the segment direction turned left times the width. That keeps the winding `u × v > 0` of the axis-aligned tiles of decision 6. Pieces of one segment share their edges, so a straight segment has no gap.
3. **Joint caps.** Each inner point gets one extra axis-aligned square of side `width` centred on it. It contains the disc of radius `width / 2` around the joint, so it fills the wedge a turn opens between two pieces. The two end points get no cap.
4. **Same job machinery.** `terrain.paintPath` reuses the job, the tick, the callback timeout, the 5000-piece guard, the refusals and the status file of `terrain.paintRects`. One paint job runs at a time, whatever its command. The status file gains `id` (the command id), `cmd`, `width`, `fieldClear` and `points`; `tileSize` is 16 for a path, `tilesTotal` counts pieces and caps.
5. **Field clear with `noFieldClear=0`** uses the piece's parallelogram corners (start, start + u, start + v) and its bounding box for `setAreaDirty`. `terrain.paintRects` uses the same code, which gives the same corners as before for its tiles.
6. **Go server.** `/api/command` passes `points`, `width`, `noFieldClear`. `GET /api/terrain/paint` returns `terrainPaint.json` (404 when absent).
7. **`tools/ad_campaign/paint_lanes.py`.** It reads the lanes with `lanes.py` (each lane's waypoint path from the start marker to the end marker, now with coordinates in `path_xz`), defaults to `~/FS25/savegame3/AutoDrive_config.xml`, `http://localhost:8091`, layer `concrete01` and width 0.6. It waits until no job runs, then sends one `terrain.paintPath` per lane and polls `/api/terrain/paint` until the status carries that command's id in an ended state. A failed or timed-out job stops the script with exit code 1. `--lane` selects lanes, `--dry-run` prints the commands and sends nothing.

### Acceptance criteria (automated, `tests/run-all.sh`)

11. Points parsing drops repeats and refuses one point, malformed and non-number points.
12. A 40 m segment along +X with width 0.6 gives pieces of 16, 16 and 8 m, starting at `z = -0.3`, `u = (16, 0)`, `v = (0, 0.6)`. A diagonal segment gets a perpendicular width vector of the right length, the same winding, and is centred on the line.
13. A right-angle joint gets one `width × width` cap centred on it; the outer corner of the turn lies in the cap and in neither piece.
14. A run paints every piece and cap with the right `addArea` vectors and layer, touches no field layer by default, and clears the piece's corners with `noFieldClear=0`. A dry run counts pieces and paints nothing. A zero or bad width, an unknown layer and a running job are refused.
15. `/api/command` writes `points`, `width`, `noFieldClear`; `/api/terrain/paint` serves the status file.
16. `paint_lanes.py --dry-run` prints one command per lane with the whole path and sends nothing; a live run sends one command per lane and waits for each; a failed job exits 1; an unknown lane or an unreachable server exits 2.

### Out of scope

Removing a painted lane (repaint with the original layer by hand), skipping caps on straight-through joints, deploy.
