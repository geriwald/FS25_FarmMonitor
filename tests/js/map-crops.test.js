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

test('Crops is registered at rank 42, off by default', () => {
  assert.match(src, /id: 'crops', group: 'icons', order: 42, defaultOn: false, labelKey: 'map\.layer\.crops'/);
});

// Géraud, 2026-11-30: the coloured glyph with no background; it carries its
// own colours, so the layer waits for no colour table.
test('markers are the coloured pictogram, need no colour table, and keep their screen size', () => {
  const m = src.match(/function renderCrops\(g, ctx\) \{([\s\S]*?)\n\}/);
  assert.ok(m, 'renderCrops not found');
  assert.match(m[1], /CropLayer\.cropMarkers\(/);
  assert.match(m[1], /CropLayer\.markerMarkup\(m\.crop, \{ planned: !!m\.planned \}\)/);
  assert.doesNotMatch(m[1], /cropState\.colors|inkOn|colorBlind/);
  const t = src.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/);
  assert.match(t[1], /\.crop-marker/);
  assert.match(t[1], /CropLayer\.markerVisible\(/);
});

test('crop markers sit under the field label, the pair centred (Géraud, 2026-11-29)', () => {
  const fn = name => (src.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  assert.match(fn('renderGroundFields'), /lg\.dataset\.farmland = id/);
  assert.match(fn('renderGroundFields'), /_alignCropLabels\(\)/);
  assert.match(fn('renderCrops'), /_alignCropLabels\(\)/);
  const align = fn('_alignCropLabels');
  assert.match(align, /CropLayer\.labelStack\(/);
  assert.match(align, /setAttribute\('y', '0'\)/, 'Crops off: the label recentres');
  assert.match(src, /id: 'crops'[\s\S]*?onToggle: \(\) => _alignCropLabels\(\)/);
});

test('colour-blind colours are one global setting, not a Crops sub-layer (Géraud, 2026-11-28)', () => {
  assert.doesNotMatch(src, /id: 'crops-colorblind'/);
  assert.match(src, /function colorBlindOn\(\) \{\s*return globalSettings\?\.colorBlind === true;\s*\}/);
  const fn = name => (src.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  assert.match(fn('renderPFLayer'), /colorBlindOn\(\)/);
  assert.match(src, /id="cfg-colorblind"/);
});

// A PF layer restored on at load (fm_mapLayers), never clicked, must still
// claim the live PF export: the presence reads the registry's effective
// state at every heartbeat, not a set filled by toggle events (Lead,
// 2026-11-28).
test('the presence claims live PF from the layers visible in the registry', () => {
  const fn = (src.match(/function sendSoilPresence\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  assert.match(fn, /pfLayers: Object\.keys\(PF_LAYER_META\)\.filter\(n => mapLayerVisible\(n\)\)\.length/);
  assert.match(src, /setInterval\(sendSoilPresence, 15000\)/);
});
