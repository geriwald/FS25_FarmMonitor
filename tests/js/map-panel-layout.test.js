// Run from the repository root: node --test tests/js/map-panel-layout.test.js
// Géraud's layout of the layer panel (spec map-layers-panel, decision 13).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const M = require('../../Server/static/lib/maplayers.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};
const reg = id => {
  const i = html.search(new RegExp(`mapLayers\\.register\\(\\{\\s*id: '${id}'`));
  assert.ok(i >= 0, `${id} registered`);
  const line = html.slice(i, html.indexOf('\n', i));
  return line.trimEnd().endsWith('});') ? line : html.slice(i, html.indexOf('\n});', i));
};
const field = (id, name) => (reg(id).match(new RegExp(`${name}: ('[\\w-]+'|true|false|[\\d.]+)`)) || [])[1];

// The panel as the dashboard builds it, with the loops' layers stubbed in.
function panel() {
  const r = M.createRegistry();
  const re = /mapLayers\.register\(\{\s*id: '([a-z0-9-]+)', group: '([a-z]+)', order: ([\d.]+)/g;
  for (const m of html.matchAll(re)) {
    const po = field(m[1], 'panelOrder');
    r.register({ id: m[1], group: m[2], order: +m[3], labelKey: 'k', panelOrder: po === undefined ? undefined : +po });
  }
  r.register({ id: 'soil-weed', group: 'soil', order: 10, labelKey: 'k' });
  r.register({ id: 'pf_ph', group: 'pf', order: 20, labelKey: 'k' });
  return r.groups().map(g => [g.id, g.layers.map(l => l.id)]);
}

test('Land comes first, with the background, farmlands, fields and original boundaries', () => {
  const groups = panel();
  assert.deepEqual(groups.map(g => g[0]), ['land', 'icons', 'soil', 'pf', 'buildings', 'transport']);
  assert.deepEqual(groups[0][1], ['background', 'farmlands', 'fields', 'field-polygons']);
});

test('Icons holds the icon size, crops, vehicles with their options, and points of interest', () => {
  assert.deepEqual(panel()[1][1], ['crops', 'vehicles', 'player-labels', 'vehicles-footprint', 'vehicles-icons', 'hotspots']);
  assert.match(fn('buildMapLayersPanel'), /icons: _iconSizeHtml/);
  assert.match(fn('_iconSizeHtml'), /setMapIconLevel/);
});

test('Crop state comes first in the soil group', () => {
  assert.deepEqual(panel()[2][1], ['crop-state', 'soil-weed']);
});

test('the original boundaries and the vehicle options sit at the level of their parent', () => {
  for (const id of ['field-polygons', 'player-labels', 'vehicles-footprint', 'vehicles-icons']) assert.equal(field(id, 'flat'), 'true', id);
  assert.match(fn('_mapLayerRowHtml'), /l\.parent && !l\.flat \? ' sub' : ''/);
});

test('Buildings is one box: buildings, pens, fences and yards together, no sub-option', () => {
  for (const id of ['pens', 'fences', 'yards']) assert.doesNotMatch(html, new RegExp(`mapLayers\\.register\\(\\{\\s*id: '${id}'`), id);
  assert.doesNotMatch(html, /hide-pens|hide-fences|show-yards/);
  assert.deepEqual(panel().find(g => g[0] === 'buildings')[1], ['buildings']);
});

test('yards are a very light fill in the owner colour, without a stroke', () => {
  const css = html.match(/#layer-buildings path\.building-yards \{[^}]*\}/)[0];
  assert.match(css, /stroke: none/);
  const op = +css.match(/fill-opacity: ([\d.]+)/)[1];
  assert.ok(op >= 0.08 && op <= 0.12, `fill-opacity ${op}`);
  assert.match(html, /el\.setAttribute\('fill', color\);\n\s*el\.classList\.add\('building-yards'\)/);
});

test('the soil scan scope button is gone, the scan stays on the owned fields', () => {
  for (const name of ['_toggleSoilScanMode', '_soilScanControlsHtml', '_soilScanMode', 'soil-scan-mode-btn', 'soilScan.setMode'])
    assert.doesNotMatch(html, new RegExp(name.replace('.', '\\.')), name);
});

test('the farmland legend is a small dashed square', () => {
  assert.match(reg('farmlands'), /legend: \(\) => \[\[_symSquare\(`1px dashed /);
  assert.match(html, /const _symSquare = /);
});

test('legend entries carry no owner colour in brackets, in any language', () => {
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const items = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).map.legendItem;
    for (const [k, v] of Object.entries(items)) assert.doesNotMatch(v, /[(（]/, `${lang} ${k}: ${v}`);
  }
});
