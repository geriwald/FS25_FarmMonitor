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

test('buyLine: the equipment to buy, its payback and the amortised margin', () => {
  // The MF 8570 with its header, the oracle of 2026-11-28.
  const c = { crop: 'WHEAT', marginPerHa: 5000, amortisedMarginPerHa: 4589.04, paybackHarvests: 4,
    toBuy: { items: [{ name: 'MF 8570 header', price: 30000 }, { name: 'MF 8570', price: 104500 }], cost: 134500, available: true } };
  assert.deepEqual(S.buyLine(c), { cost: 134500, items: ['MF 8570 header', 'MF 8570'], payback: 4, amortised: 4589.04, available: true });
  assert.deepEqual(S.buyLine({ marginPerHa: 900, toBuy: { items: null, cost: 0, available: true } }),
    { cost: 0, items: [], payback: 0, amortised: 900, available: true }, 'nothing to buy: the gross margin');
  assert.equal(S.buyLine({ marginPerHa: 900 }), null, 'no catalogue: no line');
  assert.equal(S.buyLine({ marginPerHa: -10, paybackHarvests: -1, toBuy: { items: [{ name: 'x', price: 1 }], cost: 1, available: true } }).payback, -1);
});

test('caveats: with the equipment cost known, only running costs are left out', () => {
  assert.deepEqual(S.caveats({ equipmentCostKnown: true }), ['running']);
  assert.deepEqual(S.caveats({}), ['machines']);
});

test('timeLine: the sowing period first when the crop cannot be sown now, then the sale', () => {
  assert.deepEqual(S.timeLine({ bestPeriod: 9 }), [{ key: 'strategy.sellIn', period: 9 }]);
  assert.deepEqual(S.timeLine({ bestPeriod: 9, sowPeriod: 1 }),
    [{ key: 'strategy.sowFrom', period: 1 }, { key: 'strategy.sellIn', period: 9 }]);
});

test('cycleLine: several harvests a year, or a cycle of several years', () => {
  assert.equal(S.cycleLine({}), null);
  assert.deepEqual(S.cycleLine({ harvests: 2 }), { key: 'strategy.harvestsPerYear', n: 2 });
  assert.deepEqual(S.cycleLine({ harvests: 3, cycleYears: 3 }), { key: 'strategy.cycle', n: 3, years: 3 });
});

test('timeLine: a crop that cannot be stored sells at harvest, without a month', () => {
  assert.deepEqual(S.timeLine({ bestPeriod: 4, soldAtHarvest: true }), [{ key: 'strategy.sellAtHarvest' }]);
  assert.deepEqual(S.timeLine({ bestPeriod: 4, sowPeriod: 1, soldAtHarvest: true }),
    [{ key: 'strategy.sowFrom', period: 1 }, { key: 'strategy.sellAtHarvest' }]);
});

test('plantLine: the planting material when it is not seeds, or that it must be planned', () => {
  assert.equal(S.plantLine({}), null);
  assert.deepEqual(S.plantLine({ seedFillType: 'POTATO' }), { key: 'strategy.plantingMaterial', fillType: 'POTATO' });
  assert.deepEqual(S.plantLine({ seedFillType: 'RICESAPLINGS', seedCostUnknown: true }), { key: 'strategy.plantUnpriced', fillType: 'RICESAPLINGS' });
});

test('equipmentLine: a windrow crop names its pickup tool, or none when it is missing', () => {
  const e = { sow: { owned: true, by: 'Seeder' }, harvest: { owned: true, by: 'Mower' } };
  assert.equal(S.equipmentLine(e).pickup, undefined);
  assert.deepEqual(
    (({ pickup, pickupOwned }) => ({ pickup, pickupOwned }))(S.equipmentLine({ ...e, pickup: { owned: true, by: 'Baler', categories: ['BALERSSQUARE'] } })),
    { pickup: 'Baler', pickupOwned: true });
  assert.deepEqual(
    (({ pickup, pickupOwned }) => ({ pickup, pickupOwned }))(S.equipmentLine({ ...e, pickup: { owned: false, categories: ['LOADERWAGONS'] } })),
    { pickup: null, pickupOwned: false });
});

test('haulLine: the load of a bulky crop, in tonnes when known, else litres, rounded', () => {
  assert.equal(S.haulLine({}), null);
  assert.deepEqual(S.haulLine({ haul: { tonnes: 105.37 } }), { key: 'strategy.haulTonnes', n: 105 });
  assert.deepEqual(S.haulLine({ haul: { litres: 351276 } }), { key: 'strategy.haulLitres', n: 351000 });
});

test('timeLine: a sale value to check is said after the sale', () => {
  assert.deepEqual(S.timeLine({ bestPeriod: 3, priceToCheck: true }),
    [{ key: 'strategy.sellIn', period: 3 }, { key: 'strategy.priceToCheck' }]);
});
