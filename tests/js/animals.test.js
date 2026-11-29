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
  assert.equal(A.roundDays(7.9016), 7.9);
  assert.equal(A.roundDays(0.04), 0);
  assert.equal(A.roundDays(12.6), 13);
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

test('reportsById indexes the report by uniqueId', () => {
  const byId = A.reportsById({ husbandries: [{ uniqueId: 'a' }, { uniqueId: 'b' }] });
  assert.equal(byId.b.uniqueId, 'b');
  assert.deepEqual(A.reportsById(null), {});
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

// ── Health: arrivals, trend and alert (Géraud's GEA barn, 2026-11-29: 22 cows
// bought at 20 % health took the barn to 40 %; new animals recover when fed). ──
const BARN = 'placeableGEA';
const rec = (day, hour, h, period = 8) => ({ gameTime: { monotonicDay: day, hour, minute: 0, period }, data: h ? [{ uniqueId: BARN, ...h }] : [] });
const cl = (numAnimals, age, health) => ({ numAnimals, age, health });
const farmRec = (day, hour, money) => ({ gameTime: { monotonicDay: day, hour, minute: 0 }, data: { money } });
// The real records around the purchase (husbandries history of 2026-11-29).
const purchase = [
  rec(8, 9, { numAnimals: 20, health: 100, clusters: [cl(20, 20, 100)] }),
  rec(8, 10, { numAnimals: 20, health: 100, clusters: [cl(20, 20, 100)] }),
  rec(8, 11, { numAnimals: 42, health: 33, clusters: [cl(1, 6, 10), cl(1, 0, 10), cl(20, 18, 10), cl(20, 20, 100)] }),
  rec(8, 12, { numAnimals: 42, health: 40, clusters: [cl(1, 6, 20), cl(1, 0, 20), cl(20, 18, 20), cl(20, 20, 100)] }),
];
const money = [farmRec(8, 10, 4624542), farmRec(8, 11, 4558733), farmRec(8, 12, 4491706)];

test('recentArrivals: animals bought outside a month change, paid for', () => {
  assert.deepEqual(A.recentArrivals(purchase, money, BARN), { count: 22, gameDay: 8, hour: 11, kind: 'bought', paid: true });
  assert.equal(A.recentArrivals(purchase, [], BARN).kind, 'bought', 'no farm history: still a purchase');
  assert.equal(A.recentArrivals(purchase, [], BARN).paid, false);
});

test('recentArrivals: births at a month change, or all the newcomers aged 0', () => {
  const monthChange = [
    rec(8, 23, { numAnimals: 100, clusters: [cl(100, 12, 100)] }, 8),
    rec(9, 0, { numAnimals: 112, clusters: [cl(100, 13, 100), cl(12, 0, 100)] }, 9),
  ];
  assert.deepEqual(A.recentArrivals(monthChange, [], BARN), { count: 12, gameDay: 9, hour: 0, kind: 'born', paid: false });
  const allNewborn = [
    rec(8, 14, { numAnimals: 100, clusters: [cl(100, 12, 100)] }),
    rec(8, 15, { numAnimals: 105, clusters: [cl(100, 12, 100), cl(5, 0, 100)] }),
  ];
  assert.equal(A.recentArrivals(allNewborn, [], BARN).kind, 'born');
});

test('recentArrivals: no history, no arrival, or one older than a game day', () => {
  assert.equal(A.recentArrivals([], [], BARN), null);
  assert.equal(A.recentArrivals(null, null, BARN), null);
  assert.equal(A.recentArrivals(purchase.slice(0, 2), money, BARN), null, 'herd unchanged');
  const later = [...purchase, rec(9, 12, { numAnimals: 42, health: 90, clusters: [] })];
  assert.equal(A.recentArrivals(later, money, BARN), null, 'bought more than a game day ago');
});

test('healthTrend: median hourly step since the herd last changed, per game day', () => {
  assert.equal(A.healthTrend(purchase, BARN), 7 * 24, 'rising after the purchase, the drop itself left out');
  const falling = [10, 11, 12, 13].map((h, i) => rec(8, h, { numAnimals: 20, health: 60 - 2 * i }));
  assert.equal(A.healthTrend(falling, BARN), -48);
  assert.equal(A.healthTrend(purchase.slice(0, 3), BARN), null, 'one record since the purchase: unknown');
  assert.equal(A.healthTrend([], BARN), null);
});

test('healthStatus: low but rising after a purchase is no alert, a recovery line', () => {
  const th = { healthWarn: 70, healthCrit: 50 };
  const arrival = A.recentArrivals(purchase, money, BARN);
  const s = A.healthStatus({ health: 40, th, trend: A.healthTrend(purchase, BARN), arrival, empty: [] });
  assert.deepEqual(s, { kind: 'info', key: 'recoveringBought', count: 22, day: 8 });
  assert.equal(A.healthStatus({ health: 40, th, trend: 24, arrival: null, empty: [] }).key, 'recovering');
  assert.equal(A.healthStatus({ health: 90, th, trend: -50, arrival: null, empty: ['bedding'] }), null, 'healthy: nothing');
  assert.equal(A.healthStatus({ health: null, th, trend: null, arrival: null, empty: [] }), null);
});

test('healthStatus: falling with an empty bedding is an alert naming the cause', () => {
  const th = { healthWarn: 70, healthCrit: 50 };
  assert.deepEqual(A.healthStatus({ health: 60, th, trend: -48, arrival: null, empty: ['bedding'] }),
    { kind: 'alert', level: 'warn', key: 'falling', cause: 'bedding' });
  assert.equal(A.healthStatus({ health: 40, th, trend: -48, arrival: null, empty: [] }).level, 'crit');
  assert.equal(A.healthStatus({ health: 40, th, trend: 10, arrival: null, empty: ['water'] }).kind, 'info', 'rising wins: it recovers');
});

test('healthStatus: low and flat is an alert, unless newcomers are fed and bedded', () => {
  const th = { healthWarn: 70, healthCrit: 50 };
  assert.deepEqual(A.healthStatus({ health: 45, th, trend: 0, arrival: null, empty: [] }),
    { kind: 'alert', level: 'crit', key: 'flat', cause: null });
  const arrival = { count: 22, gameDay: 8, kind: 'bought' };
  assert.equal(A.healthStatus({ health: 45, th, trend: 0, arrival, empty: [] }).key, 'recoveringBought');
  assert.equal(A.healthStatus({ health: 45, th, trend: 0, arrival: { ...arrival, kind: 'born' }, empty: [] }).key, 'recoveringBorn');
  assert.deepEqual(A.healthStatus({ health: 45, th, trend: 0, arrival, empty: ['food'] }),
    { kind: 'alert', level: 'crit', key: 'flat', cause: 'food' });
});

test('healthStatus: no history yet is no alert, "trend unknown"', () => {
  const th = { healthWarn: 70, healthCrit: 50 };
  assert.deepEqual(A.healthStatus({ health: 40, th, trend: null, arrival: null, empty: ['bedding'] }), { kind: 'info', key: 'unknown' });
});

test('emptySupplies: food, water and bedding at zero, automatic water never', () => {
  assert.deepEqual(A.emptySupplies({ foodTotal: { value: 0 }, water: { value: 0, capacity: 10 }, straw: { value: 0, capacity: 10 } }, {}), ['food', 'water', 'bedding']);
  assert.deepEqual(A.emptySupplies({ foodTotal: { value: 5 }, water: { value: 0, capacity: 10 } }, { waterAutomatic: true }), []);
  assert.deepEqual(A.emptySupplies({ food: [{ value: 5, capacity: 9 }, { value: 0, capacity: 9 }] }, {}, true), ['food'], 'PARALLEL: one group empty');
  assert.deepEqual(A.emptySupplies({ food: [{ value: 5, capacity: 9 }, { value: 0, capacity: 9 }] }, {}, false), [], 'SERIAL: they eat the other group');
  assert.deepEqual(A.emptySupplies({}, { feedingRobot: true, robotStock: [{ level: 0, days: 0 }] }), ['food']);
  assert.deepEqual(A.emptySupplies({}, null), []);
});
