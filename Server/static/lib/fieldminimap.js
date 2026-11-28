// Framing and projection for the mini-map of each field card: the field's
// worked-ground outline, and around it its farmland's outline, clipped to
// the field's bbox plus a margin. Pure functions, unit-tested with node
// (tests/js/) and loaded as-is by the dashboard.
// Rings are flat world-coordinate arrays [x0, z0, x1, z1, …], as served in
// the `outlines` of /api/map/layer/fields and /api/map/layer/farmlands.
(function (root) {
  // Square frame of `size` px around every ring, north up (z grows
  // downwards, as on the Map view). The margin is a fraction of the larger
  // side, at least minMarginM metres, so a tiny field is not blown up.
  function frame(rings, { size, margin = 0.1, minMarginM = 0 } = {}) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const ring of rings || []) {
      for (let i = 0; i + 1 < ring.length; i += 2) {
        minX = Math.min(minX, ring[i]); maxX = Math.max(maxX, ring[i]);
        minZ = Math.min(minZ, ring[i + 1]); maxZ = Math.max(maxZ, ring[i + 1]);
      }
    }
    if (!isFinite(minX)) return null;
    const side = Math.max(maxX - minX, maxZ - minZ);
    const m = Math.max(side * margin, minMarginM);
    const span = side + 2 * m || 1;
    const scale = size / span;
    // Centre the field: the shorter side gets the leftover room.
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    return { size, scale, x0: cx - span / 2, z0: cz - span / 2 };
  }

  function toPx(x, z, f) {
    return [(x - f.x0) * f.scale, (z - f.z0) * f.scale];
  }

  // One closed SVG sub-path per ring, at the frame's scale. Points beyond
  // the frame are kept: the <svg> viewport clips them.
  function paths(rings, f) {
    return (rings || []).filter(r => r.length >= 6).map(ring => {
      let d = '';
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const [px, py] = toPx(ring[i], ring[i + 1], f);
        d += `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`;
      }
      return d + 'Z';
    });
  }

  const api = { frame, toPx, paths };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FieldMiniMap = api;
})(this);
