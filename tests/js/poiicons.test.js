// Run from the repository root: node --test tests/js/poiicons.test.js
// Point-of-interest pins (option A of the 2026-11-28 board, chosen by Géraud):
// a pin whose tip marks the place, colour by kind of place.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/poiicons.js');
const V = require('../../Server/static/lib/vehicleicons.js');

// The in-game map's families (Géraud, 2026-11-29: ours drew almost every
// place as a purple Production pin and dropped the others). The types are the
// game's PlaceableHotspot types, read in the Alpine map's and the installed
// mods' placeable XMLs, plus the placeable types of our older exports.
const GAME_TYPES = {
  UNLOADING: 'sell', SELLING_STATION: 'sell', UNLOADING_PALLET: 'sell',
  PRODUCTION_POINT: 'prod',
  COW: 'farm', PIG: 'farm', SHEEP: 'farm', CHICKEN: 'farm', HORSE: 'farm', GOAT: 'farm', BUFFALO: 'farm',
  FUEL: 'fuel', ELECTRICITY: 'fuel',
  SHOP: 'shop', SHOP_ANIMAL: 'farm',
  TRAIN: 'train', UNLOADING_TRAIN: 'train',
  LOADING: 'store', STORAGE: 'store',
  BEE: 'other', FARM: 'other', EXCLAMATION_MARK: 'other', MISC: 'other',
};

test('every hotspot type of the game maps to its family, unknown ones to other', () => {
  for (const [type, kind] of Object.entries(GAME_TYPES)) assert.equal(P.kindOf(type), kind, type);
  for (const t of ['NOPE', undefined, null]) assert.equal(P.kindOf(t), 'other', String(t));
});

test('a hotspot is drawn by the game\'s own type, our placeable type for older exports', () => {
  assert.equal(P.hotspotKey({ type: 'MISC', hotspotType: 'FUEL' }), 'FUEL');
  assert.equal(P.hotspotKey({ type: 'MISC', hotspotType: 'TRAIN' }), 'TRAIN');
  assert.equal(P.hotspotKey({ type: 'SELLING_STATION', hotspotType: 'UNLOADING' }), 'SELLING_STATION', 'a selling station');
  assert.equal(P.hotspotKey({ type: 'MISC', hotspotType: 'UNLOADING' }), 'STORAGE', 'the farm silo is no selling point');
  assert.equal(P.hotspotKey({ type: 'COW', hotspotType: 'COW' }), 'COW');
  assert.equal(P.hotspotKey({ type: 'PRODUCTION_POINT' }), 'PRODUCTION_POINT', 'older export');
  assert.equal(P.hotspotKey({ type: 'MISC' }), 'MISC');
  assert.equal(P.hotspotKey({}), 'MISC');
});

test('the types of the current hotspots.json all have a family (fixture of 2026-11-29)', () => {
  const types = ['PRODUCTION_POINT', 'MISC', 'SELLING_STATION', 'COW', 'CHICKEN', 'PIG'];
  for (const type of types) assert.ok(P.KINDS[P.kindOf(P.hotspotKey({ type }))], type);
});

test('the legend lists each family once, in order, with a type drawn in it', () => {
  assert.deepEqual(P.LEGEND.map(([k]) => k), ['sell', 'prod', 'farm', 'fuel', 'shop', 'train', 'store', 'other']);
  for (const [kind, type] of P.LEGEND) assert.equal(P.kindOf(type), kind, type);
  assert.deepEqual(Object.keys(P.KINDS).sort(), P.LEGEND.map(([k]) => k).sort());
});

test('each family wears the colour of its tile in the in-game map legend', () => {
  // Game legend tiles (Géraud, 2026-11-29): unloading/selling, loading/fuel,
  // productions, animals, others. Fuel and storage share the loading tile.
  assert.deepEqual(Object.fromEntries(Object.entries(P.KINDS).map(([k, v]) => [k, v.color])), {
    sell: '#8d0d5f', prod: '#16c6c8', farm: '#166a5f', fuel: '#264bb0',
    shop: '#cdc60d', train: '#cdc60d', store: '#264bb0', other: '#cdc60d',
  });
  assert.equal(P.colorOf('SHOP_ANIMAL'), '#166a5f', 'the animal dealer is with the livestock, as in the game');
});

