// Run from the repository root: node --test tests/js/producticons.test.js
// Product icons (option A of the 2026-11-28 board, chosen by Géraud): a tag
// with a cut corner, colour by product family, for every fill type that is not
// a crop (crops keep their diamond) nor a live animal (husbandry pin).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/producticons.js');
const V = require('../../Server/static/lib/vehicleicons.js');
const FILL_TYPES = require('./fixtures/fill-types.json');

test('every fill type of the game has a kind, and every product a family and a glyph', () => {
  assert.equal(FILL_TYPES.length, 179);
  const n = { product: 0, crop: 0, live: 0, none: 0 };
  for (const name of FILL_TYPES) {
    const c = P.classify(name);
    assert.ok(c.kind in n, `${name}: kind ${c.kind}`);
    n[c.kind]++;
    if (c.kind === 'product') {
      assert.ok(P.FAMILIES[c.family], `${name}: family ${c.family}`);
      assert.ok(P.GLYPHS[c.glyph], `${name}: glyph ${c.glyph}`);
      assert.ok(!c.fallback, `${name} falls back`);
    }
  }
  assert.deepEqual(n, { product: 108, crop: 41, live: 25, none: 5 });
});

test('the validated decisions: greenhouse produce is a crop, live animals are not products, packaging is an input', () => {
  for (const f of ['LETTUCE', 'TOMATO', 'ENOKI', 'WHEAT', 'WHEAT_CUT']) assert.equal(P.classify(f).kind, 'crop', f);
  for (const f of ['COW_HOLSTEIN', 'GOAT', 'CHICKEN_ROOSTER']) assert.equal(P.classify(f).kind, 'live', f);
  for (const f of ['BALE_NET', 'BALE_TWINE', 'BALE_WRAP', 'TARP']) assert.equal(P.classify(f).family, 'input', f);
  assert.equal(P.classify('GOATMILK').family, 'animal', 'goat milk is milk, not a goat');
  assert.equal(P.classify('AIR').kind, 'none');
});

test('representative products land in their family', () => {
  const fam = n => P.classify(n).family;
  assert.deepEqual(['MILK', 'EGG', 'WOOL', 'HONEY', 'MANURE', 'LIQUIDMANURE'].map(fam), Array(6).fill('animal'));
  assert.deepEqual(['FLOUR', 'BREAD', 'CHEESE', 'SUGAR', 'SUNFLOWER_OIL', 'CLOTHES'].map(fam), Array(6).fill('processed'));
  assert.deepEqual(['FERTILIZER', 'LIME', 'SEEDS', 'HERBICIDE', 'DIESEL', 'DIGESTATE'].map(fam), Array(6).fill('input'));
  assert.deepEqual(['DRYGRASS_WINDROW', 'STRAW', 'SILAGE', 'CHAFF'].map(fam), Array(4).fill('fodder'));
  assert.deepEqual(['WOOD', 'WOODCHIPS', 'PLANKS'].map(fam), ['wood', 'wood', 'wood']);
});

test('an unknown (mod) fill type falls back to a processed product with a generic glyph', () => {
  const c = P.classify('MY_MOD_THING');
  assert.deepEqual(c, { kind: 'product', family: 'processed', glyph: 'crate', fallback: true });
});

test('productBadge: a sized inline-fill tag, nothing for crops and animals', () => {
  const svg = P.productBadge('MILK', 24);
  assert.match(svg, /^<svg width="24" height="24" viewBox="0 0 32 32"/);
  assert.ok(svg.includes(P.FAMILIES.animal.color));
  assert.ok(!/<style|class=|crispEdges/.test(svg));
  assert.equal(P.productBadge('WHEAT', 24), '');
  assert.equal(P.productBadge('COW_HOLSTEIN', 24), '');
  assert.equal(P.productBadge('AIR', 24), '');
});

test('the pictogram keeps a contrast of at least 4.5 on its family colour', () => {
  for (const f of Object.values(P.FAMILIES)) assert.equal(f.ink, V.inkOn(f.color));
});

test('route: one switch picks the crop diamond, the product tag or the husbandry pin', () => {
  assert.deepEqual(P.route('WHEAT'), { kind: 'crop', type: 'WHEAT' });
  assert.deepEqual(P.route('LETTUCE'), { kind: 'crop', type: 'LETTUCE' });
  assert.deepEqual(P.route('MILK'), { kind: 'product', type: 'MILK' });
  assert.deepEqual(P.route('COW_HOLSTEIN'), { kind: 'place', type: 'COW' });
  assert.deepEqual(P.route('PIG_BERKSHIRE'), { kind: 'place', type: 'PIG' });
  assert.deepEqual(P.route('CHICKEN_ROOSTER'), { kind: 'place', type: 'CHICKEN' });
  assert.deepEqual(P.route('GOAT'), { kind: 'place', type: 'SHEEP' }, 'no goat pin: the nearest husbandry');
  assert.deepEqual(P.route('AIR'), { kind: 'none' });
  assert.deepEqual(P.route(undefined), { kind: 'none' });
});

test('a contract names its product from the mission type; soil work has none', () => {
  assert.equal(P.missionFillType('fertilizeMission'), 'FERTILIZER');
  assert.equal(P.missionFillType('herbicideMission'), 'HERBICIDE');
  assert.equal(P.missionFillType('treeTransportMission'), 'WOOD');
  assert.equal(P.missionFillType('mowMission'), 'GRASS');
  for (const m of ['plowMission', 'cultivateMission', 'stonePickMission', 'destructibleRockMission', 'harvestMission', 'nope'])
    assert.equal(P.missionFillType(m), null, m);
});

test('a titled product tag carries <title> and aria-label', () => {
  const s = P.productBadge('CHEESE', 24, 'Product · Processed · Cheese');
  assert.match(s, /role="img" aria-label="Product · Processed · Cheese"/);
  assert.match(s, /<title>Product · Processed · Cheese<\/title>/);
});
