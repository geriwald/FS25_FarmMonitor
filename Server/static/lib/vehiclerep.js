// How the Map view draws the vehicles (Settings › General › Display ›
// Vehicle representation): icons, outlines (the footprint at real size), both,
// or by zoom. Pure functions, unit-tested with node (tests/js/) and loaded
// as-is by the dashboard, after footprint.js, vehicleicons.js and iconscale.js.
(function (root) {
  const req = name => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : null);
  const Footprint = root.Footprint || req('footprint');
  const VehicleIcons = root.VehicleIcons || req('vehicleicons');
  const IconScale = root.IconScale || req('iconscale');

  const MODES = ['icons', 'outlines', 'both', 'zoom'];
  const DEFAULT = 'zoom';
  // By zoom: every vehicle is drawn at real size once the map shows at least
  // this many screen px per metre (a 6 m tractor is then 24 px long), all its
  // icons below. One scale for the whole map, so all switch at the same zoom.
  const ZOOM_SWITCH_PX_PER_M = 4;

  function mode(v) {
    return MODES.includes(v) ? v : DEFAULT;
  }

  // The choice of the former Layers panel toggles (« Véhicules » icons and
  // « Profil des véhicules », both on by default), from its localStorage state:
  // null when this browser never stored one.
  function fromLayers(raw) {
    let s;
    try { s = JSON.parse(raw); } catch (_) { return null; }
    if (!s || typeof s !== 'object') return null;
    const on = id => {
      const e = s[id];
      if (!e || typeof e.on !== 'boolean') return null;
      const written = typeof e.d === 'boolean' ? e.d : true;
      return e.on !== written ? e.on : true;
    };
    const icons = on('vehicles-icons'), outlines = on('vehicles-footprint');
    if (icons === null && outlines === null) return null;
    if (icons !== false && outlines !== false) return 'both';
    if (outlines !== false) return 'outlines';
    return 'icons';   // icons only, or both off (the icons stayed as the fallback)
  }

  // Whether a vehicle's footprint is drawn. minPx: its narrow side, pxPerM:
  // the map's scale, both in map px at zoom 1. In the outline modes a footprint
  // too thin to read leaves its icon (Footprint.FOOTPRINT_MIN_PX). By zoom it
  // does not: that per-size exception would bring back the mixed map at the
  // switch, and at 4 px/m even a 1 m wide tool is a visible 4 px sliver.
  function footprintShown(m, minPx, pxPerM, zoom) {
    switch (mode(m)) {
      case 'icons': return false;
      case 'zoom': return pxPerM * zoom >= ZOOM_SWITCH_PX_PER_M;
      default: return minPx * zoom >= Footprint.FOOTPRINT_MIN_PX;
    }
  }

  // Icons on top of the drawn footprints: only with « Icons and outlines ».
  function badgesAlways(m) {
    return mode(m) === 'both';
  }

  // ── Illustrations of the Settings cards: a tractor with a cultivator and a
  // trailer parked beside, on a neutral meadow, seen from far or close. ──
  const SCENE = [
    { id: 't', rootId: 't', category: 'TRACTORSM', motorized: true, size: { width: 2.8, length: 5.6 }, x: 0, y: 0, rot: 25 },
    { id: 'c', rootId: 't', category: 'CULTIVATORS', size: { width: 4, length: 2.2 }, behind: 4.2 },
    { id: 'r', rootId: 'r', category: 'TRAILERS', size: { width: 2.5, length: 7.5 }, x: 13, y: 0, rot: 0 },
  ];
  const VIEWS = { far: { pxPerM: 3, cx: 6.5, cy: 1.2 }, near: { pxPerM: 7, cx: 6.5, cy: 1.2 } };
  const W = 168, H = 112;

  function placed() {
    const byId = Object.fromEntries(SCENE.map(v => [v.id, v]));
    return SCENE.map(v => {
      if (v.behind == null) return v;
      const r = byId[v.rootId], a = r.rot * Math.PI / 180;
      return { ...v, rot: r.rot, x: r.x - Math.sin(a) * v.behind, y: r.y + Math.cos(a) * v.behind };
    });
  }

  function illustration(m, view) {
    const vw = VIEWS[view] || VIEWS.far, k = vw.pxPerM;
    const f = n => +n.toFixed(2);
    const vs = placed().map(v => ({ ...v, fn: VehicleIcons.classify(v.category, v.motorized),
      sx: W / 2 + (v.x - vw.cx) * k, sy: H / 2 + (v.y - vw.cy) * k }));
    const byId = Object.fromEntries(vs.map(v => [v.id, v]));
    const pins = vs.map(v => ({ id: v.id, rootId: v.rootId,
      fpShown: footprintShown(m, Math.min(v.size.width, v.size.length) * k, k, 1) }));
    const vis = VehicleIcons.markerVisibility(pins, badgesAlways(m));
    const shown = Object.fromEntries(pins.map(p => [p.id, p.fpShown]));
    const badgePx = IconScale.size('vehicle', 'M'), toolPx = IconScale.size('tool', 'M');
    const badge = (fn, px, x, y) => `<svg x="${f(x - px / 2)}" y="${f(y - px / 2)}" width="${px}" height="${px}" viewBox="0 0 32 32" overflow="visible">${VehicleIcons.badgeMarkup(fn)}</svg>`;
    let out = `<rect width="${W}" height="${H}" fill="#2f4a2b"/>`;
    for (const id of Footprint.paintOrder(vs.map(v => ({ id: v.id, size: v.size })))) {
      const v = byId[id];
      if (!shown[id]) continue;
      const r = Footprint.footprintRect(v.size, k);
      out += `<g transform="translate(${f(v.sx)} ${f(v.sy)}) rotate(${v.rot})">`
        + `<rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" fill="${VehicleIcons.DOMAINS[v.fn.domain].color}" fill-opacity="0.85" stroke="#000" stroke-width="0.6"/>`
        + `<polygon points="${Footprint.chevronPoints(r)}" ${Footprint.chevronFilled(v.fn.family) ? 'fill="#000" fill-opacity="0.55"' : 'fill="none" stroke="#000" stroke-opacity="0.7" stroke-width="1" stroke-linejoin="round"'}/></g>`;
    }
    for (const v of vs) {
      if (v.rootId !== v.id || !vis.hitch[v.id]) continue;
      const tools = vs.filter(t => t.rootId === v.id && t.id !== v.id && vis.hitchTool[t.id]);
      if (!tools.length) continue;
      const offs = VehicleIcons.hitchOffsets(v.rot * Math.PI / 180, tools.length, badgePx, toolPx);
      out += `<polyline points="${[[0, 0], ...offs.map(o => [o.x, o.y])].map(([x, y]) => `${f(v.sx + x)},${f(v.sy + y)}`).join(' ')}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-opacity="0.85"/>`;
      tools.forEach((t, i) => { out += badge(t.fn, toolPx, v.sx + offs[i].x, v.sy + offs[i].y); });
    }
    for (const v of vs) if (vis.own[v.id]) out += badge(v.fn, badgePx, v.sx, v.sy);
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${out}</svg>`;
  }

  const api = { MODES, DEFAULT, ZOOM_SWITCH_PX_PER_M, mode, fromLayers, footprintShown, badgesAlways, illustration };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VehicleRep = api;
})(this);
