// Placement of the per-pixel rasters served by /api/map/raster/{name}.
// Pure functions, unit-tested with node (tests/js/) and loaded as-is by the
// dashboard. The terrain covers the central half of the 1024-unit overview
// (as the PF grids); a raster pixel covers its own area, so there is no
// half-pixel shift; the top of the image is z = -terrainSize/2.
(function (root) {
  const MAP_PX = 1024;

  function parseRect(header) {
    const v = String(header || '').split(',').map(Number);
    if (v.length !== 5 || v.some(n => !Number.isFinite(n)) || v[4] <= 0) return null;
    return { x0: v[0], y0: v[1], x1: v[2], y1: v[3], size: v[4] };
  }

  function imageBox(r) {
    const k = (MAP_PX * 0.5) / r.size;
    return { x: MAP_PX * 0.25 + r.x0 * k, y: MAP_PX * 0.25 + r.y0 * k, width: (r.x1 - r.x0) * k, height: (r.y1 - r.y0) * k };
  }

  function paletteParam(colors) {
    return colors.map(c => String(c).replace(/^#/, '').toLowerCase()).join(',');
  }

  const api = { parseRect, imageBox, paletteParam };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RasterLayer = api;
})(this);
