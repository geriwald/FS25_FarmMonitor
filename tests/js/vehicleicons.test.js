// Run from the repository root: node --test tests/js/vehicleicons.test.js
// Function icons (spec: docs/specs/2026-11-28-vehicle-function-icons-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../Server/static/lib/vehicleicons.js');
const CATEGORIES = require('./fixtures/vehicle-categories.json');

const FAMILIES = ['auto', 'trailer', 'tool'];

test('every category of the game maps to a known family, domain and glyph', () => {
  assert.ok(CATEGORIES.length > 100);
  const fallback = [];
  for (const cat of CATEGORIES) {
    const f = V.classify(cat, false);
    assert.ok(FAMILIES.includes(f.family), `${cat}: family ${f.family}`);
    assert.ok(V.DOMAINS[f.domain], `${cat}: domain ${f.domain}`);
    assert.ok(V.GLYPHS[f.glyph], `${cat}: glyph ${f.glyph}`);
    if (f.fallback) fallback.push(cat);
  }
  // Only pallets, hand tools and the catch-all categories end on the fallback.
  for (const cat of fallback) {
    assert.match(cat, /^(PALLET|HANDTOOLS|CHAINSAWS|MARKINGSPRAY|BELTS|WINTEREQUIPMENT|MISC$)|PALLETS$/, `${cat} unmapped`);
  }
});

test('an unknown or missing category falls back to a misc tool', () => {
  for (const cat of ['NOPE', '', undefined, null]) {
    assert.deepEqual(V.classify(cat, false), { family: 'tool', domain: 'misc', glyph: 'gear', fallback: true });
  }
});

test('tractors are general-purpose transport vehicles', () => {
  for (const cat of ['TRACTORSS', 'TRACTORSM', 'TRACTORSL']) {
    assert.deepEqual(V.classify(cat, true), { family: 'auto', domain: 'transport', glyph: 'tractor' });
  }
});

test('the shop category settles the ambiguous cases', () => {
  const f = cat => { const { family, domain } = V.classify(cat, false); return `${family}/${domain}`; };
  assert.equal(f('SLURRYTANKS'), 'tool/care');
  assert.equal(f('SLURRYTRANSPORT'), 'trailer/care');
  assert.equal(f('BARRELS'), 'trailer/care');
  assert.equal(f('AUGERWAGONS'), 'trailer/harvest');
  assert.equal(f('TRAILERS'), 'trailer/transport');
  assert.equal(f('CUTTERTRAILERS'), 'trailer/transport');
  assert.equal(f('FORAGEHARVESTERCUTTERS'), 'tool/forage');
  assert.equal(f('CUTTERS'), 'tool/harvest');
  assert.equal(f('TELELOADERTOOLS'), 'tool/transport');
  assert.equal(f('TELELOADERVEHICLES'), 'auto/transport');
  assert.equal(f('WEIGHTS'), 'tool/misc');
});

test('a specialised harvester is self-propelled only when motorized', () => {
  assert.equal(V.classify('POTATOHARVESTING', true).family, 'auto');
  assert.equal(V.classify('POTATOHARVESTING', false).family, 'tool');
  assert.equal(V.classify('POTATOHARVESTING', false).domain, 'harvest');
  assert.equal(V.classify('HARVESTERS', true).family, 'auto');
});

test('badge markup is inline-fill SVG only', () => {
  for (const glyph of Object.keys(V.GLYPHS)) {
    for (const family of FAMILIES) {
      for (const domain of Object.keys(V.DOMAINS)) {
        const svg = V.badgeMarkup({ family, domain, glyph });
        assert.ok(!/<style|class=/.test(svg), `${glyph}/${family}/${domain}`);
        assert.ok(svg.length > 50);
      }
    }
  }
});

test('the pictogram is dark on light domains and white on dark ones', () => {
  assert.equal(V.DOMAINS.forage.fg, '#1c1917');
  assert.equal(V.DOMAINS.harvest.fg, '#1c1917');
  assert.equal(V.DOMAINS.misc.fg, '#1c1917');
  assert.equal(V.DOMAINS.transport.fg, '#ffffff');
});

