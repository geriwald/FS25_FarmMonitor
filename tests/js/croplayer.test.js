// Run from the repository root: node --test tests/js/croplayer.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/croplayer.js');

const fieldsData = {
  fields: [
    { id: '51', farmlandId: 51, owned: true, cx: 10, cz: 20, fieldArea: 0.58, fruitType: 'WHEAT', fruitTitle: 'Wheat', growthStage: 3 },
    { id: '52', farmlandId: 52, owned: true, cx: 30, cz: 40, fieldArea: 1.1, fruitType: '', fruitTitle: '' },
    { id: '60', farmlandId: 60, owned: false, cx: 0, cz: 0 },
    { id: '53', farmlandId: 53, owned: true, cx: 5, cz: 5, fieldArea: 1.5, fruitType: 'CANOLA', fruitTitle: 'Canola', harvestReady: true },
  ],
  playerMadeFields: [
    { id: '55', farmlandId: 55, owned: true, playerMade: true, cx: -100, cz: 50, area: 4.66, fruitType: 'MAIZE', fruitTitle: 'Maize', withered: true },
    { id: '56', farmlandId: 56, owned: true, playerMade: true, fruitType: '' },
  ],
};

// The server's worked-ground rows for those farmlands (56 has none).
const playerReport = { fields: [
  { farmlandId: 51, areaHa: 0.58, owned: true, hasMapField: true },
  { farmlandId: 55, areaHa: 2.92, owned: true, hasMapField: false },
  { farmlandId: 60, areaHa: 2, owned: false, hasMapField: false },
] };

test('cropMarkers lists every own field with a crop, map or player-made', () => {
  const m = C.cropMarkers(fieldsData, playerReport);
  assert.deepEqual(m.map(x => x.farmlandId), [51, 53, 55]);
  assert.deepEqual(m[0], { farmlandId: 51, crop: 'wheat', title: 'Wheat', state: 'growing', x: 10, z: 20, areaHa: 0.58 });
  assert.equal(m[2].areaHa, 2.92, 'player-made fields use their worked area');
  assert.equal(m[2].state, 'withered');
  assert.deepEqual(C.cropMarkers(null), []);
});

test('stateKey names the growth state, most urgent first', () => {
  assert.equal(C.stateKey({ withered: true, harvestReady: true }), 'withered');
  assert.equal(C.stateKey({ harvestReady: true }), 'harvestReady');
  assert.equal(C.stateKey({ needsPreparation: true }), 'needsPreparation');
  assert.equal(C.stateKey({ cut: true }), 'cut');
  assert.equal(C.stateKey({}), 'growing');
});

test('markerVisible hides the marker when the field is smaller on screen than it', () => {
  // 1 ha is 100 m across; at 0.5 px per metre and zoom 1 that is 50 px.
  assert.equal(C.markerVisible(1, 0.5, 1, 20), true);
  assert.equal(C.markerVisible(1, 0.5, 0.3, 20), false);
  assert.equal(C.markerVisible(0.01, 0.5, 30, 20), true);
});

test('markerMarkup draws the validated rounded diamond (Géraud chose B on 2026-11-28)', () => {
  const svg = C.markerMarkup('#ceab4f', '#1c1917', '<path d="M0 0"/>');
  // White halo first, then the shape with a darker outline of the same hue.
  const rects = svg.match(/<rect [^>]*>/g);
  assert.equal(rects.length, 2);
  assert.match(rects[0], /x="4\.6" y="4\.6" width="22\.8" height="22\.8" rx="4\.5" transform="rotate\(45 16 16\)"/);
  assert.match(rects[0], /fill="none" stroke="#ffffff" stroke-width="3\.4" stroke-opacity="0\.85"/);
  assert.match(rects[1], /fill="#ceab4f" stroke="#715e2b" stroke-width="1\.6"/);
  assert.match(svg, /<g transform="translate\(7 7\) scale\(0\.75\)" color="#1c1917" fill="currentColor"><path d="M0 0"\/><\/g>/);
  // Off the map, no halo.
  assert.equal(C.markerMarkup('#ceab4f', '#1c1917', '', { halo: false }).match(/<rect /g).length, 1);
});

