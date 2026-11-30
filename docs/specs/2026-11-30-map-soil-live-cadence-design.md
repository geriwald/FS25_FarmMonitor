# Map view: live soil layers from map dumps, and a 10 s PF cadence — design

Date: 2026-11-30. Status: approved by the Lead (problem raised by Géraud in game on 2026-11-30; approach redirected by the Lead the same day, after a research agent found that whole layers can be dumped). Builds on the live PF maps (`pfLive/`) and on `2026-11-30-map-crop-state-live-design.md`. Amends `2026-11-29-map-stepped-layers-design.md` (soil rasters from the savegame) and the soil part of `ai/map_soil_layers.md`.

## Problem

Géraud spreads slurry and the map's soil layers (« Engrais manquant », plough, lime, mulch, roller, weeds, stones) do not follow. The Precision Farming nitrogen layer lags too.

## What was measured (2026-11-30, game running)

- **The map does not show the mod's soil scan while the savegame is readable.** Since 2026-11-29 (`4ba4c09`), `fetchAndRenderSoilLayer` draws the soil layers from the server's raster of the savegame (`infoLayer_sprayLevel.grle`, `densityMap_weed.gdm`, …). It falls back to the mod's 128 × 128 grid (`layer_*.json`) only when the server has no raster. On Géraud's savegame the raster exists, so the map showed the state of the last game save (03:16 that morning). What he saw was the save cadence, not the scan.
- **The old grid scan is slow and coarse.** It reads two rows of the whole 128 × 128 grid (16 m cells) per frame, layer after layer, with no time budget. File times: `layer_weed.json` 08:14:10, `layer_stone.json` 08:14:24, so about 14 s per layer. `layer_spray.json` came at 08:19:11, 4 min 42 s after the server forwarded the spray layer (08:14:29). A 16 m cell is far too coarse for a spreader pass.
- **A per-cell scan was costed and dropped.** One `executeGet` on a 2 m cell costs 2.46 µs (`soilLiveDebug.json`, 2026-11-29). All seven layers on Géraud's 15.4 ha of owned farmland at 2 m would take about 1.2 s of CPU per pass, 5 s of wall time at 4 ms per frame. That works, but a whole-map dump, if cheap, is simpler and exact to the pixel.
- **What was learnt about dumps.** The engine saves maps with `saveBitVectorMapToFile(id, path)` (info layers, `.grle`) and `saveDensityMapToFile(id, path)` or the non-blocking pair `prepareSaveDensityMapToFile(id, path)` + `savePreparedDensityMapToFile(id, callbackName, target)` (terrain data planes, `.gdm`). FS22's `SavegameController` uses them for every map of the savegame, picking the bit-vector or density call from `fieldGroundSystem:getDensityMaps()` (`isBitVector`, `filename`). The 2026-11-29 diagnostic called `saveBitVectorMapToFile` on the weed and stone map ids: it returned without error, wrote no file, and the engine logged "Entity 'stone' for 'object' has invalid type". Weeds and stones are therefore density maps, not bit vectors. The PF maps, which are bit vectors, save in about 2 ms each.
- **PF live maps:** `pfLive/status.json` gives 2 ms per map, 6 ms in total, all three saved in the same frame, every 60 s (`PF_LIVE_DEFAULT_MS`). The dashboard polls `/api/pf` every 10 s and refetches the PF layers when `savedAt` changes.

The cost of each soil dump in game is unknown. This design is a probe: it dumps, times each call and writes the timings, so that the next game run gives the numbers.

## Decisions

1. **Source: whole-map dumps, under the savegame's file names, in `modSettings/FS25_FarmMonitor/soilDump/`.** Never in the savegame folder. The server already decodes both formats (`gdm.go`, `grle.go`).

   | Layer | Map id | File | Call |
   |---|---|---|---|
   | weed | `weedSystem:getDensityMapData()` | `densityMap_weed.gdm` | density |
   | stone | `stoneSystem:getDensityMapData()` | `densityMap_stones.gdm` | density |
   | spray | `fieldGroundSystem:getDensityMapData(FieldDensityMap.SPRAY_LEVEL)` | `infoLayer_sprayLevel.grle` | bit vector |
   | lime | `… LIME_LEVEL` | `infoLayer_limeLevel.grle` | bit vector |
   | plow | `… PLOW_LEVEL` | `infoLayer_plowLevel.grle` | bit vector |
   | mulch | `… STUBBLE_SHRED_LEVEL` | `infoLayer_stubbleShredLevel.grle` | bit vector |
   | roller | `… ROLLER_LEVEL` | `infoLayer_rollerLevel.grle` | bit vector |

   When `fieldGroundSystem:getDensityMaps()` lists the map id, its `filename` and `isBitVector` win over this table.
