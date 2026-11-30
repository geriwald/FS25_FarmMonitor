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

// Géraud, 2026-11-30: option D with no background at all. The coloured
// glyph is the marker; on the map a light halo keeps it readable on any
// terrain, and an invisible disc keeps the whole box clickable.
test('markerMarkup draws the coloured glyph with no background, a light halo on the map', () => {
  const I = require('../../Server/static/lib/cropicons.js');
  const svg = C.markerMarkup('wheat');
  assert.doesNotMatch(svg, /<rect /, 'no diamond');
  assert.ok(svg.includes(I.glyph('wheat')), 'the coloured glyph, unchanged');
  const halo = svg.match(/<g transform="translate\(1\.6 1\.6\) scale\(1\.2\)" opacity="0\.85">([\s\S]*?)<\/g>/);
  assert.ok(halo, 'a white halo group');
  assert.equal(halo[1], I.silhouette('wheat', '#ffffff', C.HALO_GROW));
  assert.ok(svg.indexOf(halo[0]) < svg.indexOf(I.glyph('wheat')), 'the halo under the glyph');
  assert.match(svg, /^<circle cx="16" cy="16" r="16" fill="#000000" fill-opacity="0"\/>/, 'hit area first');
  // Off the map: the glyph alone.
  const plain = C.markerMarkup('wheat', { halo: false });
  assert.equal(plain, `<g transform="translate(1.6 1.6) scale(1.2)">${I.glyph('wheat')}</g>`);
});

test('off the map, a dark crop keeps a soft halo for the dark panels', () => {
  const I = require('../../Server/static/lib/cropicons.js');
  const m = C.markerMarkup('potato', { halo: false });
  assert.match(m, /opacity="0\.5"/);
  assert.ok(m.includes(I.silhouette('potato', '#ffffff', C.HALO_GROW)));
  assert.doesNotMatch(C.markerMarkup('wheat', { halo: false }), /opacity=/);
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

test('the glyph fills the 32-unit box, centred', () => {
  const m = C.markerMarkup('maize');
  const t = m.match(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"/);
  assert.ok(t, 'glyph group transform');
  assert.equal(+t[3], 1.2);
  assert.ok(Math.abs(+t[1] + 12 * +t[3] - 16) < 1e-9, 'glyph centred in the 32-unit box');
  assert.equal((m.match(/opacity="0\.85"/g) || []).length, 1, 'one halo, never two');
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

// Géraud, 2026-11-29: a planned crop is the normal icon, unchanged, inside a
// dashed outline that follows it. Without the diamond (2026-11-30) the
// outline follows the glyph itself: a band of its silhouette, cut into
// dashes by radial gaps, over a dark halo.
test('the planned marker is the normal crop icon inside a dashed outline that follows the glyph', () => {
  const I = require('../../Server/static/lib/cropicons.js');
  for (const halo of [true, false]) {
    const m = C.markerMarkup('wheat', { halo, planned: true });
    const icon = C.markerMarkup('wheat', { halo });
    assert.ok(m.endsWith(icon), 'the normal icon, drawn last, unchanged');
    const outline = m.slice(0, m.length - icon.length);
    assert.doesNotMatch(outline, /<rect [^>]*rotate\(45/, 'no diamond');
    const id = outline.match(/<mask id="(crop-plan-\d+)" maskUnits="userSpaceOnUse"/)[1];
    assert.ok(outline.includes(I.silhouette('wheat', '#ffffff', C.PLAN_OUT)), 'band: outer silhouette');
    assert.ok(outline.includes(I.silhouette('wheat', '#000000', C.PLAN_IN)), 'band: inner silhouette cut out');
    assert.match(outline, /stroke="#000000" stroke-width="1\.5"/, 'radial gaps make the dashes');
    assert.ok(outline.includes(`opacity="0.7">${I.silhouette('wheat', '#000000', C.PLAN_OUT + 0.8)}</g>`), 'a dark halo');
    assert.match(outline, new RegExp(`fill="#f8fafc" mask="url\\(#${id}\\)"`), 'the light dashes');
  }
  // Each marker its own mask: a hidden copy elsewhere never blanks it.
  const a = C.markerMarkup('oat', { planned: true }).match(/id="(crop-plan-\d+)"/)[1];
  const b = C.markerMarkup('oat', { planned: true }).match(/id="(crop-plan-\d+)"/)[1];
  assert.notEqual(a, b);
});

test('a planned marker keeps its outline clear of the field label above it', () => {
  // The highest glyph point (y 0.8 of 24) moved into the box, minus the dark
  // halo's reach (PLAN_OUT + 0.8 past the 0.525 outline), past the box top.
  assert.equal(C.RING_OVERHANG, Math.ceil((C.PLAN_OUT + 0.8 + 0.525) * 1.2 - (1.6 + 0.8 * 1.2)));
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

test('the planned outline alone marks a field with nothing planned: an empty dashed ring', () => {
  const o = C.plannedOutline();
  assert.equal(o.match(/<circle cx="16" cy="16" r="13"/g).length, 2, 'a dark halo, then the dashed line');
  assert.match(o, /stroke="#f8fafc" stroke-width="2" stroke-dasharray="4 3"/);

});
