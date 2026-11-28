// Run from the repository root: node --test tests/js/map-crops.test.js
// The Crops layer is registered above the worked ground, off by default,
// with a colour-blind sub-layer (spec: docs/specs/2026-11-28-map-crop-layer-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const src = readFileSync('Server/static/dashboard.html', 'utf8');

test('the dashboard loads the crop libraries', () => {
  assert.match(src, /<script src="\/lib\/croplayer\.js"><\/script>/);
  assert.match(src, /<script src="\/lib\/cropicons\.js"><\/script>/);
});

test('Crops is registered at rank 42, off by default, with a colour-blind sub-layer', () => {
  assert.match(src, /id: 'crops', group: 'land', order: 42, defaultOn: false, labelKey: 'map\.layer\.crops'/);
  assert.match(src, /id: 'crops-colorblind', group: 'land', order: 42\.1, defaultOn: false, labelKey: 'map\.layer\.cropsColorBlind', parent: 'crops'/);
});

test('markers take the game colour and a contrasting pictogram, and keep their screen size', () => {
  const m = src.match(/function renderCrops\(g, ctx\) \{([\s\S]*?)\n\}/);
  assert.ok(m, 'renderCrops not found');
  assert.match(m[1], /CropLayer\.cropMarkers\(/);
  assert.match(m[1], /VehicleIcons\.inkOn\(/);
  assert.match(m[1], /CropIcons\.glyph\(CropIcons\.keyFor\(/);
  assert.match(m[1], /colorBlind/);
  const t = src.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/);
  assert.match(t[1], /\.crop-marker/);
  assert.match(t[1], /CropLayer\.markerVisible\(/);
});
