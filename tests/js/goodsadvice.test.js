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

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];

test('the Goods view and the alerts read the same rule, no second one', () => {
  assert.match(fn('goodRecommendation'), /GoodsAdvice\.recommendation\(cls, pricePct\)/);
  assert.match(html, /const goodTrendClass\s+= g => GoodsAdvice\.trendClass\(g\);/);
  assert.ok(!/best\.price \/ g\.maxPrice/.test(html), 'price percent computed only in the module');
  const alerts = fn('collectAllAlerts');
  assert.match(alerts, /if \(alertThresholds\(\)\.sellNow\)/);
  assert.match(alerts, /GoodsAdvice\.sellAlerts\(data\.goods\?\.goods, \{ period: /);
  assert.match(alerts, /level: 'sell', goto: s\.fillType/);
});

test('a sell alert shows the product and the station, opens its good, and can be switched off', () => {
  assert.match(fn('alertRowHtml'), /onclick="goToGood\('\$\{a\.goto\}'\)"/);
  assert.match(fn('collectAllAlerts'), /icon: fillTypeIcon\(s\.fillType, ICON_PX\.row\)/);
  assert.match(fn('collectAllAlerts'), /pin\(s\.station\)/);
  assert.match(fn('collectAllAlerts'), /const pin = name => placeIconHtml\('SELLING_STATION', ICON_PX\.nav\) \+ _esc\(name\)/);
  assert.match(html, /id="cfg-sell-now"/);
  assert.match(html, /sellNow:\s+a\.sellNow\s+\?\? true/);
});

test('icons in the Goods cards take the card title and row sizes', () => {
  assert.match(html, /good-title">\$\{fillTypeIcon\(g\.fillType, ICON_PX\.title\)\}/);
  assert.equal((html.match(/placeIconHtml\('SELLING_STATION', ICON_PX\.row\)/g) || []).length, 2);
});

test('the sell-now setting has its own Sales section, saved by the settings autosave', () => {
  const salesAt = html.indexOf("t('settings.alertSalesTitle')");
  const stallsAt = html.indexOf("t('settings.alertStallsTitle')");
  const boxAt = html.indexOf('id="cfg-sell-now"');
  assert.ok(salesAt > 0 && boxAt > salesAt, 'checkbox under the Sales title');
  assert.ok(stallsAt < salesAt, 'after the stalls block, not inside it');
  assert.match(html, /\['cfg-sell-now', \{ mode: 'immediate', type: 'bool', key: 'alerts\.sellNow'/, 'saved by the settings autosave');
});

test('station names from the game lose their final dot before going into a sentence', () => {
  assert.equal(A.stationName('Usine de biogaz dans les Alpes.'), 'Usine de biogaz dans les Alpes');
  assert.equal(A.stationName('Ferme. '), 'Ferme');
  assert.equal(A.stationName('Coop'), 'Coop');
});

// Why sell now, from the recommendation's own rule: price share of the yearly
// maximum, trend, the best month, a full silo. Fixed order, only true ones.
test('sellReasons: each reason alone', () => {
  const base = { maxPrice: 1, bestPeriod: 9, sellingStations: [st('Moulin', 0.5, 'STABLE', 500)] };
  const why = (g, ctx = {}) => A.sellReasons(good({ ...base, ...g }), { period: 3, ...ctx }).map(r => r.key);
  assert.deepEqual(why({ sellingStations: [st('Moulin', 0.97, 'STABLE', 970)] }), ['price']);
  assert.deepEqual(why({ sellingStations: [st('Moulin', 0.5, 'FALLING', 500)] }), ['falling']);
  assert.deepEqual(why({ sellingStations: [st('Moulin', 0.5, 'GREAT_DEMAND', 500)] }), ['greatDemand']);
  assert.deepEqual(why({}, { period: 9 }), ['bestMonth']);
  assert.deepEqual(why({ bestPeriod: 2 }), ['bestMonthPassed']);
  assert.deepEqual(why({}, { fullSilo: true }), ['nearCapacity']);
  assert.deepEqual(why({}), [], 'nothing true, no reason');
  assert.equal(A.sellReasons(good({ ...base, sellingStations: [st('Moulin', 1.01, 'STABLE', 1)] }), {})[0].pct, 101);
});

test('sellReasons: combined, always in the same order', () => {
  const g = good({ maxPrice: 0.3635, bestPeriod: 2, sellingStations: [st('Usine.', 0.3671, 'FALLING', 26892)] });
  assert.deepEqual(A.sellReasons(g, { period: 5, fullSilo: true }).map(r => r.key), ['price', 'falling', 'bestMonthPassed', 'nearCapacity']);
});

test('sellAlerts: the goods to sell now or in great demand, with reasons, best station and the value of the stock there', () => {
  const goods = [
    good({ fillType: 'SILAGE', title: 'Ensilage', maxPrice: 0.3635, bestPeriod: 3, sellingStations: [st('Usine de biogaz dans les Alpes.', 0.3671, 'FALLING', 26892), st('Moulin', 0.3633, 'STABLE', 26600)] }),
    good({ fillType: 'OAT', title: 'Avoine', sellingStations: [st('Moulin', 1.9, 'GREAT_DEMAND', 5000)] }),
    good({ fillType: 'WHEAT', title: 'Blé', sellingStations: [st('Moulin', 1.0, 'FALLING')] }),          // 50 %: wait
  ];
  const a = A.sellAlerts(goods, { period: 3, fullSilos: new Set(['SILAGE']) });
  assert.deepEqual(a.map(x => x.fillType), ['SILAGE', 'OAT']);
  assert.equal(a[0].station, 'Usine de biogaz dans les Alpes');
  assert.equal(a[0].price, 0.3671);
  assert.equal(a[0].stockValue, 26892);
  assert.deepEqual(a[0].reasons.map(r => r.key), ['price', 'falling', 'bestMonth', 'nearCapacity']);
  assert.deepEqual(a[1].reasons.map(r => r.key), ['price', 'greatDemand']);
  assert.ok(!('gainPerLiter' in a[0]), 'no comparison with the second station in the alert');
});

test('the sell alert sentence: why now, then the best price and what the stock is worth there', () => {
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).alerts;
  assert.equal(fr.sellNow.replace(/\u00a0/g, ' '), 'vendre maintenant, {{reasons}}. Meilleur prix chez {{station}}, {{price}}, soit ≈ {{total}} pour ton stock.');
  assert.equal(fr.sellWhy.price, 'prix à {{pct}}\u00a0% du maximum annuel');
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const al = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).alerts;
    for (const v of ['{{reasons}}', '{{station}}', '{{price}}', '{{total}}']) assert.ok(al.sellNow.includes(v), `${lang} sellNow ${v}`);
    assert.deepEqual(Object.keys(al.sellWhy).sort(), ['bestMonth', 'bestMonthPassed', 'falling', 'greatDemand', 'nearCapacity', 'price'], lang);
    assert.ok(al.sellWhy.price.includes('{{pct}}'), lang);
    assert.ok(!('sellNowSingle' in al), `${lang}: one sentence for every case`);
  }
  const fn = html.slice(html.indexOf('// Goods to sell now'), html.indexOf('return alerts;', html.indexOf('// Goods to sell now')));
  assert.match(fn, /GoodsAdvice\.sellAlerts\(/);
  assert.match(fn, /Intl\.ListFormat/, 'reasons joined the way each language joins a list');
  assert.match(fn, /total: fmtCurrency\(s\.stockValue\)/);
});
