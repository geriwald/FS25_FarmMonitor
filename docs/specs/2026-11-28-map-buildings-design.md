# Buildings on the Map view

Date: 2026-11-28. Status: approved by delegation (FarmMonitor Lead).

## Problem

The Map view shows fields, hotspot pins and vehicles, but not the buildings
themselves. A farm yard, a production plant or a selling station is a single
pin, so the player cannot see where buildings stand, how much room they take,
or which ones belong to them.

## Facts checked before design

- `savegame2/placeables.xml` of the test save lists 63 placeables: 29 placed by
  the player (filename, position, rotation) and 34 `isPreplaced="true"` that
  live in the map i3d. At runtime both kinds are ordinary entries of
  `g_currentMission.placeableSystem.placeables`.
- Placeable XMLs declare footprint areas whose nodes come from the i3d:
  `clearArea` and `levelArea` (start, width, height nodes), `testArea` (start,
  end nodes), `tipOcclusionUpdateArea` (start, end nodes). In the base game
  data there are 342 clearArea, 339 levelArea and 435 testArea declarations.
- Runtime field names, confirmed in the source of FS25_MovePlaceablesAdvanced:
  - `spec_clearAreas.areas[i].start / .width / .height` (nodes; corners from
    `getWorldTranslation`);
  - `spec_leveling.levelAreas[i]` with the same shape;
  - `spec_placement.testAreas[i].startNode / .endNode`; corners are
    `localToWorld(startNode, …)` with the end node's local translation.
- Not confirmed: `spec_tipOcclusionAreas.areas[i].startNode / .endNode`
  (assumed to mirror the XML attributes). It is only the last fallback; the
  export logs the area's keys when the shape differs.

## Decisions

1. **Runtime export from the Lua mod**, file `buildings.json`, written once per
   session and again whenever the set of placeables changes (a building is
   placed or sold). The change check runs with the 10 s export cycle and
   compares the list of uniqueIds.
2. **Footprint source, per placeable**: the union of clear and level areas
   (duplicates removed, since many placeables reuse the same nodes for both);
   if empty, the test areas; if still empty, the tip-occlusion areas.
3. **Each area is a quadrilateral** of four world corners `[x1,z1,…,x4,z4]`,
   rounded to 0.1 m. The areas are rotated with the building, so a rectangle
   in world space is not axis-aligned. No merging of overlapping areas in v1.
4. **Fallback**: a placeable without any area gets an empty `areas` list and a
   position (its first map hotspot, else its root node). The dashboard draws a
   small square there. Fences (`spec_fence`) are skipped: they have no
   footprint and their root node is a hidden container.
5. **Owner** is derived in the dashboard from `farmId` and the exported
   `playerFarmId`: `own` (player's farm), `map` (farm 0, the map's own
   buildings), `other` (another farm). Colours follow the PF outline palette:
   own green `#4ade80`, other amber `#f59e0b`, map slate `#94a3b8`.
6. **Server**: `buildings.json` is served as-is inside `/api/data` and watched
   like the other slow files. No validation in v1.
7. **Dashboard**: a "Buildings" layer under the fields and above the soil
   layers, toggled from the map legend (on by default, remembered in
   localStorage), with a tooltip giving name, type and owner.

## `buildings.json`

```json
{
  "savegameId": "FS25_Alpine_savegame2",
  "playerFarmId": 1,
  "buildings": [
    {
      "uniqueId": "preplaced_alpsBGA_a202…",
      "name": "Biogas plant",
      "type": "PRODUCTION_POINT",
      "farmId": 0,
      "preplaced": true,
      "source": "clearLevel",
      "x": 512.3, "z": -201.7,
      "areas": [[500.1, -210.0, 524.5, -210.0, 524.5, -193.4, 500.1, -193.4]]
    }
  ]
}
```

`source` is one of `clearLevel`, `test`, `tipOcclusion`, `none`. `type` uses
the same values as `hotspots.json`. `preplaced` reads `placeable.isPreplaced`
(not confirmed at runtime; cosmetic only).

## Acceptance criteria

- A Lua unit test turns start/width/height corners into a quadrilateral, merges
  clear and level areas without duplicates, and applies the fallback order.
- A Lua unit test runs the export against stub placeables (one with clear and
  level areas, one with test areas only, one without areas, one fence) and
  checks the written structure.
- A Go test shows `/api/data` carries `buildings` (raw JSON, `null` when the
  file is missing).
- JS unit tests cover owner classification, quadrilateral to SVG points and
  the tooltip text.
- In the dashboard the layer draws, toggles, and survives a re-render without
  duplicating shapes. The i18n guard test passes (keys in all 14 languages).
- In game (on the Lead's signal): about 48 of the 63 placeables show a
  footprint on FS25_Alpine, the others a fallback square.

## Out of scope

- Merging rectangles into building outlines.
- Detecting a building moved in place (the uniqueId set does not change).
- Offline extraction from i3d files (the `world_splines.py` route) and
  per-building icons.
- Click actions on buildings (teleport, open the production card).