2. **Calls.** A bit-vector map is saved with `saveBitVectorMapToFile`. A density map is saved with `prepareSaveDensityMapToFile` then `savePreparedDensityMapToFile` in the same frame, with a callback on the mod; when the pair is missing or fails, with `saveDensityMapToFile`. Every call runs under `pcall`.
3. **Never during a game save.** The prepared state of a map belongs to the engine, and the game's own save prepares the same map ids. A dump does not start while the savegame controller says it is saving (`g_savegameController:getIsSaving()`, or the mission's `savegameController`), and the pair is called in one frame so that no game save can start between the two calls. While a prepared save of the mod is in flight, the next density dump waits for its callback, for 5 s at most.
4. **On demand and paced.** Only the maps of the soil layers some browser shows are dumped (the `soilScan.setLayers` union). A dump cycle starts every `soilDumpInterval`, 10 s by default, which the optional `exportIntervals.soilDump#seconds` of `config.xml` overrides (no Settings row, not in the default file, kept by the server when Settings rewrite the file). A cycle dumps at most one map per frame. A map whose call took more than 8 ms is backed off to one dump per 60 s and flagged, as the PF export does.
5. **Status: `soilDump/status.json`, written at the end of each cycle that dumped a map.** Fields: `savegameId`, `intervalMs`, and per map (keyed by layer): `file`, `method` (`bitVector`, `prepared`, `sync`), `ok`, `error`, `ms` (wall time of the frame's calls, `getTimeSec` around them), `prepareMs` and `saveMs` for the pair, `doneMs` (from the prepare to the callback, when it came), `bytes` and `readBack` (see below), `backedOff` and `intervalMs`.

   *Amended 2026-11-30 (in game, 0.4.16.50):* every dumped file was 0 bytes, while the PF maps, saved by the same `saveBitVectorMapToFile` and never opened by the mod, were whole. The only difference in code was the read-back, `io.open(path, "rb")` + `seek` in the frame of the save (and in the prepared save's callback). The dump no longer opens a dumped file in the frame of its save. It reads the file back `SOIL_DUMP_READBACK_MS` (2 s) later, in plain read mode, only once the session's probe (`soilDump/probe.json`) has shown that such a read leaves the file whole (`FarmMonitor.soilReadSafe`); otherwise `readBack` says why it was skipped. The status is rewritten with `bytes`.
6. **The old 128 grid scan stays as it is,** as the fallback the dashboard already draws when the server has no raster. Once the dump timings are known, a follow-up can stop it for the layers whose dump works.
7. **Server: dump, then savegame, then the dashboard's fallback.** The soil raster source reads `soilDump/<file>` when it decodes, `soilDump/status.json` names the current savegame and the dump is newer than the savegame's file (or the savegame has none). Otherwise it reads the savegame's file, as today. The classification (`soilStepOf`, `worstStep`, 2 m cells) and the clip to the owned farmlands' worked ground do not change. When neither file is usable the raster request fails and the dashboard draws the `layer_*.json` contours, as today.
8. **Server events.** The server watches `soilDump/status.json` and `pfLive/status.json` every second, as it watches `cropLive/status.json`, and sends `data: soilDump` and `data: pfLive` on `/api/events` when they change.
9. **Dashboard.** On `soilDump` it refetches every soil layer it shows, at once and before the map view's 30 s reload throttle. On `pfLive` it runs its PF refresh (`refreshPF`), which refetches the PF layers when the data changed. The existing polls (30 s soil, 10 s PF) stay as fallbacks.
10. **PF live maps every 10 s, one map per frame.** `PF_LIVE_DEFAULT_MS` becomes 10 000. The three maps are saved on three consecutive frames, so a frame carries about 2 ms instead of 6 ms. `pfLive/status.json` is written once per export, after the third map, with the same fields as today. The back-off stays: over `PF_LIVE_BUDGET_MS` (20 ms) in total, the interval doubles, up to `PF_LIVE_MAX_MS` (600 s).

## Dump probe (amendment, 2026-11-30)

Once per savegame session, 15 s after the session starts and never during a game save, the mod runs a probe before any soil dump (the dump waits for it). One engine call per frame, into `soilDump/` unless stated:

| File | Map | Call | Opened by the mod |
|---|---|---|---|
| `probe_known_untouched.grle` | PF `soilMap.bitVectorMap` (known good; the spray map without PF) | bit vector | never |
| `probe_known_rb.grle` | same | bit vector | at once with the old read-back (`"rb"` + `seek`), then in plain read 5 s later if plain reads are safe |
| `probe_known_r.grle` | same | bit vector | plain read at once, 1 s and 5 s later |
| `probe_spray_data.grle` | `getDensityMapData(SPRAY_LEVEL)` | bit vector | never |
| `pfLive/probe_spray_data.grle` | same | bit vector | never |
| `probe_spray_list.grle` | the `getDensityMaps()` entry whose file is `sprayLevel` | bit vector | never |
| `probe_weed_sync.gdm` | `weedSystem:getDensityMapData()` | `saveDensityMapToFile` | never |
| `probe_weed_prepared.gdm` | same | prepared pair, callback timed | never |

`soilDump/probe.json` holds the handles (`info.ids`, `info.spraySameHandle`, `info.densityMaps`, `info.weedEngineFile`), each step's `ok`, `ret`, `ms`, the read-backs (`steps.known_rb.rb0`, `steps.known_r.r0`, `r1`, `r5`, `rbThenR`) and the verdict: `readSafe` (a plain read keeps a file whole) and `rbTruncates`. `readSafe` sets `FarmMonitor.soilReadSafe`, which gates the dump's own read-back. The sizes of the never-opened files on disk are the engine's alone and settle the other causes.

## Expected delay

- Soil: the next cycle starts within 10 s, it takes one frame per shown layer, the server sees `status.json` within 1 s and the raster fetch is under a second (the server decodes a 4096² map). That is about 6 s on average and 12 s at worst, if the dumps are as cheap as the PF saves. To be measured in game.
- PF nitrogen: the next export starts within 10 s and spans three frames, then the same 1 s. About 6 s on average and 12 s at worst.

## Acceptance criteria

- Lua, with a stubbed engine: no dump while no soil layer is shown; the maps of the shown layers only, one per frame; the bit-vector call for info layers, the prepared pair for weeds and stones, the synchronous call when the pair is missing or fails; every call under `pcall`, an error recorded and the other maps still dumped; nothing while the game saves; the next density dump waits for the callback (5 s at most); per-map `ms`, `method`, `ok`, `error` in `status.json`, written once per cycle into `soilDump/`; a map over 8 ms backed off to 60 s and flagged; a cycle every 10 s, `exportIntervals.soilDump#seconds` overrides it and a fresh default config does not carry it; no path outside the mod's settings folder.
- Lua, PF: the default interval is 10 s; the three maps on three consecutive frames; one status per export; the back-off still doubles the interval over 20 ms in total.
- Go, with synthetic files: the soil source uses a dump of the current savegame newer than the savegame's file, falls back to the savegame's file when the dump is older, of another savegame or broken, and works from the dump alone; `/api/events` sends `data: soilDump` and `data: pfLive` when their status files change; a Settings save keeps an optional `soilDump` interval.
- JS: `soilDump` refetches the shown soil layers and `pfLive` runs the PF refresh, both handled before the update throttle.
- Local, without the game: a server on port 8096 over a copy of the data folder, with a synthetic dump that fertilises part of an owned field, shows the change on the map after a `status.json` write.

## In-game checks (next run)

1. Open the Map view, show « Engrais manquant », wait 20 s, then read `soilDump/status.json`: `spray.ok`, `spray.ms`, `spray.method`.
2. Show the weeds and the stones: `weed.method` (`prepared` or `sync`), `weed.ms`, `weed.doneMs`, `stone.ms`, `backedOff`.
3. Check the files in `soilDump/` and their sizes, and the game log for "invalid type" or save errors.
4. Save the game once with a soil layer shown and check that the savegame's `densityMap_weed.gdm` and `densityMap_stones.gdm` are rewritten at the save time (the dump must not steal the game's prepared save).
5. Spread fertiliser and time the map's change; show a PF layer and read `pfLive/status.json` (`intervalMs` 10 000, `totalMs`).

## Scope

The mod's soil dump probe, its cadence and status; the PF cadence and its frame spreading; the server's soil source switch and the two events; the dashboard's refetch.

## Out of scope

- A dump of the crop map (`densityMap_fruits.gdm`, about 12 MB): the crop live scan covers it.
- Stopping the 128 grid scan, and removing the contour fallback or the `soilMap` Settings rows: a follow-up once the dump timings are known.
- Other farms' fields (the server clips to the own farmlands).
- A PF cadence below 10 s.
