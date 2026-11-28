// Run from the repository root: node --test tests/js/icons-everywhere.test.js
// Our icons are used wherever the webapp names a place, a crop or a vehicle,
// so players learn them without a legend (Géraud, 2026-11-28).
const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');

// The line(s) of the template that render a given marker.
const lines = needle => html.split('\n').filter(l => l.includes(needle));

test('no emoji stands for a place, a crop or a vehicle any more', () => {
  const families = /[🏪🏭🏬🏠🌾🌽🥔🥕🍇🫒🌻🚜🚛🐄🐖🐑🐔🐎🐐]/u;
  const hits = html.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => families.test(l));
  assert.deepEqual(hits.map(([n, l]) => `L${n}: ${l.trim().slice(0, 80)}`), []);
});

test('the shared icon helpers exist, built on the existing components', () => {
  assert.match(html, /function cropIconHtml\(name, px = ICON_INLINE_PX\)[\s\S]{0,600}CropLayer\.markerMarkup\(/);
  assert.match(html, /function placeIconHtml\(type, px = ICON_INLINE_PX\)[\s\S]{0,200}poiPin\(type, px\)/);
  assert.match(html, /const ICON_INLINE_PX = 16, ICON_HEAD_PX = 24;/);
});

test('crops show their diamond: fields, strategy, goods, silos, history', () => {
  for (const [needle, view] of [['class="field-crop-name"', 'Fields'], ['class="strategy-crop"', 'Strategy'],
    ['<span class="good-title">', 'Goods'], ['s.fillTypeTitle || s.fillType', 'Silos']]) {
    // Goods and Silos show any fill type through fillTypeIcon, which gives crops their diamond.
    assert.ok(lines(needle).some(l => l.includes('cropIconHtml(') || l.includes('fillTypeIcon(')), `${view}: crop diamond`);
  }
  assert.ok(lines("<i style=\"background:${s.color}\"></i>").some(l => l.includes('s.icon')), 'History: series icon');
});

test('places show their pin: productions, selling stations, alerts, map details', () => {
  assert.ok(lines('id="prod-card-').some(l => l.includes("placeIconHtml('PRODUCTION_POINT', ICON_HEAD_PX)")), 'Production card head');
  assert.ok(lines('class="gsd-name"').some(l => l.includes("placeIconHtml('SELLING_STATION')")), 'Goods: station list');
  assert.ok(lines('class="good-station-row"').some(l => l.includes("placeIconHtml('SELLING_STATION')")), 'Goods: best station');
  assert.equal(lines('<strong>${a.src}:</strong>').filter(l => !l.includes('${a.icon || \'\'}')).length, 0, 'Alerts: source icon');
  assert.match(html, /titleStr = hs\.name;\s*\n\s*titleHtml = placeIconHtml\(hs\.type, ICON_HEAD_PX\)/, 'Map: place detail pin');
});
