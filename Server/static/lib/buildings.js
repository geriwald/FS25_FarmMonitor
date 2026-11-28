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

  // One SVG points string per footprint quadrilateral. A building without
  // areas gets a square of 2*half metres around its position, if it has one.
  function shapes(building, toMap, half = 5) {
    const areas = building.areas || [];
    if (areas.length > 0) {
      return areas.map(q => [0, 2, 4, 6].map(i => pt(toMap(q[i], q[i + 1]))).join(' '));
    }
    if (building.x == null || building.z == null) return [];
    const { x, z } = building;
    return [[[x - half, z - half], [x + half, z - half], [x + half, z + half], [x - half, z + half]]
      .map(([cx, cz]) => pt(toMap(cx, cz))).join(' ')];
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
      .map(b => `${b.uniqueId}:${b.farmId}:${JSON.stringify(b.areas)}:${b.x},${b.z}`).join('|');
  }

  const api = { OWNER_COLORS, ownerOf, shapes, tooltip, signature };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Buildings = api;
})(this);
