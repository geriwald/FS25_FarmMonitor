// Function icons of the vehicles on the Map view
// (spec: docs/specs/2026-11-28-vehicle-function-icons-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
// Shape = family (circle self-propelled, square trailer, hexagon tool),
// colour = work domain, pictogram = function. Inline fills only: SVG <style>
// rules are document-global and would leak between icons (ai/vehicle_icons.md).
(function (root) {
  const BADGE_PX = 20;   // vehicle badge, fixed on screen
  const TOOL_PX = 15;    // attached tool badge

  const DOMAINS = {
    soil:      { color: '#7c4a1e', fg: '#ffffff' },
    seeding:   { color: '#15803d', fg: '#ffffff' },
    care:      { color: '#1d4ed8', fg: '#ffffff' },
    forage:    { color: '#b88a00', fg: '#1c1917' },
    harvest:   { color: '#ea580c', fg: '#1c1917' },
    transport: { color: '#334155', fg: '#ffffff' },
    forest:    { color: '#9f1d2c', fg: '#ffffff' },
    misc:      { color: '#a8a29e', fg: '#1c1917' },
  };

  // Pictograms in a 24x24 box. Filled: rect/circle/path. Stroked: ring/line.
  const drop = (x, y) => ['path', `M${x},${y} C${x + 2.2},${y + 3.2} ${x + 1.8},${y + 5.6} ${x},${y + 5.6} C${x - 1.8},${y + 5.6} ${x - 2.2},${y + 3.2} ${x},${y} Z`];
  const W2 = [['ring', 7.5, 18, 2.7, 1.9], ['ring', 15.5, 18, 2.7, 1.9]];
  const GLYPHS = {
    tractor: [['rect', 3.5, 3, 7.5, 8.5, 1.2], ['rect', 10, 8.5, 11, 5, 1.2], ['rect', 17, 4.5, 1.6, 4.5, 0.5],
      ['ring', 7.5, 16.5, 4.3, 2.4], ['ring', 18.5, 18.2, 2.6, 2]],
    harvester: [['rect', 3, 6, 13, 9, 1.5], ['rect', 12, 2.5, 6, 6, 1], ['rect', 16.5, 12.5, 6.5, 3.5, 0.8],
      ['ring', 19.8, 9.3, 2.4, 1.6], ['line', 'M4,6.5 L1.2,2', 2], ['ring', 7, 17.8, 3.6, 2.2], ['ring', 14.8, 18.8, 2.4, 1.8]],
    forager: [['rect', 3, 8, 13, 7.5, 1.5], ['rect', 4.5, 3.5, 6, 5, 1], ['line', 'M12,8 C13,1 20,0 22,4.5', 2.4],
      ['rect', 16.5, 12, 6, 3.6, 0.8], ['ring', 7, 18, 3.5, 2.1], ['ring', 15, 18.8, 2.4, 1.8]],
    loader: [['rect', 2, 10, 13, 5, 1.2], ['rect', 3, 3.5, 5.5, 7, 1], ['line', 'M9,11.5 L20.5,4', 2.8],
      ['line', 'M20.5,4 L20.5,9.5 L23.5,9.5', 1.8], ['ring', 5.5, 17.6, 2.9, 2], ['ring', 12.5, 17.6, 2.9, 2]],
    truck: [['rect', 2, 4, 13, 10, 1], ['rect', 16, 5.5, 6, 8.5, 1.4], ['ring', 5.5, 17.5, 2.5, 1.8],
      ['ring', 11.5, 17.5, 2.5, 1.8], ['ring', 19, 17.5, 2.5, 1.8]],
    tipper: [['path', 'M2.5,4 L19.5,6.5 L18,13.5 L4,13.5 Z'], ['line', 'M18,13 L23,13', 1.7], ...W2],
    tank: [['rect', 2, 4.5, 18, 9.5, 4.7], ['line', 'M20,9.3 L23.5,9.3', 1.8], ...W2],
    flatbed: [['circle', 6.5, 7.2, 3.6], ['circle', 14, 7.2, 3.6], ['rect', 2, 11.2, 19, 2.6, 0.6],
      ['line', 'M21,12.5 L23.5,12.5', 1.7], ...W2],
    loaderwagon: [['path', 'M5,3.5 L20,3.5 L20,13.5 L6,13.5 L2.5,9 Z'], ['line', 'M3.5,14 L2.5,17.5 M6.5,14 L6,17.5', 1.6],
      ['line', 'M20,9 L23.5,9', 1.7], ['ring', 11, 18, 2.7, 1.9], ['ring', 17, 18, 2.7, 1.9]],
    logs: [['ring', 7, 10.5, 3, 1.8], ['ring', 14, 10.5, 3, 1.8], ['ring', 10.5, 4.8, 3, 1.8], ['line', 'M2,15 L22,15', 2], ...W2],
    tree: [['path', 'M12,1.5 L20,13.5 L4,13.5 Z'], ['path', 'M12,6 L18.5,17 L5.5,17 Z'], ['rect', 10.8, 17, 2.4, 5, 0.4]],
    mower: [['line', 'M1.5,10 L22.5,10', 2.2], ['circle', 5.5, 10, 3.3], ['circle', 12, 10, 3.3], ['circle', 18.5, 10, 3.3],
      ['line', 'M4.5,16 L3.5,20.5 M8.5,16 L8.5,20.5 M12,16 L12,20.5 M15.5,16 L15.5,20.5 M19.5,16 L20.5,20.5', 1.7]],
    baler: [['ring', 12, 12, 8.3, 2.4], ['ring', 12, 12, 4.1, 2], ['circle', 12, 12, 1.2]],
    plough: [['line', 'M1.5,6.5 L22.5,6.5', 2.2],
      ...[5.5, 11.5, 17.5].map(x => ['path', `M${x - 1.1},6.5 L${x + 1.1},6.5 L${x + 1.1},13 L${x + 3.8},17.5 L${x - 1.4},17.5 Z`]),
      ['line', 'M1,21 L23,21', 1.6]],
    cultivator: [['line', 'M1.5,5 L22.5,5', 2.2],
      ['line', [3, 8, 13, 18].map(x => `M${x},5 L${x},14 Q${x},17 ${x + 2.5},17`).join(' '), 1.8], ['line', 'M1,21 L23,21', 1.6]],
    roller: [['line', 'M2,4.5 L22,4.5', 2], ['ring', 6, 13, 4.3, 2], ['ring', 12, 13, 4.3, 2], ['ring', 18, 13, 4.3, 2]],
    seeder: [['path', 'M3.5,3 L20.5,3 L17.2,10.5 L6.8,10.5 Z'], ['line', 'M8,10.5 L8,15.5 M12,10.5 L12,15.5 M16,10.5 L16,15.5', 1.8],
      ['circle', 8, 19.3, 1.7], ['circle', 12, 19.3, 1.7], ['circle', 16, 19.3, 1.7]],
    sprayer: [['rect', 7.5, 2.5, 9, 5, 1.8], ['line', 'M1,9.3 L23,9.3', 2.2], ...[3, 7.5, 12, 16.5, 21].map(x => drop(x, 12))],
    spreader: [['path', 'M5,2.5 L19,2.5 L14,11 L10,11 Z'], ['circle', 12, 14, 2.6],
      ['line', 'M7,14 L2,16 M7.5,17 L3,21 M17,14 L22,16 M16.5,17 L21,21', 1.6]],
    header: [['rect', 1, 9, 22, 5, 1.2], ['ring', 12, 5.5, 3.3, 1.8],
      ['line', 'M3,14 L3,18.5 M7.5,14 L7.5,18.5 M12,14 L12,18.5 M16.5,14 L16.5,18.5 M21,14 L21,18.5', 1.6]],
    weight: [['path', 'M6,9 L18,9 L21,20.5 L3,20.5 Z'], ['line', 'M9,9 L9,4.5 L15,4.5 L15,9', 2]],
    gear: [['ring', 12, 12, 5.2, 2.6], ...[0, 60, 120, 180, 240, 300].map(a => ['rect', 10.6, 2.2, 2.8, 4, 0.6, a])],
  };

  // Shop category → [family, glyph, domain]. Built per group for readability.
  const CATEGORY = {};
  const put = (cats, family, glyph, domain) => {
    for (const c of cats.split(/\s+/)) CATEGORY[c] = { family, domain, glyph };
  };
  put('TRACTORSS TRACTORSM TRACTORSL', 'auto', 'tractor', 'transport');
  put('TRUCKS CARS MISCDRIVABLES', 'auto', 'truck', 'transport');
  put('FRONTLOADERVEHICLES TELELOADERVEHICLES WHEELLOADERVEHICLES SKIDSTEERVEHICLES FORKLIFTS', 'auto', 'loader', 'transport');
  put('FRONTLOADERS FRONTLOADERTOOLS TELELOADERTOOLS WHEELLOADERTOOLS SKIDSTEERTOOLS', 'tool', 'loader', 'transport');
  put('TRAILERS', 'trailer', 'tipper', 'transport');
  put('TRAILERSCHANGINGSYSTEM TRAILERSFLATBED LOWLOADERS TRAILERSSEMI CUTTERTRAILERS FORAGEHARVESTERCUTTERTRAILERS ANIMALTRANSPORT',
    'trailer', 'flatbed', 'transport');
  put('HARVESTERS RICEHARVESTERS SUGARCANEHARVESTERS COTTONHARVESTERS GRAPEHARVESTERS OLIVEHARVESTERS VEGETABLEHARVESTERS ' +
      'SPINACHHARVESTERS GREENBEANHARVESTERS PEAHARVESTERS BEETHARVESTERS POTATOHARVESTING', 'auto', 'harvester', 'harvest');
  put('BEETLOADING', 'auto', 'loader', 'harvest');
  put('CUTTERS CORNHEADERS SPECIALHEADERS BEETHARVESTERCUTTERS', 'tool', 'header', 'harvest');
  put('AUGERWAGONS GRAPETRAILERS COTTONTRANSPORT SUGARCANETRANSPORT', 'trailer', 'tipper', 'harvest');
  put('GRAPETOOLS', 'tool', 'gear', 'harvest');
  put('FORAGEHARVESTERS', 'auto', 'forager', 'forage');
  put('FORAGEHARVESTERCUTTERS', 'tool', 'header', 'forage');
  put('MOWERS', 'tool', 'mower', 'forage');
  put('TEDDERS WINDROWERS GRASSLANDCARE', 'tool', 'cultivator', 'forage');
  put('BALERSSQUARE BALERSROUND BALEWRAPPERS BALINGMISC', 'tool', 'baler', 'forage');
  put('LOADERWAGONS', 'trailer', 'loaderwagon', 'forage');
  put('BALELOADERS', 'trailer', 'flatbed', 'forage');
  put('LEVELER SILOCOMPACTION FORAGEMIXERS STRAWBLOWERS', 'tool', 'gear', 'forage');
  put('PLOWS', 'tool', 'plough', 'soil');
  put('CULTIVATORS DISCHARROWS POWERHARROWS SUBSOILERS SPADERS MULCHERS STONEPICKERS', 'tool', 'cultivator', 'soil');
  put('ROLLERS', 'tool', 'roller', 'soil');
  put('SEEDERS SEEDTANKS PLANTERS POTATOPLANTING VEGETABLEPLANTERS RICEPLANTERS SUGARCANEPLANTERS', 'tool', 'seeder', 'seeding');
  put('SPRAYERS', 'tool', 'sprayer', 'care');
  put('FERTILIZERSPREADERS MANURESPREADERS', 'tool', 'spreader', 'care');
  put('SLURRYTANKS SLURRYTOOLS WEEDERS', 'tool', 'tank', 'care');
  put('SLURRYTRANSPORT BARRELS', 'trailer', 'tank', 'care');
  put('FORESTRYHARVESTERS FORESTRYFORWARDERS FORESTRYEXCAVATORS', 'auto', 'tree', 'forest');
  put('WOODTRANSPORT', 'trailer', 'logs', 'forest');
  put('FORESTRYEXCAVATORTOOLS WOODCHIPPERS FORESTRYMULCHERS FORESTRYWINCHES FORESTRYPLANTERS FORESTRYSTUMPCUTTERS FORESTRYMISC',
    'tool', 'tree', 'forest');
  put('WEIGHTS', 'tool', 'weight', 'misc');

  // Specialised harvesters exist as self-propelled and as trailed machines.
  const MOTOR_DEPENDENT = new Set(['RICEHARVESTERS', 'SUGARCANEHARVESTERS', 'COTTONHARVESTERS', 'GRAPEHARVESTERS',
    'OLIVEHARVESTERS', 'VEGETABLEHARVESTERS', 'SPINACHHARVESTERS', 'GREENBEANHARVESTERS', 'PEAHARVESTERS',
    'BEETHARVESTERS', 'POTATOHARVESTING']);

  function classify(category, motorized) {
    const hit = CATEGORY[category];
    if (!hit) return { family: 'tool', domain: 'misc', glyph: 'gear', fallback: true };
    if (MOTOR_DEPENDENT.has(category) && !motorized) return { ...hit, family: 'tool' };
    return { ...hit };
  }

  // Strokes below 2 units fall under a pixel at 24 px and break up on screen.
  const MIN_STROKE = 2;
  function glyphMarkup(name, color) {
    return GLYPHS[name].map(p => {
      switch (p[0]) {
        case 'rect': {
          const rot = p.length > 6 ? ` transform="rotate(${p[6]} 12 12)"` : '';
          return `<rect x="${p[1]}" y="${p[2]}" width="${p[3]}" height="${p[4]}" rx="${p[5]}" fill="${color}"${rot}/>`;
        }
        case 'circle': return `<circle cx="${p[1]}" cy="${p[2]}" r="${p[3]}" fill="${color}"/>`;
        case 'path': return `<path d="${p[1]}" fill="${color}"/>`;
        case 'ring': return `<circle cx="${p[1]}" cy="${p[2]}" r="${p[3]}" fill="none" stroke="${color}" stroke-width="${Math.max(p[4], MIN_STROKE)}"/>`;
        default: return `<path d="${p[1]}" fill="none" stroke="${color}" stroke-width="${Math.max(p[2], MIN_STROKE)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
    }).join('');
  }

  function darker(hex, f = 0.55) {
    const c = [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }

  const HEX = '16,1.2 28.8,8.6 28.8,23.4 16,30.8 3.2,23.4 3.2,8.6';
  function shapeMarkup(family, fill, stroke, width, extra = '') {
    if (family === 'auto') return `<circle cx="16" cy="16" r="14.6" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
    if (family === 'trailer') return `<rect x="2.2" y="2.2" width="27.6" height="27.6" rx="6.5" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
    return `<polygon points="${HEX}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round"${extra}/>`;
  }

  // Badge content in a 32x32 box centred on (16,16): white halo, coloured shape
  // with a darker outline of the same hue, pictogram.
  // The white halo keeps a badge readable on the map; elsewhere (dark cards) it
  // only adds a grey fringe, so the UI badge goes without (halo: false).
  function badgeMarkup({ family, domain, glyph }, { halo = true } = {}) {
    const d = DOMAINS[domain] || DOMAINS.misc;
    return (halo ? shapeMarkup(family, 'none', '#ffffff', 3.4, ' stroke-opacity="0.85"') : '')
      + shapeMarkup(family, d.color, darker(d.color), 1.6)
      + `<g transform="translate(6.4 6.4) scale(0.8)">${glyphMarkup(GLYPHS[glyph] ? glyph : 'gear', d.fg)}</g>`;
  }

  // The badge of a vehicle anywhere in the webapp (fleet, detail, contracts…):
  // vehicle = {category, motorized} as in vehicleMeta / vehicles.json.
  // An icon's tooltip (spec 2026-11-29-icon-family-tooltips): given a title,
  // the SVG is named for hover and screen readers; without one, hidden from them.
  const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const a11y = title => title ? `role="img" aria-label="${_esc(title)}"` : 'aria-hidden="true"';
  const titleTag = title => title ? `<title>${_esc(title)}</title>` : '';

  function vehicleBadge(vehicle, size = 24, title) {
    const fn = classify(vehicle && vehicle.category, vehicle && vehicle.motorized);
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" shape-rendering="geometricPrecision" ${a11y(title)}>${titleTag(title)}${badgeMarkup(fn, { halo: false })}</svg>`;
  }

  // Badge of a farm machine known only by its name (contracts, strategy), from
  // the vehicleMeta list; '' when the farm has no machine of that name.
  function vehicleBadgeByName(name, metaList, size = 20, titleOf) {
    const m = name ? (metaList || []).find(v => v.name === name) : null;
    return m ? vehicleBadge(m, size, titleOf ? titleOf(m) : undefined) : '';
  }

  // Pictogram colour on a background: white or dark, whichever contrasts more
  // (WCAG relative luminance), so a pale background gets a dark pictogram.
  const INK_DARK = '#1c1917';
  function luminance(hex) {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function inkOn(bg) {
    const l = luminance(bg);
    const onWhite = 1.05 / (l + 0.05), onDark = (l + 0.05) / (luminance(INK_DARK) + 0.05);
    return onWhite >= onDark ? '#ffffff' : INK_DARK;
  }

  // A domain colour in the shape of a family (fleet filter pills), or a more
  // rounded neutral square when no single family is selected.
  function swatch(shape, color, size) {
    const body = shape === 'neutral'
      ? `<rect x="2.2" y="2.2" width="27.6" height="27.6" rx="10" fill="${color}" stroke="${darker(color)}" stroke-width="1.6"/>`
      : shapeMarkup(shape, color, darker(color), 1.6);
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" shape-rendering="geometricPrecision" aria-hidden="true">${body}</svg>`;
  }

  // The family shape alone (neutral grey), for the map legend.
  function legendShape(family) {
    return `<svg width="14" height="14" viewBox="0 0 32 32">${shapeMarkup(family, '#9ca3af', '#4b5563', 2)}</svg>`;
  }

  // Screen-pixel centres of n attached tools behind a vehicle heading `rot`
  // (map convention: rot 0 points north, -y). First tool nearest.
  function hitchOffsets(rot, n, badgePx = BADGE_PX, toolPx = TOOL_PX) {
    const bx = -Math.sin(rot), by = Math.cos(rot);
    const out = [];
    for (let i = 1; i <= n; i++) {
      const d = badgePx / 2 + toolPx * (i - 0.35);
      out.push({ x: bx * d, y: by * d });
    }
    return out;
  }

  // Badges stay on every vehicle when the Icons sub-layer is on, and also when
  // both sub-layers are off: a vehicle is never hidden completely.
  function badgesAlways(iconsOn, realSizeOn) {
    return iconsOn || !realSizeOn;
  }

  // Which badge each pin shows. pins: [{id, rootId, fpShown}]; `always` from
  // badgesAlways(). A root carries its tools behind it (hitch) while its own
  // footprint is not drawn. With `always`, every drawn footprint also gets its
  // badge on top; without it, a drawn footprint replaces the badge.
  function markerVisibility(pins, always) {
    const byId = {};
    for (const p of pins) byId[p.id] = p;
    const own = {}, hitch = {}, hitchTool = {};
    for (const p of pins) {
      const root = p.rootId !== p.id ? byId[p.rootId] : null;
      if (!root) {
        own[p.id] = always || !p.fpShown;
        hitch[p.id] = !p.fpShown;
      } else {
        hitchTool[p.id] = !root.fpShown && !p.fpShown;
        own[p.id] = root.fpShown ? (always || !p.fpShown) : (always && p.fpShown);
      }
    }
    return { own, hitch, hitchTool };
  }

  // A colour as text on a dark background: unchanged when it already reads at
  // 4.5:1 (WCAG AA), else mixed with white just enough to get there.
  function readableOn(color, bg) {
    const ratio = c => (Math.max(luminance(c), luminance(bg)) + 0.05) / (Math.min(luminance(c), luminance(bg)) + 0.05);
    if (ratio(color) >= 4.5) return color;
    const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    for (let t = 0.05; t <= 1; t += 0.05) {
      const out = '#' + rgb.map(v => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('');
      if (ratio(out) >= 4.5) return out;
    }
    return '#ffffff';
  }

  const api = { BADGE_PX, TOOL_PX, DOMAINS, GLYPHS, classify, badgeMarkup, vehicleBadge, vehicleBadgeByName, inkOn, luminance, readableOn, swatch, legendShape, hitchOffsets, badgesAlways, markerVisibility };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.VehicleIcons = api;
})(this);
