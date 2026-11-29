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
