// Run from the repository root: node --test tests/js/fieldminimap.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../Server/static/lib/fieldminimap.js');

const square = [[0, 0, 100, 0, 100, 100, 0, 100]]; // one ring, flat [x, z, …]

test('frame fits the field bbox plus the margin into the square, centred', () => {
  const f = M.frame(square, { size: 120, margin: 0.1 });
  // 100 m field + 10 m on each side = 120 m in 120 px: 1 px per metre.
  assert.equal(f.scale, 1);
  const [x0, y0] = M.toPx(0, 0, f);
  const [x1, y1] = M.toPx(100, 100, f);
  assert.deepEqual([x0, y0, x1, y1], [10, 10, 110, 110]);
});

test('frame keeps the aspect ratio and north up', () => {
  const wide = [[0, 0, 200, 0, 200, 50, 0, 50]];
  const f = M.frame(wide, { size: 120, margin: 0 });
  const [ax, ay] = M.toPx(0, 0, f);
  const [bx, by] = M.toPx(200, 50, f);
  assert.equal(bx - ax, 120, 'the long side fills the frame');
  assert.equal(by - ay, 30, 'same scale on both axes');
  assert.equal(ay, 45, 'the short side is centred');
  assert.ok(by > ay, 'z grows downwards, as on the Map view (north up)');
});

test('frame covers every block of a multi-block field', () => {
  const blocks = [[0, 0, 10, 0, 10, 10, 0, 10], [90, 90, 100, 90, 100, 100, 90, 100]];
  const f = M.frame(blocks, { size: 100, margin: 0 });
  assert.deepEqual(M.toPx(0, 0, f), [0, 0]);
  assert.deepEqual(M.toPx(100, 100, f), [100, 100]);
});

test('the farmland does not enlarge the frame: what lies outside is clipped', () => {
  const f = M.frame(square, { size: 120, margin: 0.1 });
  const farmland = [[-500, -500, 600, -500, 600, 600, -500, 600]];
  const paths = M.paths(farmland, f);
  assert.equal(paths.length, 1);
  assert.match(paths[0], /^M-490\.0,-490\.0L610\.0,-490\.0/, 'drawn at the field scale, beyond the frame');
});

test('paths gives one closed sub-path per ring', () => {
  const f = M.frame(square, { size: 120, margin: 0.1 });
  const d = M.paths([[0, 0, 100, 0, 100, 100], [20, 20, 30, 20, 30, 30]], f);
  assert.equal(d.length, 2);
  assert.ok(d.every(s => s.startsWith('M') && s.endsWith('Z')));
});

test('a tiny field still gets a readable frame (minimum margin in metres)', () => {
  const f = M.frame([[0, 0, 2, 0, 2, 2, 0, 2]], { size: 120, margin: 0.1, minMarginM: 20 });
  const [x0] = M.toPx(0, 0, f);
  const [x1] = M.toPx(2, 2, f);
  assert.ok(x1 - x0 < 10, 'a 2 m field is not blown up to fill the frame');
});

test('no rings gives no frame', () => {
  assert.equal(M.frame([], { size: 120 }), null);
  assert.equal(M.frame(undefined, { size: 120 }), null);
});
