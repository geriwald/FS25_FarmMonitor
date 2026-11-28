// Run from the repository root: node --test tests/js/map-pens.test.js
// Animal pens on the Map view: dashed in the owner's colour, drawn under the
// buildings and cut out where a building covers them (an SVG mask made of the
// building footprints, since the building fill is semi-transparent).
const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
const fn = html.slice(html.indexOf('function renderBuildings'), html.indexOf('// Pin colour per hotspot type'));

test('pens get their own group, appended to the layer before any building', () => {
  const pens = fn.indexOf("layer.appendChild(pensG)");
  const building = fn.indexOf('layer.appendChild(g)');
  assert.ok(pens > 0 && building > 0 && pens < building, 'pens group first, buildings over it');
  assert.match(fn, /pensG\.appendChild\(pen\)/);
});

test('a mask of the building footprints cuts the pens inside the buildings', () => {
  assert.match(fn, /createElementNS\(SVG, 'mask'\)/);
  assert.match(fn, /mask\.id = 'pens-mask'/);
  assert.match(fn, /pensG\.setAttribute\('mask', 'url\(#pens-mask\)'\)/);
  assert.match(fn, /hole\.setAttribute\('fill', '#000'\)/, 'footprints are black (hidden) in the mask');
  assert.match(fn, /fill', '#fff'/, 'the rest of the map is white (shown)');
});

test('pens are dashed with the LandStyle pen dash, 1 px on screen', () => {
  assert.match(fn, /pen\.style\.strokeDasharray = LandStyle\.mapDash\(LandStyle\.LAND_STYLE\.pen\.dash\)/);
  assert.match(fn, /pen\.style\.strokeWidth = LandStyle\.mapWidth\(LandStyle\.LAND_STYLE\.pen\.widthPx\)/);
});

test('the Pens toggle still hides them (hide-pens on #layer-buildings)', () => {
  assert.match(html, /#layer-buildings\.hide-pens \.building-pen/);
  assert.match(fn, /pen\.classList\.add\('building-pen'\)/);
});
