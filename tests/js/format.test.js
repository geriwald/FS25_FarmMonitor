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

test('formatPricePerLiter keeps two to four decimals in the language format', () => {
  assert.equal(F.formatPricePerLiter(2.7719, 'fr', '€'), '2,7719\u00a0€/l');
  assert.equal(F.formatPricePerLiter(2.5, 'en', '€'), '2.50\u00a0€/l');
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
