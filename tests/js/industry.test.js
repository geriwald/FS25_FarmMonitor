// Run from the repository root: node --test tests/js/industry.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../Server/static/lib/industry.js');

const report = {
  productionPoints: [{
    uniqueId: 'pp-1', sharedThroughput: true,
    inputs: [{ fillType: 'GRASS_WINDROW', days: 0.0000014 }, { fillType: 'CHAFF', days: null }],
    chains: [
      { id: 'hay', valueAddedPerInputLiter: 0.1696, marginPerMonthFullRate: 122088, costsKnown: true, ifSupplied: true,
        unpricedInputs: ['GRASS_WINDROW'],
        bottleneck: { kind: 'missingInputs', fillType: 'GRASS_WINDROW', days: 0.0000014 } },
      { id: 'pump', valueAddedPerInputLiter: null, marginPerMonthFullRate: -60, costsKnown: true, ifSupplied: false,
        unpricedOutputs: ['WATER'],
        bottleneck: { kind: 'input', fillType: 'GROUNDWATER', days: 99999.9 } },
      { id: 'old', valueAddedPerInputLiter: 0.5, marginPerMonthFullRate: 120, costsKnown: false, ifSupplied: false, bottleneck: null },
    ],
  }],
};

test('pointsById and chainFor find report entries', () => {
  const p = I.pointsById(report)['pp-1'];
  assert.equal(p.sharedThroughput, true);
  assert.equal(I.chainFor(p, { id: 'hay' }).marginPerMonthFullRate, 122088);
  assert.equal(I.chainFor(p, { id: 'missing' }), null);
  assert.equal(I.chainFor(undefined, { id: 'hay' }), null);
  assert.deepEqual(I.pointsById(null), {});
});

test('inputDays reads the days of one input', () => {
  const p = I.pointsById(report)['pp-1'];
  assert.equal(I.inputDays(p, 'GRASS_WINDROW'), 0.0000014);
  assert.equal(I.inputDays(p, 'CHAFF'), null);
  assert.equal(I.inputDays(p, 'NONE'), null);
});

test('economics leads with value per input litre and names what is not valued', () => {
  const p = I.pointsById(report)['pp-1'];
  assert.deepEqual(I.economics(I.chainFor(p, { id: 'hay' })), {
    valuePerLiter: 0.1696, cls: 'gain', fullRate: 122088, ifSupplied: true, costsKnown: true,
    unpricedInputs: ['GRASS_WINDROW'], unpricedOutputs: [],
  });
  const pump = I.economics(I.chainFor(p, { id: 'pump' }));
  assert.equal(pump.valuePerLiter, null);
  assert.equal(pump.cls, 'loss');
  assert.deepEqual(pump.unpricedOutputs, ['WATER']);
  assert.equal(I.economics(I.chainFor(p, { id: 'old' })).costsKnown, false);
  assert.equal(I.economics(null), null);
});

test('bottleneckLabel maps kinds to translation keys and days', () => {
  const p = I.pointsById(report)['pp-1'];
  assert.deepEqual(I.bottleneckLabel(I.chainFor(p, { id: 'hay' }).bottleneck),
    { key: 'productions.bnMissingInputs', fillType: 'GRASS_WINDROW', days: 0.0000014 });
  assert.equal(I.bottleneckLabel({ kind: 'noOutputSpace', fillType: 'SILAGE' }).key, 'productions.bnNoOutputSpace');
  assert.equal(I.bottleneckLabel({ kind: 'stopped' }).key, 'productions.bnStopped');
  assert.equal(I.bottleneckLabel({ kind: 'outputSpace', fillType: 'BUTTER', days: 30 }).key, 'productions.bnOutputSpace');
  assert.equal(I.bottleneckLabel(null), null);
});

test('daysLevel and roundDays match the animals badges', () => {
  const th = { daysWarn: 3, daysCrit: 1 };
  assert.equal(I.daysLevel(0.5, th), 'crit');
  assert.equal(I.daysLevel(2, th), 'warn');
  assert.equal(I.daysLevel(99999, th), 'ok');
  assert.equal(I.daysLevel(null, th), null);
  assert.equal(I.roundDays(0.0000014), '0.0');
  assert.equal(I.roundDays(12.6), '13');
});
