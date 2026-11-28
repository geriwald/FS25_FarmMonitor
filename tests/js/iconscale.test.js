// Run from the repository root: node --test tests/js/iconscale.test.js
// One shared icon size for every map marker (vehicle badges, hitched tools,
// crop diamonds, place pins), scaled by the S / M / L setting.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../Server/static/lib/iconscale.js');

test('default sizes at M: vehicles 32, hitched tools 24, crops 32, places 32', () => {
  assert.deepEqual(['vehicle', 'tool', 'crop', 'poi'].map(k => S.size(k, 'M')), [32, 24, 32, 32]);
  assert.equal(S.size('vehicle'), 32, 'M by default');
});

test('S and L scale every size by 0.75 and 1.25', () => {
  assert.deepEqual(['vehicle', 'tool', 'crop', 'poi'].map(k => S.size(k, 'S')), [24, 18, 24, 24]);
  assert.deepEqual(['vehicle', 'tool', 'crop', 'poi'].map(k => S.size(k, 'L')), [40, 30, 40, 40]);
});

test('sizes at M stay multiples of 8 for clean scaling', () => {
  for (const k of Object.keys(S.BASE)) assert.equal(S.size(k, 'M') % 8, 0, k);
});

test('an unknown level falls back to M', () => {
  for (const v of ['XL', '', null, undefined]) assert.equal(S.level(v), 'M');
  assert.equal(S.level('L'), 'L');
});
