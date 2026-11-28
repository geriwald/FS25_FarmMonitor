// Run from the repository root: node --test tests/js/map-labels.test.js
// Field and farmland labels and the crop markers draw in one group above the
// buildings and pens, under roads, points of interest and vehicles; each
// layer keeps showing and hiding its own labels
// (spec: docs/specs/2026-11-28-map-layers-panel-design.md, decision 12).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
const fnBlock = name => { const m = html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`)); return m && m[0]; };
const orderOf = id => {
  const g = html.match(new RegExp(`<g id="layer-${id}" data-order="([\\d.]+)"`));
  if (g) return Number(g[1]);
  const r = html.match(new RegExp(`id: '${id}', group: '[a-z]+', order: ([\\d.]+)`));
  return r && Number(r[1]);
};

test('the labels group sits above buildings and pens, under roads, points of interest and vehicles', () => {
  const labels = orderOf('land-labels');
  assert.equal(labels, 55);
  for (const below of ['buildings', 'pens', 'fences', 'fields', 'farmlands', 'crops']) assert.ok(orderOf(below) < labels, below);
  for (const above of ['ai-roads', 'hotspots', 'vehicles']) assert.ok(orderOf(above) > labels, above);
});

test('each land layer writes its labels into its own sub-group of the labels group', () => {
  assert.match(fnBlock('mapLabelG'), /dataset\.layerOf = id/);
  for (const [fn, layer] of [['renderGroundFields', 'fields'], ['renderFieldPolygons', 'fields'],
    ['renderFarmlandOutlines', 'farmlands'], ['renderCrops', 'crops']]) {
    assert.match(fnBlock(fn), new RegExp(`mapLabelG\\('${layer}'\\)`), fn);
  }
  assert.doesNotMatch(fnBlock('renderGroundFields'), /g\.appendChild\(lg\)/);
  assert.doesNotMatch(fnBlock('renderFarmlandOutlines'), /g\.appendChild\(lg\)/);
});

test('a click on a label opens the field', () => {
  assert.match(fnBlock('renderGroundFields'), /_wireFieldClick\(lg, id\)/);
  assert.match(fnBlock('renderFarmlandOutlines'), /_wireFieldClick\(lg, id\)/);
});

test('farmland labels follow the one-label rule whenever fields or farmlands redraw or Fields toggles', () => {
  assert.match(fnBlock('_applyFarmlandLabels'), /MapLayers\.farmlandLabelShown\(fieldsOn, withField\.has\(el\.dataset\.farmland\)\)/);
  for (const fn of ['renderFarmlandOutlines', 'renderGroundFields', 'renderFieldPolygons']) assert.match(fnBlock(fn), /_applyFarmlandLabels\(\)/, fn);
  assert.match(html, /id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'map\.legendFields',\n  apply: \(\) => _applyFarmlandLabels\(\)/);
});