test('hitchOffsets chains the tools behind the heading, nearest first', () => {
  // rot 0: the vehicle points north (-y), so behind is +y.
  const o = V.hitchOffsets(0, 2);
  assert.equal(o.length, 2);
  assert.ok(Math.abs(o[0].x) < 1e-9 && o[0].y > 0);
  assert.ok(o[1].y > o[0].y);
  assert.ok(o[0].y >= V.BADGE_PX / 2, 'first tool clear of the vehicle badge');
  // rot pi/2: the vehicle points east (+x), so behind is -x.
  const e = V.hitchOffsets(Math.PI / 2, 1);
  assert.ok(e[0].x < 0 && Math.abs(e[0].y) < 1e-9);
  assert.deepEqual(V.hitchOffsets(1, 0), []);
});

test('markerVisibility: the root carries its tools until it shows its footprint', () => {
  const pins = [
    { id: 't', rootId: 't', fpShown: false },   // tractor, low zoom
    { id: 'm', rootId: 't', fpShown: false },   // its mower
    { id: 'x', rootId: 'x', fpShown: false },   // lone trailer
  ];
  const v = V.markerVisibility(pins, false);
  assert.deepEqual(v.own, { t: true, m: false, x: true });
  assert.deepEqual(v.hitch, { t: true, x: true });
  assert.deepEqual(v.hitchTool, { m: true });
});

test('markerVisibility: zoomed in, footprints replace the badges', () => {
  const v = V.markerVisibility([
    { id: 't', rootId: 't', fpShown: true },
    { id: 'm', rootId: 't', fpShown: true },
    { id: 's', rootId: 't', fpShown: false },   // tool without a size
  ], false);
  assert.equal(v.own.t, false);
  assert.equal(v.hitch.t, false);
  assert.equal(v.own.m, false);
  assert.equal(v.own.s, true, 'a tool without footprint shows its own badge at its position');
});

test('markerVisibility: a tool whose root is missing stands alone', () => {
  const v = V.markerVisibility([{ id: 'm', rootId: 'gone', fpShown: false }], false);
  assert.equal(v.own.m, true);
});

test('markerVisibility: a tool showing its footprint leaves the hitch', () => {
  const v = V.markerVisibility([
    { id: 't', rootId: 't', fpShown: false },
    { id: 'm', rootId: 't', fpShown: true },
  ], false);
  assert.equal(v.hitchTool.m, false);
  assert.equal(v.own.m, false);
});

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the dashboard loads the badge module before its main script', () => {
  const lib = html.indexOf('<script src="/lib/vehicleicons.js"></script>');
  assert.ok(lib > 0 && lib < html.indexOf('function updateVehicles('));
});

test('the hitch line and tool badges are drawn under the vehicle badge', () => {
  const m = html.match(/bg\.appendChild\(hitch\);\s*bg\.appendChild\(badgeSvg\(fn, IconScale\.size\('vehicle', mapIconLevel\(\)\), 'own'\)\);/);
  assert.ok(m, 'hitch group must come before the own badge');
  const fn = html.match(/function refreshHitches\([\s\S]*?\n\}/)[0];
  assert.ok(fn.indexOf("'polyline'") < fn.indexOf("badgeSvg("), 'line before tool badges');
});

test('zooming refreshes which of badge or footprint shows', () => {
  const fn = html.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/)[1];
  assert.match(fn, /\.vehicle-badge/);
  assert.match(fn, /refreshVehicleMarkers\(\)/);
});

test('legendShape draws the family shape alone, inline-fill', () => {
  for (const family of FAMILIES) {
    const svg = V.legendShape(family);
    assert.ok(!/<style|class=/.test(svg));
    assert.match(svg, /^<svg [^>]*viewBox="0 0 32 32"/);
  }
  assert.match(V.legendShape('auto'), /<circle/);
  assert.match(V.legendShape('trailer'), /<rect/);
  assert.match(V.legendShape('tool'), /<polygon/);
});

test('with the real-size layer off, every vehicle keeps a function badge', () => {
  // Layer off: applyFootprintVisibility hides every footprint, at every zoom.
  const pins = [
    { id: 't', rootId: 't', fpShown: false }, { id: 'm', rootId: 't', fpShown: false },
    { id: 's', rootId: 't', fpShown: false }, { id: 'x', rootId: 'x', fpShown: false },
  ];
  const v = V.markerVisibility(pins, V.badgesAlways(false, false));
  for (const p of pins) {
    const badge = p.id === p.rootId ? v.own[p.id] : (v.hitch[p.rootId] && v.hitchTool[p.id]);
    assert.ok(badge, `${p.id} has no badge`);
  }
});

