// Run from the repository root: node --test tests/js/historycharts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../../Server/static/lib/historycharts.js');

const gt = (day, hour = 0, minute = 0) => ({ monotonicDay: day, hour, minute, period: 1, dayInPeriod: 1 });
const rec = (gameTime, data) => ({ recordedAt: '2026-11-28T10:00:00', gameTime, data });

test('recordX places a record on the game-time axis, or nowhere without monotonicDay', () => {
  assert.equal(H.recordX(rec(gt(8, 12, 30), {})), 8 + 12 / 24 + 30 / 1440);
  assert.equal(H.recordX(rec({ period: 3, dayInPeriod: 1, hour: 5 }, {})), null);
  assert.equal(H.recordX(rec(null, {})), null);
});

test('moneySeries gives the money line, and the loan only when there is one', () => {
  const r = H.moneySeries([
    rec(gt(1), { money: 1000, loan: 0 }),
    rec({ period: 2, hour: 1 }, { money: 999, loan: 0 }),
    rec(gt(2), { money: 1500, loan: 0 }),
  ]);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.series.map(s => s.key), ['money']);
  assert.deepEqual(r.series[0].points, [{ x: 1, y: 1000 }, { x: 2, y: 1500 }]);
  const withLoan = H.moneySeries([rec(gt(1), { money: 5, loan: 0 }), rec(gt(2), { money: 6, loan: 300 })]);
  assert.deepEqual(withLoan.series.map(s => s.key), ['money', 'loan']);
  assert.deepEqual(withLoan.series[1].points, [{ x: 1, y: 0 }, { x: 2, y: 300 }]);
});

test('stockSeries sums each product over every storage', () => {
  const silos = d => [
    { name: 'A', capacity: 100, contents: [{ fillType: 'WHEAT', title: 'Wheat', level: d }, { fillType: 'BARLEY', title: 'Barley', level: 5 }] },
    { name: 'B', capacity: 100, contents: [{ fillType: 'WHEAT', title: 'Wheat', level: 10 }] },
    { name: 'C', capacity: 100, contents: [] },
  ];
  const r = H.stockSeries([rec(gt(1), silos(1)), rec(gt(2), silos(2))]);
  const wheat = r.series.find(s => s.key === 'WHEAT');
  assert.equal(wheat.title, 'Wheat');
  assert.deepEqual(wheat.points, [{ x: 1, y: 11 }, { x: 2, y: 12 }]);
  assert.deepEqual(r.series.find(s => s.key === 'BARLEY').points.map(p => p.y), [5, 5]);
});

test('stockSeries counts a product absent from a record as 0 there', () => {
  const r = H.stockSeries([
    rec(gt(1), [{ contents: [{ fillType: 'OAT', level: 4 }] }]),
    rec(gt(2), [{ contents: [] }]),
  ]);
  assert.deepEqual(r.series[0].points, [{ x: 1, y: 4 }, { x: 2, y: 0 }]);
});

test('priceSeries keeps priced products only, in € per litre as in the Goods view', () => {
  const r = H.priceSeries([
    rec(gt(1), [{ fillType: 'WATER' }, { fillType: 'OAT', bestPrice: 1.6593 }]),
    rec(gt(2), [{ fillType: 'WATER' }, { fillType: 'OAT', bestPrice: 1.7 }]),
  ]);
  assert.deepEqual(r.series.map(s => s.key), ['OAT']);
  assert.deepEqual(r.series[0].points.map(p => p.y), [1.6593, 1.7]);
});

test('barnSeries gives food, straw (when used) and health in percent per barn', () => {
  const cows = (food, straw) => ({ uniqueId: 'b1', name: 'Cow barn', animalType: 'COW', numAnimals: 20, maxAnimals: 105, health: 90,
    foodTotal: { value: food * 600, capacity: 60000, ratio: food / 100 }, straw: { value: straw * 380, capacity: 38000 } });
  const pigs = { uniqueId: 'b2', name: 'Pigsty', animalType: 'PIG', numAnimals: 8, maxAnimals: 50, health: 100,
    foodTotal: { value: 0, capacity: 1000, ratio: 0 } };
  const barns = H.barnSeries([rec(gt(1), [cows(12, 50), pigs]), rec(gt(2), [cows(10, 40), pigs])]);
  assert.equal(barns.length, 2);
  const c = barns.find(b => b.id === 'b1');
  assert.equal(c.name, 'Cow barn');
  assert.equal(c.numAnimals, 20);
  assert.deepEqual(c.series.map(s => s.key), ['food', 'straw', 'health']);
  assert.deepEqual(c.series[0].points.map(p => Math.round(p.y)), [12, 10]);
  assert.deepEqual(c.series[1].points.map(p => Math.round(p.y)), [50, 40]);
  assert.deepEqual(c.series[2].points.map(p => p.y), [90, 90]);
  assert.deepEqual(barns.find(b => b.id === 'b2').series.map(s => s.key), ['food', 'health']);
});

