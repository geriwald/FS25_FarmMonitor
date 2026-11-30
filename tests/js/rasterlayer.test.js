// Run from the repository root: node --test tests/js/rasterlayer.test.js
// Placement of a per-pixel raster on the map (spec:
// docs/specs/2026-11-28-map-crop-state-pixels-design.md): the terrain is the
// central half of the 1024-unit overview, a raster pixel covers its own area.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../Server/static/lib/rasterlayer.js');

test('the X-Raster-Rect header gives the crop rectangle and the source size', () => {
  assert.deepEqual(R.parseRect('100,200,300,260,4096'), { x0: 100, y0: 200, x1: 300, y1: 260, size: 4096 });
  assert.equal(R.parseRect(''), null);
  assert.equal(R.parseRect('1,2,3'), null);
  assert.equal(R.parseRect('1,2,3,4,0'), null);
});

test('a full raster covers the terrain, the central half of the overview', () => {
  assert.deepEqual(R.imageBox({ x0: 0, y0: 0, x1: 4096, y1: 4096, size: 4096 }), { x: 256, y: 256, width: 512, height: 512 });
});

test('a cropped raster sits where its pixels are, with no half-pixel shift', () => {
  // 1024-pixel source: one pixel is 0.5 map unit.
  assert.deepEqual(R.imageBox({ x0: 512, y0: 256, x1: 528, y1: 260, size: 1024 }), { x: 512, y: 384, width: 8, height: 2 });
});

test('the palette goes in the URL as hex without #, in the given order', () => {
  assert.equal(R.paletteParam(['#ff0000', '#00FF00', '0000ff']), 'ff0000,00ff00,0000ff');
});

test('a full-resolution soil raster (0.5 m pixels, 4096 side) fills the same box as its 2 m cells did', () => {
  const fine = R.parseRect('1736,0,2848,1080,4096');
  const coarse = R.parseRect('434,0,712,270,1024');
  assert.deepEqual(R.imageBox(fine), R.imageBox(coarse));
  assert.deepEqual(R.imageBox(fine), { x: 473, y: 256, width: 139, height: 135 });
});
