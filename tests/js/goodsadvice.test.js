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

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];

test('the Goods view and the alerts read the same rule, no second one', () => {
  assert.match(fn('goodRecommendation'), /GoodsAdvice\.recommendation\(cls, pricePct\)/);
  assert.match(html, /const goodTrendClass\s+= g => GoodsAdvice\.trendClass\(g\);/);
  assert.ok(!/best\.price \/ g\.maxPrice/.test(html), 'price percent computed only in the module');
  const alerts = fn('collectAllAlerts');
  assert.match(alerts, /if \(alertThresholds\(\)\.sellNow\)/);
  assert.match(alerts, /GoodsAdvice\.sellAlerts\(data\.goods\?\.goods\)/);
  assert.match(alerts, /level: 'sell', goto: s\.fillType/);
});

test('a sell alert shows the product and the station, opens its good, and can be switched off', () => {
  assert.match(fn('alertRowHtml'), /onclick="goToGood\('\$\{a\.goto\}'\)"/);
  assert.match(fn('collectAllAlerts'), /icon: fillTypeIcon\(s\.fillType\)/);
  assert.match(fn('collectAllAlerts'), /placeIconHtml\('SELLING_STATION'\) \+ s\.station/);
  assert.match(html, /id="cfg-sell-now"/);
  assert.match(html, /sellNow:\s+a\.sellNow\s+\?\? true/);
});

test('icons in the Goods cards are twice the inline size, in multiples of 8', () => {
  const m = html.match(/const ICON_GOOD_TITLE_PX = (\d+), ICON_GOOD_ROW_PX = (\d+);/);
  assert.ok(m);
  assert.deepEqual([+m[1], +m[2]], [32, 24]);
});

test('the sell-now setting has its own Sales section, saved by the settings autosave', () => {
  const salesAt = html.indexOf("t('settings.alertSalesTitle')");
  const stallsAt = html.indexOf("t('settings.alertStallsTitle')");
  const boxAt = html.indexOf('id="cfg-sell-now"');
  assert.ok(salesAt > 0 && boxAt > salesAt, 'checkbox under the Sales title');
  assert.ok(stallsAt < salesAt, 'after the stalls block, not inside it');
  assert.match(html, /\['cfg-sell-now', \{ mode: 'immediate', type: 'bool', key: 'alerts\.sellNow'/, 'saved by the settings autosave');
});
