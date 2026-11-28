// Run from the repository root: node --test tests/js/maplayers.test.js
// Spec: docs/specs/2026-11-28-map-layers-panel-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../Server/static/lib/maplayers.js');

function sample() {
  const r = M.createRegistry();
  // Registered out of order on purpose.
  r.register({ id: 'hotspots', group: 'transport', order: 66, defaultOn: true, labelKey: 'map.layer.hotspots' });
  r.register({ id: 'background', group: 'base', order: 0, defaultOn: true, labelKey: 'map.layer.background' });
  r.register({ id: 'soil-weed', group: 'soil', order: 10, defaultOn: false, labelKey: 'map.layer.weed', opacity: true });
  r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'map.layer.fields' });
  r.register({ id: 'farmlands', group: 'land', order: 30, defaultOn: false, labelKey: 'map.layer.farmlands' });
  r.register({ id: 'buildings', group: 'buildings', order: 50, defaultOn: true, labelKey: 'map.layer.buildings' });
  r.register({ id: 'pens', group: 'buildings', order: 51, defaultOn: true, labelKey: 'map.layer.pens', parent: 'buildings' });
  r.register({ id: 'vehicles', group: 'vehicles', order: 70, defaultOn: true, labelKey: 'map.layer.vehicles' });
  return r;
}

test('layers come back in stacking order, whatever the registration order', () => {
  assert.deepEqual(sample().layers().map(l => l.id),
    ['background', 'soil-weed', 'farmlands', 'fields', 'buildings', 'pens', 'hotspots', 'vehicles']);
});

test('a duplicate id is refused', () => {
  const r = sample();
  assert.throws(() => r.register({ id: 'fields', group: 'land', order: 41, defaultOn: true, labelKey: 'x' }), /fields/);
});

test('a layer needs an id, a group, an order and a label', () => {
  const r = M.createRegistry();
  assert.throws(() => r.register({ group: 'land', order: 1, labelKey: 'x' }), /id/);
  assert.throws(() => r.register({ id: 'a', group: 'land', labelKey: 'x' }), /order/);
});

test('defaults: background, fields, buildings, vehicles and points of interest on', () => {
  const d = sample().defaults();
  assert.deepEqual(Object.keys(d).filter(id => d[id].on).sort(),
    ['background', 'buildings', 'fields', 'hotspots', 'pens', 'vehicles']);
  assert.equal(d['soil-weed'].opacity, 1);
});

test('saved state: round trip, missing ids take their default, unknown ids are dropped', () => {
  const r = sample();
  const state = r.defaults();
  state.fields.on = false;
  state['soil-weed'] = { on: true, opacity: 0.4 };
  const back = r.loadState(r.saveState(state));
  assert.equal(back.fields.on, false);
  assert.equal(back['soil-weed'].opacity, 0.4);

  const partial = r.loadState(JSON.stringify({ farmlands: { on: true }, ghost: { on: true } }));
  assert.equal(partial.farmlands.on, true);
  assert.equal(partial.vehicles.on, true, 'missing id takes its default');
  assert.equal(partial.ghost, undefined, 'unknown id dropped');
  assert.equal(partial.farmlands.opacity, 1, 'missing opacity defaults to 1');
});

test('broken saved state gives the defaults', () => {
  const r = sample();
  assert.deepEqual(r.loadState('{not json'), r.defaults());
  assert.deepEqual(r.loadState(null), r.defaults());
  assert.deepEqual(r.loadState('[1,2]'), r.defaults());
});

test('a sub-layer is effective only when its parent is on', () => {
  const r = sample();
  const state = r.defaults();
  assert.equal(r.isVisible(state, 'pens'), true);
  state.buildings.on = false;
  assert.equal(r.isVisible(state, 'pens'), false);
  assert.equal(r.isVisible(state, 'nope'), false);
});

test('PF layers clip to the fields when Fields is on, else to the farmlands', () => {
  const r = sample();
  const state = r.defaults();
  assert.equal(r.pfClipTarget(state), 'fields');
  state.fields.on = false;
  assert.equal(r.pfClipTarget(state), 'farmlands');
});

test('groups keep their panel order and list their layers', () => {
  const groups = sample().groups();
  assert.deepEqual(groups.map(g => g.id), ['base', 'soil', 'land', 'buildings', 'transport', 'vehicles']);
  assert.deepEqual(groups.find(g => g.id === 'buildings').layers.map(l => l.id), ['buildings', 'pens']);
});

