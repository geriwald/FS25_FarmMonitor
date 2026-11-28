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

test('groups follow GROUP_ORDER, unknown groups after them in stacking order', () => {
  assert.deepEqual(M.GROUP_ORDER, ['land', 'soil', 'pf', 'icons', 'buildings', 'transport']);
  const groups = sample().groups();
  assert.deepEqual(groups.map(g => g.id), ['land', 'soil', 'buildings', 'transport', 'base', 'vehicles']);
  assert.deepEqual(groups.find(g => g.id === 'buildings').layers.map(l => l.id), ['buildings', 'pens']);
});

test('panelOrder orders the panel without touching the stacking order', () => {
  const r = M.createRegistry();
  r.register({ id: 'soil-weed', group: 'soil', order: 10, labelKey: 'w' });
  r.register({ id: 'crop-state', group: 'soil', order: 15, panelOrder: 9, labelKey: 'c' });
  r.register({ id: 'vehicles', group: 'icons', order: 70, labelKey: 'v' });
  r.register({ id: 'hotspots', group: 'icons', order: 66, panelOrder: 75, labelKey: 'h' });
  assert.deepEqual(r.layers().map(l => l.id), ['soil-weed', 'crop-state', 'hotspots', 'vehicles'], 'stacking unchanged');
  assert.deepEqual(r.groups().map(g => [g.id, g.layers.map(l => l.id)]),
    [['soil', ['crop-state', 'soil-weed']], ['icons', ['vehicles', 'hotspots']]]);
});

test('a changed default reaches the layers the player never touched, not the others', () => {
  const make = () => {
    const r = M.createRegistry();
    r.register({ id: 'yards', group: 'buildings', order: 53, defaultOn: true, formerDefaultOn: false, labelKey: 'y' });
    r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'f' });
    return r;
  };
  const r = make();
  // An entry saved before defaults were recorded: equal to the former default, so untouched.
  assert.equal(r.loadState(JSON.stringify({ yards: { on: false, opacity: 1 } })).yards.on, true);
  assert.equal(r.loadState(JSON.stringify({ fields: { on: false, opacity: 1 } })).fields.on, false, 'an old explicit choice stays');
  // Entries now record the default in force when they were written.
  const saved = JSON.parse(r.saveState({ yards: { on: true, opacity: 1 }, fields: { on: false, opacity: 1 } }));
  assert.deepEqual(saved.yards, { on: true, opacity: 1, d: true, od: 1 });
  assert.deepEqual(saved.fields, { on: false, opacity: 1, d: true, od: 1 });
  // Written at default: follows a later change of default. Changed by the player: kept.
  assert.equal(r.loadState(JSON.stringify({ fields: { on: false, opacity: 1, d: false } })).fields.on, true);
  assert.equal(r.loadState(JSON.stringify({ fields: { on: false, opacity: 1, d: true } })).fields.on, false);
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

// ── Map UI state (fm_mapUi): the legend card fold ──

test('UI state: defaults, round trip, and broken or foreign values ignored', () => {
  const d = M.loadUiState(null);
  assert.deepEqual(d, { legendCollapsed: false });
  const s = { legendCollapsed: true };
  assert.deepEqual(M.loadUiState(M.saveUiState(s)), s);
  assert.deepEqual(M.loadUiState('{not json'), d);
  assert.deepEqual(M.loadUiState(JSON.stringify({ legendCollapsed: 'yes', soilScanMode: 'all' })), d, 'the soil scan scope is gone');
  // The fields of the former legend sheet are dropped.
  assert.deepEqual(M.loadUiState(JSON.stringify({ legendOpen: ['a'], sheetOpen: true, sheetAll: true })), d);
});

// ── One label per plot (decision 12) ──────────────────────────────────────

test('a farmland label hides when Fields shows a field there, and only then', () => {
  assert.equal(M.farmlandLabelShown(true, true), false, 'Fields on, farmland with a field: only "Field N"');
  assert.equal(M.farmlandLabelShown(true, false), true, 'Fields on, farmland without a field (50): "Farmland N"');
  assert.equal(M.farmlandLabelShown(false, true), true, 'Fields off: "Farmland N"');
  assert.equal(M.farmlandLabelShown(false, false), true, 'Fields off, no field: "Farmland N"');
});

// ── Legend card: the panel's groups as headings, Ownership first ──────────

test('the legend card lists Ownership first, then the panel groups, layers in panel order', () => {
  const r = M.createRegistry();
  const L = () => [];
  r.register({ id: 'background', group: 'land', order: 0, defaultOn: true, labelKey: 'b' });
  r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'f', legend: L });
  r.register({ id: 'farmlands', group: 'land', order: 30, defaultOn: true, labelKey: 'fl', legend: L });
  r.register({ id: 'crop-state', group: 'soil', order: 15, panelOrder: 9, defaultOn: true, labelKey: 'c', legend: L });
  r.register({ id: 'soil-weed', group: 'soil', order: 10, defaultOn: true, labelKey: 'w', legend: L });
  r.register({ id: 'buildings', group: 'buildings', order: 50, defaultOn: true, labelKey: 'bu', legend: L });
  r.register({ id: 'vehicles', group: 'icons', order: 70, defaultOn: true, labelKey: 'v', legend: L });
  r.register({ id: 'hidden', group: 'icons', order: 71, defaultOn: false, labelKey: 'h', legend: L });
  r.registerLegend({ id: 'ownership', order: 29, labelKey: 'o', legend: L, when: ['farmlands', 'buildings'] });
  const card = r.legendCard(r.defaults());
  assert.deepEqual(card.map(g => [g.id, g.items.map(i => i.id)]), [
    ['ownership', ['ownership']], ['land', ['farmlands', 'fields']], ['soil', ['crop-state', 'soil-weed']],
    ['icons', ['vehicles']], ['buildings', ['buildings']]]);
});

// ── Intensity: a layer drawn in see-through paths reaches full opacity at 100 % ──

test('intensityFactor: 0 at 0 %, today\'s look at 50 %, four times at 100 %', () => {
  assert.equal(M.intensityFactor(0), 0);
  assert.equal(M.intensityFactor(0.5), 1);
  assert.equal(M.intensityFactor(0.25), 0.5);
  assert.equal(M.intensityFactor(1), 4);
});

test('an intensity layer starts at 50 %; an untouched saved 100 % follows, a chosen value stays', () => {
  const r = M.createRegistry();
  r.register({ id: 'soil-weed', group: 'soil', order: 10, labelKey: 'w', opacity: true, intensity: true });
  r.register({ id: 'background', group: 'land', order: 0, labelKey: 'b', opacity: true });
  assert.equal(r.defaults()['soil-weed'].opacity, 0.5);
  assert.equal(r.defaults().background.opacity, 1);
  assert.equal(r.loadState(JSON.stringify({ 'soil-weed': { on: true, opacity: 1 } }))['soil-weed'].opacity, 0.5, 'old untouched 100 %');
  assert.equal(r.loadState(JSON.stringify({ 'soil-weed': { on: true, opacity: 0.7 } }))['soil-weed'].opacity, 0.7);
  const saved = JSON.parse(r.saveState(r.defaults()));
  assert.equal(saved['soil-weed'].od, 0.5);
  assert.equal(r.loadState(JSON.stringify({ 'soil-weed': { on: true, opacity: 1, od: 0.5 } }))['soil-weed'].opacity, 1, 'a chosen 100 % stays');
});
