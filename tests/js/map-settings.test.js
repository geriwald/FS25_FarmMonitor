// Run from the repository root: node --test tests/js/map-settings.test.js
// Every map setting survives a reload: each layer and sub-layer of the panel
// (on/off and opacity, in fm_mapLayers) and the icon size (its own key).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const M = require('../../Server/static/lib/maplayers.js');
const S = require('../../Server/static/lib/iconscale.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');

// The registry as the dashboard builds it: static registrations, plus the soil
// and precision farming layers registered in loops.
function dashboardRegistry() {
  const r = M.createRegistry();
  const re = /mapLayers\.register\(\{\s*id: '([a-z0-9-]+)',[^}]*?defaultOn: (true|false)/g;
  for (const m of html.matchAll(re)) r.register({ id: m[1], group: 'g', order: 0, defaultOn: m[2] === 'true', labelKey: 'k' });
  const keys = name => Object.keys(Function(`return ${html.match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n\\});`))[1]}`)());
  for (const k of keys('SOIL_LAYER_META')) r.register({ id: 'soil-' + k, group: 'soil', order: 0, defaultOn: false, labelKey: 'k', opacity: true });
  for (const k of keys('PF_LAYER_META')) r.register({ id: k, group: 'pf', order: 0, defaultOn: false, labelKey: 'k', opacity: true });
  return r;
}

test('the panel settings named by Géraud are all registry layers', () => {
  const ids = dashboardRegistry().layers().map(l => l.id);
  for (const id of ['vehicles-icons', 'vehicles-footprint', 'player-labels', 'ai-traffic', 'yards', 'field-polygons',
    // crops-colorblind became the global colour-blind setting (Géraud, 2026-11-28).
    'hotspots', 'background', 'soil-weed', 'pf_ph']) assert.ok(ids.includes(id), id);
});

test('every layer, sub-layer and opacity survives a save and a reload', () => {
  const r = dashboardRegistry();
  const state = r.defaults();
  for (const id of Object.keys(state)) state[id] = { on: !state[id].on, opacity: 0.4 };   // nothing left at default
  const reloaded = r.loadState(r.saveState(state));
  assert.deepEqual(reloaded, state);
});

test('player names are off by default', () => {
  assert.equal(dashboardRegistry().defaults()['player-labels'].on, false);
});

test('the icon size survives a reload and defaults to M', () => {
  assert.match(html, /localStorage\.setItem\(MAP_ICON_LEVEL_KEY, IconScale\.level\(level\)\)/);
  assert.match(html, /IconScale\.level\(localStorage\.getItem\(MAP_ICON_LEVEL_KEY\)\)/);
  for (const l of ['S', 'M', 'L']) assert.equal(S.level(l), l);
  assert.equal(S.level(null), 'M', 'nothing stored: M');
});

test('the panel and legend sheet UI state survives a reload (fm_mapUi)', () => {
  const M = require('../../Server/static/lib/maplayers.js');
  const ui = { legendOpen: ['fields', 'crop-state'], sheetOpen: true, sheetAll: true, soilScanMode: 'all' };
  assert.deepEqual(M.loadUiState(M.saveUiState(ui)), ui);
  assert.match(html, /MapLayers\.loadUiState\(_lsGet\('fm_mapUi'\)\)/);
  for (const field of ['legendOpen', 'sheetOpen', 'sheetAll', 'soilScanMode'])
    assert.match(html, new RegExp(`_mapUi\\.${field} = `), `${field} is saved when it changes`);
  assert.match(html, /if \(_mapUi\.sheetOpen\) openLegendSheet\(\)/);
});
