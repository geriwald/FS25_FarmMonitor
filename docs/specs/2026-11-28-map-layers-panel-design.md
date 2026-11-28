# Map view: one layers panel — design

Date: 2026-11-28. Status: decided by the session on Géraud's request, pending his review.

## Problem

The Map view mixes fixed content (the raster background, an exclusive "Fields | Farmlands" toggle) with layers that have their own checkboxes, spread over a legend that grows with every feature (soil layers, Precision Farming, buildings, and soon AI roads and vehicle footprints). Géraud wants a map made only of data layers: everything drawn is a layer that can be turned on or off on its own and stacked over the others.

## Decisions

1. **Everything is a layer.** The raster background (`overview.dds`) is a layer like the others; when it is off, the map shows the theme's neutral surface colour. "Fields" and "Farmlands" become two independent layers; the exclusive toggle goes.
2. **A registry, as pure functions.** `Server/static/lib/maplayers.js` holds the layer registry: registration, stacking order, defaults, saved state and the rules between layers. It has no DOM code, so node tests cover it. The dashboard asks it what to draw and in which order.
3. **The layer contract.** A feature adds its layer with `MapLayers.register({ id, group, order, defaultOn, labelKey, legend, opacity, render })`:
   - `id`: a stable string, also the saved-state key and the SVG group id (`layer-<id>`).
   - `group`: the panel section (`base`, `land`, `buildings`, `transport`, `vehicles`, `soil`, `pf`).
   - `order`: the stacking rank; lower is drawn first.
   - `defaultOn`: the state before the player chooses.
   - `labelKey`: the i18n key of its name; `legend(t)`: optional compact legend HTML, folded by default.
   - `opacity`: true when the panel offers an opacity slider.
   - `render(g, data, ctx)`: draws into its own `<g>`; `ctx` gives `toMap`, `terrainSize` and the other layers' state.
   A layer can also declare `parent` (a sub-layer, such as Pens under Buildings), shown indented and only effective when the parent is on. A sub-layer may have no `render` of its own: it is then an option its parent reads from `ctx`, as "Real size" (`vehicles-footprint`, on by default) under Vehicles, which draws each vehicle's footprint inside its own pin, sharing its movement and heading, instead of the icon at high zoom.