test('pictograms are white as in the game, outlined in dark where white alone is too faint', () => {
  for (const [k, v] of Object.entries(P.KINDS)) {
    assert.equal(v.ink, '#ffffff', k);
    const white = (1.05) / (V.luminance(v.color) + 0.05);
    if (white >= 4.5) { assert.equal(v.edge, undefined, `${k} needs no outline`); continue; }
    assert.ok(v.edge, `${k}: white on ${v.color} needs an outline`);
    assert.ok(1.05 / (V.luminance(v.edge) + 0.05) >= 4.5, `${k}: white on its outline`);
  }
  for (const k of ['prod', 'shop', 'train', 'other']) assert.ok(P.KINDS[k].edge, k);
  assert.equal(P.edgeOf('PRODUCTION_POINT'), P.KINDS.prod.edge);
  assert.equal(P.edgeOf('COW'), undefined);
});

test('pin markup is inline-fill SVG with the pictogram inside', () => {
  const svg = P.pinSvg('COW', 26, '<svg viewBox="0 0 512 512"><path d="M0 0"/></svg>');
  assert.ok(!/<style|class=/.test(svg));
  assert.match(svg, /^<svg [^>]*width="26"/);
  assert.ok(svg.includes('#166a5f') && svg.includes('M0 0'));
});

test('the tip sits exactly on the place: anchor offset of the pin', () => {
  const a = P.tipOffset(26);
  // viewBox 0 -1 32 42, tip at (16, 39): 40/42 of the height above, half the width left
  assert.equal(a.x, -13);
  assert.ok(Math.abs(a.y - -Math.round(26 * 42 / 32) * (40 / 42)) < 1e-9, 'tip on the place, height in whole pixels');
});

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the dashboard draws every place with the same pin component', () => {
  assert.ok(html.indexOf('<script src="/lib/poiicons.js"></script>') > 0);
  const fn = html.match(/function renderHotspotPins\([\s\S]*?\n\}/)[0];
  assert.match(fn, /const key = PoiIcons\.hotspotKey\(hs\);/);
  assert.match(fn, /poiPin\(key, pinPx, false\)/);
  assert.doesNotMatch(fn, /hs\.type === 'MISC'\) return/, 'every place of the game map is drawn');
  assert.match(fn, /PoiIcons\.tipOffset\(pinPx\)/, 'tip anchored on the place');
  assert.ok(!/setAttribute\('rx'/.test(fn), 'no more square tiles');
  assert.match(html, /function husbandryIconHtml\(type, px\) \{\s*return poiPin\(type, px\);/);
});

test('a titled place pin carries <title> and aria-label', () => {
  const s = P.pinSvg('CHICKEN', 32, '', 'Place · Livestock · Chickens');
  assert.match(s, /role="img" aria-label="Place · Livestock · Chickens"/);
  assert.match(s, /<title>Place · Livestock · Chickens<\/title>/);
});

test('each family has its own pictogram, and the legend lists every family', () => {
  const picto = html.match(/function poiPicto\(type, ink, edge\) \{[\s\S]*?\n\}/)[0];
  for (const k of ['fuel', 'shop', 'train', 'store']) assert.match(picto, new RegExp(`kind === '${k}'`), k);
  for (const t of ['ELECTRICITY', 'BEE', 'FARM', 'EXCLAMATION_MARK']) assert.ok(picto.includes(`'${t}'`), t);
  assert.ok(!/<style|class=/.test(picto));
  assert.match(picto, /type === 'SHOP_ANIMAL'\) return stroke\(POI_STROKE\.shop\)/, 'the animal dealer keeps the shop pictogram');
  assert.match(picto, /edge \? `<g stroke="\$\{edge\}"/, 'outlined under the white pictogram');
  assert.match(html, /lines: PoiIcons\.LEGEND\s*\.map\(\(\[kind, type\]\) => \[poiPin\(type, ICON_PX\.nav, false\), t\(PLACE_KIND_KEYS\[kind\]\)\]\)/);
  for (const k of Object.keys(P.KINDS)) assert.match(html, new RegExp(`${k}: 'icons\\.placeKind\\.${k}'`), k);
});

test('the family and type names exist in the 14 languages', () => {
  const { readdirSync } = require('node:fs');
  const camel = s => s.toLowerCase().replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8'));
    for (const k of Object.keys(P.KINDS)) assert.ok(d.icons.placeKind[k], `${f} placeKind.${k}`);
    for (const t of Object.keys(GAME_TYPES)) assert.ok(d.map.poi[camel(t)], `${f} map.poi.${camel(t)}`);
  }
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).icons.placeKind;
  assert.deepEqual([fr.sell, fr.fuel, fr.shop, fr.train, fr.other], ['Point de vente', 'Station-service', 'Boutique', 'Gare', 'Divers']);
});
