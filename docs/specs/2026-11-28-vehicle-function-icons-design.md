# Vehicle function icons on the map — design

Date: 2026-11-28 · Branch: `feat/vehicle-function-icons` (on top of `feat/vehicle-footprints`)

## Problem

At low zoom the map shows tractors, trucks and trailers as generic top-down icons
and everything else (harvesters, every tool) as grey or orange dots. Nobody can
tell a mower from a plough, nor which tool hangs behind which tractor.

## Decisions (option A of the 2026-11-28 board, chosen by Géraud)

1. **Shape = family.** Circle: self-propelled. Rounded square: trailer.
   Hexagon: tool.
2. **Colour = work domain**, the same 8 colours for the three families:
   soil `#7c4a1e`, seeding `#15803d`, care `#1d4ed8`, forage `#b88a00`,
   harvest `#ea580c`, transport `#334155`, forest `#9f1d2c`, misc `#a8a29e`.
   Pictogram white, dark (`#1c1917`) on forage, harvest and misc, so its
   contrast stays at or above 4.9. Darker outline of the same hue, thin white halo.
3. **Pictogram = function**, flat and minimal, drawn as inline-fill SVG (no
   `<style>`, no `class`, see `ai/vehicle_icons.md`).
4. **Mapping** from the shop category (`vehicleMeta.category`) to
   `{family, domain, glyph}`, a pure function covering every category of the game,
   with an explicit fallback (tool, misc, gear). Ambiguities are settled by the
   shop category: `SLURRYTANKS` is a care tool, `SLURRYTRANSPORT` and `BARRELS`
   care trailers, `AUGERWAGONS` a harvest trailer, `TRAILERS` a transport
   trailer, `CUTTERTRAILERS` a transport trailer. Specialised harvesters
   (`POTATOHARVESTING`, `BEETHARVESTERS`…) are self-propelled when
   `motorized`, tools otherwise. Tractors are transport (general purpose).
5. **Size.** The badge keeps a fixed 20 px on screen. An attached tool is drawn
   at 15 px behind its root vehicle, along the hitch line, chained in order of
   distance. Stacking order: hitch line < tool badge < vehicle badge.
6. **Zoom.** Badges show while the vehicle's footprint does not (see the
   footprints spec). When the root shows its footprint, its hitch badges hide and
   each tool falls back to its own footprint, or its own badge at its position.
7. The player marker does not change.

## Acceptance criteria

- B1. Every category of the game (fixture taken from `vehicleCategories.json`)
  maps to a known family, domain and glyph; an unknown category maps to the
  fallback.
- B2. The ambiguous cases above are fixed by tests.
- B3. Every badge markup is inline-fill SVG: no `<style>`, no `class`.
- B4. `hitchOffsets(rot, n)` places the tools behind the heading, first tool
  nearest, in screen pixels.
- B5. On the map, a tractor with a mower shows a slate circle with a hexagon
  behind it, linked by a white line drawn under both badges.

## Out of scope

Real mesh silhouettes, the fleet view, state badges (AD, CP), which stay as they are.
