// Run from the repository root: node --test tests/js/map-strokes.test.js
// Map outlines are thin and keep their screen width at every zoom level.
// The map zooms with a CSS transform on #map-inner, which vector-effect:
// non-scaling-stroke does not undo, so the width divides by --map-zoom.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const css = readFileSync('Server/static/dashboard.html', 'utf8');

function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`^\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(m, `rule ${selector} not found`);
  return m[1];
}

function strokePx(body) {
  const m = body.match(/stroke-width:\s*calc\(\s*([\d.]+)px\s*\/\s*var\(--map-zoom/);
  assert.ok(m, 'stroke-width as calc(<px> / var(--map-zoom)) expected');
  return Number(m[1]);
}

test('the map publishes its zoom for the stroke widths', () => {
  const fn = css.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/);
  assert.ok(fn, 'applyMapTransform not found');
  assert.match(fn[1], /setProperty\('--map-zoom'/);
});

test('field outlines are thin: own fields at most 1 px, others thinner', () => {
  const own = strokePx(rule('#layer-fields polygon[stroke-width="1.5"]'));
  const other = strokePx(rule('#layer-fields polygon[stroke-width="1"]'));
  assert.ok(own <= 1, `own fields ${own}px`);
  assert.ok(other < own, `other fields ${other}px must be thinner than own ${own}px`);
});

test('worked-ground fields and farmland outlines take the shared land style', () => {
  // Same symbology as the field mini-maps: widths and dashes come from
  // lib/landstyle.js and are set per path in screen pixels.
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /path\.style\.strokeWidth = LandStyle\.mapWidth\(owner === 'own' \? fs\.widthPx/);
  assert.match(html, /path\.style\.strokeWidth = LandStyle\.mapWidth\(ls\.widthPx\)/);
  assert.match(html, /path\.style\.strokeDasharray = LandStyle\.mapDash\(ls\.dash\)/);
  assert.doesNotMatch(css, /#layer-farmlands path[^{]*\{ stroke-width/, 'no CSS width left to fight the shared style');
});
