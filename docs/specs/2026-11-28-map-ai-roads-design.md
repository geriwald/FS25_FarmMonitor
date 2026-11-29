# Map view: AI worker roads — design

Date: 2026-11-28. Status: decided by the session, pending Géraud's review. Source: `fs25-ai-network` (Python tools `read_splines.py`, `world_splines.py`, `build_svg.py`), which Géraud asked to integrate into FarmMonitor.

## Problem

AI workers and AutoDrive-less helpers drive along the map's AI splines. Where the network is broken into separate parts, a worker sent from one part cannot reach a field in another. The Python tool draws the network over the overview image, one colour per connected part. FarmMonitor's Map view should offer the same as a layer, and keep the road graph for later route distances (Contracts v3).

## What the Python tool does (read on 2026-11-28)

- `read_splines.py` decrypts the map's `.i3d.shapes` file with the cipher of Donkie/I3DShapesTool and a 16-word key table per seed (`i3d_key.json`), and extracts every spline's control points.
- `world_splines.py` walks `map.i3d` and places each spline in world space with the GIANTS transform order (T · Rz · Ry · Rx · S).
- `build_svg.py` keeps the splines whose path contains `/splines/ai/`, links two splines when an endpoint of one lies within 4 m of any point of the other (points densified every 2 m), and colours each connected part.
- On the Alps map: 635 splines in the scene, of which 192 are AI splines (3,350 control points) in **33 connected parts** (sizes 56, 40, 22, 12, 12, 12, 4, 2, 2, 2…). 399 are traffic splines, which NPC cars use and workers do not.

## Decisions

1. **The mod extracts the roads at runtime; the server does not decrypt game files.** The map is already loaded in the game, so the mod can find the AI spline group in the scene and sample each spline with the engine (`getSplineLength`, `getSplinePosition`). This avoids shipping a decryption key table in a public, MIT-licensed repository that may go upstream; it works the same for base maps, zipped mod maps and folder maps, with no `-game` flag; and it reads exactly the curves the AI uses. The Python tool stays the reference that defines the expected result.
2. **The splines come from the AI system itself.** The diagnostic `aiRoadsDebug.json` (2026-11-28, Alps map) showed that `g_currentMission.aiSystem.roadSplines` lists every spline the engine's vehicle navigation uses: 603 on the Alps map. It also holds the traffic splines, because `AISystem:onTerrainLoad` registers `trafficSystem.rootNodeId` as a road too (398 of them, under `gameplay/splines/trafficSystem`). The export writes all of them, each with a `kind`: `traffic` for a spline under `trafficSystem.rootNodeId`, `placeable` for one a placeable adds, `map` otherwise. The `map` kind holds the 192 map AI splines under `gameplay/splines/ai/*` (mainFarm 56, fieldNord 40, fieldSud 34, sellingPoints 26, berghof 20, fieldEast 12, missiones 4), the same 192 as the Python tool, plus 13 short splines that placeables add through `PlaceableAI` (selling stations, silos, a weighing station), which the workers also drive on. No spline carries the `isAISpline` user attribute, so it cannot tell them apart.
3. **Export format.** `aiRoads.json`, written once per session (the network does not change while playing): `{ "savegameId", "mapId", "splines": [ { "id", "name", "kind", "path", "length", "points": "x,z x,z …" } ] }`, each spline sampled every 2 m along its length (about 37,000 points on the Alps map), world coordinates rounded to 0.1 m. The points are one string per spline because the mod's JSON encoder writes one array element per line, which would make the file several megabytes.
4. **The server builds the graph and the parts.** Go reads `aiRoads.json` and, from the `map` and `placeable` splines only, computes, per request and without state: the parts with the Python rule (endpoint within 4 m of any point of another spline); a graph with one node per spline endpoint, merged when endpoints are within 4 m, and junction nodes where an endpoint meets another spline mid-way, which splits that spline into two edges; edge lengths along the polyline. Points are simplified for drawing with Douglas–Peucker at 1 m.
5. **Endpoint.** `GET /api/map/ai-roads` returns `{ "savegameId", "parts": [ { "id", "splines", "lengthM" } ], "splines": [ { "id", "name", "part", "points" } ], "graph": { "nodes": [ { "id", "x", "z" } ], "edges": [ { "from", "to", "spline", "lengthM" } ] } }`. Parts are numbered by size, largest first, as in the Python legend. A 404 means the mod has not exported the roads yet.
6. **Rendering.** An "AI worker roads" layer in the Map view (rank 60, group `transport`), off by default, draws the `map` and `placeable` splines, drawn as SVG polylines in the existing map coordinate system, one colour per part with the Python palette (golden-ratio hue steps, part 1 first). The legend lists the parts with their spline count, and hovering a road shows its spline name and part. A "Traffic" sub-layer, off by default, draws the `traffic` splines in one neutral colour; they take no part in the parts or the graph.
7. **The graph is served but not used yet.** Contracts v3 (road distances) will compute shortest paths on `graph`; that work is out of scope here.

## Test oracles

- Go, on a fixture of the 192 Alps map AI splines (placeable splines left out) taken from the Python tool's output (`world.json`, x and z only): 192 splines, 33 parts with sizes 56, 40, 22, 12, 12, 12, 4, 2, 2, 2 and the smaller ones, the same as `build_svg.components`.
- Go, synthetic: two splines meeting end to end form one part and one shared node; a spline ending on the middle of another splits it into two edges at a junction node; a gap of 5 m keeps two parts; Douglas–Peucker removes collinear points and keeps corners.
- Lua: the export samples a mock spline every 2 m and rounds to 0.1 m, and writes once per session.
- Lua: splines under the traffic root are labelled `traffic`, a placeable's spline `placeable`, the others `map`.
- In game, on the Alps map: `aiRoads.json` holds 192 `map`, 13 `placeable` and 398 `traffic` splines, and `/api/map/ai-roads`, counting the map splines only, gives 33 parts with the same sizes as the Python tool.

## Acceptance criteria

- `tests/run-all.sh` passes, with every oracle above as a test.
- The layer draws the Alps network with 33 colours, and toggling it does not disturb the other layers.
- No decryption code or key table enters the repository.

## Out of scope

Route distances and shortest paths (Contracts v3), routing on traffic splines, pedestrian splines, AutoDrive and Courseplay networks, editing the network, and the Python tool's place labels.

## Open questions

1. Answered on 2026-11-28 by the diagnostic: yes, through `aiSystem.roadSplines` (decision 2).
2. Should the 4 m link tolerance follow the engine's own rule for AI spline connections, if the runtime exposes one?

## Amendment, 2026-11-29: one colour for every road

Decided by the Lead: a colour per part meant nothing to the player. Decision 6 changes. Every worker road is drawn in one discreet colour, AutoDrive's own course colour on the game map (linear 0.3, 0.5, 0.56 in `AutoDrive.drawRouteOnMap`, FS25_AutoDrive `scripts/AutoDrive.lua`, shown as sRGB `#95bcc5`). The legend shows one line swatch. Hovering a road still shows its spline name and part. The server keeps computing the parts, which the graph needs. The acceptance line "33 colours" no longer applies.
