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

  // The crop planned on each field of a savegame (settings.plannedCrops);
  // "" and null mean none.
  function plannedCrops(settings, savegameId) {
    const out = {};
    for (const [id, crop] of Object.entries((settings && settings.plannedCrops && settings.plannedCrops[savegameId]) || {})) {
      if (crop) out[id] = crop;
    }
    return out;
  }

  // The settings patch that plans a crop on a field, or clears it ("").
  function plannedPatch(savegameId, farmlandId, crop) {
    return { plannedCrops: { [savegameId]: { [farmlandId]: crop || '' } } };
  }

  // A field carries a sown crop unless it is empty, cut or withered.
  function sown(f) {
    return !!f.fruitType && !f.cut && !f.withered;
  }

  // One marker per own field with a crop: the sown crop, else the planned
  // one (planned: true), else the cut or withered crop.
  function cropMarkers(fieldsData, playerReport, planned) {
    return ownFields(fieldsData, playerReport)
      .filter(f => f.cx != null && f.cz != null)
      .map(f => {
        const plan = !sown(f) && planned && planned[f.farmlandId];
        const crop = plan || f.fruitType;
        if (!crop) return null;
        const m = {
          farmlandId: f.farmlandId, crop: crop.toLowerCase(), title: plan ? crop : (f.fruitTitle || f.fruitType),
          state: plan ? 'planned' : stateKey(f), x: f.cx, z: f.cz, areaHa: f.playerMade ? f.area : f.fieldArea,
        };
        if (plan) m.planned = true;
        return m;
      })
      .filter(Boolean);
  }

  // A field's width on screen, taken as a square of its area, must hold the
  // marker.
  function markerVisible(areaHa, pxPerMetre, zoom, markerPx) {
    return Math.sqrt((areaHa || 0) * 10000) * pxPerMetre * zoom >= markerPx;
  }

  // The glyphs (lib/cropicons.js), looked up when drawn: in the browser the
  // two scripts load in any order.
  const icons = () => (typeof module !== 'undefined' && module.exports ? require('./cropicons.js') : root.CropIcons);

  // The 24-unit glyph in the 32-unit marker box, centred.
  const GLYPH_T = 'translate(1.6 1.6) scale(1.2)';
  // The map's light halo, in glyph units past the dark outline.
  const HALO_GROW = 1;
  // The planned outline: a band of the glyph's silhouette between PLAN_IN and
  // PLAN_OUT glyph units past its outline, cut into dashes by radial gaps.
  const PLAN_IN = 2, PLAN_OUT = 3.1;
  let planSeq = 0;

  // The marker in a 32x32 box centred on (16,16): the coloured glyph alone,
  // no background (Géraud chose option D with no background, 2026-11-30).
  // On the map (halo) a light halo keeps it readable on any terrain and an
  // invisible disc keeps the whole box clickable; off the map only a dark
  // crop keeps a soft halo, for the dark panels.
  // A planned crop (not sown yet) is the same icon, unchanged, inside a
  // dashed outline that follows the glyph, over a dark halo.
  function markerMarkup(key, { halo = true, planned = false } = {}) {
    const I = icons();
    const k = I.keyFor(key);
    const lift = halo ? 0.85 : (I.needsLift(k) ? 0.5 : 0);
    const icon = (halo ? '<circle cx="16" cy="16" r="16" fill="#000000" fill-opacity="0"/>' : '')
      + (lift ? `<g transform="${GLYPH_T}" opacity="${lift}">${I.silhouette(k, '#ffffff', HALO_GROW)}</g>` : '')
      + `<g transform="${GLYPH_T}">${I.glyph(k)}</g>`;
    return planned ? plannedBand(k) + icon : icon;
  }

  // 16 radial gaps from the centre: they cut the band into dashes.
  const SPOKES = Array.from({ length: 16 }, (_, i) => {
    const a = (i * 22.5 + 11.25) * Math.PI / 180;
    return `M16,16 L${+(16 + 30 * Math.cos(a)).toFixed(2)},${+(16 + 30 * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

  function plannedBand(k) {
    const I = icons(), id = `crop-plan-${++planSeq}`;
    return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-8" y="-8" width="48" height="48">`
      + `<g transform="${GLYPH_T}">${I.silhouette(k, '#ffffff', PLAN_OUT)}${I.silhouette(k, '#000000', PLAN_IN)}</g>`
      + `<path d="${SPOKES}" fill="none" stroke="#000000" stroke-width="1.5"/></mask>`
      + `<g transform="${GLYPH_T}" opacity="0.7">${I.silhouette(k, '#000000', PLAN_OUT + 0.8)}</g>`
      + `<rect x="-8" y="-8" width="48" height="48" fill="#f8fafc" mask="url(#${id})"/>`;
  }

  // The planned outline alone (a field with nothing planned): an empty
  // dashed ring over a dark halo.
  function plannedOutline() {
    const ring = (stroke, width, extra) => `<circle cx="16" cy="16" r="13" fill="none" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
    return ring('#000000', 3.5, ' stroke-opacity="0.7"') + ring('#f8fafc', 2, ' stroke-dasharray="4 3"');
  }

  // The field label above its marker, the pair stacked and centred on the
  // label's point (Géraud, 2026-11-29): vertical offsets (screen px) of the
  // label's centre and the marker's centre.
  function labelStack(labelPx, markerPx, gapPx) {
    const top = -(labelPx + gapPx + markerPx) / 2;
    return { textDy: top + labelPx / 2, markerDy: top + labelPx + gapPx + markerPx / 2 };
  }

  // How far the planned outline reaches above the 32-unit box (the highest
  // glyph point, y 0.8 of 24, plus the dark halo past the 0.525 outline),
  // so the field label keeps clear of it.
  const RING_OVERHANG = Math.ceil((PLAN_OUT + 0.8 + 0.525) * 1.2 - (1.6 + 0.8 * 1.2));

  // The warning dot of a field holding more than one crop, at the marker's
  // top right, with a dark ring so it reads on any terrain.
  function mixedDot() {
    return '<circle cx="27" cy="5" r="5" fill="#f59e0b" stroke="#0f172a" stroke-width="1.5"/>';
  }

  const api = { RING_OVERHANG, mixedDot, HALO_GROW, PLAN_IN, PLAN_OUT, plannedCrops, plannedPatch, ownFields, fieldStats, stateKey, cropMarkers, markerVisible, markerMarkup, plannedOutline, labelStack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropLayer = api;
})(this);
