// Geometry of the vehicle footprints on the Map view
// (spec: docs/specs/2026-11-28-vehicle-footprints-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
// Frame: the pin before rotation, forward = -y. The game box is centred at
// (widthOffset, lengthOffset) in the root node frame, whose X points to the
// vehicle's left, so both offsets map to negative coordinates here.
(function (root) {
  const FOOTPRINT_MIN_PX = 5;   // narrow side on screen below which the icon shows

  function validSize(size) {
    return !!size && size.width > 0 && size.length > 0;
  }

  function footprintRect(size, pxPerM) {
    if (!validSize(size)) return null;
    const w = size.width * pxPerM;
    const h = size.length * pxPerM;
    const cx = -(size.widthOffset || 0) * pxPerM;
    const cy = -(size.lengthOffset || 0) * pxPerM;
    return { x: cx - w / 2, y: cy - h / 2, w, h };
  }

  function showFootprint(size, pxPerM, zoom) {
    if (!validSize(size)) return false;
    return Math.min(size.width, size.length) * pxPerM * zoom >= FOOTPRINT_MIN_PX;
  }

  // Heading chevron in the front part of the rectangle.
  function chevronPoints(r) {
    const a = Math.min(r.w * 0.6, r.h * 0.35);
    const cx = r.x + r.w / 2;
    const tipY = r.y + a * 0.25;
    const baseY = tipY + a;
    const f = n => +n.toFixed(3);
    return `${f(cx)},${f(tipY)} ${f(cx - a / 2)},${f(baseY)} ${f(cx + a / 2)},${f(baseY)}`;
  }

  function sizeSignature(size) {
    if (!validSize(size)) return '';
    return [size.width, size.length, size.widthOffset || 0, size.lengthOffset || 0].join('|');
  }

  // Painter's algorithm: ids ordered bottom → top, larger footprint first, so a
  // carried object (cutter, pallet, machine on a low loader) draws over its
  // carrier without knowing the relation. Stable on equal areas; no size = top.
  function paintOrder(items) {
    const area = s => (validSize(s) ? s.width * s.length : 0);
    return items.map((it, i) => ({ id: it.id, a: area(it.size), i }))
      .sort((p, q) => q.a - p.a || p.i - q.i)
      .map(p => p.id);
  }

  // The heading chevron: filled for a self-propelled vehicle, an outline for a
  // trailer or a tool (families of lib/vehicleicons.js).
  function chevronFilled(family) {
    return family === 'auto';
  }

  const api = { FOOTPRINT_MIN_PX, footprintRect, showFootprint, chevronPoints, chevronFilled, sizeSignature, paintOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Footprint = api;
})(this);
