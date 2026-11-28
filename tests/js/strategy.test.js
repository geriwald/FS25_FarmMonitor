// Run from the repository root: node --test tests/js/strategy.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../Server/static/lib/strategy.js');

const report = { careMultiplierMeasured: false, priceMultiplierKnown: true, fields: [
  { farmlandId: 55, areaHa: 2.92, crops: [
    { crop: 'CARROT', marginPerHa: 32731.4, marginField: 95575.7, bestPeriod: 9 },
    { crop: 'SUGARBEET', marginPerHa: 31628, marginField: 92353.8, bestPeriod: 10 },
    { crop: 'PEA', marginPerHa: 30696, marginField: 89632.3, bestPeriod: 4 },
    { crop: 'WHEAT', marginPerHa: 2340.8, marginField: 6835.2, bestPeriod: 11 },
  ] },
] };

test('topCrops gives the best crops of a field, in server order', () => {
  assert.deepEqual(S.topCrops(report, 55, 3, false).map(c => c.crop), ['CARROT', 'SUGARBEET', 'PEA']);
  assert.deepEqual(S.topCrops(report, 99, 3, false), []);
  assert.deepEqual(S.topCrops(undefined, 55, 3, false), []);
});

test('topCrops can keep only the crops the farm can sow and harvest', () => {
  const r = JSON.parse(JSON.stringify(report));
  r.fields[0].crops[0].equipment = { withMyEquipment: false };
  r.fields[0].crops[1].equipment = { withMyEquipment: false };
  r.fields[0].crops[2].equipment = { withMyEquipment: true };
  r.fields[0].crops[3].equipment = { withMyEquipment: true };
  assert.deepEqual(S.topCrops(r, 55, 3, true).map(c => c.crop), ['PEA', 'WHEAT']);
});

test('equipmentLine names each need and flags what is not owned', () => {
  const e = { sow: { categories: ['PLANTER_SMALL'], owned: false }, harvest: { categories: [], owned: false } };
  assert.deepEqual(S.equipmentLine(e), { sow: 'PLANTER_SMALL', sowOwned: false, harvest: null, harvestOwned: false });
  assert.deepEqual(S.equipmentLine({ sow: { categories: [], owned: true, by: 'HR 6040' }, harvest: { categories: ['GRAINHEADER'], owned: null } }),
    { sow: 'HR 6040', sowOwned: true, harvest: 'GRAINHEADER', harvestOwned: null });
});

test('periodMonth maps a game period to its month (period 1 is March)', () => {
  assert.equal(S.periodMonth(1), 3);
  assert.equal(S.periodMonth(10), 12);
  assert.equal(S.periodMonth(11), 1);
  assert.equal(S.periodMonth(12), 2);
});

test('caveats name what the margin leaves out or does not know yet', () => {
  assert.deepEqual(S.caveats(report), ['machines', 'care']);
  // Measured: the margin says it includes the game's care bonus.
  assert.deepEqual(S.caveats({ careMultiplierMeasured: true, priceMultiplierKnown: false, fleetKnown: true }), ['machines', 'careBonus', 'price']);
  assert.deepEqual(S.caveats({ careMultiplierMeasured: true, priceMultiplierKnown: true, fleetKnown: false }), ['machines', 'careBonus', 'fleet']);
});
