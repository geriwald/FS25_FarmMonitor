# Crops layer on the map — design

Date: 2026-11-28. Status: decided by the Lead (design delegated by Géraud) on 2026-11-28. Builds on `2026-11-28-player-fields-design.md` and on the map layers panel (layer registry), so this branch starts from `feat/map-pf-layers`.

## Problem

Géraud wants to see on the map what grows on each field, with the game's own crop picture. The Crops layer carries only the crop's identity. The growth state (growing, ready, needs preparation, withered, empty) stays in the fill of the fields (`LandStyle.fieldFill`, on the map and in the field mini-map): the two layers complement each other (Lead's decision, 2026-11-28).

## What the game gives (read on 2026-11-28)

- `fillTypes.json` gives each fill type a `hudOverlayFilename` under `dataS/menu/hud/fillTypes/`. That folder only exists inside `dataS.gar`, GIANTS' packed archive, which FarmMonitor does not unpack. The game's crop icons are therefore out of reach; the unpacked `data/` folder holds foliage atlases and effects, no icons.
- Each crop's foliage XML (`data/foliage/<crop>/<crop>.xml`, listed by `data/maps/maps_fruitTypes.xml`) declares the colour the game uses for it on its own crop map: `<mapColors default="0.6172 0.4072 0.0782 1" colorBlind="0.2918 0.3564 0.7011 1"/>` for wheat. The values are linear; the server converts them to sRGB.
- `fields.json` gives, for each map field, the crop, its growth stage and its state flags. A field the player made (worked ground without a map Field, such as field 55 on savegame2) has no entry, so its crop is unknown today.

## Decisions

1. **Picture: a pictogram in a disc of the game's map colour.** The pictograms are drawn by us, in the style of the vehicle badges (`lib/cropicons.js`, drawn by the Vehicles session): one per major crop, shared ones per family (ear for small grains, root for carrot, parsnip and beetroot), and a generic one for unknown (modded) crops. The glyph is black or white, whichever gives a contrast of at least 4.5 on the disc. No initials.
2. **Colour-blind option.** A "Colour-blind colours" option on the layer uses the game's `colorBlind` colours instead of `default`.
3. **No fill, no state colour.** The layer draws only the markers; it fills nothing and does not repeat the growth state, which the fields' fill carries. The tooltip names the state in words.
4. **Colours API.** `GET /api/crops/colors` returns, per crop name (lower case as in the game), `{default, colorBlind}` as `#rrggbb`, read from the player's installation (the game folder the server already finds). Nothing is committed or redistributed; tests use synthetic XML.
5. **Crops of player-made fields.** The mod samples, for each owned farmland without a Field object, a grid of about 8 m inside the farmland (cells whose farmland id is that farmland), with `FSDensityMapUtil.getFruitTypeIndexAtWorldPos`, ignores empty cells, and keeps the majority crop with its majority growth stage. It exports those fields in `fields.json` under `playerMadeFields`, each entry in the same shape as a `fields` entry with `playerMade: true`, without polygon. A separate list keeps every consumer of `fields` (map polygons, field counts, `hasMapField`) unchanged.
6. **Layer.** "Crops", rank 42 in the registry (just above the worked ground, 41), group of the fields. One marker per field with a crop, at the field's label point. The marker keeps a fixed size on screen and hides when the field is smaller on screen than the marker. The tooltip gives the crop's title and its state. Empty fields show no marker.
7. **Default.** Off by default.

## Amendment, 2026-11-30: coloured glyphs, no background

Géraud chose option D of the crop icon redesign (« couleurs du jeu »), with no background at all. It replaces decisions 1 and 2 for the markers and for every crop icon of the app.

- **Glyph.** `lib/cropicons.js` draws each crop in colours picked by eye from the game, one fill colour per part, with a thin dark outline (`#1c1917`). The drawings are ours, on a 24-unit grid; nothing is copied, traced or embedded from any icon pack. A sprout stands for an unknown (modded) crop. Oilseed radish has no game reference and keeps our own drawing.
- **No background.** No disc, no diamond, no crop-coloured fill. The glyph is drawn directly, on the map and everywhere else (field cards and sheets, crop picker, advisor rows, fill-type icons, legend).
- **Map halo.** On the map the glyph sits on a light halo: its silhouette grown by one glyph unit, white at 0.85. An invisible disc keeps the whole marker box clickable and carries the tooltip.
- **Dark panels.** Off the map the glyph has no halo, except the dark crops (rice, sorghum, potato, olive, poplar), which keep a soft one (white at 0.5).
- **Planned crop.** The normal icon, unchanged, inside a dashed outline that follows the glyph: a band of its silhouette (2 to 3.1 glyph units out), cut into dashes by radial gaps, over a dark halo. Nothing planned: an empty dashed ring.
- **Selection.** The amber contour (CSS drop-shadows on the marker) follows the glyph and its halo.
- **Colour-blind colours.** The glyph colours are fixed; the colour-blind setting no longer changes the markers, which are told apart by shape. The dashboard no longer reads `/api/crops/colors`.



- Go: `/api/crops/colors` parses a synthetic `maps_fruitTypes.xml` and two foliage XMLs, converts linear to sRGB, returns 404 without the game folder.
- Lua: a test with stubbed farmlands, farmland ids and fruit lookups gets the majority crop and stage of an owned player-made farmland, ignores empty cells, other farms and farmlands with a Field.
- JS: pure helpers tested: crop of a field (map or player-made), contrast choice of the glyph colour, state words for the tooltip, marker visibility from the field's screen size.
- On 8091: the Crops layer shows a marker on fields 51 to 53 and, after the next game run with the new mod, on field 55; labelled screenshot.

## Out of scope

The game's own icons (packed), icons from modded crops' zips, crop history.
