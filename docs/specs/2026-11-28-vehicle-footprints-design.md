# Vehicle footprints on the map — design

Date: 2026-11-28 · Branch: `feat/vehicle-footprints`

## Problem

The map draws every vehicle as a generic icon of a fixed real width (8 m) or as a
dot. At high zoom a 12 m mower and a 4 m tractor look the same, implements overlap
wrongly, and nothing tells where a vehicle really ends. The game knows the real
bounding size of every vehicle; the dashboard does not use it.

This is the safe fallback layer. Real silhouettes extracted from the `.i3d.shapes`
meshes may replace the rectangles later, depending on a separate feasibility study.

## Decisions

1. **Source of the size.** `vehicle.size` at runtime, built by the game from
   `<base><size>` of the vehicle XML (with size configurations applied) through
   `StoreItemUtil.getSizeValuesFromXML`. Fields used: `width`, `length`,
   `widthOffset`, `lengthOffset`, in metres. The box is centred at
   `(widthOffset, lengthOffset)` in the local frame of `vehicle.rootNode`
   (X sideways, Z forward), as `VehicleDebug` draws it. No XML parsing in the mod.
2. **Where it is exported.** `vehicleMeta.json` (static data, every 10 s), as a
   nested object `size: {width, length, widthOffset, lengthOffset}` rounded to the
   centimetre. Vehicles without a usable size (missing, zero or negative) export no
   `size` key. `vehicles.json` (every 2 s) stays unchanged.
3. **What is drawn.** Each vehicle of `vehicles.json` that has a size in
   `vehicleMeta.json` gets a rectangle at real scale, rotated by the exported `rot`,
   placed relative to its own root node with the offsets. Attached implements are
   separate vehicles with their own position and heading, so each draws its own
   rectangle. Fill: the existing type colour (`TRACTOR` green, `TRAILER` grey…).
   Outline thin through `calc(Npx / var(--map-zoom, 1))`. A direction chevron sits
   in the front part of the rectangle.
4. **Icon or rectangle.** The rectangle shows only when its narrow side reaches
   `FOOTPRINT_MIN_PX` = 5 screen pixels; below that, the current icon (or dot) shows,
   with its current minimum on-screen size. The switch is re-evaluated on every zoom
   and every SSE tick. The player marker never switches.
5. **Code layout.** The geometry lives in a pure module `Server/static/lib/footprint.js`
   (UMD, testable with `node --test`); the Lua size extraction is a pure function
   `FarmMonitor.vehicleSize(vehicle)`.

6. **Stacking (painter's algorithm).** Vehicle pins are ordered by footprint
   area, largest first (drawn underneath), stable on equal areas; vehicles
   without a size count as area 0 and go on top. A cutter therefore draws over
   its cutter trailer, a pallet over its flatbed, a machine over its low loader,
   without knowing the transport relation. Pairs that do not overlap are
   unaffected visually. `vehicles.json` exports no carrier → carried relation
   today (the cutter and its trailer are two independent roots; `rootId` only
   links towed tools), so area alone decides; such a relation, if exported one
   day, would take precedence. The player stays at the bottom; swap bodies and
   containers keep their own top layer.

## Acceptance criteria

- A1. `FarmMonitor.vehicleSize` returns `{width, length, widthOffset, lengthOffset}`
  rounded to 0.01 m for a vehicle with a valid `size`, offsets defaulting to 0, and
  `nil` when `size` is missing or has a non-positive width or length.
- A2. `vehicleMeta.json` carries `size` for each vehicle that has one.
- A3. `footprintRect(size, pxPerM)` returns the rectangle in the pre-rotation frame
  of the pin (forward = −y): width along x, length along y, centre at
  `(−widthOffset, −lengthOffset) × pxPerM`.
- A4. `showFootprint(size, pxPerM, zoom)` is true exactly when
  `min(width, length) × pxPerM × zoom ≥ 5`, and false without a size.
- A5. On the map, zooming in past the threshold replaces a vehicle's icon by its
  rectangle, zooming out brings the icon back, and a vehicle whose meta arrives
  after its pin gains its rectangle on the next tick.
- A6. Rectangle outlines keep their screen width at every zoom.
- A7. `paintOrder` puts the larger footprint first: cutter after its trailer,
  pallet after its flatbed; equal areas keep their input order.

## Scope

Lua export of the size, dashboard rectangles with heading chevron, icon fallback at
low zoom, unit tests for both pure functions.

## Out of scope

Mesh silhouettes (pending feasibility study), articulated vehicles drawn in two
parts, wheel or work-area drawing, any change to the fleet view, multiplayer
specifics beyond what `vehicleMeta.json` already does.