test('labelStack puts the marker under the field label, the pair centred on the label point (Géraud, 2026-11-29)', () => {
  const S = require('../../Server/static/lib/iconscale.js');
  // Label 11 px high, gap 3 px, marker 32 px at M: the stack is 46 px high.
  const r = C.labelStack(11, 32, 3);
  assert.equal(r.textDy, -17.5, 'label centre');
  assert.equal(r.markerDy, 7, 'marker centre, below the label');
  for (const lvl of ['S', 'M', 'L']) {
    const m = S.size('crop', lvl);
    const k = C.labelStack(11, m, 3);
    assert.equal((k.textDy - 5.5) + (k.markerDy + m / 2), 0, `${lvl}: the stack is centred on 0`);
    assert.equal((k.markerDy - m / 2) - (k.textDy + 5.5), 3, `${lvl}: the gap between label and marker`);
  }
});

test('the crop glyph fills the diamond at 0.75 px per unit at M, like the vehicle glyphs', () => {
  const m = C.markerMarkup('#22c55e', '#000000', '<circle cx="12" cy="12" r="3"/>');
  const t = m.match(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"/);
  assert.ok(t, 'glyph group transform');
  assert.ok(+t[3] >= 0.75, `scale ${t[3]}`);
  assert.equal(+t[1] + 12 * +t[3], 16, 'glyph centred in the 32-unit box');
  assert.equal((m.match(/stroke-opacity="0\.85"/g) || []).length, 1, 'one halo, never two');
});

test('the map snaps crop markers, place pins and field labels to whole pixels', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const fn = html.slice(html.indexOf('function applyMapTransform'), html.indexOf('function centerMap'));
  for (const sel of ['.crop-marker', '.hotspot-pin']) assert.ok(fn.includes(sel), sel);
  assert.ok(!/translate3d\(\$\{el\.dataset\.x\}px/.test(fn), 'no unsnapped dataset position');
  assert.match(fn, /IconScale\.snap\(\+el\.dataset\.x, mapPanX, mapZoom\)/);
  assert.match(fn, /IconScale\.snap\(\+el\.dataset\.y, mapPanY, mapZoom\)/);
});

test('the marker under its label is centred and placed on whole pixels', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /inner\.setAttribute\('y', String\(Math\.round\(stack\.markerDy - cropMarkerPx\(\) \/ 2\)\)\)/);
  assert.match(html, /inner\.setAttribute\('x', String\(-cropMarkerPx\(\) \/ 2\)\)/);
});

