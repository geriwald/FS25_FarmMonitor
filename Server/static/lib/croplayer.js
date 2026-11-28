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

  // The player's fields, the one list every view uses: own map fields
  // (fields.json fields), then the fields the player made. Those come from
  // the server's worked-ground rows (/api/fields/player: owned, no map
  // field, at least 0.1 ha of field ground), with the crop the mod sampled
  // (playerMadeFields) and the worked area. Without those rows (not answered
  // yet, no ground map) no player-made field is listed: a farmland without
  // worked ground is not a field (farmland 50, the farmyard, 2026-11-28).
  function ownFields(fieldsData, playerReport) {
    const mapFields = ((fieldsData && fieldsData.fields) || []).filter(f => f.owned);
    const sampled = {};
    for (const f of (fieldsData && fieldsData.playerMadeFields) || []) sampled[f.farmlandId] = f;
    const made = ((playerReport && playerReport.fields) || [])
      .filter(r => r.owned && !r.hasMapField)
      .sort((a, b) => a.farmlandId - b.farmlandId)
      .map(r => ({ ...(sampled[r.farmlandId] || {}), id: String(r.farmlandId), farmlandId: r.farmlandId,
        owned: true, playerMade: true, area: r.areaHa, areaHa: r.areaHa }));
    return [...mapFields, ...made];
  }

  // Count of the player's fields and of those ready to harvest (stateKey).
  function fieldStats(fieldsData, playerReport) {
    const own = ownFields(fieldsData, playerReport);
    return { count: own.length, ready: own.filter(f => stateKey(f) === 'harvestReady').length };
  }

  // One marker per own field with a crop.
  function cropMarkers(fieldsData, playerReport) {
    return ownFields(fieldsData, playerReport)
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

  // The field label above its marker, the pair stacked and centred on the
  // label's point (Géraud, 2026-11-29): vertical offsets (screen px) of the
  // label's centre and the marker's centre.
  function labelStack(labelPx, markerPx, gapPx) {
    const top = -(labelPx + gapPx + markerPx) / 2;
    return { textDy: top + labelPx / 2, markerDy: top + labelPx + gapPx + markerPx / 2 };
  }

  const api = { ownFields, fieldStats, stateKey, cropMarkers, markerVisible, markerMarkup, labelStack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropLayer = api;
})(this);
