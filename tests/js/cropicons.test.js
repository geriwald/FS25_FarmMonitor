// Run from the repository root: node --test tests/js/cropicons.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/cropicons.js');

// The 25 crops of the base game (data/maps/maps_fruitTypes.xml).
const BASE = ['wheat', 'barley', 'canola', 'oat', 'maize', 'sunflower', 'soybean', 'potato', 'rice', 'riceLongGrain',
  'sugarbeet', 'sugarcane', 'cotton', 'sorghum', 'grape', 'olive', 'poplar', 'beetRoot', 'carrot', 'parsnip',
  'greenBean', 'pea', 'spinach', 'grass', 'oilseedRadish'];

test('every base-game crop has its own pictogram', () => {
  for (const name of BASE) {
    const key = C.keyFor(name);
    assert.notEqual(key, 'generic', `${name} has a pictogram`);
    assert.ok(C.glyph(key).length > 20, `${name} glyph not empty`);
  }
});

test('keys are lower-case game names; map variants are aliased', () => {
  assert.equal(C.keyFor('riceLongGrain'), 'ricelonggrain');
  assert.equal(C.keyFor('WHEAT'), 'wheat');
  assert.equal(C.keyFor('meadowAlpin'), 'grass', 'the Alpine meadow draws as grass');
});

test('an unknown or missing crop falls back to the generic sprout', () => {
  assert.equal(C.keyFor('dragonfruit'), 'generic');
  assert.equal(C.keyFor(undefined), 'generic');
  assert.ok(C.glyph('generic').length > 20);
  assert.equal(C.glyph('nope'), C.glyph('generic'));
});

test('glyphs are monochrome filled shapes: currentColor only, no stroke, no style', () => {
  for (const key of [...new Set(BASE.map(C.keyFor)), 'generic']) {
    const g = C.glyph(key);
    assert.doesNotMatch(g, /stroke/, `${key}: no stroke`);
    assert.doesNotMatch(g, /<style|class=|style=/, `${key}: no style`);
    const fills = [...g.matchAll(/fill="([^"]*)"/g)].map(m => m[1]);
    assert.ok(fills.length > 0 && fills.every(f => f === 'currentColor'), `${key}: fill currentColor only`);
    assert.ok((g.match(/<(path|circle|ellipse|rect|polygon)\b/g) || []).length <= 12, `${key}: few primitives`);
  }
});

test('distinct crops get distinct pictograms', () => {
  const glyphs = new Set(BASE.map(n => C.glyph(C.keyFor(n))));
  assert.equal(glyphs.size, BASE.length);
});

test('glyph details stay at least 2 units wide, so they keep about 1.5 px at M', () => {
  for (const key of C.KEYS) {
    const svg = C.glyph(key);
    for (const m of svg.matchAll(/<rect [^>]*width="([\d.]+)" height="([\d.]+)"/g)) {
      assert.ok(+m[1] >= 2 && +m[2] >= 2, `${key}: rect ${m[1]}×${m[2]}`);
    }
    for (const m of svg.matchAll(/<ellipse [^>]*rx="([\d.]+)" ry="([\d.]+)"/g)) {
      assert.ok(+m[1] >= 1 && +m[2] >= 1, `${key}: ellipse ${m[1]}×${m[2]}`);
    }
    for (const m of svg.matchAll(/<circle [^>]*r="([\d.]+)"/g)) assert.ok(+m[1] >= 1, `${key}: circle r ${m[1]}`);
    // slits cut in a shape (relative h/v of a thin bar) are no thinner than 1.4
    for (const m of svg.matchAll(/[hv](0\.\d+|1\.[0-3]\d*)\b/g)) assert.fail(`${key}: slit ${m[0]}`);
  }
});

test('MEADOW draws as grass, and the map marker and the field sheet resolve the same key', () => {
  const L = require('../../Server/static/lib/croplayer.js');
  assert.equal(C.keyFor('MEADOW'), 'grass');
  const field = { farmlandId: 50, owned: true, fruitType: 'MEADOW', fruitTitle: 'Herbe', cx: 1, cz: 1, fieldArea: 1, growthStage: 1 };
  const [marker] = L.cropMarkers({ fields: [field] }, null, null);
  // The marker carries the lower-cased crop; the sheet passes the raw fruitType.
  assert.equal(C.keyFor(marker.crop), C.keyFor(field.fruitType));
});
