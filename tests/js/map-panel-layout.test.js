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
  assert.deepEqual(groups.map(g => g[0]), ['land', 'soil', 'pf', 'icons', 'buildings', 'transport']);
  assert.deepEqual(groups[0][1], ['background', 'farmlands', 'fields', 'field-polygons']);
});

// Géraud, 2026-11-29: one « Véhicules » switch shows or hides the vehicles;
// how they are drawn lives in Settings › Display › Vehicle representation.
test('Icons, flat and in this order: size, crops, vehicles, places, player names, follow the player', () => {
  assert.deepEqual(panel()[3][1], ['crops', 'vehicle-pins', 'hotspots', 'player-labels', 'follow-player']);
  assert.match(fn('buildMapLayersPanel'), /icons: _iconSizeHtml/);
  assert.match(fn('_iconSizeHtml'), /setMapIconLevel/);
  for (const id of ['vehicle-pins', 'hotspots', 'player-labels', 'crops'])
    assert.equal(field(id, 'parent'), undefined, `${id} has no parent box`);
  assert.doesNotMatch(html, /mapLayers\.register\(\{\s*id: 'vehicles(-icons|-footprint)?',/, 'no icons or outlines switch, no parent box');
  assert.doesNotMatch(html, /data-layer-of="vehicles"/);
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8'));
  assert.deepEqual([fr.map.iconSize, fr.map.layer.crops, fr.fleet.legendSection, fr.map.layer.hotspots, fr.map.layer.playerLabels],
    ['Taille', 'Cultures', 'Véhicules', 'Points d’intérêt', 'Nom des joueurs']);
  assert.match(reg('vehicle-pins'), /labelKey: 'fleet\.legendSection'/);
  assert.equal(field('vehicle-pins', 'defaultOn'), 'true');
});

test('the Vehicles switch off: no vehicle is drawn, in any representation', () => {
  assert.match(fn('refreshVehicleMarkers'), /document\.getElementById\('layer-vehicle-badges'\)\.style\.display = mapLayerVisible\('vehicle-pins'\) \? '' : 'none';/);
  assert.match(fn('applyFootprintVisibility'), /const show = mapLayerVisible\('vehicle-pins'\)\s*&& VehicleRep\.footprintShown\(vehicleRep\(\),/);
});

test('Crop state comes first in the soil group', () => {
  assert.deepEqual(panel()[1][1], ['crop-state', 'soil-weed']);
});

test('the original boundaries and the vehicle options sit at the level of their parent', () => {
  assert.equal(field('field-polygons', 'flat'), 'true');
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
  assert.match(reg('farmlands'), /legend: \(\) => \[\[_symDashRect\(/);
  assert.match(html, /const _symDashRect = /);
});

test('legend entries carry no owner colour in brackets, in any language', () => {
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const items = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).map.legendItem;
    for (const [k, v] of Object.entries(items)) assert.doesNotMatch(v, /[(（]/, `${lang} ${k}: ${v}`);
  }
});

test('soil, PF and crop state: the slider sets the group opacity, the steps are solid (Lead, 2026-11-29)', () => {
  for (const pat of [/id: 'soil-' \+ name, group: 'soil'[^\n]*intensity: true/, /id: name, group: 'pf'[^\n]*intensity: true/, /id: 'crop-state'[^\n]*intensity: true/])
    assert.match(html, pat, 'they still start at 50 %');
  const apply = fn('applyMapLayers');
  assert.match(apply, /const op = l\.opacity \? String\(state\[l\.id\]\.opacity\) : '';/);
  assert.ok(!/--k|_intensity|intensityFactor/.test(html), 'no per-path intensity left');
  assert.ok(!/fillOpacity|fill-opacity', String/.test(fn('renderSoilLayerData') + fn('_pfPath') + fn('renderCropStateFill')), 'steps are drawn solid');
  assert.match(fn('renderSoilLayerData'), /BandFill\.exclusiveSteps\(/);
  assert.match(fn('renderPFLayer'), /BandFill\.exclusiveSteps\(/);
});

// Lead's reader review: original boundaries must not look like farmlands; Traffic sits flat.
test('original boundaries have their own style, on the map and in the legend', () => {
  const L = require('../../Server/static/lib/landstyle.js');
  assert.deepEqual(L.LAND_STYLE.original, { stroke: 'rgba(203,213,225,0.75)', widthPx: 1, dash: [6, 3] });
  assert.notDeepEqual(L.LAND_STYLE.original.dash, L.LAND_STYLE.farmland.dash);
  assert.match(html, /#layer-fields\.ground-mode polygon \{ fill: none !important; stroke: rgba\(203,213,225,0\.75\) !important; stroke-opacity: 1; stroke-width: calc\(1px \/ var\(--map-zoom, 1\)\) !important; stroke-dasharray: calc\(6px \/ var\(--map-zoom, 1\)\) calc\(3px \/ var\(--map-zoom, 1\)\); \}/);
  assert.match(reg('field-polygons'), /_symDashRect\(LandStyle\.LAND_STYLE\.original\.stroke, LandStyle\.LAND_STYLE\.original\.dash\)/);
  assert.match(reg('farmlands'), /_symDashRect\(Ownership\.OWNERSHIP_COLORS\.own, LandStyle\.LAND_STYLE\.farmland\.dash\)/);
});

test('Traffic sits at the level of AI worker roads', () => {
  assert.equal(field('ai-traffic', 'flat'), 'true');
});