test('ownFields: own map fields plus player-made ones with worked ground, the one list of every view', () => {
  // Values of the live save on 2026-11-28 (fields.json and /api/fields/player
  // of 23:50): 36 map fields, 3 own (51, 52, 53); the mod samples 50 and 55
  // as player-made, but 50 (the farmyard) has no worked ground, so the server
  // lists 55 only. 53 is OAT ready, as the savegame holds it.
  const data = {
    fields: [
      ...Array.from({ length: 33 }, (_, i) => ({ id: String(i + 1), farmlandId: i + 1, owned: false })),
      { id: '51', farmlandId: 51, owned: true, fruitType: 'GRASS', growthStage: 5, cut: true },
      { id: '52', farmlandId: 52, owned: true, fruitType: 'MAIZE', growthStage: 6 },
      { id: '53', farmlandId: 53, owned: true, fruitType: 'OAT', growthStage: 5, harvestReady: true },
    ],
    playerMadeFields: [
      { id: '50', farmlandId: 50, owned: true, playerMade: true, fruitType: 'MEADOW', growthStage: 4, harvestReady: true, area: 3.15 },
      { id: '55', farmlandId: 55, owned: true, playerMade: true, fruitType: 'GRASS', growthStage: 5, area: 4.66, cx: 293.8, cz: -917.5 },
    ],
  };
  const report = { fields: [
    { farmlandId: 1, areaHa: 1.47, owned: false, hasMapField: true },
    { farmlandId: 51, areaHa: 0.58, owned: true, hasMapField: true },
    { farmlandId: 52, areaHa: 1.15, owned: true, hasMapField: true },
    { farmlandId: 53, areaHa: 1.53, owned: true, hasMapField: true },
    { farmlandId: 55, areaHa: 2.92, owned: true, hasMapField: false },
  ] };
  const own = C.ownFields(data, report);
  assert.deepEqual(own.map(f => f.id), ['51', '52', '53', '55'], 'no farmland 50');
  const f55 = own[3];
  assert.equal(f55.fruitType, 'GRASS', 'the crop the mod sampled');
  assert.equal(f55.playerMade, true);
  assert.equal(f55.area, 2.92, 'the worked area, not the farmland area');
  assert.equal(f55.cx, 293.8);
  assert.deepEqual(C.fieldStats(data, report), { count: 4, ready: 1 }, '53 is the one ready');
  assert.deepEqual(C.ownFields(data, null).map(f => f.id), ['51', '52', '53'], 'no worked-ground rows: no player-made field');
  assert.deepEqual(C.fieldStats({ fields: [{ owned: true, needsPreparation: true }] }), { count: 1, ready: 0 }, 'preparation is not ready');
  assert.deepEqual(C.fieldStats(null), { count: 0, ready: 0 });
});

test('the Home card counts fields with CropLayer.fieldStats, no second rule', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const fn = html.slice(html.indexOf('function renderHome'), html.indexOf('// Goods state + helpers'));
  assert.match(fn, /CropLayer\.fieldStats\(data\?\.fields, pfState\.playerFields\)/);
  assert.ok(!/f\.harvestReady|needsPreparation/.test(fn), 'no own harvest rule in renderHome');
});

test('Home: compact KPI tiles first, alerts, then the weather', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const home = html.slice(html.indexOf('<div id="view-home"'), html.indexOf('<!-- View: Silos -->'));
  const k = home.indexOf('id="home-kpis"'), a = home.indexOf('id="home-alerts"'), w = home.indexOf('id="home-weather"');
  assert.ok(k < a && a < w, 'kpis, alerts, weather');
  assert.match(html, /\.kpi-card \{[^}]*min-height: 0;/);
});

// Planned crop per field (spec: docs/specs/2026-11-29-map-pf-nitrogen-need-design.md, amendment).
test('plannedCrops reads settings.plannedCrops of the savegame, "" and null meaning none', () => {
  const settings = { plannedCrops: { S: { 51: 'WHEAT', 52: '', 53: null }, T: { 51: 'OAT' } } };
  assert.deepEqual(C.plannedCrops(settings, 'S'), { 51: 'WHEAT' });
  assert.deepEqual(C.plannedCrops(null, 'S'), {});
  assert.deepEqual(C.plannedPatch('S', 55, 'OAT'), { plannedCrops: { S: { 55: 'OAT' } } });
  assert.deepEqual(C.plannedPatch('S', 55, null), { plannedCrops: { S: { 55: '' } } }, 'cleared as ""');
});

test('a planned crop shows on an empty, cut or withered field only, as a planned marker', () => {
  const data = { fields: [
    { id: '51', farmlandId: 51, owned: true, cx: 1, cz: 1, fieldArea: 0.56, fruitType: 'GRASS', cut: true },
    { id: '52', farmlandId: 52, owned: true, cx: 2, cz: 2, fieldArea: 0.79, fruitType: 'MAIZE' },
    { id: '57', farmlandId: 57, owned: true, cx: 3, cz: 3, fieldArea: 1, fruitType: '' },
  ] };
  const m = C.cropMarkers(data, null, { 51: 'WHEAT', 52: 'WHEAT', 57: 'OAT' });
  const by = Object.fromEntries(m.map(x => [x.farmlandId, x]));
  assert.equal(by[51].crop, 'wheat');
  assert.equal(by[51].planned, true);
  assert.equal(by[51].state, 'planned');
  assert.equal(by[52].crop, 'maize', 'the sown crop wins');
  assert.ok(!by[52].planned);
  assert.equal(by[57].crop, 'oat');
  assert.equal(by[57].planned, true);
  assert.equal(C.cropMarkers(data, null).find(x => x.farmlandId === 57), undefined, 'empty, nothing planned: no marker');
});

