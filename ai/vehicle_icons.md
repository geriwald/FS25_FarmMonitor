# Vehicle icons on the Map view

Specs: `docs/specs/2026-11-28-vehicle-function-icons-design.md` (badges) and
`docs/specs/2026-11-28-vehicle-footprints-design.md` (real-size rectangles).

This system replaces the per-type top-down icons (`Server/static/icons/*.svg`,
`loadVehicleIcons()`, `trailerIconFor()`), which only covered tractors, trucks and
trailers and left every other vehicle as a dot.

## Two representations, chosen per vehicle and per zoom

| Zoom | What is drawn | Where |
|---|---|---|
| Far | **Function badge**, fixed 20 px on screen; attached tools as 15 px badges behind their root vehicle | `.vehicle-badge` (upright, outside the rotation group) |
| Near | **Footprint**: rectangle at real scale from `vehicleMeta.size`, rotated, with a heading chevron | `.vehicle-footprint` (inside `.vehicle-rot`) |

A vehicle switches to its footprint when the narrow side of its rectangle
reaches `Footprint.FOOTPRINT_MIN_PX` (5 px) and the "Footprint" sub-layer is on.
`VehicleIcons.markerVisibility()` decides the badges from which footprints show:
a root vehicle carries its tools until it shows its own footprint, then each tool
stands alone (its footprint, or its own badge at its position).

The player marker (dot + arrow + name label) is unchanged.

## Badge = family × domain × function

All in `Server/static/lib/vehicleicons.js` (pure, tested in `tests/js/vehicleicons.test.js`).

- **Shape = family**: circle self-propelled (`auto`), rounded square trailer,
  hexagon tool.
- **Colour = work domain**, shared by the three families (`DOMAINS`):

  | Domain | Colour | Pictogram |
  |---|---|---|
  | soil | `#7c4a1e` | white |
  | seeding | `#15803d` | white |
  | care | `#1d4ed8` | white |
  | forage | `#b88a00` | dark `#1c1917` |
  | harvest | `#ea580c` | dark |
  | transport | `#334155` | white |
  | forest | `#9f1d2c` | white |
  | misc | `#a8a29e` | dark |

  Pictogram contrast stays at or above 4.9. The colours are deep and saturated so
  they never read as the pale AD/CP badge colours or the building outlines.
- **Pictogram = function** (`GLYPHS`): 24×24 primitives (`rect`, `circle`,
  `path` filled; `ring`, `line` stroked), rendered by `badgeMarkup()`.
- **Mapping**: `classify(category, motorized)` maps the shop category
  (`vehicleMeta.category`) to `{family, domain, glyph}`. Every category of the game
  is covered (fixture `tests/js/fixtures/vehicle-categories.json`, taken from
  `vehicleCategories.json`); unknown ones fall back to a misc tool with the gear
  glyph. Specialised harvesters are self-propelled only when `motorized`.

To add a category: one `put(...)` line in `vehicleicons.js`, then refresh the
fixture from a live `vehicleCategories.json` and run the tests.

## Critical: inline fills only, no `<style>` and no `class` in icon markup

SVG `<style>` rules are document-global, not scoped to one `<svg>`. Injected
icons with class-based styles (`.cls-1{fill:…}`, the Illustrator default) collide
across icons and the last definition wins. Every badge element therefore carries
its own `fill` / `stroke`; a test enforces it for every glyph × family × domain.

## Code hooks in `dashboard.html`

- `updateVehicles()` builds each pin: translate group `.vehicle-pos` >
  `.vehicle-rot` (footprint, player marker) + `.vehicle-badge` (hitch group, own
  badge). A pin is rebuilt when its size, category or `motorized` changes.
- `refreshHitches()` chains the attached tools (`rootId`) behind their root with
  `VehicleIcons.hitchOffsets()`; stacking order: hitch line < tool badges <
  vehicle badge.
- `refreshVehicleMarkers()` applies `markerVisibility()`; it runs after every
  update, every zoom (`applyMapTransform()`) and every toggle of the
  "Footprint" sub-layer.
