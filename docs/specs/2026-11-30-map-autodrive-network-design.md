# Map view: AutoDrive road network — design

Date: 2026-11-30. Status: approved by Géraud and the Lead (step 1 of the AutoDrive integration). Background: `docs/notes/2026-11-30-autodrive-network-ideas.md`.

## Problem

Players who use AutoDrive drive their helpers on the AutoDrive network, not on the map's AI splines. The Map view shows only the AI worker roads (« Routes des ouvriers », spec `2026-11-28-map-ai-roads-design.md`), which is the wrong network for them. The AutoDrive network should replace it on the map when the savegame has one.

## Facts (read on 2026-11-30)

- The network lives in `<savegame>/AutoDrive_config.xml` (`AutoDrive.getXMLFile_new`, FS25_AutoDrive `scripts/XML.lua`). AutoDrive writes it when the game saves or when its editor saves. The mod's Lua cannot reach `ADGraphManager` (sandbox, `ai/api_autodrive.md`), so the Go server reads the file.
- `<waypoints>` holds `<id>`, `<x>`, `<y>`, `<z>` as comma lists, and `<out>`, `<incoming>` as `;` lists with one entry per waypoint, each a comma list of waypoint ids. `-1` or an empty entry means none (`XML.lua`, `AutoDrive.readFromXML`, lines 175–245). `<flags>` is a comma list, one integer per waypoint (`XML.lua` line 211).
- Flags are bits (`scripts/AutoDrive.lua` lines 76–80): `FLAG_SUBPRIO = 1`, `FLAG_TRAFFIC_SYSTEM = 2`, `FLAG_TRAFFIC_SYSTEM_CONNECTION = 4`, `FLAG_FIELD_POINT = 8`. A waypoint is secondary (« subprio ») when `flags & 1` is set (`ADGraphManager:getIsPointSubPrio`, `scripts/Manager/GraphManager.lua` line 1456).
- AutoDrive's own map drawing classes a connection `A→B` by its target: subprio colour when `B` is subprio (`AutoDrive.createNetworkOnMapCache`, `scripts/AutoDrive.lua` lines 406–433).
- AutoDrive drives along `out`. `isDualRoad` compares the `incoming` lists, which the saved file does not always keep consistent with `out` (on savegame2: 15 entries only in `incoming`, 1 only in `out`).
- `<mapmarker>` holds `<mmN>` entries with `<id>` (a waypoint id), `<name>` and `<group>`.
- Savegame2 on the Alps map: 13,589 waypoints, 15,107 directed connections, of which 2,756 belong to two-way pairs; 4 subprio waypoints; 3 markers; connections 4 m long in the median, 13 m at most.

## Decisions

