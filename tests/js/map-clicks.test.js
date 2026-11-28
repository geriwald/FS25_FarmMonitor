// Run from the repository root: node --test tests/js/map-clicks.test.js
// The map SVG ignores pointer events except on elements that opt in. A field
// outline that opens a detail must opt in, or the click falls through to the
// map (bug of field 55, a field the player made, on 2026-11-28).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const src = readFileSync('Server/static/dashboard.html', 'utf8');

function fn(name) {
  const m = src.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(m, `${name} not found`);
  return m[1];
}

test('a clickable field outline receives pointer events', () => {
  const body = fn('_wireFieldClick');
  assert.match(body, /PFMap\.resolveFieldClick\(/);
  assert.match(body, /style\.pointerEvents\s*=\s*'all'/);
  assert.match(body, /openMapDetail\(/);
});

test('worked-ground and farmland outlines go through _wireFieldClick', () => {
  assert.match(fn('renderGroundFields'), /_wireFieldClick\(path, id\)/);
  assert.match(fn('renderFarmlandOutlines'), /_wireFieldClick\(path, id\)/);
});

test('the detail panel opens a field the player made', () => {
  assert.match(fn('openMapDetail'), /type === 'playerField'/);
});
