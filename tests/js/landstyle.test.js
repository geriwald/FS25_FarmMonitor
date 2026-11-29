// Run from the repository root: node --test tests/js/landstyle.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../Server/static/lib/landstyle.js');

test('fields: light green stroke and faint fill, as on the field mini-maps', () => {
  assert.equal(L.LAND_STYLE.field.stroke, 'rgba(134,239,172,0.95)');
  assert.equal(L.LAND_STYLE.field.fill, 'rgba(134,239,172,0.10)');
  assert.equal(L.LAND_STYLE.field.widthPx, 1.2);
});

test('farmlands: dashed outline only, never filled', () => {
  assert.equal(L.LAND_STYLE.farmland.fill, 'none');
  assert.equal(L.LAND_STYLE.farmland.widthPx, 1);
  assert.deepEqual(L.LAND_STYLE.farmland.dash, [3, 2]);
});

test('screen-pixel sizes for the zoomable map stay constant at every zoom', () => {
  assert.equal(L.mapWidth(1.2), 'calc(1.2px / var(--map-zoom, 1))');
  assert.equal(L.mapDash([3, 2]), 'calc(3px / var(--map-zoom, 1)) calc(2px / var(--map-zoom, 1))');
  assert.equal(L.svgDash([3, 2]), '3,2');
});

test('fieldFill gives every field the crop-state colour at the common opacity', () => {
  assert.equal(L.FIELD_FILL_ALPHA, 0.4);
  assert.equal(L.fieldFill('rgba(239,68,68,0.45)'), 'rgba(239,68,68,0.4)');
  assert.equal(L.fieldFill('hsla(81,75%,36%,0.45)'), 'hsla(81,75%,36%,0.4)');
  assert.equal(L.fieldFill('rgba(100,100,100,0.18)'), 'rgba(100,100,100,0.4)');
});

test('fieldFill falls back to the light green when the crop is unknown', () => {
  assert.equal(L.fieldFill(null), 'rgba(134,239,172,0.10)');
  assert.equal(L.fieldFill(undefined), 'rgba(134,239,172,0.10)');
});

test('pens: 1 px dashed, with shorter dashes than farmlands so the two never look alike', () => {
  assert.equal(L.LAND_STYLE.pen.widthPx, 1);
  assert.deepEqual(L.LAND_STYLE.pen.dash, [1.5, 1.5]);
  assert.ok(L.LAND_STYLE.pen.dash[0] < L.LAND_STYLE.farmland.dash[0]);
});

test('farmland, pen and original boundary dashes stay three distinct patterns', () => {
  const L = require('../../Server/static/lib/landstyle.js');
  const dashes = ['farmland', 'pen', 'original'].map(k => L.svgDash(L.LAND_STYLE[k].dash));
  assert.equal(new Set(dashes).size, 3, dashes.join(' | '));
});
