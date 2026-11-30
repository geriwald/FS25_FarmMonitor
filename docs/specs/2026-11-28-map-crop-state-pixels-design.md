# Map view: crop state per pixel — design

Date: 2026-11-28. Status: decided by the session on the Lead's request (Géraud asked for the game map's look), pending Géraud's review.

## Problem

The "Crop state" layer fills each field with one colour, the state of its centre. The game's own map colours the crop state per pixel: field 55, for instance, is orange (ready) with purple strips (another state) along its edges and around obstacles. Géraud wants the same picture.

## Decisions

1. **Source: the crop density map, read at the player's.** The game keeps the fruit type and growth state of every terrain pixel in a density map (`densityMap_fruits.gdm` in the savegame). Nothing derived from it is committed (licence rule: no full-resolution spatial image of the map or the savegame in the repository).
   - **Live, if the engine allows it**, on the model of Docs' live PF export: on demand only (a `cropLive` token in the `soilScan.setLayers` union, apart from `pfLive`), written to `cropLive/` with a `status.json` (found, ok, ms, error, totalMs, intervalMs, backedOff). The handle (`g_currentMission.fruitTypeDensityMapId`, `terrainDetailId`, the foliage system or `g_fruitTypeManager`) and whether `saveBitVectorMapToFile` accepts a terrain density map are unknown: a one-off diagnostic, `cropLiveDebug.json`, lists the candidates and times one save before any loop is enabled. The map may be 4096 px wide (16 Mpx), so the first export is single and timed; the loop starts only if it costs under the 20 ms budget.
   - **Fallback: the savegame's `densityMap_fruits.gdm`**, decoded with Docs' GDM decoder. The live file is preferred only when newer than the savegame's and decodable at the right width (Docs' rule for PF).
2. **Channels.** The bits for fruit type and growth state are read from the map's XML (`densityMapHeightTypes` / fruit type channels), not guessed; the diagnostic records them.
3. **Classification per pixel** with the game's own methods per fruit type (`getIsGrowing`, `getIsHarvestReady`, `getIsPreparable`, `getIsWithered`, `getIsCut`; `ai/api_growth_stages.md`). The mod exports, once per session, a table fruit type index → growth state → class, so the server classifies without game code. Colours: the game's, if the mod can read them, otherwise the current legend (growing, harvest ready, preparation, withered, empty or cut).
4. **Rendering: a raster, not vectors.** The server serves `/api/map/crop-state.png` at the density map's native resolution, transparent outside the fields (clipped to the player's fields, or to all fields, as the layer says). The layer draws it as an `<image>` over the terrain area with `image-rendering: pixelated`, so the pixels stay sharp when zoomed.
5. **The per-field fill stays the fallback** when no crop density map can be read (no savegame file yet, an unknown format).

## Test oracles

- Go, synthetic: a small GDM built by the test with two fruit types and known states decodes and classifies to the expected class per pixel; the PNG has the legend colour on field pixels and is transparent elsewhere; clipping keeps only the player's fields.
- Lua: the diagnostic lists the handles and times one save in a stubbed engine; the class table maps each growth state of a stubbed fruit type through the game's methods.
- Local, not committed: Géraud's savegame decodes at the expected width, and field 55 shows both the ready state and a second state along its edge.

## Out of scope

Crop identity per pixel (Docs' Crops layer marks the crop per field), history of crop states, and other farms' fields unless the layer is set to all fields.

## Decisions taken during implementation

- **2026-11-29, the source.** The live save of a fruit's data plane is refused (it is a terrain data plane, not a bit vector map), and the mod cannot read files back. The base is the savegame's `densityMap_fruits.gdm` (4096 px, 12 channels on the Alps map), updated at each game save. Layout, checked on fields 51-53 against `fields.json`: the fruit's `terrainDataPlaneIndex` in bits 0-4, the growth state in bits 7-10.
- **2026-11-29, the tables.** The mod writes `cropStates.json` once per session: per fruit its plane index, growth state count and the class of each state through the game's methods. Until a game has run that version, the server reads the same tables from `cropLiveDebug.json`. Since 2026-11-30 the diagnostic is removed and the server reads `cropStates.json` only.
- **2026-11-29, the clip.** Pixels are kept on the player's own farmlands AND on field ground (`densityMap_ground.gdm` type not 0): meadows and verges of a farmland also carry a crop (MEADOW, about 7 Mpx on the Alps map).
- **2026-11-29, one raster pipeline.** `renderClassRaster` and `/api/map/raster/{name}?palette=…` serve every per-pixel layer (crop state, Docs' soil layers); the dashboard's legend colours are the only palette, opaque, and the layer's opacity is its group's (spec `2026-11-29-map-stepped-layers-design.md`). The crop palette: four growing shades by progress, then ready, preparation, withered, empty or cut. First PNG 0.58 s on the Alps savegame, then 8 ms from the cache.
- **Live.** The per-cell cost (`cropLiveDebug.json`, `read.cellUs`) is measured on the next real run of the zip that carries it; the live option is decided from it.
