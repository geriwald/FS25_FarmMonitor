// Run from the repository root: node --test tests/js/animals.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/animals.js');

const thresholds = { daysWarn: 3, daysCrit: 1 };

test('daysLevel classifies autonomy against thresholds', () => {
  assert.equal(A.daysLevel(0.5, thresholds), 'crit');
  assert.equal(A.daysLevel(1, thresholds), 'warn');
  assert.equal(A.daysLevel(2.9, thresholds), 'warn');
  assert.equal(A.daysLevel(3, thresholds), 'ok');
  assert.equal(A.daysLevel(null, thresholds), null);
  assert.equal(A.daysLevel(undefined, thresholds), null);
});

test('roundDays keeps one decimal under ten days', () => {
  assert.equal(A.roundDays(7.9016), '7.9');
  assert.equal(A.roundDays(0.04), '0.0');
  assert.equal(A.roundDays(12.6), '13');
});

test('foodRowIndex finds the limiting group among titled rows', () => {
  const rows = [{ title: 'Base (50%)' }, { title: 'Grain (25%)' }, { title: 'Protein (20%)' }];
  assert.equal(A.foodRowIndex({ foodDays: 0, limitingGroup: 'Protein' }, rows), 2);
  assert.equal(A.foodRowIndex({ foodDays: 2, limitingGroup: 'Nope' }, rows), -1);
  assert.equal(A.foodRowIndex({ foodDays: null, limitingGroup: 'Protein' }, rows), -1);
  assert.equal(A.foodRowIndex(undefined, rows), -1);
});

test('worstAutonomy returns the most urgent level across food, water and straw', () => {
  assert.equal(A.worstAutonomy({ foodDays: 5, waterDays: 0.5, strawDays: 2 }, thresholds), 'crit');
  assert.equal(A.worstAutonomy({ foodDays: 5, waterDays: null, strawDays: 2 }, thresholds), 'warn');
  assert.equal(A.worstAutonomy({ foodDays: 5, strawDays: 7.9 }, thresholds), 'ok');
  assert.equal(A.worstAutonomy({ foodDays: null }, thresholds), null);
  assert.equal(A.worstAutonomy(undefined, thresholds), null);
});

test('mainRevenue picks the output that earns most', () => {
  const rep = {
    revenuePerMonth: 9708.39,
    outputs: [
      { fillType: 'MANURE', revenuePerMonth: 0 },
      { fillType: 'MILK', revenuePerMonth: 9708.39, station: 'Fromagerie Erlengrat' },
    ],
  };
  assert.deepEqual(A.mainRevenue(rep), { total: 9708.39, fillType: 'MILK', station: 'Fromagerie Erlengrat' });
  assert.equal(A.mainRevenue({ revenuePerMonth: 0, outputs: [] }), null);
  assert.equal(A.mainRevenue(undefined), null);
});

test('reportsById indexes the report by uniqueId', () => {
  const byId = A.reportsById({ husbandries: [{ uniqueId: 'a' }, { uniqueId: 'b' }] });
  assert.equal(byId.b.uniqueId, 'b');
  assert.deepEqual(A.reportsById(null), {});
});

test('formatMoney matches the card number format (fmt, de-DE) whatever the language', () => {
  // The card shows "17.530" and "6.854" through fmt(), which always uses de-DE,
  // in fr as in de. The revenue must use the same thousands separator, or a
  // French reader takes "9,609 €" for 9 €.
  assert.equal(A.formatMoney(9608.6, '€'), '9.609 €');
  assert.equal(A.formatMoney(1234567.4, '€'), '1.234.567 €');
  assert.equal(A.formatMoney(950, '€'), '950 €');
});

test('robotSection describes a feeding-robot barn and its stock state', () => {
  assert.equal(A.robotSection(undefined), null);
  assert.equal(A.robotSection({ feedingRobot: false }), null);
  assert.deepEqual(A.robotSection({ feedingRobot: true, robotStore: 'unknown' }), { readable: false });
});

test('robotSection carries the robot stock when it is readable', () => {
  const stock = [{ fillTypes: ['SILAGE'], level: 74101, capacity: 115000, days: null }];
  assert.deepEqual(
    A.robotSection({ feedingRobot: true, robotStore: 'readable', robotStock: stock }),
    { readable: true, stock },
  );
  assert.deepEqual(A.robotSection({ feedingRobot: true, robotStore: 'readable' }), { readable: true, stock: [] });
});
