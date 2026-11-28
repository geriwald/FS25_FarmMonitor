// Run from the repository root: node --test tests/js/airoads.test.js
// Spec: docs/specs/2026-11-28-map-ai-roads-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/airoads.js');

test('part colours follow the Python tool: golden-ratio hue steps in HSV(h, 0.9, 1)', () => {
  // colorsys.hsv_to_rgb(0, 0.9, 1) -> (1, 0.1, 0.1) -> int(*255) -> #ff1919
  assert.equal(A.partColor(1), '#ff1919');
  // Values printed by the Python tool's own formula for parts 2 and 3.
  assert.equal(A.partColor(2), '#195cff');
  assert.equal(A.partColor(3), '#9fff19');
});

test('pathD draws a spline as one SVG path in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  assert.equal(A.pathD([[0, 0], [10, 4], [20, 0]], toMap), 'M0.0,0.0L5.0,2.0L10.0,0.0');
  assert.equal(A.pathD([], toMap), '');
});

test('the legend lists the largest parts and counts the rest', () => {
  const parts = [{ id: 1, splines: 56 }, { id: 2, splines: 40 }, { id: 3, splines: 22 }, { id: 4, splines: 1 }];
  const l = A.legendParts(parts, 2);
  assert.deepEqual(l.shown.map(p => [p.id, p.color]), [[1, A.partColor(1)], [2, A.partColor(2)]]);
  assert.equal(l.more, 2);
  assert.equal(l.splines, 119);
});
