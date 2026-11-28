// Run from the repository root: node --test tests/js/goodsadvice.test.js
// The goods recommendation lives in one place (lib/goodsadvice.js): the Goods
// cards, the quick navigation and the "sell now" alerts all read it.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/goodsadvice.js');

const st = (name, price, trend, value = 0) => ({ name, price, trend, value });
const good = (over = {}) => ({ fillType: 'OAT', title: 'Avoine', maxPrice: 2.0, sellingStations: [], ...over });

test('trend class follows the best station', () => {
  assert.equal(A.trendClass(good()), 'no-station');
  assert.equal(A.trendClass(good({ sellingStations: [st('A', 1, 'FALLING')] })), 'falling');
  assert.equal(A.trendClass(good({ sellingStations: [st('A', 1, 'GREAT_DEMAND')] })), 'great-demand');
  assert.equal(A.trendClass(good({ sellingStations: [st('A', 1, 'CLIMBING')] })), 'climbing');
  assert.equal(A.trendClass(good({ sellingStations: [st('A', 1, 'STABLE')] })), 'stable');
});

test('price percent of the best station against the yearly maximum', () => {
  assert.equal(A.pricePct(good({ sellingStations: [st('A', 1.9, 'STABLE')] })), 95);
  assert.equal(A.pricePct(good()), 0);
  assert.equal(A.pricePct(good({ maxPrice: 0, sellingStations: [st('A', 1, 'STABLE')] })), 0);
});

test('recommendation: one rule for every view', () => {
  assert.equal(A.recommendation('no-station', 0), 'noStation');
  assert.equal(A.recommendation('great-demand', 50), 'greatDemand');
  assert.equal(A.recommendation('falling', 95), 'sellNow');
  assert.equal(A.recommendation('climbing', 95), 'canWait');
  assert.equal(A.recommendation('falling', 70), 'checkSell');
  assert.equal(A.recommendation('stable', 80), 'monitor');
  assert.equal(A.recommendation('falling', 69), 'wait');
});

test('visual class keeps its meaning', () => {
  assert.equal(A.visualClass('falling', 96), 'sell-now');
  assert.equal(A.visualClass('stable', 96), 'climbing');
  assert.equal(A.visualClass('falling', 50), 'falling');
  assert.equal(A.visualClass('great-demand', 10), 'great-demand');
});

test('sellAlerts lists exactly the goods to sell now, with station, price and gain over the next', () => {
  const goods = [
    good({ fillType: 'OAT', title: 'Avoine', sellingStations: [st('Moulin', 1.9, 'FALLING', 5000), st('Silo', 1.8, 'STABLE', 4700)] }),
    good({ fillType: 'WHEAT', title: 'Blé', sellingStations: [st('Moulin', 1.0, 'FALLING')] }),          // 50 %: wait
    good({ fillType: 'MILK', title: 'Lait', maxPrice: 1, sellingStations: [st('Laiterie', 0.98, 'FALLING', 900)] }),  // single station
    good({ fillType: 'EGG', title: 'Œufs', sellingStations: [st('Marché', 1.95, 'CLIMBING')] }),       // can wait
  ];
  const a = A.sellAlerts(goods);
  assert.deepEqual(a.map(x => x.fillType), ['OAT', 'MILK']);
  assert.equal(a[0].station, 'Moulin');
  assert.equal(a[0].price, 1.9);
  assert.ok(Math.abs(a[0].gainPerLiter - 0.1) < 1e-9);
  assert.equal(a[0].gainValue, 300);
  assert.equal(a[1].gainPerLiter, null, 'no next station: no gain');
  assert.deepEqual(A.sellAlerts(undefined), []);
});
