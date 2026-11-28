# Vehicle and place icons

Specs: `docs/specs/2026-11-28-vehicle-function-icons-design.md` (badges) and
`docs/specs/2026-11-28-vehicle-footprints-design.md` (footprints, stacking).

This system replaces the per-type top-down icons (`Server/static/icons/*.svg`,
`loadVehicleIcons()`, `trailerIconFor()`), which only covered tractors, trucks and
trailers and left every other vehicle as a dot, and the square point-of-interest
tiles (`HOTSPOT_COLORS`).

## On the map: badge and footprint

No mesh silhouettes: decrypting `.i3d.shapes` breaks the GIANTS terms, so the footprint stays the `<size>` box; a silhouette would only ever come from data the game exposes at runtime.

Two sub-layers of the Vehicles layer, both on by default:

- **Icons** (`vehicles-icons`): the function badge, fixed 20 px on screen;
  attached tools as 15 px badges chained behind their root vehicle.
- **Footprint** (`vehicles-footprint`, "Encombrement"): a rectangle at real scale
  from `vehicleMeta.size`, rotated, with a heading chevron. Drawn once the narrow
  side of the rectangle reaches `Footprint.FOOTPRINT_MIN_PX` (5 px).

| Icons | Footprint | Far zoom | Near zoom |
|---|---|---|---|
| on | on | badges + hitch | rectangles with their badge on top |
| on | off | badges + hitch | badges + hitch |
| off | on | badges + hitch (fallback) | rectangles only |
| off | off | badges + hitch | badges + hitch (a vehicle is never hidden) |

`VehicleIcons.badgesAlways(icons, footprint)` = `icons || !footprint`, and
`VehicleIcons.markerVisibility(pins, always)` decides each badge from which
footprints are drawn: a root vehicle carries its tools (hitch) until its own
footprint is drawn, then each tool shows its own footprint and/or badge.

Stacking: footprints and badges follow the painter's algorithm
(`Footprint.paintOrder`, larger area underneath), so a cutter draws over its
cutter trailer. Badges live in their own layer `#layer-vehicle-badges`
(`data-layer-of="vehicles"`), above every footprint. Inside a badge pin: hitch
line < tool badges < vehicle badge. The player marker (dot, arrow, name label) is
unchanged.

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
  `path` filled; `ring`, `line` stroked, never thinner than 2 units).
- **Mapping**: `classify(category, motorized)` maps the shop category
  (`vehicleMeta.category`) to `{family, domain, glyph}`. Every category of the game
  is covered (fixture `tests/js/fixtures/vehicle-categories.json`, taken from
  `vehicleCategories.json`); unknown ones fall back to a misc tool with the gear
  glyph. Specialised harvesters are self-propelled only when `motorized`. This is
  the single source of truth for families and domains (map, fleet filters…).

To add a category: one `put(...)` line in `vehicleicons.js`, then refresh the
fixture from a live `vehicleCategories.json` and run the tests.

## Everywhere else: the same badge

- `vehicleBadge(vehicle, size)`: the badge of `{category, motorized}` as an inline
  SVG, without the white halo (on dark cards it only adds a grey fringe),
  `shape-rendering="geometricPrecision"`.
- `vehicleBadgeByName(name, vehicleMeta, size)`: for machines known only by name
  (contracts, strategy).
- `swatch(shape, color, size)`: a domain colour in a family shape, or a neutral
  rounded square (fleet filter pills).
- Sizes are multiples of 8 so the 32-unit viewBox scales cleanly: fleet cards 24,
  hitched tools in the detail 32, detail header 48, inline text 16 or 24. A test
  checks it. The map keeps 20/15 px (scaled by the map zoom anyway) and its halo.

Used in: map, fleet cards, vehicle detail and its hitched tools,
contracts (machine), strategy (owned tool), legend.

## Fleet filters

`Server/static/lib/fleetfilter.js` (tested in `tests/js/fleetfilter.test.js`): two
rows of pills in the Vehicles view, FAMILY (grey shape from `legendShape`) and
DOMAIN (`swatch` in the shape of the one selected family). OR inside a row, AND
between rows; each pill counts the vehicles it would show under the other row and
the other filters, and greys out at 0. Families and domains come from
`classify`; the selection is remembered in localStorage (`farmmonitor_fleet_facets`).

## Places: the pin

`Server/static/lib/poiicons.js` (tested in `tests/js/poiicons.test.js`): a pin
whose tip marks the place (`tipOffset(size)`), colour by kind of place
(`kindOf(type)`): selling `#0e7490`, production `#7c3aed`, husbandry (all
animals and bees) `#db2777`, other `#f1f5f9` with a dark pictogram. In
`dashboard.html`, `poiPin(type, size)` adds the pictogram (sell card, production,
animal silhouettes) and is used by the map pins, the points-of-interest legend
and the husbandry card icon.

## Contrast

`VehicleIcons.inkOn(background)` returns white or `#1c1917`, whichever contrasts
more (WCAG relative luminance); every pictogram on a coloured shape uses it, so
the contrast stays at or above 4.5.

## Critical: inline fills only, no `<style>` and no `class` in icon markup

SVG `<style>` rules are document-global, not scoped to one `<svg>`. Injected
icons with class-based styles (`.cls-1{fill:…}`, the Illustrator default) collide
across icons and the last definition wins. Every badge and pin element therefore
carries its own `fill` / `stroke`; tests enforce it. `crispEdges` and
`optimizeSpeed` are forbidden by a test as well.

## Code hooks in `dashboard.html`

- `updateVehicles()` builds each vehicle pin (`.vehicle-pos` > `.vehicle-rot`
  with footprint or player marker) and its badge pin `vb-<id>` in the badge layer
  (`.vehicle-badge`: hitch group, own badge). Both are rebuilt when size,
  category or `motorized` change, then stacked by `applyPaintOrder()`.
- `refreshHitches()` chains the attached tools (`rootId`) behind their root with
  `VehicleIcons.hitchOffsets()`.
- `refreshVehicleMarkers()` applies `markerVisibility()` with
  `vehicleBadgesAlways()`; it runs after every update, every zoom
  (`applyMapTransform()`) and every toggle of the Icons or Footprint sub-layer.
