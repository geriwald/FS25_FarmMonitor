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
