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
  assert.match(alerts, /GoodsAdvice\.sellAlerts\(data\.goods\?\.goods\)/);
  assert.match(alerts, /level: 'sell', goto: s\.fillType/);
});

test('a sell alert shows the product and the station, opens its good, and can be switched off', () => {
  assert.match(fn('collectAllAlerts'), /placeIconHtml\('SELLING_STATION', ICON_PX\.nav\) \+ _esc\(s\.station\)/);
  assert.match(fn('alertRowHtml'), /onclick="goToGood\('\$\{a\.goto\}'\)"/);
  assert.match(fn('collectAllAlerts'), /icon: fillTypeIcon\(s\.fillType, ICON_PX\.row\)/);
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

test('sellAlerts: the goods to sell now or in great demand, with their best station', () => {
  const goods = [
    good({ fillType: 'SILAGE', title: 'Ensilage', maxPrice: 0.3635, sellingStations: [st('Usine de biogaz dans les Alpes', 0.3671, 'FALLING', 26892), st('Moulin', 0.3633, 'STABLE', 26600)] }),
    good({ fillType: 'OAT', title: 'Avoine', sellingStations: [st('Moulin', 1.9, 'GREAT_DEMAND', 5000)] }),
    good({ fillType: 'WHEAT', title: 'Blé', sellingStations: [st('Moulin', 1.0, 'FALLING')] }),          // 50 %: wait
  ];
  const a = A.sellAlerts(goods);
  assert.deepEqual(a, [
    { fillType: 'SILAGE', title: 'Ensilage', station: 'Usine de biogaz dans les Alpes' },
    { fillType: 'OAT', title: 'Avoine', station: 'Moulin' },
  ]);
});

test('the alert is short: sell now, the product, the best station; the reasons live in the Goods card', () => {
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8'));
  assert.equal(fr.alerts.sellNowTitle, 'Vendre maintenant');
  assert.equal(fr.alerts.sellNow, '{{product}}, chez {{station}}.');
  assert.equal(fr.alerts.sellWhy.price, 'prix à {{pct}}\u00a0% du maximum annuel');
  assert.equal(fr.goods.sellWhyLine.replace(/\u00a0/g, ' '), '{{reasons}}. ≈ {{total}} pour ton stock.');
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const d = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8'));
    assert.ok(d.alerts.sellNowTitle, lang);
    for (const v of ['{{product}}', '{{station}}']) assert.ok(d.alerts.sellNow.includes(v), `${lang} sellNow ${v}`);
    assert.ok(!/\{\{(reasons|price|total)\}\}/.test(d.alerts.sellNow), `${lang}: no reasons nor amounts in the alert`);
    assert.deepEqual(Object.keys(d.alerts.sellWhy).sort(), ['bestMonth', 'bestMonthPassed', 'falling', 'greatDemand', 'nearCapacity', 'price'], lang);
    for (const v of ['{{reasons}}', '{{total}}']) assert.ok(d.goods.sellWhyLine.includes(v), `${lang} sellWhyLine ${v}`);
  }
  const alerts = html.slice(html.indexOf('// Goods to sell now'), html.indexOf('return alerts;', html.indexOf('// Goods to sell now')));
  assert.match(alerts, /src: t\('alerts\.sellNowTitle'\)/);
  assert.ok(!/sellReasons|fmtCurrency|fmtPrice/.test(alerts), 'no reasons nor amounts in the alert');
  assert.match(fn('renderGoodCard'), /_sellWhyHtml\(g, recKey, bestVal\)/);
  const card = fn('_sellWhyHtml');
  assert.match(card, /GoodsAdvice\.sellReasons\(g, \{ period: /, 'the card shows the reasons');
  assert.match(card, /t\('goods\.sellWhyLine'/);
  assert.match(card, /\['sellNow', 'greatDemand'\]\.includes\(recKey\)/, 'under the sell-now and great-demand pills only');
});

test('a good kept at 0 (the farm produces it) raises no sell alert: nothing to sell', () => {
  const g = good({ fillType: 'MILK', title: 'Lait', maxPrice: 1, totalLiters: 0, sellingStations: [st('Laiterie', 0.98, 'FALLING')] });
  assert.deepEqual(A.sellAlerts([g]), []);
  assert.equal(A.sellAlerts([{ ...g, totalLiters: 8000 }]).length, 1, 'milk in a tanker is milk to sell');
});

test('a good carried by a vehicle shows the vehicle badge and opens the vehicle', () => {
  const card = fn('renderGoodCard');
  assert.match(card, /l\.sourceType === 'vehicle'/);
  assert.match(card, /vehicleBadgeHtml\(/);
  assert.match(card, /openVehicleDetail\('\$\{l\.vehicleId\}'\)/);
});

test('Goods cards never cut a name: product, station and quick navigation names wrap', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const css = html.match(/<style[^>]*>([\s\S]*?)<\/style>/g).join('\n');
  const rule = sel => { const m = css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}')); assert.ok(m, sel); return m[1]; };
  for (const sel of ['.gsd-name', '.good-station-row', '#goods-quicknav .qnav-item span:not(.qnav-dot)']) {
    const body = rule(sel);
    assert.doesNotMatch(body, /ellipsis|nowrap|line-clamp/, sel);
    assert.match(body, /white-space: normal/, sel);
  }
  assert.match(rule('.good-station-row-detail'), /grid-template-columns: minmax\(0, 1fr\) auto auto auto/);
  assert.match(rule('.gsd-price'), /white-space: nowrap/);
});