1. **Source.** The server reads `AutoDrive_config.xml` from the current savegame folder (`pfStore.savegameDir()`, from `mapMeta.json`). It accepts that the map only changes when the game or the AutoDrive editor saves. No Lua change.
2. **Parser.** Waypoints are keyed by their `id`. Connections come from `out`: `-1`, empty entries, unknown targets and self-loops are dropped. A connection and its reverse form one pair, drawn once. No logical merge of lanes: every connection of the file is drawn.
3. **Class.** A pair is secondary when one of its directed connections enters a subprio waypoint (AutoDrive's rule, applied to each direction), else main.
4. **Endpoint.** `GET /api/autodrive/network` returns `{ "mapName", "nodes": [x0, z0, x1, z1, …], "main": [a0, b0, a1, b1, …], "secondary": […], "markers": [ { "name", "group", "node" } ], "stats": { "waypoints", "connections", "twoWay", "oneWay" } }`. Coordinates are rounded to 0.1 m; `main` and `secondary` are flat lists of node index pairs. A 404 means no network: no savegame folder known, no file, or no waypoint. The response is cached in memory and rebuilt only when the file's size or modification time changes.
5. **Layer.** The existing `ai-roads` layer keeps its id, its toggle and its saved state. When the AutoDrive network exists it draws that network and its panel label reads « Routes AutoDrive »; otherwise it draws the AI worker roads as before (fallback) with its old label. The « Trafic » sub-layer stays as it is.
6. **Graphical merge only.** Each class is one `<path>` whose `d` holds every segment as `M…L…`, fully opaque, inside its own `<g>` carrying the opacity. Overlapping or nearby strokes, such as the two lanes of one road, fuse into one band of uniform translucency instead of looking brighter where they overlap. The secondary group draws above the main one, so the thin secondary roads stay readable where they cross a main road. Line caps and joins are round.
7. **Style.** Thick strokes with a width in metres that scales with the zoom: 4 m for a main lane, 2 m (half) for a secondary one, with a floor of 2 and 1 screen pixels so roads stay visible when zoomed out. Group opacity 0.7. The paths take no pointer events, so clicks reach the fields beneath.
8. **Colours.** No colour for direction. Two colours only, echoing AutoDrive's own scheme (dual connections blue, subprio orange): main `#8fb8ff` (light blue), secondary `#ffb366` (light orange). Blue is absent from the crop palette, orange appears only in one crop icon; both read on the overview's greens and browns and differ from the ownership outlines (off-white, amber, grey).
9. **Legend.** Two lines, « Route principale » and « Route secondaire », each a short thick line with the same group-opacity look and a stroke that follows the lane width (main twice as thick as secondary). Labels state meaning, not appearance. The fallback keeps its single AI road line.
10. **Markers.** Not drawn in this step: there is no destination pin in the icons system and a new icon style is out of the question. The endpoint already serves them for step 2.
11. **Performance.** Two paths instead of thousands of elements; the path is rebuilt only when the network or the terrain size changes, never on pan or zoom.

## Acceptance criteria

- `tests/run-all.sh` passes, with Go tests on a synthetic small `AutoDrive_config.xml` (no map data committed) covering: flags and the subprio class, two-way pair detection drawn once, `-1` and empty entries, unknown targets, markers, the 404 when the file is absent, and the cache (no rebuild while the file is unchanged, a rebuild when it changes).
- JS tests cover the path builder, the stroke width in map units, the label switch and the legend lines.
- On savegame2, the Map view draws the AutoDrive network in place of the worker roads, the two lanes of a road read as one band with no brighter overlap, and the legend shows the two lines.
- With no `AutoDrive_config.xml`, the layer shows the AI worker roads under their old label.

## Out of scope

Editing the network, the « Réseau AutoDrive » checks view (step 2), drawing markers, routing on the AutoDrive network, the legacy `AutoDrive_<map>_config.xml` file name and the per-map nested XML layout, direction arrows, live updates between saves.

## Addendum 2026-12-02: destinations and their names

Géraud: « il manque les noms des waypoints AD sur FarmMonitor ». Decision 10 left the markers out; the Lead decided this step.

### Decisions

12. **Payload.** Each entry of `markers` gains its world position and its waypoint id: `{ "name", "group", "node", "x", "z", "wpId" }`, with `x`, `z` those of the node (rounded to 0.1 m). A marker whose `<id>` is no waypoint of the file is dropped, as before. Same endpoint, same cache key (path, size, modification time).
13. **Pin.** With the AutoDrive network drawn, each destination is a small pin whose tip sits on its node, in AutoDrive's destination style: a dark body with a white outline and a white dot. It keeps its screen size at every zoom, like the points of interest, and is smaller than them (`IconScale` « poi » size × 0.6), so it never hides a place.
14. **Name.** The name sits right of the pin in the map's label style (11 px, weight 600, light text with a dark halo, `paint-order: stroke`). Names show only from 0.5 screen px per metre of terrain (2 m per pixel): below that the map shows the pins alone. Above it, names are placed greedily in alphabetical order and a name whose box would overlap an earlier name or another pin stays hidden. The map has no shared label-collision mechanism (the field labels never collide by construction), so this rule is new, a pure function of `lib/adnetwork.js` run on each zoom.
15. **Tooltip.** The pin's tooltip reads the name, then the group and the waypoint id (« Group · waypoint 42 »).
16. **Toggle.** A sub-layer « Destinations » (`ad-markers`) under the road layer, default on, saved like every layer toggle. It is offered only when the AutoDrive network exists. A click on a pin does nothing for now.

### Acceptance criteria

- Go tests: markers carry `x`, `z`, `wpId` of their node; a marker on a missing waypoint id is dropped.
- JS tests: the pin markup, the zoom threshold, the collision rule, and the sub-layer's registration (parent `ai-roads`, default on, offered only with the network).
- A render of the Map view with the network and destinations, saved under `spikes/ad-labels/`.
