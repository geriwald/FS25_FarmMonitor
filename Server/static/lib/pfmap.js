// Helpers for the Precision Farming map layers and the field / farmland
// outlines (spec: docs/specs/2026-11-28-map-pf-layers-design.md). Pure
// functions, unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  // Steps, mildest first: each runs Marching Squares at its own threshold;
  // drawn as exclusive regions in solid, distinct colours (BandFill). above=
  // false fills where value < t (low pH, low nitrogen); above=true where > t.
  const PF_BANDS = {
    pf_ph:       [{ t: 17, above: false }, { t: 13, above: false }, { t: 9, above: false }],
    pf_lime:     [{ t: 0, above: true }, { t: 3, above: true }, { t: 7, above: true }],
    pf_nitrogen: [{ t: 25, above: false }, { t: 17, above: false }, { t: 9, above: false }],
    // kg N/ha the crop lacks, whole numbers (the server sends the need
    // itself, not a state): above 0 is a need > 0, above 39 is >= 40, above
    // 79 is >= 80. Each band has its own colour (PF_N_NEED_COLORS).
    pf_n_need:   [{ t: 0, above: true }, { t: 39, above: true }, { t: 79, above: true }],
  };

  // Nitrogen need, light to dark in one hue (PF has no palette for a need):
  // pale orange, orange, red-brown; the colour-blind variant runs from pale
  // yellow to dark brown, whose steps differ by lightness alone.
  const PF_N_NEED_COLORS = { normal: ['#fdd0a2', '#f16913', '#8c2d04'], blind: ['#ffe082', '#b8860b', '#3e2a00'] };

  // Farmlands only mark out land and carry no crop information: their colour
  // comes from the shared ownership palette (green is kept for fields); the
  // outline style comes from lib/landstyle.js.
  const BandFill = typeof module !== 'undefined' && module.exports ? require('./bandfill.js') : root.BandFill;
  const PF_LIME_COLOR = '#1d4ed8';
  const { OWNERSHIP_COLORS } = typeof module !== 'undefined' && module.exports
    ? require('./ownership.js') : root.Ownership;
  const OWNER_COLORS = { own: OWNERSHIP_COLORS.own, other: OWNERSHIP_COLORS.other, forSale: OWNERSHIP_COLORS.forSale };

  // farmland.id is the number shown everywhere. The word names the outline
  // that is drawn, not what it holds (corrected by Géraud on 2026-11-28): a
  // field polygon is a "field", a farmland outline is a "farmland", even when
  // it holds a field. A map that names its farmlands exports the name as the
  // field id, which is then shown after the number.
  function plotLabel(mode, farmlandId, field) {
    const name = field && field.id != null && String(field.id) !== String(farmlandId) ? String(field.id) : null;
    return { kind: mode === 'farmlands' ? 'farmland' : 'field', number: farmlandId, name };
  }

  // Replace the no-data, unsampled and no-crop sentinels by a value that
  // lies outside every band, so that no band ever fills them.
  function maskSentinels(data, above, noDataVal, unsampledVal, noCropVal) {
    const out = new Uint8Array(data.length);
    const empty = above ? 0 : 255;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      out[i] = v === noDataVal || v === unsampledVal || (noCropVal != null && v === noCropVal) ? empty : v;
    }
    return out;
  }

  function unsampledMask(data, unsampledVal) {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i] === unsampledVal ? 255 : 0;
    return out;
  }

  // Binary square grid around one category's bounding box (with a one-cell
  // margin so contours close), for a cheap per-category Marching Squares.
  function categoryCrop(data, res, value, bbox) {
    const w = bbox[2] - bbox[0] + 1, h = bbox[3] - bbox[1] + 1;
    const size = Math.min(res, Math.max(w, h) + 2);
    const c0 = Math.max(0, Math.min(bbox[0] - 1, res - size));
    const r0 = Math.max(0, Math.min(bbox[1] - 1, res - size));
    const grid = new Uint8Array(size * size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (data[(r0 + r) * res + (c0 + c)] === value) grid[r * size + c] = 255;
      }
    }
    return { grid, size, c0, r0 };
  }

  // With blind (the colour-blind setting), PF's colour-blind variant when
  // the XML gives one.
  function legendColor(legend, value, blind) {
    let best = null;
    for (const e of legend || []) {
      if (e.value <= value && (best === null || e.value > best.value)) best = e;
    }
    return best ? (blind && best.colorBlind) || best.color : null;
  }

  // Legend of a PF layer in real units, one entry per band, in drawing
  // order (mildest first). pH and nitrogen states follow the server's
  // pfPH and pfNitrogenKg; a band below state t holds values under t's.
  const phOfState = st => 4.5 + Math.max(0, st - 1) * 0.125;
  const nitrogenOfState = st => Math.max(0, st - 1) * 5;
  function legendSpec(name, legend, limeLPerStep, blind) {
    if (name === 'pf_soil') return { kind: 'categories', items: (legend || []).map(e => ({ value: e.value, color: (blind && e.colorBlind) || e.color })) };
    const bound = {
      pf_ph: b => phOfState(b.t),
      pf_nitrogen: b => nitrogenOfState(b.t),
      pf_lime: b => (b.t + 1) * (limeLPerStep || 730),
      pf_n_need: b => (b.t === 0 ? 0 : b.t + 1),
    }[name];
    // Solid colours, consecutive steps kept apart (the game's palette keeps
    // its order and hue; steps too close in lightness are spread).
    const raw = name === 'pf_lime' ? BandFill.steps(PF_LIME_COLOR, PF_BANDS[name].length)
      : name === 'pf_n_need' ? PF_N_NEED_COLORS[blind ? 'blind' : 'normal']
      : PF_BANDS[name].map(b => legendColor(legend, b.t - 1, blind) || '#ffffff');
    const colors = BandFill.distinct(raw);
    return { kind: 'bands', bands: PF_BANDS[name].map((b, i) => ({ bound: bound(b), color: colors[i] })) };
  }

  // The need bands as whole-kilogram ranges, as the computation bounds
  // them (> 0, >= 40, >= 80): 1 to 39, 40 to 79, 80 and more (to: null).
  function nNeedRanges(bands) {
    return bands.map((b, i) => ({ from: b.bound === 0 ? 1 : b.bound, to: i + 1 < bands.length ? bands[i + 1].bound - 1 : null }));
  }

  // What a PF layer is clipped to (Lead and Géraud, 2026-11-29): the soil
  // type, a fixed property of the land shown before buying, on the player's
  // whole farmlands; the measured values (pH, lime, nitrogen and its need)
  // on the player's fields only, whether the Fields layer shows or not.
  function clipFor(name) {
    return name === 'pf_soil' ? 'farmlands' : 'fields';
  }

  function ownerColor(owner) {
    return OWNER_COLORS[owner] || OWNER_COLORS.forSale;
  }

  function pfFieldsById(report) {
    const byId = {};
    for (const f of (report && report.fields) || []) byId[f.farmlandId] = f;
    return byId;
  }

  function fieldPF(f) {
    if (!f) return null;
    const soil = Object.entries(f.soilPct || {})
      .map(([k, v]) => [Number(k), v])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const sampled = f.phMean != null;
    return {
      sampled,
      sampledPct: f.sampledPct,
      ph: sampled ? f.phMean.toFixed(2) : null,
      limeL: sampled ? f.limeL : null,
      nKg: sampled ? f.nMean : null,
      nNeed: f.nNeed || null,
      soil,
    };
  }

  // Own fields that exist only as worked ground (no map Field): the player
  // made them, so fields.json does not list them (player fields spec).
  function playerOnlyFields(report) {
    return ((report && report.fields) || [])
      .filter(f => f.owned && !f.hasMapField)
      .sort((a, b) => a.farmlandId - b.farmlandId);
  }

  // What a click on a farmland's field opens: the map field (fields.json)
  // when the game declares one, otherwise the field the player made
  // (/api/fields/player). Fields of other farms open nothing.
  function resolveFieldClick(farmlandId, fieldsData, playerReport) {
    const mapField = ((fieldsData && fieldsData.fields) || []).find(f => f.farmlandId === farmlandId);
    if (mapField) return mapField.owned !== false ? { kind: 'map', id: String(mapField.id) } : null;
    const row = ((playerReport && playerReport.fields) || []).find(f => f.farmlandId === farmlandId);
    return row && row.owned ? { kind: 'player', id: farmlandId } : null;
  }

  function fieldAreaById(report) {
    const byId = {};
    for (const f of (report && report.fields) || []) byId[f.farmlandId] = f.areaHa;
    return byId;
  }

  // The server's smooth outline rings ([x0, z0, x1, z1, …] in world
  // coordinates) as map-point loops, largest area first so that the label
  // goes in the main block.
  function outlineLoops(rings, toMap) {
    const area = l => Math.abs(l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p.x * q.y - q.x * p.y; }, 0));
    return (rings || []).map(r => {
      const loop = [];
      for (let i = 0; i + 1 < r.length; i += 2) loop.push(toMap(r[i], r[i + 1]));
      return loop;
    }).sort((a, b) => area(b) - area(a));
  }

  // Layers this browser claims in the presence union: soil layers while the
  // map shows them, and pfLive while PF data is on screen (a PF layer or a
  // field's detail on the map, or the Fields view), so the mod exports the
  // live PF maps only then.
  function presenceLayers({ view, soilLayers, pfLayers, fieldDetail, cropState }) {
    const out = view === 'map' ? [...soilLayers] : [];
    if ((view === 'map' && (pfLayers > 0 || fieldDetail)) || view === 'fields') out.push('pfLive');
    // The crop state layer on the map: the mod scans the crop state live.
    if (view === 'map' && cropState) out.push('cropLive');
    return out;
  }

  function asOfKey(live) {
    return live ? 'map.pfAsOfLive' : 'map.pfUpdatedAt';
  }

  const api = { clipFor, nNeedRanges, PF_BANDS, presenceLayers, asOfKey, legendSpec, resolveFieldClick, outlineLoops, plotLabel, maskSentinels, unsampledMask, categoryCrop, legendColor, ownerColor, pfFieldsById, fieldPF, playerOnlyFields, fieldAreaById };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PFMap = api;
})(this);
