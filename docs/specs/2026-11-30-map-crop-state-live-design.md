# Map view: live crop state — design

Date: 2026-11-30. Status: approved by the Lead (feature asked by Géraud); builds on `2026-11-28-map-crop-state-pixels-design.md`.

## Problem

The map's « État des cultures » layer is drawn from the savegame's `densityMap_fruits.gdm`, so it only changes when the game saves. Géraud sows a field and wants to see it on the map within about a minute, without saving.

## What the game gives (read before this design)

- The mod cannot read files back and cannot save a fruit's data plane (2026-11-29, see the pixels spec). The live path is therefore a scan through the engine, like the soil layers.
- `FSDensityMapUtil.getFruitTypeIndexAtWorldPos(x, z)` returns the fruit type index and the growth state of the crop map pixel under a point. The mod already calls it for the player-made fields. In FS22 it runs one `executeGet` per fruit type until one holds the pixel; its FS25 cost is not measured yet.
- `cropLiveDebug.json` of 2026-11-30 measured one `executeGet` on a 2 m cell of a fruit plane at 2 µs. `soilLiveDebug.json` measured 1.6 µs per `executeGet` and 10.4 ha of owned fields.
- The crop map is 4096 px for a 2048 m terrain (0.5 m pixels).

## Decisions

1. **Source: a budgeted point scan of the owned farmlands, in the mod.** Each cell is read at its centre with `FSDensityMapUtil.getFruitTypeIndexAtWorldPos`, which is the game's own lookup and therefore gives the same fruit as the game. The cell's value is packed in the savegame's layout, `plane | state << 7`, with the fruit's `terrainDataPlaneIndex` as the plane. A cell without a crop is 0. The server classes the cells with the same tables (`cropStates.json`) and the same code as the savegame raster.
2. **Resolution: 1 m cells (2048 per side on a 2048 m map).** This is half the savegame's linear resolution and costs a quarter of a 0.5 m scan. At the map's zooms a field and its edge strips look the same as with the savegame raster. A 0.5 m scan of the same area would take four times as long, which makes it exceed the 60 s cadence on a larger farm. The soil layers' 128×128 grid (16 m cells) is far too coarse for a crop picture.
3. **What is scanned: the owned farmlands only.** The mod takes the 8 m grid of owned farmland cells it already caches for the player-made fields (`ownedFarmlandCells`), grows it by one 8 m block on each side so that edges are covered, and reads each 1 m cell inside those blocks whose farmland (`getFarmlandIdAtWorldPosition`) is owned. Other cells are skipped without a fruit lookup. The server still clips to the own farmlands and to field ground, as today.
4. **Budget: 4 ms per frame**, as the roof scan and the soil scan. A frame stops before a cell when the time already spent plus the last cell's cost would pass the budget. The 8 m grid is built once and cached until the owned farmlands change, as today.
5. **Cadence: the « Champs » export interval** (`exportIntervals.fields`, 60 s by default, set in Settings › Mod configuration). A scan starts at most once per interval. When a full scan takes longer than the interval, the next scan starts as soon as the current one finishes. No new setting is added. The « Champs » row's description names the crop state colours on the map in all 14 languages.
6. **On demand only.** The scan runs only while a dashboard shows the crop state layer in the Map view. The dashboard claims a `cropLive` token in the soil presence union (`/api/soil/presence`, heartbeat 15 s, TTL 45 s), next to `pfLive`. The server forwards it in `soilScan.setLayers`. Without the token the mod does nothing, and a running scan stops. The first scan starts at once when the token appears.
7. **Output: `cropLive/crop.json`, written once per full scan.** Its fields are `savegameId`, `terrainSize`, `cell` (metres), `size` (cells per side), the scanned box `x0`, `z0`, `w`, `h` in cells, and `rows`, one string per box row. A row is run-length coded as comma-separated tokens: `v` or `v*n` for a packed value, `-` or `-*n` for cells not scanned. Cell (0, 0) is the world corner (−terrainSize/2, −terrainSize/2), as the savegame map's top-left pixel. `cropLive/status.json` gives `cells`, `frames`, `cpuMs`, `wallMs`, `usPerCell`, `maxFrameMs`, `budgetMs`, `intervalMs` and `savegameId` after each scan, so the real cost can be read after a game run.
8. **Switch: newest wins, per request.** The server uses the live file when it decodes, its `savegameId` is the current one, and it is newer than the savegame's `densityMap_fruits.gdm`. Otherwise it uses the savegame map, as today. An older mod writes no live file, so it keeps the savegame map. A game save after the last scan makes the savegame newer, and the next scan takes over again. This is the rule the live PF maps already follow.
9. **Dashboard: no new control.** The layer already asks for the raster again when it renders; the refetch interval drops from 30 s to 15 s so that a finished scan shows within 15 s. The raster's size comes from the server's `X-Raster-Rect` header, so a 2048 px live raster and a 4096 px savegame raster place the same way.

## Expected cost

Owned farmlands of about 15 ha plus the one-block border give about 200 000 cells at 1 m, of which those outside the own farmlands cost only a farmland lookup. If the game's lookup costs 10 to 40 µs per cell, as one `executeGet` per fruit type up to the hit suggests, a full scan uses 2 to 8 s of CPU. At 4 ms per frame that is 500 to 2000 frames, so 8 to 33 s at 60 frames per second, within the 60 s interval. The first game run's `status.json` gives the real figure.

## Acceptance criteria

- Lua, with a stubbed engine: the scan reads only cells of owned farmlands inside the grown 8 m blocks; it packs plane and state as `plane | state << 7` and writes 0 without a crop; it run-length codes the rows; it stops a frame at the 4 ms budget and resumes at the next cell; it writes `crop.json` and `status.json` once per full scan; it does nothing without the `cropLive` token and stops when the token goes; it starts the next scan after the « Champs » interval, or at once when the scan took longer.
- Go, with synthetic files: `crop.json` decodes into the expected grid; the source prefers the live grid only when it is newer than the savegame map and of the current savegame; it falls back to the savegame map otherwise or when the live file is broken; farmland and ground clips work when the live grid is smaller than the farmland or ground map; `cropLive` passes the presence filter.
- JS: `presenceLayers` claims `cropLive` in the Map view while the crop state layer is shown, and not elsewhere.
- Local, without the game: a server on port 8094 over a copy of the data folder, with a synthetic `crop.json` that sows one owned field, shows the change on the map. Screenshots go to `spikes/croplive-1130/`.

## Scope

The Lua scan and its files, the server's source switch, the presence token, the dashboard's refetch interval, and the « Champs » description in 14 languages.

## Out of scope

Other farms' fields; a live crop identity layer (the Crops layer keeps its per-field markers); a "live" badge in the legend; a separate setting for the crop scan; any change to the soil layers' scan.
