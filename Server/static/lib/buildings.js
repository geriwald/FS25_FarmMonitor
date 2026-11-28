// Helpers for the Buildings layer of the Map view
// (spec: docs/specs/2026-11-28-map-buildings-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const OWNER_COLORS = { own: '#4ade80', other: '#f59e0b', map: '#94a3b8' };

  // Farm 0 owns the map's own buildings (preplaced selling points, plants…).
  function ownerOf(building, playerFarmId) {
    const farmId = building.farmId || 0;
    if (farmId === 0) return 'map';
    return farmId === playerFarmId ? 'own' : 'other';
  }

  const pt = p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`;

  // Convex hull of [x, z] points (monotone chain), without duplicate or
  // collinear points, starting from the lowest x then z.
  function convexHull(points) {
    const pts = [...new Map(points.map(p => [`${p[0]},${p[1]}`, p])).values()]
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (pts.length < 3) return pts;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
      const out = [];
      for (const p of list) {
        while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
        out.push(p);
      }
      out.pop();
      return out;
    };
    return [...half(pts), ...half([...pts].reverse())];
  }

  // One SVG points string per building: the convex hull of all its footprint
  // quads, so overlapping clear/level areas and the radial quads of a round
  // silo draw as one outline. A building without areas gets a square of
  // 2*half metres around its position, if it has one.
  function shapes(building, toMap, half = 5) {
    const areas = building.areas || [];
    if (areas.length > 0) {
      const corners = areas.flatMap(q => [0, 2, 4, 6].map(i => [q[i], q[i + 1]]));
      return [convexHull(corners).map(([x, z]) => pt(toMap(x, z))).join(' ')];
    }
    if (building.x == null || building.z == null) return [];
    const { x, z } = building;
    return [[[x - half, z - half], [x + half, z - half], [x + half, z + half], [x - half, z + half]]
      .map(([cx, cz]) => pt(toMap(cx, cz))).join(' ')];
  }

  // Fence segments [x1, z1, x2, z2] as one SVG path ("M x,y L x,y" per segment).
  function fencePath(segments, toMap) {
    return (segments || []).map(([x1, z1, x2, z2]) => `M${pt(toMap(x1, z1))}L${pt(toMap(x2, z2))}`).join('');
  }

  function tooltip(building, owner, t) {
    const parts = [building.name, t(`map.buildingOwner.${owner}`)];
    if (!(building.areas || []).length) parts.push(t('map.buildingNoFootprint'));
    return parts.join(' · ');
  }

  // Re-render guard: the layer only changes with the set of buildings, their
  // owner or their footprint.
  function signature(data) {
    if (!data) return '';
    return `${data.playerFarmId}|` + (data.buildings || [])
      .map(b => `${b.uniqueId}:${b.farmId}:${JSON.stringify(b.areas)}:${b.x},${b.z}:${JSON.stringify(b.fence || null)}`).join('|')
      + '#' + JSON.stringify(data.fences || []);
  }

  const api = { OWNER_COLORS, ownerOf, convexHull, shapes, fencePath, tooltip, signature };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Buildings = api;
})(this);