// Géraud, 2026-11-29: the dashed diamond was not recognisable, then the
// circle did not follow the icon. A planned crop is the normal icon,
// unchanged, inside a dashed outline of the same rounded diamond, a few
// units outside it.
test('the planned marker is the normal crop icon inside a dashed diamond', () => {
  const glyph = '<circle cx="12" cy="12" r="3"/>';
  for (const halo of [true, false]) {
    const m = C.markerMarkup('#22c55e', '#000000', glyph, { halo, planned: true });
    assert.ok(m.endsWith(C.markerMarkup('#22c55e', '#000000', glyph, { halo })), 'the normal icon, drawn last, unchanged');
    assert.ok(!/<circle cx="16"/.test(m), 'no ring');
    const outline = m.slice(0, m.length - C.markerMarkup('#22c55e', '#000000', glyph, { halo }).length).match(/<rect [^>]*>/g);
    assert.equal(outline.length, 2, 'a dark halo, then the dashed line');
    // The icon's diamond grown by 4 units on every side: half side 11.4 + 4, corner radius 4.5 + 4.
    for (const r of outline) assert.match(r, /x="0\.6" y="0\.6" width="30\.8" height="30\.8" rx="8\.5" transform="rotate\(45 16 16\)" fill="none"/);
    assert.match(outline[0], /stroke="#000000" stroke-width="3\.5" stroke-opacity="0\.7"/);
    assert.match(outline[1], /stroke="#f8fafc" stroke-width="2" stroke-dasharray="4 3"/);
  }
});

test('a planned marker keeps its ring clear of the field label above it', () => {
  // The outline's rounded corner (half side 15.4, radius 8.5) plus half its
  // 3.5 halo, past the 16-unit half box the label stack measures.
  assert.equal(C.RING_OVERHANG, Math.ceil((15.4 - 8.5) * Math.SQRT2 + 8.5 + 3.5 / 2 - 16));
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const align = html.slice(html.indexOf('function _alignCropLabels'), html.indexOf('\n}\n', html.indexOf('function _alignCropLabels')));
  assert.match(align, /const gap = 3 \+ \(el\.dataset\.planned \? Math\.ceil\(CropLayer\.RING_OVERHANG \* cropMarkerPx\(\) \/ 32\) : 0\);/);
  assert.match(align, /CropLayer\.labelStack\(FIELD_LABEL_PX, cropMarkerPx\(\), gap\)/);
  assert.match(html, /if \(m\.planned\) el\.dataset\.planned = '1';/);
});

// Géraud, 2026-11-29: without PF data the field labels are the polygon
// labels; the marker stacks under them as under the worked-ground labels.
test('the crop marker stacks under the field label with or without PF outlines', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const align = html.slice(html.indexOf('function _alignCropLabels'), html.indexOf('\n}\n', html.indexOf('function _alignCropLabels')));
  assert.match(align, /querySelectorAll\('#layer-land-labels \.ground-label text, #layer-land-labels \.poly-label text'\)/);
  assert.match(align, /querySelector\(`#layer-land-labels :is\(\.ground-label, \.poly-label\)\[data-farmland="\$\{el\.dataset\.farmland\}"\]`\)/);
});

test('the planned outline alone marks a field with nothing planned', () => {
  const m = C.markerMarkup('#22c55e', '#000000', '', { halo: false, planned: true });
  assert.ok(m.startsWith(C.plannedOutline()), 'the planned marker is the outline, then the icon');
  assert.equal(C.plannedOutline().match(/<rect /g).length, 2);
});
