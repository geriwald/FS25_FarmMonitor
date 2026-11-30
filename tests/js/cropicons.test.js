// Run from the repository root: node --test tests/js/cropicons.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/cropicons.js');

// The 25 crops of the base game (data/maps/maps_fruitTypes.xml).
const BASE = ['wheat', 'barley', 'canola', 'oat', 'maize', 'sunflower', 'soybean', 'potato', 'rice', 'riceLongGrain',
  'sugarbeet', 'sugarcane', 'cotton', 'sorghum', 'grape', 'olive', 'poplar', 'beetRoot', 'carrot', 'parsnip',
  'greenBean', 'pea', 'spinach', 'grass', 'oilseedRadish'];
const KEYS = [...new Set(BASE.map(C.keyFor)), 'generic'];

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

// Géraud, 2026-11-30: option D, the game's colours, no background. Each part
// carries its own colour and a thin dark outline; nothing takes the ink of
// the caller any more.
test('glyphs are coloured: one fill colour per part, a thin dark outline, no currentColor', () => {
  for (const key of KEYS) {
    const g = C.glyph(key);
    assert.doesNotMatch(g, /currentColor/, `${key}: no caller ink`);
    assert.doesNotMatch(g, /<style|class=|style=|url\(/, `${key}: no style, no reference`);
    const fills = [...g.matchAll(/fill="([^"]*)"/g)].map(m => m[1]).filter(f => f !== 'none');
    assert.ok(fills.length > 0 && fills.every(f => /^#[0-9a-f]{6}$/.test(f)), `${key}: hex fills`);
    assert.ok(new Set(fills).size >= 1);
    assert.match(g, new RegExp(`stroke="${C.OUTLINE}"`), `${key}: dark outline`);
    // A part's outline is about one unit (0.75 px at 16 px); a union's, drawn under it, two.
    for (const m of g.matchAll(/fill="#[0-9a-f]{6}" stroke="#1c1917" stroke-width="([\d.]+)"/g)) assert.ok(+m[1] <= 1.2, `${key}: thin outline ${m[1]}`);
  }
  assert.equal(C.OUTLINE, '#1c1917');
});

test('multi-coloured crops keep their colours apart (maize, carrot, sunflower)', () => {
  const colours = key => new Set([...C.glyph(key).matchAll(/fill="(#[0-9a-f]{6})"/g)].map(m => m[1]));
  for (const key of ['maize', 'carrot', 'sunflower', 'beetroot', 'grape']) assert.ok(colours(key).size >= 2, key);
});

test('distinct crops get distinct pictograms', () => {
  const glyphs = new Set(BASE.map(n => C.glyph(C.keyFor(n))));
  assert.equal(glyphs.size, BASE.length);
});

test('silhouette: the glyph shape in one colour, grown by a margin, for halos and outlines', () => {
  for (const key of KEYS) {
    const s = C.silhouette(key, '#ffffff', 1.2);
    const colours = new Set([...s.matchAll(/(?:fill|stroke)="([^"]*)"/g)].map(m => m[1]).filter(c => c !== 'none'));
    assert.deepEqual([...colours], ['#ffffff'], `${key}: one colour`);
    assert.doesNotMatch(s, /#1c1917/);
  }
  // Grown by 1.2 on each side: a part's stroke is its outline width plus 2.4.
  assert.match(C.silhouette('potato', '#fff', 1.2), /stroke-width="3\.45"/);
  assert.equal(C.silhouette('nope', '#fff', 1), C.silhouette('generic', '#fff', 1));
});

// Phase 1 weak spots (Géraud's review of option D, 2026-11-30).
test('barley awns are drawn lines joined to the grains, wide enough for 16 px', () => {
  const g = C.glyph('barley');
  const awns = [...g.matchAll(/<path d="([^"]+)" fill="none" stroke="(#[0-9a-f]{6})" stroke-width="([\d.]+)" stroke-linecap="round"/g)]
    .filter(m => m[2] !== C.OUTLINE);
  assert.ok(awns.length >= 8, 'one awn per grain');
  for (const m of awns.slice(1)) assert.ok(+m[3] >= 0.9, `awn ${m[3]} wide`);
  assert.doesNotMatch(g, /A0\.9,0\.55/, 'no floating awn dots');
});

test('the dark crops are lifted off dark panels with a halo, the others are not', () => {
  for (const k of ['rice', 'sorghum', 'potato', 'olive', 'poplar']) assert.equal(C.needsLift(k), true, k);
  for (const k of ['wheat', 'maize', 'ricelonggrain', 'generic']) assert.equal(C.needsLift(k), false, k);
});

test('oat keeps few, large husks so it reads at 16 px', () => {
  const g = C.glyph('oat');
  const husks = (g.match(/<path d="M[^"]*Q[^"]*Z" fill="#/g) || []).length;
  assert.ok(husks <= 8, `${husks} husks`);
});

test('MEADOW draws as grass, and the map marker and the field sheet resolve the same key', () => {
  const L = require('../../Server/static/lib/croplayer.js');
  assert.equal(C.keyFor('MEADOW'), 'grass');
  const field = { farmlandId: 50, owned: true, fruitType: 'MEADOW', fruitTitle: 'Herbe', cx: 1, cz: 1, fieldArea: 1, growthStage: 1 };
  const [marker] = L.cropMarkers({ fields: [field] }, null, null);
  // The marker carries the lower-cased crop; the sheet passes the raw fruitType.
  assert.equal(C.keyFor(marker.crop), C.keyFor(field.fruitType));
});