test('badgesAlways: icons on, or real size off, keep a badge on every vehicle', () => {
  assert.equal(V.badgesAlways(true, true), true);
  assert.equal(V.badgesAlways(true, false), true);
  assert.equal(V.badgesAlways(false, true), false);
  assert.equal(V.badgesAlways(false, false), true, 'never hide a vehicle completely');
});

// The four combinations of the Icons and Real size sub-layers, near zoom
// (rectangles big enough) and far zoom (too small to draw).
const yard = fp => [
  { id: 't', rootId: 't', fpShown: fp }, { id: 'm', rootId: 't', fpShown: fp }, { id: 'x', rootId: 'x', fpShown: fp },
];
const badges = v => ['t', 'm', 'x'].filter(id => v.own[id] || (id === 'm' && v.hitch.t && v.hitchTool.m));

test('icons + real size: near, a badge sits on every rectangle; far, badges and hitch', () => {
  const near = V.markerVisibility(yard(true), V.badgesAlways(true, true));
  assert.deepEqual(badges(near), ['t', 'm', 'x']);
  assert.equal(near.hitch.t, false, 'no hitch line once the rectangles are drawn');
  assert.equal(near.own.m, true, 'the tool badge sits on its own rectangle');
  const far = V.markerVisibility(yard(false), V.badgesAlways(true, true));
  assert.deepEqual(badges(far), ['t', 'm', 'x']);
  assert.equal(far.hitch.t, true);
});

test('icons only: badges and hitch at every zoom', () => {
  const v = V.markerVisibility(yard(false), V.badgesAlways(true, false));   // real size off: no footprint
  assert.deepEqual(badges(v), ['t', 'm', 'x']);
  assert.equal(v.hitch.t, true);
});

test('real size only: rectangles when visible, badges as fallback below the threshold', () => {
  assert.deepEqual(badges(V.markerVisibility(yard(true), V.badgesAlways(false, true))), []);
  assert.deepEqual(badges(V.markerVisibility(yard(false), V.badgesAlways(false, true))), ['t', 'm', 'x']);
});

test('both off: badges anyway, a vehicle is never hidden', () => {
  assert.deepEqual(badges(V.markerVisibility(yard(false), V.badgesAlways(false, false))), ['t', 'm', 'x']);
});

test('icons on, a big tool behind a small tractor: badge on the tool rectangle, not in the hitch', () => {
  const v = V.markerVisibility([{ id: 't', rootId: 't', fpShown: false }, { id: 'm', rootId: 't', fpShown: true }], true);
  assert.equal(v.own.m, true);
  assert.equal(v.hitchTool.m, false);
});

