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

  // The player's fields: own map fields (fields.json fields) and fields the
  // player made (playerMadeFields).
  function ownFields(fieldsData) {
    const rows = [...((fieldsData && fieldsData.fields) || []), ...((fieldsData && fieldsData.playerMadeFields) || [])];
    return rows.filter(f => f.owned);
  }

  // Count of the player's fields and of those ready to harvest (stateKey).
  function fieldStats(fieldsData) {
    const own = ownFields(fieldsData);
    return { count: own.length, ready: own.filter(f => stateKey(f) === 'harvestReady').length };
  }

  // One marker per own field with a crop.
  function cropMarkers(fieldsData) {
    return ownFields(fieldsData)
      .filter(f => f.fruitType && f.cx != null && f.cz != null)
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

  // Darker outline of the same hue, as the vehicle badges.
  function darker(hex, f = 0.55) {
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('');
  }

  // The marker in a 32x32 box centred on (16,16): the rounded diamond Géraud
  // chose (white halo on the map, then the crop colour with a darker outline)
  // and the pictogram in a contrasting ink.
  function markerMarkup(bg, ink, glyph, { halo = true } = {}) {
    const shape = (fill, stroke, width, extra = '') =>
      `<rect x="4.6" y="4.6" width="22.8" height="22.8" rx="4.5" transform="rotate(45 16 16)" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
    return (halo ? shape('none', '#ffffff', 3.4, ' stroke-opacity="0.85"') : '')
      + shape(bg, darker(bg), 1.6)
      + `<g transform="translate(7 7) scale(0.75)" color="${ink}" fill="currentColor">${glyph}</g>`;
  }

  // The marker and the field label as one row centred on the label's point:
  // horizontal offsets (screen px) of the marker's centre and the label's
  // centre.
  function labelRow(labelPx, markerPx, gapPx) {
    const left = -(markerPx + gapPx + labelPx) / 2;
    return { markerDx: left + markerPx / 2, textDx: left + markerPx + gapPx + labelPx / 2 };
  }

  const api = { ownFields, fieldStats, stateKey, cropMarkers, markerVisible, markerMarkup, labelRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropLayer = api;
})(this);
