// Run from the repository root: node --test tests/js/roofshapes.test.js
// Fitting simple shapes on the roof grids of the in-game roof scan
// (spec: docs/specs/2026-11-28-map-building-roofs-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const RS = require('../../Server/static/lib/roofshapes.js');

// A scan file for a set of roof points: grid at `step` over [x0, x1] × [z0, z1],
// a cell is roof when inside(x, z); edges: boundary points found by bisection.
function scan(inside, { x0 = -30, z0 = -30, x1 = 30, z1 = 30, step = 2, rot = 0 } = {}) {
  const nx = Math.floor((x1 - x0) / step) + 1, nz = Math.floor((z1 - z0) / step) + 1;
  const rows = [];
  for (let iz = 0; iz < nz; iz++) {
    let r = '';
    for (let ix = 0; ix < nx; ix++) r += inside(x0 + ix * step, z0 + iz * step) ? '1' : '0';
    rows.push(r);
  }
  const edges = [];
  const bisect = (ax, az, bx, bz) => {
    const sa = inside(ax, az);
    for (let i = 0; i < 2; i++) {
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (inside(mx, mz) === sa) { ax = mx; az = mz; } else { bx = mx; bz = mz; }
    }
    edges.push((ax + bx) / 2, (az + bz) / 2);
  };
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const x = x0 + ix * step, z = z0 + iz * step, a = rows[iz][ix];
    if (ix + 1 < nx && rows[iz][ix + 1] !== a) bisect(x, z, x + step, z);
    if (iz + 1 < nz && rows[iz + 1][ix] !== a) bisect(x, z, x, z + step);
  }
  return { x0, z0, nx, nz, step, rot, rows, edges };
}
const rotPt = (x, z, a) => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];
const inRect = (cx, cz, w, d, a) => (x, z) => {
  const [lx, lz] = rotPt(x - cx, z - cz, -a);
  return Math.abs(lx) <= w / 2 && Math.abs(lz) <= d / 2;
};
const corners = r => { const c = []; for (let i = 0; i < 8; i += 2) c.push([r[i], r[i + 1]]); return c; };

test('a rotated rectangle comes out as one rect within 0.75 m', () => {
  const a = 0.35;
  const shapes = RS.fit(scan(inRect(1, -2, 40, 20, a), { rot: a }));
  assert.equal(shapes.length, 1);
  assert.ok(shapes[0].rect, JSON.stringify(shapes[0]));
  const want = [[-20, -10], [20, -10], [20, 10], [-20, 10]].map(([x, z]) => { const [rx, rz] = rotPt(x, z, a); return [rx + 1, rz - 2]; });
  for (const [x, z] of corners(shapes[0].rect)) {
    const d = Math.min(...want.map(([wx, wz]) => Math.hypot(wx - x, wz - z)));
    assert.ok(d <= 0.75, `corner off by ${d.toFixed(2)} m`);
  }
});

test('an L-shaped roof comes out as two rects', () => {
  const L = (x, z) => inRect(0, 0, 40, 12, 0)(x, z) || inRect(-14, 12, 12, 24, 0)(x, z);
  const shapes = RS.fit(scan(L));
  assert.equal(shapes.filter(s => s.rect).length, 2, JSON.stringify(shapes));
});

test('a round tank comes out as one circle with r within 0.3 m', () => {
  const shapes = RS.fit(scan((x, z) => Math.hypot(x - 3, z + 1) <= 6, { x0: -12, z0: -12, x1: 12, z1: 12 }));
  assert.equal(shapes.length, 1);
  assert.ok(shapes[0].circle, JSON.stringify(shapes[0]));
  const [cx, cz, r] = shapes[0].circle;
  assert.ok(Math.abs(r - 6) <= 0.3 && Math.hypot(cx - 3, cz + 1) <= 0.3, JSON.stringify(shapes[0]));
});

test('two separate roofs give two shapes', () => {
  const two = (x, z) => inRect(-15, 0, 10, 10, 0)(x, z) || inRect(15, 0, 10, 10, 0)(x, z);
  assert.equal(RS.fit(scan(two)).length, 2);
});

test('a plus sign takes three rects; a star no fit covers becomes a ring', () => {
  const plus = (x, z) => inRect(0, 0, 30, 6, 0)(x, z) || inRect(0, 0, 6, 30, 0)(x, z);
  const shapes = RS.fit(scan(plus));
  assert.equal(shapes.filter(s => s.rect).length, 3, JSON.stringify(shapes));
  const star = (x, z) => { const a = Math.atan2(z, x), r = Math.hypot(x, z); return r <= 9 + 5 * Math.cos(5 * a); };
  const s2 = RS.fit(scan(star, { x0: -16, z0: -16, x1: 16, z1: 16 }));
  assert.equal(s2.length, 1);
  assert.ok(s2[0].ring, JSON.stringify(s2[0]).slice(0, 200));
});

test('no roof cell, no shape; tiny specks are ignored', () => {
  assert.deepEqual(RS.fit(scan(() => false)), []);
  assert.deepEqual(RS.fit(scan((x, z) => x >= 0 && x <= 2 && z === 0)), [], 'fewer than 4 cells (16 m² at 2 m) is noise');
});

test('every shape reports its agreement score with the scan', () => {
  for (const s of RS.fit(scan(inRect(0, 0, 30, 14, 0)))) assert.ok(s.score >= RS.MIN_SCORE, String(s.score));
});