test('badges live in their own layer, above every vehicle footprint, stacked like them', () => {
  const vehicles = html.indexOf('<g id="layer-vehicles"');
  const top = html.indexOf('<g id="layer-vehicles-top"');
  const badges = html.indexOf('<g id="layer-vehicle-badges"');
  assert.ok(vehicles > 0 && top > vehicles && badges > top);
  assert.match(html, /applyPaintOrder\(badgeLayer, sizeById\)/);
  assert.match(html, /filter\(el => \/\^v\[mb\]-\/\.test\(el\.id\)/);
});

test('vehicleBadge renders a sized inline-fill badge for a vehicle', () => {
  const svg = V.vehicleBadge({ category: 'TRACTORSL', motorized: true }, 24);
  assert.match(svg, /^<svg [^>]*width="24" height="24" viewBox="0 0 32 32"/);
  assert.ok(!/<style|class=/.test(svg));
  assert.ok(svg.includes(V.DOMAINS.transport.color), 'tractor: transport colour');
  assert.ok(svg.includes('<circle cx="16" cy="16" r="14.6"'), 'self-propelled: circle');
  assert.match(svg, /<\/svg>$/);
});

test('vehicleBadge falls back to the misc tool badge for an unknown or missing vehicle', () => {
  const fb = V.vehicleBadge({ category: 'NOPE' }, 20);
  assert.ok(fb.includes(V.DOMAINS.misc.color));
  assert.ok(fb.includes('<polygon'), 'tool: hexagon');
  assert.equal(V.vehicleBadge(undefined, 20), fb);
  assert.equal(V.vehicleBadge(null, 20), fb);
});

test('vehicleBadge sizes between card and header sizes, with a sane default', () => {
  assert.match(V.vehicleBadge({ category: 'MOWERS' }, 48), /width="48" height="48"/);
  assert.match(V.vehicleBadge({ category: 'MOWERS' }), /width="24" height="24"/);
});

test('vehicleBadgeByName finds the farm machine by name, or gives nothing', () => {
  const meta = [{ name: 'K105', category: 'FERTILIZERSPREADERS' }, { name: 'AXION 950', category: 'TRACTORSL' }];
  const b = V.vehicleBadgeByName('K105', meta, 20);
  assert.ok(b.includes(V.DOMAINS.care.color));
  assert.match(b, /width="20"/);
  assert.equal(V.vehicleBadgeByName('Unknown 3000', meta, 20), '');
  assert.equal(V.vehicleBadgeByName('K105', undefined, 20), '');
  assert.equal(V.vehicleBadgeByName(null, meta, 20), '');
});

test('inkOn picks a pictogram colour with a contrast of at least 4.5 on any background', () => {
  const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  assert.equal(V.inkOn('#fde68a'), '#1c1917', 'pale yellow poultry: dark pictogram');
  assert.equal(V.inkOn('#334155'), '#ffffff', 'slate: white pictogram');
  assert.equal(V.inkOn('#3b82f6'), '#1c1917', 'production blue: white only reaches 3.7, dark wins');
  for (const bg of ['#22c55e', '#3b82f6', '#a78058', '#f97316', '#d1d5db', '#fde68a', '#b45309', '#94a3b8', '#c084fc', '#fbbf24']) {
    assert.ok(cr(V.inkOn(bg), bg) >= 4.5 || cr('#ffffff', bg) < cr('#1c1917', bg), `${bg}: ${cr(V.inkOn(bg), bg).toFixed(2)}`);
  }
});

test('badges never ask for crisp or fast shape rendering', () => {
  const src = readFileSync('Server/static/lib/vehicleicons.js', 'utf8');
  assert.ok(!/crispEdges|optimizeSpeed/.test(src), 'no crispEdges/optimizeSpeed in the badge module');
  assert.ok(!/crispEdges|optimizeSpeed/.test(html), 'no crispEdges/optimizeSpeed in the dashboard');
  assert.match(V.vehicleBadge({ category: 'MOWERS' }, 24), /shape-rendering="geometricPrecision"/);
});

test('outside the map a badge has no white halo, which only adds a grey fringe on dark cards', () => {
  const ui = V.vehicleBadge({ category: 'MOWERS' }, 24);
  assert.ok(!ui.includes('stroke-opacity="0.85"'), 'no halo in the UI badge');
  assert.ok(V.badgeMarkup({ family: 'tool', domain: 'forage', glyph: 'mower' }).includes('stroke-opacity="0.85"'), 'the map keeps its halo');
});

test('pictogram strokes stay at least 2 units wide, so they keep about a pixel at 24 px', () => {
  for (const glyph of Object.keys(V.GLYPHS)) {
    const svg = V.badgeMarkup({ family: 'tool', domain: 'misc', glyph });
    const widths = [...svg.matchAll(/stroke-width="([\d.]+)"/g)].map(m => +m[1]).slice(2);   // after halo and outline
    for (const w of widths) assert.ok(w >= 2, `${glyph}: stroke ${w}`);
  }
});

test('UI badges use sizes that scale the 32-unit viewBox cleanly', () => {
  const S = require('../../Server/static/lib/iconscale.js');
  const sizes = [...html.matchAll(/vehicleBadgeHtml\(\{[^}]*\}, (?:isAttached \? ICON_PX\.row : )?ICON_PX\.(\w+)\)/g)].map(m => S.CARD[m[1]]);
  assert.ok(sizes.length >= 3);
  for (const s of sizes) assert.equal(s % 8, 0, `badge size ${s} is not a multiple of 8`);
});

