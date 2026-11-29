// Run from the repository root: node --test tests/js/cropstatecolors.test.js
// The crop state layer takes the game's map colours (Lead, 2026-11-29): the
// MapOverlayGenerator FRUIT_COLOR* constants, linear RGB. The FS25 Lua
// mirror strips those constants (Dukefarming/FS25-lua-scripting
// base/MapOverlayGenerator.lua, lines 4-30 empty); the values are FS22's
// decompiled ones (freedom-farmer-fs22/FS22_decompile, version_1.1.1.0,
// scripts/gui/base/MapOverlayGenerator.lua lines 629-950), which match
// Géraud's capture of the FS25 legend colour for colour.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/cropstatecolors.js');

test('the classes take the game\'s legend colours', () => {
  const c = C.cropStateColors(false);
  assert.deepEqual(c.growing, ['#72b621', '#51951b', '#307415', '#0f520f'], 'FRUIT_COLORS_GROWING 2, 4, 6, 8: light to dark green');
  assert.equal(c.harvestReady, '#e4971e', 'FRUIT_COLORS_HARVEST: orange');
  assert.equal(c.preparation, '#da3c1d', 'FRUIT_COLOR_REMOVE_TOPS: red-orange');
  assert.equal(c.withered, '#6a3c1d', 'FRUIT_COLOR_WITHERED: brown');
  assert.equal(c.empty, '#8d5ba1', 'FRUIT_COLOR_CUT: purple');
});

test('colour-blind: the game\'s colour-blind variants', () => {
  const c = C.cropStateColors(true);
  assert.deepEqual(c.growing, ['#fff983', '#fff41e', '#c5b714', '#7f7509']);
  assert.equal(c.harvestReady, '#4368c9');
  assert.equal(c.preparation, '#9a9fb5');
  assert.equal(c.withered, '#615f55');
  assert.equal(c.empty, '#8d5ba1', 'the game keeps its purple');
});

test('growing takes the game\'s shade of its progress, light to dark', () => {
  const g = C.cropStateColors(false).growing;
  assert.equal(C.growingColor(0, false), g[0]);
  assert.equal(C.growingColor(0.3, false), g[1]);
  assert.equal(C.growingColor(0.6, false), g[2]);
  assert.equal(C.growingColor(1, false), g[3]);
});

const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
test('the dashboard paints the crop state with them, colour-blind aware', () => {
  const fn = name => (html.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  assert.match(html, /<script src="\/lib\/cropstatecolors\.js"><\/script>/);
  assert.match(fn('_cropStateColors'), /CropStateColors\.cropStateColors\(colorBlindOn\(\)\)/);
  assert.match(fn('_cropStateFill'), /CropStateColors\.growingColor\(/);
  assert.match(fn('_cropStatePalette'), /c\.growing/);
  assert.match(fn('applyColorBlind'), /renderCropState\(mapLayerG\('crop-state'\), _mapLayerCtx\(appData\), true\)/);
});