// ── Legend sheet ──────────────────────────────────────────────────────────

function withLegends() {
  const r = M.createRegistry();
  const L = id => () => `<${id}>`;
  r.register({ id: 'vehicles', group: 'vehicles', order: 70, defaultOn: true, labelKey: 'v', legend: L('vehicles') });
  r.register({ id: 'background', group: 'base', order: 0, defaultOn: true, labelKey: 'b' });
  r.register({ id: 'farmlands', group: 'land', order: 30, defaultOn: false, labelKey: 'fl', legend: L('farmlands') });
  r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'f', legend: L('fields') });
  r.register({ id: 'buildings', group: 'buildings', order: 50, defaultOn: true, labelKey: 'bu', legend: L('buildings') });
  r.register({ id: 'pens', group: 'buildings', order: 51, defaultOn: true, labelKey: 'p', parent: 'buildings', legend: L('pens') });
  r.registerLegend({ id: 'ownership', order: 29, labelKey: 'o', legend: L('ownership'), when: ['farmlands', 'buildings'] });
  return r;
}
const ids = sheet => sheet.flatMap(g => g.items.map(i => i.id));

test('the legend sheet lists the visible layers with a legend, in stacking order', () => {
  const r = withLegends();
  const sheet = r.legendSheet(r.defaults());
  assert.deepEqual(ids(sheet), ['ownership', 'fields', 'buildings', 'pens', 'vehicles']);
  assert.deepEqual(sheet.map(g => g.id), ['ownership', 'land', 'buildings', 'vehicles']);
  assert.equal(sheet[1].items[0].legend(), '<fields>');
});

test('a layer without a legend, or hidden, or under a hidden parent, is left out', () => {
  const r = withLegends();
  const state = r.defaults();
  state.buildings.on = false;
  assert.deepEqual(ids(r.legendSheet(state)), ['fields', 'vehicles']);
});

test('a legend entry shows when one of its layers is visible', () => {
  const r = withLegends();
  const state = r.defaults();
  state.buildings.on = false;
  state.farmlands.on = true;
  assert.deepEqual(ids(r.legendSheet(state)), ['ownership', 'farmlands', 'fields', 'vehicles']);
});

test('show all lists every legend whatever the state', () => {
  const r = withLegends();
  const state = r.defaults();
  for (const id of Object.keys(state)) state[id].on = false;
  assert.deepEqual(ids(r.legendSheet(state, { all: true })), ['ownership', 'farmlands', 'fields', 'buildings', 'pens', 'vehicles']);
});

test('a legend entry needs an id that no layer uses', () => {
  const r = withLegends();
  assert.throws(() => r.registerLegend({ id: 'fields', order: 1, labelKey: 'x', legend: () => '', when: [] }), /fields/);
});

// ── Panel and legend sheet UI state (fm_mapUi) ────────────────────────────

test('UI state: defaults, round trip, and broken or foreign values ignored', () => {
  const d = M.loadUiState(null);
  assert.deepEqual(d, { legendOpen: [], sheetOpen: false, sheetAll: false, soilScanMode: 'owned' });
  const s = { legendOpen: ['fields', 'vehicles'], sheetOpen: true, sheetAll: true, soilScanMode: 'all' };
  assert.deepEqual(M.loadUiState(M.saveUiState(s)), s);
  assert.deepEqual(M.loadUiState('{not json'), d);
  assert.deepEqual(M.loadUiState(JSON.stringify({ legendOpen: 'x', sheetOpen: 'yes', soilScanMode: 'everything' })), d);
  assert.deepEqual(M.loadUiState(JSON.stringify({ legendOpen: ['a', 3] })).legendOpen, ['a']);
});

// ── One label per plot (decision 12) ──────────────────────────────────────

test('a farmland label hides when Fields shows a field there, and only then', () => {
  assert.equal(M.farmlandLabelShown(true, true), false, 'Fields on, farmland with a field: only "Field N"');
  assert.equal(M.farmlandLabelShown(true, false), true, 'Fields on, farmland without a field (50): "Farmland N"');
  assert.equal(M.farmlandLabelShown(false, true), true, 'Fields off: "Farmland N"');
  assert.equal(M.farmlandLabelShown(false, false), true, 'Fields off, no field: "Farmland N"');
});
