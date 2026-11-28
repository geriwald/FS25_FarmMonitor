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
  assert.equal(F.formatCurrency(9608.6, 'fr', '€'), `9${NNBSP}609 €`);
  assert.equal(F.formatCurrency(9608.6, 'de', '€'), '9.609 €');
  assert.equal(F.formatCurrency(9608.6, 'en', '$'), '9,609 $');
  assert.equal(F.formatCurrency(0, 'de', '€'), '—');
});

test('formatPricePerLiter keeps two to four decimals in the language format', () => {
  assert.equal(F.formatPricePerLiter(2.7719, 'fr', '€'), '2,7719 €/l');
  assert.equal(F.formatPricePerLiter(2.5, 'en', '€'), '2.50 €/l');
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
