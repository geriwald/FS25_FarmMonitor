// Run from the repository root: node --test tests/js/soilstates.test.js
// Soil layers classed by state, not by threshold (Lead, 2026-11-29: weeds
// sprayed on field 53 turned "Heavy").
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../Server/static/lib/soilstates.js');

// data/maps/maps_weed.xml (FS25 1.x): 1-2 invisible young weeds, growing
// 1→3, 2→4, 3→4, 4→5; yield factors 3: 0.5, 4: 0.75, 5: 1.0, 6: 0.5; the
// weeder turns 4 into 6 (damaged, still green on the game's map, factor
// 0.5); the herbicide turns 3/4/5/6 into 7/8/9, killed weeds not gone yet,
// brown on the game's map (Géraud's captures of field 53, 2026-11-29).
test('the weed state table follows maps_weed.xml', () => {
  const w = S.SOIL_STATES.weed;
  assert.equal(w.maxVal, 9);
  assert.deepEqual(w.steps, { 1: 1, 2: 1, 3: 2, 4: 2, 6: 2, 5: 3 }, 'young, penalizing, heavy');
  assert.deepEqual(w.apart, [7, 8, 9], 'killed');
  assert.equal(w.apartColor, '#6b3c1c', 'the game\'s brown of states 7 8 9 (linear 0.1441 0.0452 0.0123)');
});

test('the exported value gives back the state (Lua: floor(state / maxVal × 255))', () => {
  for (let s = 0; s <= 9; s++) assert.equal(S.stateOf(Math.floor(s / 9 * 255), 9), s);
});

test('a sprayed cell is killed, never heavy; live weeds keep their step', () => {
  const v = s => Math.floor(s / 9 * 255);
  const data = [0, v(1), v(3), v(4), v(5), v(6), v(7), v(8), v(9)];
  const { ranks, apart } = S.rankGrid(data, S.SOIL_STATES.weed);
  assert.deepEqual(Array.from(ranks), [0, 1, 2, 2, 3, 2, 0, 0, 0]);
  assert.deepEqual(Array.from(apart), [0, 0, 0, 0, 0, 0, 255, 255, 255]);
});

test('the other soil layers are monotonic: no state table needed', () => {
  // Stones: 1 = base (ignored), 2-4 rising; the picked states 5-6 are never
  // exported (the scan stops at maxVal 4). Spray 0-2, lime 0-3, plough,
  // mulch, roller 0/1: each value is worse or better in one direction.
  assert.deepEqual(Object.keys(S.SOIL_STATES), ['weed']);
});

const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
test('the dashboard draws weeds by step rank, killed weeds apart, with their legend line', () => {
  const fn = name => (html.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  assert.match(html, /<script src="\/lib\/soilstates\.js"><\/script>/);
  assert.match(fn('renderSoilLayerData'), /SoilStates\.rankGrid\(values, states\)/);
  assert.match(fn('renderSoilLayerData'), /states\.apartColor/);
  assert.match(fn('_soilLegend'), /t\('map\.soilWeedKilled'\)/);
  assert.match(html, /weed: \[\s*\{ t: 0, above: true \},\s*\{ t: 1, above: true \},\s*\{ t: 2, above: true \},?\s*\]/);
  for (const lang of ['en', 'fr', 'de', 'es', 'pt', 'nl', 'pl', 'cs', 'hu', 'ro', 'tr', 'ja', 'ko', 'zh'])
    assert.ok(JSON.parse(require('node:fs').readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).map.soilWeedKilled, lang);
});

test('a soil layer draws the savegame raster when the server has it, the contours otherwise', () => {
  const fn = name => (html.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  const f = fn('fetchAndRenderSoilLayer');
  assert.match(f, /await drawRasterLayer\(mapLayerG\('soil-' \+ name\), 'soil-' \+ name, _soilRasterColors\(name\)\)/);
  assert.ok(f.indexOf('drawRasterLayer') < f.indexOf('renderSoilLayerData'), 'raster first, contours as the fallback');
  assert.match(fn('_soilRasterColors'), /SoilStates\.SOIL_STATES\[name\]/, 'the weeds\' killed colour comes after the steps');
});
