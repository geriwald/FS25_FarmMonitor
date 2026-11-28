// Crops map layer: which fields get a crop marker, their state in words and
// whether the marker fits on screen. Pure functions, unit-tested with node
// (tests/js/) and loaded as-is by the dashboard.
// Spec: docs/specs/2026-11-28-map-crop-layer-design.md
(function (root) {
  // Most urgent state first, as the fields' fill shows them.
  function stateKey(f) {
    if (f.withered) return 'withered';
    if (f.harvestReady) return 'harvestReady';
    if (f.needsPreparation) return 'needsPreparation';
    if (f.cut) return 'cut';
    return 'growing';
  }

  // One marker per own field with a crop: map fields (fields.json fields)
  // and fields the player made (playerMadeFields).
  function cropMarkers(fieldsData) {
    const rows = [...((fieldsData && fieldsData.fields) || []), ...((fieldsData && fieldsData.playerMadeFields) || [])];
    return rows
      .filter(f => f.owned && f.fruitType && f.cx != null && f.cz != null)
      .map(f => ({
        farmlandId: f.farmlandId, crop: f.fruitType.toLowerCase(), title: f.fruitTitle || f.fruitType,
        state: stateKey(f), x: f.cx, z: f.cz, areaHa: f.playerMade ? f.area : f.fieldArea,
      }));
  }

  // A field's width on screen, taken as a square of its area, must hold the
  // marker.
  function markerVisible(areaHa, pxPerMetre, zoom, markerPx) {
    return Math.sqrt((areaHa || 0) * 10000) * pxPerMetre * zoom >= markerPx;
  }

  const api = { stateKey, cropMarkers, markerVisible };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropLayer = api;
})(this);
