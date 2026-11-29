// Run from the repository root: node --test tests/js/place-sheet-header.test.js
// Every place sheet of the map has one title bar (Géraud, 2026-11-29: the
// storage sheet showed a huge pin, its title wrapped under it, then repeated
// in the body with a pill; it must look like the barn sheet).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('one title bar for every place: pin at the title size, name, its kind under it', () => {
  const title = fn('placeSheetTitle');
  assert.match(title, /titleHtml: placeIconHtml\(pinType, ICON_PX\.title\)/);
  assert.match(fn('husbandryTitle'), /placeSheetTitle\(h\.animalType, h\.name, animalName\(h\.animalType\)/);
  const open = fn('openMapDetail');
  assert.doesNotMatch(open, /placeIconHtml\(/, 'no place pin drawn outside placeSheetTitle');
  assert.doesNotMatch(open, /ICON_PX\.detail/, 'one pin size for every sheet');
  // Hotspots and buildings each take their title bar from the one component.
  assert.ok((open.match(/placeSheetTitle\(/g) || []).length >= 2);
  // The bar is always pin + text block, never a bare string after the pin.
  assert.doesNotMatch(open, /titleHtml \+ _esc\(titleStr\)/);
  assert.match(fn('_mdpTitleHtml'), /<span class="mdp-title-text">/);
});

test('a storage building gets the storage pin and its kind of storage as subtitle', () => {
  const open = fn('openMapDetail');
  assert.match(open, /d\.kind === 'silo'\)[\s\S]{0,200}placeSheetTitle\('STORAGE', b\.name, siloKindName\(d\.silo\)\)/);
  assert.match(fn('siloKindName'), /silos\.typeBadges/);
});

test('in the map panel a silo or production card draws no head of its own', () => {
  const silo = fn('_siloCardHtml');
  assert.match(silo, /const inPanel = idx === 'map';/);
  assert.match(silo, /inPanel \? '' : `<h3>/);
  const prod = fn('_productionCardHtml');
  assert.match(prod, /idx === null \? '' : `<h3>/);
});

test('the title never wraps under its pin', () => {
  const css = html.match(/\.mdp-title \{[^}]*\}/)[0];
  assert.match(css, /display: flex/);
  assert.match(css, /align-items: center/);
  assert.match(css, /min-width: 0/);
  assert.doesNotMatch(html, /\.mdp-title:has\(\.mdp-subtitle\)/, 'flex for every title, not only the barn');
});

// Géraud, 2026-11-29: the storage rows, icon and name, amount, pieces and
// the eject button, each in its own column, aligned from one row to the next.
test('storage rows share one grid: name, amount, pieces, action', () => {
  const silo = fn('_siloCardHtml');
  assert.equal((silo.match(/<div class="store-list\$\{/g) || []).length, 1, 'one list for pallet and object storages');
  assert.match(silo, /s\.type === 'loosePallets' \|\| s\.type === 'objectStorage'/);
  assert.match(silo, /<span class="store-amount">\$\{FarmFormat\.withUnit\(fmt\(c\.level\), 'L'\)\}<\/span>/);
  assert.match(silo, /<span class="store-count">\$\{t\('silos\.pieces', \{count: c\.count\}\)\}<\/span>/);
  assert.doesNotMatch(silo, /style="display:flex;align-items:center;gap:8px"/, 'no inline row layout');
  const list = html.match(/\.store-list \{[^}]*\}/)[0];
  assert.match(list, /display: grid/);
  assert.match(list, /grid-template-columns: minmax\(0, 1fr\) auto auto/);
  assert.match(html, /\.store-list\.with-action \{ grid-template-columns: minmax\(0, 1fr\) auto auto 28px; \}/);
  assert.match(html, /\.store-row \{ display: contents; \}/);
  assert.match(html, /\.store-amount, \.store-count \{[^}]*text-align: right;[^}]*tabular-nums/);
});

// Géraud, 2026-11-29: the field sheet read « Champ 51 » in its title bar and
// again in its body. The name shows once, in the title bar.
test('a field sheet names its field once, in the title bar', () => {
  const open = fn('openMapDetail');
  assert.match(open, /head\.titleStr = _plotTitle\(f\);\s*html = _fieldCardHtml\(f, null, null\);/);
  assert.match(open, /head\.titleStr = _plotTitle\(f\);\s*html = _playerFieldCardHtml\(f, true\);/);
  assert.match(fn('_fieldCardHtml'), /\$\{idx === null \? '' : `<span class="field-num">\$\{_plotTitle\(f\)\}<\/span>`\}/);
  assert.match(fn('_playerFieldCardHtml'), /\$\{inPanel \? '' : `<span class="field-num">/);
});

// A building that is a place on the in-game map opens the place's sheet; a
// bare building's line does not repeat its name under the title bar.
test('a building sheet never repeats the name of its title bar', () => {
  const open = fn('openMapDetail');
  assert.match(open, /if \(d\.kind === 'building' && hsIdx >= 0\) return openMapDetail\('hotspot', hsIdx\);/);
  assert.match(open, /Buildings\.facts\(b, owner, t, Buildings\.roofFor\(b, roofsState\.shapes\[b\.uniqueId\]\)\)/);
  assert.doesNotMatch(open, /Buildings\.tooltip\(/);
});