4. **Fixed stacking order**, by rank: background 0 < soil layers 10 < PF 20 < farmlands 30 < fields 40 (worked-ground outlines 41) < buildings 50 (pens 51, fences 52) < AI roads 60 < points of interest 66 < vehicles 70 (player names 71). Points of interest sit under the vehicles, as before the panel, so a station pin never hides a vehicle parked on it.
5. **Defaults:** background, fields, buildings (with pens and fences), vehicles and points of interest on; everything else off.
6. **Saved state.** One `localStorage` entry, `fm_mapLayers`: `{ "<id>": { "on": bool, "opacity": number } }`. A layer missing from it takes its default, an unknown id is ignored, and a broken entry falls back to the defaults. Older per-layer keys (`fm_buildingsLayer`) are not migrated.
7. **PF clipping follows the layers.** The Precision Farming layers are clipped to the fields when the Fields layer is on, and to the player's farmlands otherwise (`MapLayers.pfClipTarget(state)`).
8. **One panel replaces the legend.** Its groups follow the stacking order, each group placed at the rank of its lowest layer: Background, Soil layers (Fabian's, unchanged in behaviour), Precision Farming (pH, lime, nitrogen, soil type), Land (Farmlands, Fields), Buildings (Pens, Fences), Transport (AI roads, points of interest) and Vehicles (player names). Each row has its checkbox, a fold-out compact legend, and an opacity slider where `opacity` is set.

9. **A legend sheet assembled from the layers.** A "Legend" button in the panel opens one sheet that reads at a glance. It lists, grouped and in stacking order, the `legend(t)` of every visible layer (or of every layer, with "Show all"). A legend that belongs to no single layer, such as the ownership palette shared by farmlands and buildings, registers with `MapLayers.registerLegend({ id, order, labelKey, legend, when })` and shows when one of the layers in `when` is visible. Each layer's `legend` is the only source of its legend: the fold-out row and the sheet show the same HTML.

10. **Fields draws the worked ground** (Lead's decision, 2026-11-28, following the player fields rule that a field is the worked ground of its farmland). The Fields layer draws the worked-ground outlines of every farmland, the map's and the player's alike, with the click, the fill, the "Field N" labels and the PF clip. The polygons of fields.json are only a dotted watermark, the sub-layer "Map's planned outlines" (`field-polygons`), off by default; without worked-ground data they stay the drawing of Fields. The former "Worked ground" sub-layer goes.

11. **Outline and colour are two layers** (Géraud via the Lead, 2026-11-28). Fields draws only the worked-ground outline, its "Field N" labels and the click, with no fill. "Crop state" is a data layer of its own, in the soil group (rank 15, under the outlines), on by default so the default view does not change, with its legend (growing, harvest ready, preparation, withered, empty) and an opacity slider; it fills the owned fields with `LandStyle.fieldFill(growthColor)`, the colour the field mini-maps use. The field polygons sub-layer is named "Original field boundaries", with the tooltip "Boundaries drawn by the map's author, which can differ from the land actually farmed." The panel's UI state (unfolded legends, the legend sheet and its Show all, the soil scan mode) is kept in `fm_mapUi`. A per-pixel crop state follows (spec `2026-11-28-map-crop-state-pixels-design.md`).

12. **Labels above the buildings** (Géraud via the Lead, 2026-11-28). The "Field N" and "Farmland N" labels and the crop markers draw in `<g id="layer-land-labels">` at rank 55, above buildings and pens, under AI roads, points of interest and vehicles. Each layer writes into its own sub-group (`mapLabelG(id)`, `data-layer-of`), so Fields, Farmlands and Crops still show and hide their own labels; a click on a label opens the field like its outline.

13. **The panel has its own order** (Géraud via the Lead, 2026-11-28). The panel no longer follows the stacking order, which stays as it is. Groups follow `MapLayers.GROUP_ORDER`: Land (Map background, Farmlands, Fields, Original field boundaries), Icons (the icon size, Crops, Vehicles with Icons, Footprint and Player names, Points of interest), Soil layers (Crop state first), Precision Farming, Buildings, Roads. A group missing from the list comes after them, at the rank of its lowest layer. Inside a group, layers follow `panelOrder`, which defaults to `order`. A sub-layer with `flat: true` keeps its parent (it is drawn only when the parent is on) but sits at its parent's level, without indent. Pens, Fences and Yards are on by default; yards are a very light fill (10 %) in the owner colour, without a line. The soil scan scope button ("own fields" / "all fields") is removed: the scan stays on the owned fields, and `fm_mapUi` no longer keeps a scope. Each saved layer entry records the default in force when it was written (`d`); an entry still equal to it follows the current default, so a changed default reaches the players who never touched that layer. An entry saved before `d` compares with the layer's `formerDefaultOn` (yards: off). The legend card's entries no longer repeat the owner colour in brackets: the Ownership section says it once.

## Branches and dependencies

The registry and the panel live on `feat/map-layers-panel`, started from `upstream/main`, with the layers upstream already has: background, fields, points of interest, vehicles and soil layers. The Precision Farming, farmland and worked-ground layers register from `feat/map-pf-layers` (Docs), buildings, pens and fences from `feat/map-buildings`, AI roads from `feat/map-ai-roads`, and the "Real size" option of the Vehicles layer from `feat/vehicle-footprints`. A future upstream PR of the panel goes before those, which then only add their `register` call.

## Test oracles (node, `tests/js/maplayers.test.js`)

- Layers come back in rank order whatever the registration order, and a duplicate id is refused.
- Defaults match decision 5.
- Saved state: round trip, missing id takes its default, unknown id ignored, broken JSON gives the defaults.
- A sub-layer is effective only when its parent is on.
- `pfClipTarget` gives `fields` when Fields is on and `farmlands` otherwise.
- The legend sheet lists the visible layers that have a legend, in rank order, grouped; a hidden layer, a layer under a hidden parent and a layer without a legend are left out; a legend entry shows when one of its layers is visible; "show all" lists everything.
- Groups come back in the rank of their lowest layer, each with its layers.

## Acceptance criteria

- `tests/run-all.sh` passes.
- Every map element on screen belongs to one layer of the panel, and turning a layer off removes only its drawing.
- With the background off, the map shows a neutral colour and the other layers stay in place.
- Fields and Farmlands can be on together, and over the PF layers.
- The panel state survives a page reload.

## Out of scope

New layers themselves (AI roads, vehicle footprints), per-savegame layer state, and layer reordering by the player.
