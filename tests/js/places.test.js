// Run from the repository root: node --test tests/js/places.test.js
// A place's sheet: what it buys from the player, what it sells, its own price
// (spec: docs/specs/2026-11-29-place-sheets-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/places.js');

const places = { places: [
  { uniqueId: 'pDairy', name: 'Fromagerie', sells: [
      { fillType: 'WHEAT', price: 0.38, maxPrice: 0.4, trend: 'STABLE' },
      { fillType: 'MILK', price: 1.1, maxPrice: 1.0, trend: 'FALLING' },
      { fillType: 'BARLEY', price: 0.2, maxPrice: 0.4, trend: 'CLIMBING' }], buys: [] },
  { uniqueId: 'pShop', name: 'Magasin', sells: [], buys: [{ fillType: 'SEEDS', price: 0.9 }, { fillType: 'FERTILIZER', price: 1.7 }] },
  { uniqueId: 'pMill', name: 'Moulin à huile', sells: [], buys: [], sale: { status: 'forSale', price: 125000 },
    recipes: [{ name: 'Huile', cyclesPerMonth: 120, inputs: [{ fillType: 'CANOLA', amount: 90 }], outputs: [{ fillType: 'OIL_CANOLA', amount: 45 }] }] },
] };

test('find: by uniqueId first, else by name; nothing when neither matches', () => {
  assert.equal(P.find(places, { uniqueId: 'pShop' }).name, 'Magasin');
  assert.equal(P.find(places, { uniqueId: 'unknown', name: 'Fromagerie' }).uniqueId, 'pDairy');
  assert.equal(P.find(places, { name: 'Nowhere' }), null);
  assert.equal(P.find(null, { uniqueId: 'pShop' }), null);
});

test('sheet: what you can sell here, best share of the yearly maximum first, as in Goods', () => {
  const s = P.sheet(P.find(places, { uniqueId: 'pDairy' }));
  assert.deepEqual(s.sells.map(x => [x.fillType, x.pct]), [['MILK', 110], ['WHEAT', 95], ['BARLEY', 50]]);
  assert.equal(s.buys, null, 'empty section absent');
  assert.equal(s.sale, null);
});

test('sheet: what you can buy here, by name; the place for sale with its price', () => {
  assert.deepEqual(P.sheet(P.find(places, { uniqueId: 'pShop' })).buys.map(x => x.fillType), ['FERTILIZER', 'SEEDS']);
  assert.deepEqual(P.sheet(P.find(places, { uniqueId: 'pMill' })).sale, { status: 'forSale', price: 125000 });
  assert.equal(P.sheet(null), null);
});

test('the hotspot and building sheets show the place sections, through one renderer', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /<script src="\/lib\/places\.js"><\/script>/);
  const open = html.slice(html.indexOf('function openMapDetail'), html.indexOf('function closeMapDetail'));
  assert.match(open, /Places\.find\(appData\?\.places, \{ uniqueId: hs\.uniqueId, name: hs\.name \}\)/, 'hotspot: by uniqueId, else by name');
  assert.match(open, /Places\.find\(appData\?\.places, \{ uniqueId: b\.uniqueId, name: b\.name \}\)/, 'building: the same place');
  assert.equal((open.match(/_placeSectionsHtml\(/g) || []).length, 2);
  const r = html.slice(html.indexOf('function _placeSectionsHtml'), html.indexOf('\n}\n', html.indexOf('function _placeSectionsHtml')));
  for (const k of ['places.sellHere', 'places.buyHere', 'places.property']) assert.ok(r.includes(`t('${k}')`), k);
  assert.match(r, /fillTypeIcon\(s\.fillType, ICON_PX\.row\)/);
  assert.match(r, /trendIcon\(s\.trend\)/);
});

test('sheet: what the place makes, its recipes as exported; none for a plain station', () => {
  assert.deepEqual(P.sheet(P.find(places, { uniqueId: 'pMill' })).recipes.map(r => r.name), ['Huile']);
  assert.equal(P.sheet(P.find(places, { uniqueId: 'pDairy' })).recipes, null);
});

test('the sheet shows the recipes under « Production », except under the player’s own production card', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const r = html.slice(html.indexOf('function _placeSectionsHtml'), html.indexOf('\n}\n', html.indexOf('function _placeSectionsHtml')));
  assert.match(r, /t\('places\.makes'\)/);
  assert.match(r, /if \(sh\.recipes && withRecipes\)/);
  assert.match(r, /t\('productions\.cyclesPerMonth', \{ count: x\.cyclesPerMonth \}\)/);
  const open = html.slice(html.indexOf('function openMapDetail'), html.indexOf('function closeMapDetail'));
  assert.match(open, /_placeSectionsHtml\([^\n]*\{ withRecipes: !hasProdCard \}\)/);
});
