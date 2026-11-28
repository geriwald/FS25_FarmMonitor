// Run from the repository root: node --test tests/js/vehicleicons.test.js
// Function icons (spec: docs/specs/2026-11-28-vehicle-function-icons-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../Server/static/lib/vehicleicons.js');
const CATEGORIES = require('./fixtures/vehicle-categories.json');

const FAMILIES = ['auto', 'trailer', 'tool'];

test('every category of the game maps to a known family, domain and glyph', () => {
  assert.ok(CATEGORIES.length > 100);
  const fallback = [];
  for (const cat of CATEGORIES) {
    const f = V.classify(cat, false);
    assert.ok(FAMILIES.includes(f.family), `${cat}: family ${f.family}`);
    assert.ok(V.DOMAINS[f.domain], `${cat}: domain ${f.domain}`);
    assert.ok(V.GLYPHS[f.glyph], `${cat}: glyph ${f.glyph}`);
    if (f.fallback) fallback.push(cat);
  }
  // Only pallets, hand tools and the catch-all categories end on the fallback.
  for (const cat of fallback) {
    assert.match(cat, /^(PALLET|HANDTOOLS|CHAINSAWS|MARKINGSPRAY|BELTS|WINTEREQUIPMENT|MISC$)|PALLETS$/, `${cat} unmapped`);
  }
});

test('an unknown or missing category falls back to a misc tool', () => {
  for (const cat of ['NOPE', '', undefined, null]) {
    assert.deepEqual(V.classify(cat, false), { family: 'tool', domain: 'misc', glyph: 'gear', fallback: true });
  }
});

test('tractors are general-purpose transport vehicles', () => {
  for (const cat of ['TRACTORSS', 'TRACTORSM', 'TRACTORSL']) {
    assert.deepEqual(V.classify(cat, true), { family: 'auto', domain: 'transport', glyph: 'tractor' });
  }
});

test('the shop category settles the ambiguous cases', () => {
  const f = cat => { const { family, domain } = V.classify(cat, false); return `${family}/${domain}`; };
  assert.equal(f('SLURRYTANKS'), 'tool/care');
  assert.equal(f('SLURRYTRANSPORT'), 'trailer/care');
  assert.equal(f('BARRELS'), 'trailer/care');
  assert.equal(f('AUGERWAGONS'), 'trailer/harvest');
  assert.equal(f('TRAILERS'), 'trailer/transport');
  assert.equal(f('CUTTERTRAILERS'), 'trailer/transport');
  assert.equal(f('FORAGEHARVESTERCUTTERS'), 'tool/forage');
  assert.equal(f('CUTTERS'), 'tool/harvest');
  assert.equal(f('TELELOADERTOOLS'), 'tool/transport');
  assert.equal(f('TELELOADERVEHICLES'), 'auto/transport');
  assert.equal(f('WEIGHTS'), 'tool/misc');
});

test('a specialised harvester is self-propelled only when motorized', () => {
  assert.equal(V.classify('POTATOHARVESTING', true).family, 'auto');
  assert.equal(V.classify('POTATOHARVESTING', false).family, 'tool');
  assert.equal(V.classify('POTATOHARVESTING', false).domain, 'harvest');
  assert.equal(V.classify('HARVESTERS', true).family, 'auto');
});

test('badge markup is inline-fill SVG only', () => {
  for (const glyph of Object.keys(V.GLYPHS)) {
    for (const family of FAMILIES) {
      for (const domain of Object.keys(V.DOMAINS)) {
        const svg = V.badgeMarkup({ family, domain, glyph });
        assert.ok(!/<style|class=/.test(svg), `${glyph}/${family}/${domain}`);
        assert.ok(svg.length > 50);
      }
    }
  }
});

test('the pictogram is dark on light domains and white on dark ones', () => {
  assert.equal(V.DOMAINS.forage.fg, '#1c1917');
  assert.equal(V.DOMAINS.harvest.fg, '#1c1917');
  assert.equal(V.DOMAINS.misc.fg, '#1c1917');
  assert.equal(V.DOMAINS.transport.fg, '#ffffff');
});

test('hitchOffsets chains the tools behind the heading, nearest first', () => {
  // rot 0: the vehicle points north (-y), so behind is +y.
  const o = V.hitchOffsets(0, 2);
  assert.equal(o.length, 2);
  assert.ok(Math.abs(o[0].x) < 1e-9 && o[0].y > 0);
  assert.ok(o[1].y > o[0].y);
  assert.ok(o[0].y >= V.BADGE_PX / 2, 'first tool clear of the vehicle badge');
  // rot pi/2: the vehicle points east (+x), so behind is -x.
  const e = V.hitchOffsets(Math.PI / 2, 1);
  assert.ok(e[0].x < 0 && Math.abs(e[0].y) < 1e-9);
  assert.deepEqual(V.hitchOffsets(1, 0), []);
});
