# Map legend card

Date: 2026-11-28. Requested by Géraud through the Lead. Supersedes decisions 8 (the fold-out legend of each row) and 9 (the legend sheet and its button) of `2026-11-28-map-layers-panel-design.md`, and the `fm_mapUi` fields they kept.

## Problem

The legends live in two places, which both make the user act before reading. The layer panel on the left carries a fold-out legend under each row, so the panel grows as soon as one is unfolded and mixes choosing with reading. A "Legend" button opens a sheet over the map, which covers it and must be opened again after every reload. Géraud wants the panel to choose and a separate card to read: the legend of what is on screen, always there, without a click.

## Decisions

1. **The panel only chooses.** The left panel keeps its title, the icon size S/M/L, the groups, and per row the checkbox, the swatch, the label and the opacity slider. The fold-out button and the legend under each row go away, and so do the "Legend" button and the sheet.
2. **A legend card on the right.** `#map-legend-card` sits at the top right of the map. It shows the `legend(t)` of every visible layer and every visible legend entry (`MapLayers.registerLegend`), grouped and in stacking order. This is exactly `mapLayers.legendSheet(state)`, which stays the only source. A layer that is not `available()` on this map is left out. When nothing visible has a legend, the card says so in one line.
3. **It follows the layers.** The card is rebuilt by `refreshMapLegend()` on every switch (through `buildMapLayersPanel`), on the colour-blind toggle, and when a Precision Farming layer learns its bands (the call at the end of `renderPFLayer`).
4. **It can be collapsed.** The card header holds its title and a fold button. Collapsed, only the header shows. The state is `legendCollapsed` (boolean, default `false`) in `fm_mapUi`, so it survives a reload.
5. **It never covers the zoom controls.** The +, − and centre buttons stay at the bottom right. The card's height is capped so that it ends above them, and its body scrolls when it is longer. The map detail panel still slides over it.
6. **`fm_mapUi` keeps only what is used:** `{ legendCollapsed, soilScanMode }`. The fields `legendOpen`, `sheetOpen` and `sheetAll` are dropped; an old saved value is ignored. The "show all layers" option disappears with the sheet, and `legendSheet(state, { all })` keeps its tested option for later use.
7. **Unused strings leave the 14 languages:** `map.layerLegend` and `map.legendShowAll`. `map.legendSheet` ("Legend") titles the card, and `map.legendNothing` is its empty line. A new key `map.legendCollapse` gives the fold button its tooltip.

## Acceptance criteria

- The panel contains no legend, no fold button and no "Legend" button.
- The card lists the legends of the visible layers in stacking order, and only those. Switching a layer on or off updates it at once.
- A layer under a hidden parent, a hidden layer and an unavailable layer show no legend.
- Collapsing the card hides its body, and the state is restored after a reload.
- With every layer on, the card scrolls and ends above the zoom buttons, which stay clickable.
- `loadUiState` returns `{ legendCollapsed: false, soilScanMode: 'owned' }` by default, accepts only a boolean for `legendCollapsed`, and round-trips through `saveUiState`.
- `openLegendSheet`, `setLegendSheetAll`, `buildLegendSheet`, `toggleMapLayerLegend` and `_mapLayerLegendOpen` no longer exist.

## Scope

`Server/static/lib/maplayers.js` (UI state), `Server/static/dashboard.html` (panel, card, CSS, refresh calls), the 14 language files, and the tests `maplayers.test.js` and `map-settings.test.js`.

## Out of scope

- The content of each layer's legend, which stays with its owner.
- A legend on phones: the card follows the map's current responsive behaviour.
- Dragging or resizing the card.
