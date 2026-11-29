// Run from the repository root: node --test tests/js/format.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../Server/static/lib/format.js');

const NNBSP = '\u202f'; // narrow no-break space, the French thousands separator

test('formatNumber follows the dashboard language', () => {
  assert.equal(F.formatNumber(17530, 'fr'), `17${NNBSP}530`);
  assert.equal(F.formatNumber(17530, 'de'), '17.530');
  assert.equal(F.formatNumber(17530, 'en'), '17,530');
});

test('formatNumber falls back to German for an unknown language', () => {
  assert.equal(F.formatNumber(17530, 'xx'), '17.530');
  assert.equal(F.formatNumber(17530, undefined), '17.530');
});

test('formatNumber shows a dash for missing values', () => {
  assert.equal(F.formatNumber(null, 'fr'), '—');
  assert.equal(F.formatNumber(undefined, 'de'), '—');
});

test('formatCurrency rounds to whole units with the same separator', () => {
  assert.equal(F.formatCurrency(9608.6, 'fr', '€'), `9${NNBSP}609\u00a0€`);
  assert.equal(F.formatCurrency(9608.6, 'de', '€'), '9.609\u00a0€');
  assert.equal(F.formatCurrency(9608.6, 'en', '$'), '9,609\u00a0$');
  assert.equal(F.formatCurrency(0, 'de', '€'), '—');
});

// Prices the way Farming Simulator shows them: per 1000 litres, rounded to the
// currency unit, the symbol placed as the language places it.
test('formatPricePer1000L shows a per-litre price per 1000 l, no decimals', () => {
  const per = '/ 1000 l';
  assert.equal(F.formatPricePer1000L(1.7916, 'fr', '€', 'EUR', per), `1${NNBSP}792\u00a0€\u00a0/\u00a01000\u00a0l`);
  assert.equal(F.formatPricePer1000L(1.7916, 'en', '€', 'EUR', per), '€1,792\u00a0/\u00a01000\u00a0l');
  assert.equal(F.formatPricePer1000L(1.7916, 'de', '€', 'EUR', per), '1.792\u00a0€\u00a0/\u00a01000\u00a0l');
  assert.equal(F.formatPricePer1000L(0.1696, 'fr', '€', 'EUR', per), `170\u00a0€\u00a0/\u00a01000\u00a0l`);
  assert.equal(F.formatPricePer1000L(-0.0001, 'fr', '€', 'EUR', per), `0\u00a0€\u00a0/\u00a01000\u00a0l`);
  assert.equal(F.formatPricePer1000L(0, 'fr', '€', 'EUR', per), '—');
  assert.equal(F.formatPricePer1000L(null, 'fr', '€', 'EUR', per), '—');
});

test('formatPricePer1000L keeps the game symbol, and works without a currency code', () => {
  assert.equal(F.formatPricePer1000L(2.5, 'en', '$', 'USD', '/ 1000 l'), '$2,500\u00a0/\u00a01000\u00a0l');
  assert.equal(F.formatPricePer1000L(2.5, 'de', '€', undefined, '/ 1000 l'), '2.500\u00a0€\u00a0/\u00a01000\u00a0l');
});

test('no price is ever rendered with decimals per 1000 l', () => {
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    for (const n of [0.0004, 0.1696, 1.7916, 2.77194, 12.34567, -0.4321]) {
      const s = F.formatPricePer1000L(n, lang, '€', 'EUR', '/ 1000 l');
      const amount = s.slice(0, s.indexOf('/'));
      assert.doesNotMatch(amount.replace(/[\s\u00a0\u202f]/g, ''), /\d[.,]\d{1,2}(?!\d)/, `${lang} ${n}: ${s}`);
    }
  }
});

test('the old per-litre price formatter is gone from the formatter and the views', () => {
  const fs = require('node:fs');
  assert.equal(F.formatPricePerLiter, undefined);
  const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
  assert.doesNotMatch(html, /fmtPricePerLiter|formatPricePerLiter/);
  assert.doesNotMatch(fs.readFileSync('Server/static/lib/format.js', 'utf8'), /'\/l'/);
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const d = JSON.parse(fs.readFileSync(`Server/static/i18n/${lang}.json`, 'utf8'));
    assert.match(d.units.per1000L, /1000/, lang);
  }
});

// Names from the game end with a full stop ("Silo de ferme alpine."): shown without it.
test('gameName drops the trailing full stop and spaces, nothing else', () => {

  assert.equal(F.gameName('Silo de ferme alpine.'), 'Silo de ferme alpine');
  assert.equal(F.gameName('Usine de biogaz dans les Alpes. '), 'Usine de biogaz dans les Alpes');
  assert.equal(F.gameName('St. Martin'), 'St. Martin');
  assert.equal(F.gameName('Silo...'), 'Silo');
  assert.equal(F.gameName(null), '');
});

test('cleanGameNames cleans every name in the data, in place', () => {

  const d = { silos: { silos: [{ name: 'Silo.', fillType: 'WHEAT.' }] }, goods: { goods: [{ sellingStations: [{ name: 'Usine.' }] }] }, n: 3 };
  assert.equal(F.cleanGameNames(d), d);
  assert.equal(d.silos.silos[0].name, 'Silo');
  assert.equal(d.silos.silos[0].fillType, 'WHEAT.', 'only name fields');
  assert.equal(d.goods.goods[0].sellingStations[0].name, 'Usine');
});

test('the dashboard cleans the game names once, as the data arrives', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /const d = FarmFormat\.cleanGameNames\(await res\.json\(\)\);/);
});

// A unit never ends up alone at the start of a line: no-break space before it.
test('withUnit joins a value and its unit with a no-break space', () => {
  for (const u of ['€', 'l', 'ha', 'km/h', 'k l', 'L/ha']) assert.equal(F.withUnit('12', u), '12\u00a0' + u);
});

test('formatPercent follows each language: a no-break space in French and German, none in English', () => {
  assert.match(F.formatPercent(42, 'fr'), /^42[\u00a0\u202f]%$/);
  assert.match(F.formatPercent(42, 'de'), /^42[\u00a0\u202f]%$/);
  assert.equal(F.formatPercent(42, 'en'), '42%');
  assert.match(F.formatPercent(12.5, 'fr', 1), /^12,5[\u00a0\u202f]%$/);
  assert.equal(F.formatPercent(null, 'fr'), '—');
});

test('the dashboard formatters put a no-break space before their unit', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const body = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];
  for (const name of ['fmtSpeed', 'fmtArea', 'fmtLph', 'fmtLiters']) {
    assert.match(body(name), /FarmFormat\.withUnit\(/, name);
    assert.ok(!/\+ ' ' \+|\+ ' L\//.test(body(name)), `${name}: no plain space before the unit`);
  }
  assert.ok(!/\$\{[^}]+\}%`/.test(html), 'no percent glued by hand: FarmFormat.formatPercent');
  assert.ok(!/\$\{[^}]+\} %`/.test(html), 'no percent spaced by hand: FarmFormat.formatPercent');
});

test('an alert row joins its source and text with the language’s own colon', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /<strong>\$\{a\.src\}<\/strong>\$\{t\('common\.labelSep'\)\}/);
  const sep = l => JSON.parse(require('node:fs').readFileSync(`Server/static/i18n/${l}.json`, 'utf8')).common.labelSep;
  assert.equal(sep('fr'), ' : ');
  assert.equal(sep('en'), ': ');
  assert.equal(sep('zh'), '：');
});
