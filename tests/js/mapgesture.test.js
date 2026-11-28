// Run from the repository root: node --test tests/js/mapgesture.test.js
// Panning the map must never open the object under the pointer: a gesture
// that moved beyond the threshold is a drag, not a click (bug reported by
// Géraud on 2026-11-28).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const G = require('../../Server/static/lib/mapgesture.js');

test('isClick: a gesture that stays within the threshold is a click', () => {
  assert.equal(G.isClick({ x: 100, y: 100 }, { x: 103, y: 103 }, 5), true);
  assert.equal(G.isClick({ x: 100, y: 100 }, { x: 105, y: 100 }, 5), true);
  assert.equal(G.isClick({ x: 100, y: 100 }, { x: 104, y: 104 }, 5), false);
  assert.equal(G.isClick({ x: 100, y: 100 }, { x: 100, y: 160 }, 5), false);
});

test('a tracker remembers that a gesture moved, even if it came back', () => {
  const g = G.tracker(5);
  g.start(10, 10);
  g.move(40, 10);
  g.move(11, 10);
  assert.equal(g.dragged(), true);
  g.start(10, 10);
  g.move(12, 11);
  assert.equal(g.dragged(), false);
  // A second finger (pinch) makes the gesture a drag.
  g.start(10, 10);
  g.multiTouch();
  assert.equal(g.dragged(), true);
});

const src = readFileSync('Server/static/dashboard.html', 'utf8');

test('one capture-phase guard on the map container swallows clicks after a drag', () => {
  const guards = src.match(/container\.addEventListener\('click', e => \{\s*if \(_mapGesture\.dragged\(\)\) \{ e\.stopPropagation\(\); e\.preventDefault\(\); \}\s*\}, true\);/g) || [];
  assert.equal(guards.length, 1);
  const touch = src.match(/container\.addEventListener\('touchend', e => \{\s*if \(_mapGesture\.dragged\(\)\) \{ e\.stopPropagation\(\); e\.preventDefault\(\); \}\s*\}, \{ capture: true, passive: false \}\);/g) || [];
  assert.equal(touch.length, 1);
});

test('the pan handlers feed the gesture tracker', () => {
  assert.match(src, /_mapGesture\.start\(e\.clientX, e\.clientY\)/);
  assert.match(src, /_mapGesture\.move\(e\.clientX, e\.clientY\)/);
  assert.match(src, /_mapGesture\.start\(e\.touches\[0\]\.clientX, e\.touches\[0\]\.clientY\)/);
  assert.match(src, /_mapGesture\.move\(e\.touches\[0\]\.clientX, e\.touches\[0\]\.clientY\)/);
  assert.match(src, /_mapGesture\.multiTouch\(\)/);
});