test('defaultSelection picks the products with the highest last value', () => {
  const s = (key, y) => ({ key, points: [{ x: 1, y: 0 }, { x: 2, y }] });
  const series = [s('a', 1), s('b', 9), s('c', 5), s('d', 7), s('e', 2), s('f', 3)];
  assert.deepEqual(H.defaultSelection(series, 3), ['b', 'd', 'c']);
});

test('niceTicks covers the range with round steps', () => {
  assert.deepEqual(H.niceTicks(0, 97, 5), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(H.niceTicks(1200, 4700, 4), [1000, 2000, 3000, 4000, 5000]);
  assert.deepEqual(H.niceTicks(5, 5, 4), [4, 5, 6]);
});

test('dayTicks label whole days, with hours on a short range', () => {
  const long = H.dayTicks(1, 30, 6);
  assert.ok(long.length >= 3 && long.length <= 8);
  assert.ok(long.every(t => Number.isInteger(t.x) && t.hour === null));
  const short = H.dayTicks(8, 8.75, 6);
  assert.ok(short.every(t => t.day === 8 && t.hour !== null));
  assert.deepEqual(short.map(t => t.hour).slice(0, 2), [0, 3]);
});

test('lineChartSVG draws one path per visible series, its axes, or an empty state', () => {
  const series = [
    { key: 'a', color: '#f00', points: [{ x: 1, y: 10 }, { x: 2, y: 20 }, { x: 3, y: 15 }] },
    { key: 'b', color: '#0f0', points: [{ x: 1, y: 5 }, { x: 3, y: 30 }] },
  ];
  const svg = H.lineChartSVG(series, { width: 600, height: 200, dayLabel: t => `D${t.day}`, yLabel: v => `${v}` });
  assert.equal((svg.match(/<path class="hc-line"/g) || []).length, 2);
  assert.match(svg, /stroke="#f00"/);
  assert.match(svg, />D2</);
  assert.match(svg, />30</);
  assert.match(svg, /^<svg[^>]*viewBox="0 0 600 200"/);
  const empty = H.lineChartSVG([{ key: 'a', points: [{ x: 1, y: 1 }] }], { width: 600, height: 200, emptyText: 'Not enough history yet' });
  assert.match(empty, /Not enough history yet/);
  assert.doesNotMatch(empty, /hc-line/);
});

test('nearestIndex finds the record under the pointer', () => {
  const pts = [{ x: 1 }, { x: 2 }, { x: 4 }];
  assert.equal(H.nearestIndex(pts, 2.9), 1);
  assert.equal(H.nearestIndex(pts, 3.1), 2);
  assert.equal(H.nearestIndex([], 3), -1);
});

test('barnSeries leaves straw out for a barn with no straw capacity', () => {
  const b = { uniqueId: 'x', name: 'Coop', health: 100, foodTotal: { ratio: 0.5 }, straw: { value: 0, capacity: 0 } };
  assert.deepEqual(H.barnSeries([rec(gt(1), [b])])[0].series.map(s => s.key), ['food', 'health']);
});

test('sinceDays keeps the points of the last days, counted from the newest record', () => {
  const series = [{ key: 'a', points: [{ x: 1, y: 1 }, { x: 5, y: 2 }, { x: 9.5, y: 3 }] }, { key: 'b', points: [{ x: 2, y: 0 }] }];
  assert.deepEqual(H.sinceDays(series, 7)[0].points.map(p => p.x), [5, 9.5]);
  assert.deepEqual(H.sinceDays(series, 7)[1].points, []);
  assert.equal(H.sinceDays(series, null), series);
});

test('lineChartSVG keeps the day labels at the edges inside the chart', () => {
  const series = [{ key: 'a', points: [{ x: 8, y: 1 }, { x: 8.5, y: 2 }] }];
  const svg = H.lineChartSVG(series, { width: 600, height: 200, dayLabel: t => `H${t.hour}` });
  assert.match(svg, /text-anchor="start"[^>]*>H0</);
  assert.match(svg, /text-anchor="end"[^>]*>H12</);
});
