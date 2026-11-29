// Run from the repository root: node --test tests/js/stonepick.test.js
// Can the stones of a field be picked in its current state? A stone picker
// takes stone levels 2-4 only on stubble tillage, cultivated, seedbed or
// ploughed ground (FS22 FSDensityMapUtil.updateStonePickerArea, called the
// same way by FS25's StonePicker.lua). Field 53 (Géraud, 2026-11-29): grass
// full of stones, 184 kg picked.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../Server/static/lib/stonepick.js');

const opts = { minPct: 0.5 };
const field = (o) => ({ stonePct: 1, fruitType: '', growthStage: 0, cut: false, ...o });

test('no advice without stones, or with fewer than the threshold', () => {
  assert.equal(S.advice(field({ stonePct: 0, fruitType: 'GRASS', growthStage: 3 }), opts), null);
  assert.equal(S.advice(field({ stonePct: 0.2, fruitType: 'GRASS', growthStage: 3 }), opts), null);
  assert.equal(S.advice(null, opts), null);
});

test('ground type exported: grass full of stones cannot be picked (field 53)', () => {
  const a = S.advice(field({ stonePct: 0.97, stonePickablePct: 0, stoneGrassPct: 0.97, fruitType: 'WHEAT', growthStage: 2 }), opts);
  assert.deepEqual(a, { reason: 'grass', key: 'fields.stoneNoPickGrass', source: 'ground' });
});

test('ground type exported: stones on worked soil can be picked, whatever the centre crop', () => {
  assert.equal(S.advice(field({ stonePickablePct: 1, stoneGrassPct: 0, fruitType: 'GRASS', growthStage: 3 }), opts), null);
  // More than half of the stones pickable: the picker has work to do.
  assert.equal(S.advice(field({ stonePct: 2, stonePickablePct: 1.2, stoneGrassPct: 0.8 }), opts), null);
});

test('ground type exported, not grass: the centre crop tells the next step', () => {
  const growing = S.advice(field({ stonePickablePct: 0, stoneGrassPct: 0, fruitType: 'WHEAT', growthStage: 4 }), opts);
  assert.equal(growing.reason, 'crop');
  assert.equal(growing.source, 'ground');
  const stubble = S.advice(field({ stonePickablePct: 0, stoneGrassPct: 0, fruitType: 'WHEAT', growthStage: 10, cut: true }), opts);
  assert.equal(stubble.reason, 'stubble');
  // Empty centre, but the ground is not sowable (rolled seedbed, untouched).
  const soil = S.advice(field({ stonePickablePct: 0, stoneGrassPct: 0 }), opts);
  assert.deepEqual(soil, { reason: 'soil', key: 'fields.stoneNoPickSoil', source: 'ground' });
});

test('no ground type (older mod): derived from the crop at the field centre', () => {
  assert.deepEqual(S.advice(field({ fruitType: 'GRASS', growthStage: 3 }), opts),
    { reason: 'grass', key: 'fields.stoneNoPickGrass', source: 'crop' });
  assert.equal(S.advice(field({ fruitType: 'MEADOW', growthStage: 5, cut: true }), opts).reason, 'grass');
  assert.equal(S.advice(field({ fruitType: 'WHEAT', growthStage: 2 }), opts).reason, 'crop');
  assert.equal(S.advice(field({ fruitType: 'WHEAT', growthStage: 8, harvestReady: true }), opts).reason, 'crop');
  assert.equal(S.advice(field({ fruitType: 'WHEAT', growthStage: 10, cut: true }), opts).reason, 'stubble');
  // Empty centre: worked or not, the data cannot say; no advice.
  assert.equal(S.advice(field({}), opts), null);
  assert.equal(S.advice(field({ fruitType: 'WHEAT', growthStage: 0 }), opts), null);
});

test('every reason has its key', () => {
  for (const r of ['grass', 'crop', 'stubble', 'soil']) assert.match(S.KEYS[r], /^fields\.stoneNoPick/);
});
