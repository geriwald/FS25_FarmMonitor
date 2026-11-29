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
  for (const k of ['places.buys', 'places.sells', 'places.property']) assert.ok(r.includes(`t('${k}')`), k);
  assert.match(r, /fillTypeIcon\(ft, ICON_PX\.row\)/);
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

test('priceLevel: the share of the yearly maximum in words, at 100, 95 and 90', () => {
  assert.equal(P.priceLevel(103), 'best');
  assert.equal(P.priceLevel(100), 'best');
  assert.equal(P.priceLevel(99), 'veryGood');
  assert.equal(P.priceLevel(95), 'veryGood');
  assert.equal(P.priceLevel(94), 'good');
  assert.equal(P.priceLevel(90), 'good');
  assert.equal(P.priceLevel(89), 'low');
  assert.equal(P.priceLevel(0), 'low');
  assert.equal(P.priceLevel(null), null);
});

const fs = require('node:fs');
const renderer = () => {
  const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
  return html.slice(html.indexOf('function _placeSectionsHtml'), html.indexOf('\n}\n', html.indexOf('function _placeSectionsHtml')));
};

test('the sections are named from the place’s side, in all 14 languages; the old names are gone', () => {
  const dir = 'Server/static/i18n';
  const langs = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.equal(langs.length, 14);
  for (const f of langs) {
    const p = JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')).places;
    for (const k of ['buys', 'sells', 'makes', 'ofYearMax']) assert.ok(typeof p[k] === 'string' && p[k], `${f}: places.${k}`);
    assert.match(p.ofYearMax, /\{\{pct\}\}/, `${f}: the tooltip carries the share`);
    assert.doesNotMatch(p.ofYearMax, /%/, `${f}: the percent sign comes from formatPercent`);
    for (const k of ['best', 'veryGood', 'good', 'low']) assert.ok(p.priceLevel?.[k], `${f}: places.priceLevel.${k}`);
    assert.equal(p.sellHere, undefined, `${f}: sellHere removed`);
    assert.equal(p.buyHere, undefined, `${f}: buyHere removed`);
  }
  const fr = JSON.parse(fs.readFileSync(`${dir}/fr.json`, 'utf8')).places;
  // Headings in the player's own words: what he sells there, what he buys there.
  assert.deepEqual([fr.sells, fr.buys, fr.makes], ['Vend', 'Achète', 'Production']);
  const en = JSON.parse(fs.readFileSync(`${dir}/en.json`, 'utf8')).places;
  assert.deepEqual([en.sells, en.buys], ['Sell', 'Buy']);
  const de = JSON.parse(fs.readFileSync(`${dir}/de.json`, 'utf8')).places;
  assert.deepEqual([de.sells, de.buys], ['Verkaufen', 'Kaufen']);
  const r = renderer();
  assert.match(r, /if \(sh\.sells\) html \+= section\(t\('places\.sells'\)/, 'what the player sells there is headed Sell');
  assert.match(r, /if \(sh\.buys\) html \+= section\(t\('places\.buys'\)/);
});

test('the price level shows in words, its exact share of the yearly maximum in a tooltip', () => {
  const r = renderer();
  assert.match(r, /Places\.priceLevel\(p\)/);
  assert.match(r, /t\('places\.priceLevel\.' \+ lvl\)/);
  assert.match(r, /title="\$\{tip\}"/);
  assert.match(r, /t\('places\.ofYearMax', \{ pct: FarmFormat\.formatPercent\(p, getCurrentLang\(\)\) \}\)/);
  assert.match(r, /\$\{levelOf\(s\.pct\)\}/);
  assert.doesNotMatch(r, /<small>\$\{FarmFormat\.formatPercent/, 'no bare percentage shown');
});

test('a good’s full name wraps in the place sheet, never cut nor clamped, the price column keeps its width', () => {
  const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(renderer(), /class="place-name" title="\$\{title\(ft\)\}"/);
  const css = html.match(/<style[^>]*>([\s\S]*?)<\/style>/g).join('\n');
  const rules = [...css.matchAll(/([^{}]*\.place-(?:section|name|row)[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length > 0);
  for (const [, sel, body] of rules) assert.doesNotMatch(body, /text-overflow:\s*ellipsis/, sel.trim());
  const row = rules.find(([, sel]) => sel.includes('.place-row > .place-name'));
  assert.ok(row, 'the name overrides the metric label cut');
  assert.match(row[2], /white-space:\s*normal/);
  assert.match(row[2], /text-overflow:\s*clip/);
  for (const [, sel, body] of rules) assert.doesNotMatch(body, /line-clamp/, sel.trim());
  assert.match(css, /\.place-section \.metric\.place-row \{ grid-template-columns: minmax\(0, 1fr\) auto; \}/);
  assert.match(css, /\.place-price \{[^}]*white-space: nowrap/);
});