test('hitchOffsets follows the badge sizes of the icon scale', () => {
  const small = V.hitchOffsets(0, 1, 24, 18)[0].y;
  const large = V.hitchOffsets(0, 1, 40, 30)[0].y;
  assert.ok(large > small);
  assert.equal(V.hitchOffsets(0, 1, 32, 24)[0].y, 32 / 2 + 24 * 0.65);
});

test('map markers take their size from IconScale and the S / M / L level', () => {
  assert.ok(html.indexOf('<script src="/lib/iconscale.js"></script>') > 0);
  assert.match(html, /function mapIconLevel\(\)/);
  assert.match(html, /function setMapIconLevel\(level\)/);
  assert.match(html, /IconScale\.size\('vehicle', mapIconLevel\(\)\)/);
  assert.match(html, /IconScale\.size\('tool', mapIconLevel\(\)\)/);
  assert.match(html, /IconScale\.size\('poi', mapIconLevel\(\)\)/);
});

test('swatch: a domain colour in the shape of a family, or a neutral rounded square', () => {
  const c = V.DOMAINS.harvest.color;
  assert.match(V.swatch('auto', c, 14), /<circle[^>]*fill="#ea580c"/);
  assert.match(V.swatch('trailer', c, 14), /<rect[^>]*rx="6.5"[^>]*fill="#ea580c"/);
  assert.match(V.swatch('tool', c, 14), /<polygon[^>]*fill="#ea580c"/);
  assert.match(V.swatch('neutral', c, 14), /<rect[^>]*rx="10"[^>]*fill="#ea580c"/);
  assert.match(V.swatch('neutral', c, 14), /^<svg width="14" height="14"/);
  assert.ok(!/<style|class=/.test(V.swatch('tool', c, 14)));
});

test('player names: plain text with a dark halo, no coloured box', () => {
  const block = html.match(/lg\.classList\.add\('player-label-g'\);[\s\S]*?el\.appendChild\(lg\);/)[0];
  assert.ok(!/createElementNS\([^)]*'rect'\)/.test(block), 'no rectangle behind the name');
  assert.match(block, /setAttribute\('paint-order', 'stroke'\)/);
  assert.match(block, /setAttribute\('stroke', '#0b0f0b'\)/);
});

// A player's name takes its farm colour, lightened just enough to read on the dark halo.
test('readableOn keeps a light colour and lightens a dark one to 4.5:1 on the halo', () => {
  const ratio = (a, b) => { const [x, y] = [V.luminance(a), V.luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  assert.equal(V.readableOn('#fbbf24', '#0b0f0b'), '#fbbf24', 'already readable: unchanged');
  for (const c of ['#1d4ed8', '#7c3aed', '#000000', '#334155']) {
    const out = V.readableOn(c, '#0b0f0b');
    assert.match(out, /^#[0-9a-f]{6}$/);
    assert.ok(ratio(out, '#0b0f0b') >= 4.5, `${c} → ${out}`);
    assert.ok(ratio(out, '#0b0f0b') < 7, `${c} → ${out} stays close to its colour`);
  }
});

test('the player name on the map is drawn in its farm colour, made readable', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /txt\.setAttribute\('fill', VehicleIcons\.readableOn\(color, '#0b0f0b'\)\);/);
  assert.match(html, /txt\.setAttribute\('stroke', '#0b0f0b'\);/);
});

// Family tooltips (spec 2026-11-29-icon-family-tooltips-design.md).
test('a titled badge carries <title> and aria-label, an untitled one stays hidden from readers', () => {
  const t = V.vehicleBadge({ category: 'SPRAYERS' }, 24, 'Tool · Crop care · Sprayers & <co>');
  assert.match(t, /<svg[^>]*role="img" aria-label="Tool · Crop care · Sprayers &amp; &lt;co&gt;"/);
  assert.match(t, /<title>Tool · Crop care · Sprayers &amp; &lt;co&gt;<\/title>/);
  assert.doesNotMatch(t, /aria-hidden/);
  assert.match(V.vehicleBadge({ category: 'SPRAYERS' }, 24), /aria-hidden="true"/);
});

test('vehicleBadgeByName titles the found machine through a callback', () => {
  const meta = [{ name: 'K105', category: 'MOWERS' }];
  assert.match(V.vehicleBadgeByName('K105', meta, 16, m => `cat ${m.category}`), /<title>cat MOWERS<\/title>/);
});
