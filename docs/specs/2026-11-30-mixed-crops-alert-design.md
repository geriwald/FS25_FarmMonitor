# Mixed crops alert — design

Date: 2026-11-30. Status: approved by the Lead (feature asked by Géraud).

## Problem

Géraud sowed wheat and grass in the same field by mistake, over areas that overlap without clear zones. FarmMonitor did not notice. `fields.json` gives one crop per field, read at the field's centre with `FSDensityMapUtil.getFruitTypeIndexAtWorldPos(cx, cz)`, so a second crop is invisible unless it happens to cover the centre. He wants an alert when a field holds more than one crop.

## What we already have

The server builds a per-pixel crop raster for the Map view's « État des cultures » layer (`cropsource.go`). Its pixels come from the mod's live grid `cropLive/crop.json` (1 m cells) when that grid is fresh, and from the savegame's `densityMap_fruits.gdm` (0.5 m pixels) otherwise (rule of `2026-11-30-map-crop-state-live-design.md`). Every pixel carries the fruit's data plane and its growth state. The mod's `cropStates.json` maps each plane to its fruit name and each state to a class (`growing`, `harvestReady`, `preparation`, `withered`, `cut`, `empty`, `unknown`). The raster is clipped to the player's own farmlands and to field ground (`densityMap_ground.gdm`).

## Decisions

1. **A field is the field ground of one owned farmland.** The composition is measured per farmland, over the crop pixels whose farmland is owned and whose ground is field ground: the same clip as the crop raster. This covers the map's fields and the fields the player made (which have no polygon) in one way, as the PF summaries already do (`summarizeFarmlandFields`). It also covers ground the player worked past a map field's polygon. On the savegame checked (Les Alpes, savegame2) no farmland holds two map fields, so the farmland is the field.
2. **The source is the crop raster's own**, chosen by the same rule: the live grid when it decodes, belongs to the current savegame and is newer than the savegame's map, else the savegame's map.
3. **Per pixel, three outcomes.** A pixel without a crop (plane 0) or in an `empty` state counts as bare ground. A pixel in a `cut` state counts as harvested for its fruit (`cutHa`). Any other state counts as crop for its fruit (`ha`), including `withered` and `unknown`, because a crop stands there.
4. **The server measures, the dashboard decides.** `GET /api/fields/crops` returns, per owned farmland with field ground, `farmlandId`, `bareHa` and `crops: [{ fruit, ha, cutHa }]`, together with `savegameId`, `source` (`live` or `savegame`) and `at` (the raster's time). It is computed once per raster time, farmland snapshot and `cropStates.json` time, and cached. The alert rule lives in one place, the dashboard module `lib/cropmix.js`, next to the crop aliases of `lib/cropicons.js`. This keeps the thresholds and the grass family in one file each, instead of a copy in Go and in JS.
5. **Grass and meadow are one crop.** `GRASS`, `MEADOW` and their aliases (`CropIcons.ALIASES`: `MEADOW`, `MEADOWALPIN`) are summed as one crop. The name shown is the family member with the most area.
6. **Mown grass is still grass.** A `cut` pixel of the grass family counts as grass, because a meadow regrows after mowing and stays a grass crop. A `cut` pixel of any other fruit is stubble and counts as harvested, apart from the crops. Without this rule, wheat next to freshly mown grass would hide the grass.
7. **The rule.** The sown area is the sum of the crops' areas. A crop is significant when its area reaches the larger of 5 % of the sown area and 0.05 ha (`MIN_SHARE = 0.05`, `MIN_HA = 0.05`, constants at the top of `lib/cropmix.js`). A field is mixed when two or more crops are significant. Small crops under the threshold are edge pixels and are not shown. Shares are over the sown area and rounded to whole percents.
8. **Dashboard.**
   - The field card and the field sheet (the map's side panel, which reuses the card) carry a warning line under the crop row: « Cultures mélangées : [icon] Blé 62 % · [icon] Herbe 38 % ». Player-made field cards carry the same line.
   - The Alerts view lists one warning per mixed field, with the same crops and shares, in the field alerts' pattern (`src` is the field's title).
   - The Map's crop marker of a mixed field gets a small amber warning dot at its top right, and its tooltip adds the line. This uses the existing marker markup, so it costs a few lines.
   - The dashboard fetches `/api/fields/crops` with the other field data in `refreshPF`, every 10 s, and redraws only when the answer changes.
9. **Texts.** `fields.mixedCrops` (« Cultures mélangées : {{crops}} ») in 14 languages, with French typography (narrow no-break space before « : » and « % »).

## Acceptance criteria

- Go, synthetic rasters only: pixels are counted per owned farmland on field ground only; bare, cut and crop pixels fall in their own buckets; areas follow the raster's pixel size (1 m live, 0.5 m savegame); the live grid is used when fresh and the savegame map otherwise; the answer is cached until the raster changes; the handler returns 404 without a raster.
- JS: grass and meadow merge; mown grass counts as grass and wheat stubble does not count; the 5 % / 0.05 ha threshold in both regimes (a large field where 0.05 ha is under 5 %, a small field where 5 % is under 0.05 ha); a mixed field gives the alert row and the card line with both crops' icons and shares; a pure field gives none.
- Real data: on a copy of savegame2 and of the mod's data, Géraud's mixed field comes out as wheat plus grass.

## Scope

The server measure and endpoint, the dashboard rule, the card and sheet line, the alert, the map marker dot, i18n.

## Out of scope

A per-pixel map of where each crop lies (the crop state layer already shows states, not identities); other farms' fields; any change to `fields.json` or to the mod; a setting to turn the alert off or to change the thresholds.
