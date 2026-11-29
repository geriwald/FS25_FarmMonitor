// Run from the repository root: node --test tests/js/roofshapes.test.js
// Fitting simple shapes on the roof grids of the in-game roof scan
// (spec: docs/specs/2026-11-28-map-building-roofs-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const RS = require('../../Server/static/lib/roofshapes.js');

// A scan file for a set of roof points: grid at `step` over [x0, x1] × [z0, z1],
// a cell is roof when inside(x, z); edges: boundary points found by bisection.
// height(x, z), when given: the roof height of each roof cell (`heights`,
// row by row, as RoofProbe.lua writes it).
function scan(inside, { x0 = -30, z0 = -30, x1 = 30, z1 = 30, step = 2, rot = 0, height = null } = {}) {
  const nx = Math.floor((x1 - x0) / step) + 1, nz = Math.floor((z1 - z0) / step) + 1;
  const rows = [];
  for (let iz = 0; iz < nz; iz++) {
    let r = '';
    for (let ix = 0; ix < nx; ix++) r += inside(x0 + ix * step, z0 + iz * step) ? '1' : '0';
    rows.push(r);
  }
  const edges = [];
  // As RoofProbe.lua: a point is on a's side when it is roof as a is and,
  // with heights, its height is nearer a's than b's.
  const jump = Math.max(1.5, step);
  const bisect = (ax, az, bx, bz) => {
    const sa = inside(ax, az), ha = height && sa ? height(ax, az) : 0, hb = height && inside(bx, bz) ? height(bx, bz) : 0;
    const sideA = (x, z) => inside(x, z) === sa && (!height || !sa || Math.abs(height(x, z) - ha) <= Math.abs(height(x, z) - hb));
    for (let i = 0; i < 2; i++) {
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (sideA(mx, mz)) { ax = mx; az = mz; } else { bx = mx; bz = mz; }
    }
    edges.push((ax + bx) / 2, (az + bz) / 2);
  };
  const differ = (xa, za, xb, zb) => {
    const a = inside(xa, za), b = inside(xb, zb);
    return a !== b || (height && a && Math.abs(height(xa, za) - height(xb, zb)) > jump);
  };
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const x = x0 + ix * step, z = z0 + iz * step;
    if (ix + 1 < nx && differ(x, z, x + step, z)) bisect(x, z, x + step, z);
    if (iz + 1 < nz && differ(x, z, x, z + step)) bisect(x, z, x, z + step);
  }
  const out = { x0, z0, nx, nz, step, rot, rows, edges };
  if (height) {
    out.heights = [];
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      if (rows[iz][ix] === '1') out.heights.push(Math.round(height(x0 + ix * step, z0 + iz * step) * 10) / 10);
    }
  }
  return out;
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

// Neighbours (screenshots of 2026-11-29): the probe keeps, in each
// building's grid, only the hits of that building's own nodes. A scene maps
// a point to the building whose roof it is under; a building's scan is the
// part of the scene it owns.
const owned = (scene, id) => (x, z) => scene(x, z) === id;

test('three touching silos, three buildings: each grid gives its own circle', () => {
  const tanks = [{ id: 'a', cx: -6.2, cz: 0.4 }, { id: 'b', cx: 0, cz: 0 }, { id: 'c', cx: 6.1, cz: -0.3 }];
  const scene = (x, z) => (tanks.find(t => Math.hypot(x - t.cx, z - t.cz) <= 3.1) || {}).id;
  for (const t of tanks) {
    const shapes = RS.fit(scan(owned(scene, t.id), { x0: -14, z0: -9, x1: 14, z1: 9 }));
    assert.equal(shapes.length, 1, `${t.id}: ${JSON.stringify(shapes)}`);
    assert.ok(shapes[0].circle, `${t.id}: ${JSON.stringify(shapes[0])}`);
    const [cx, cz, r] = shapes[0].circle;
    assert.ok(Math.hypot(cx - t.cx, cz - t.cz) <= 0.4 && Math.abs(r - 3.1) <= 0.4, `${t.id}: ${shapes[0].circle}`);
  }
});

test('touching silos of one building come out as one circle each', () => {
  for (const centres of [[[-3, 0], [3.1, 0.4]], [[-7, -2], [0, 0], [7, 2]]]) {
    const r = centres.length === 2 ? 3 : 3.4;
    const shapes = RS.fit(scan((x, z) => centres.some(([cx, cz]) => Math.hypot(x - cx, z - cz) <= r), { x0: -15, z0: -11, x1: 15, z1: 11 }));
    assert.equal(shapes.length, centres.length, JSON.stringify(shapes));
    for (const [cx, cz] of centres) {
      assert.ok(shapes.some(s => s.circle && Math.hypot(s.circle[0] - cx, s.circle[1] - cz) <= 0.5 && Math.abs(s.circle[2] - r) <= 0.4),
        `no circle at ${cx},${cz}: ${JSON.stringify(shapes)}`);
    }
  }
});

test('a barn with a hut against its wall: the barn is one rect without the hut', () => {
  const barn = inRect(0, 0, 40, 20, 0), hut = inRect(23, 2, 6, 6, 0);   // hut from x = 20 to 26
  const scene = (x, z) => (barn(x, z) ? 'barn' : hut(x, z) ? 'hut' : undefined);
  const shapes = RS.fit(scan(owned(scene, 'barn')));
  assert.equal(shapes.length, 1, JSON.stringify(shapes));
  assert.ok(shapes[0].rect, JSON.stringify(shapes[0]));
  const xs = corners(shapes[0].rect).map(([x]) => x);
  assert.ok(Math.max(...xs) <= 20.75 && Math.min(...xs) >= -20.75, `the barn stops at its wall: ${shapes[0].rect}`);
  const hutShapes = RS.fit(scan(owned(scene, 'hut')));
  assert.equal(hutShapes.length, 1, JSON.stringify(hutShapes));
});

test('a square is not mistaken for a round tank', () => {
  for (const a of [0, 0.3, 0.785]) {
    const shapes = RS.fit(scan(inRect(0.7, 0.3, 12, 12, a), { rot: a }));
    assert.ok(shapes.length >= 1 && shapes.every(s => s.rect), `${a}: ${JSON.stringify(shapes)}`);
  }
});

// Verification 2026-11-29, « Hay Silage Production »: a black box with small
// round tanks (~3 m) beside it was drawn as three rectangles. With a finer
// grid and each cell's roof height, the tanks (taller than the box) are
// parts of their own, fitted as circles.
const kit = (() => {
  const box = inRect(-1, 0, 7, 7, 0);
  const tanks = [[4.4, -1.8], [4.4, 1.8], [8.0, -1.8]];
  const tank = (x, z) => tanks.some(([cx, cz]) => Math.hypot(x - cx, z - cz) <= 1.6);
  return { tanks, inside: (x, z) => box(x, z) || tank(x, z), height: (x, z) => (tank(x, z) ? 7.5 : 3.5) };
})();

test('a box with three small tanks of another height: one rect and three circles', () => {
  for (const step of [1, 0.5]) {
    const shapes = RS.fit(scan(kit.inside, { x0: -8, z0: -6, x1: 12, z1: 6, step, height: kit.height }));
    assert.equal(shapes.filter(s => s.rect).length, 1, `${step} m: ${JSON.stringify(shapes)}`);
    const circles = shapes.filter(s => s.circle);
    assert.equal(circles.length, 3, `${step} m: ${JSON.stringify(shapes)}`);
    for (const [cx, cz] of kit.tanks) {
      assert.ok(circles.some(s => Math.hypot(s.circle[0] - cx, s.circle[1] - cz) <= 0.5 && Math.abs(s.circle[2] - 1.6) <= 0.5),
        `${step} m: no tank at ${cx},${cz}: ${JSON.stringify(circles)}`);
    }
  }
});

test('a pitched roof is one part, not split at every height step', () => {
  // A gable at 45°: the height changes by a full step from cell to cell.
  const barn = inRect(0, 0, 20, 12, 0);
  for (const step of [2, 1]) {
    const shapes = RS.fit(scan(barn, { step, height: (x, z) => 10 - Math.abs(z) }));
    assert.equal(shapes.length, 1, `${step} m: ${JSON.stringify(shapes)}`);
    assert.ok(shapes[0].rect);
  }
});

test('a small round silo on a fine grid is a circle', () => {
  const shapes = RS.fit(scan((x, z) => Math.hypot(x - 0.3, z + 0.2) <= 1.8, { x0: -5, z0: -5, x1: 5, z1: 5, step: 0.5 }));
  assert.equal(shapes.length, 1, JSON.stringify(shapes));
  assert.ok(shapes[0].circle, JSON.stringify(shapes[0]));
  assert.ok(Math.abs(shapes[0].circle[2] - 1.8) <= 0.3, JSON.stringify(shapes[0]));
});

test('a small square box on a fine grid is not mistaken for a round tank', () => {
  for (const step of [1, 0.5]) for (const side of [3, 4, 6]) for (const a of [0, 0.4]) {
    const shapes = RS.fit(scan(inRect(0.3, -0.2, side, side, a), { x0: -6, z0: -6, x1: 6, z1: 6, step, rot: a }));
    assert.ok(shapes.length === 1 && shapes[0].rect, `${step} m, ${side} m, ${a}: ${JSON.stringify(shapes)}`);
  }
});

test('on a fine grid a speck under 3 m² of cells is still noise, a 3 m tank is not', () => {
  const speck = (x, z) => Math.abs(x) <= 0.5 && Math.abs(z) <= 0.5;    // 9 cells (2.25 m²) at 0.5 m
  assert.deepEqual(RS.fit(scan(speck, { x0: -4, z0: -4, x1: 4, z1: 4, step: 0.5 })), []);
  assert.equal(RS.fit(scan((x, z) => Math.hypot(x, z) <= 1.5, { x0: -4, z0: -4, x1: 4, z1: 4, step: 0.5 })).length, 1);
});

// In-game check 2026-11-29, « Hay Silage Production » on a 1 m grid: four
// round tanks (r ≈ 2 m, the first one lower) in an L, each touching the
// next, beside the box. They were one part drawn as a ring (score 0.53): no
// fit with up to three circles holds four tanks, and their refined boundary
// points scatter by about a third of a metre around each circle (mean
// residual 0.17 to 0.37 m), over the 0.2 m a circle was allowed.
const silage = (() => {
  const tanks = [[0, 0, 6.8], [3.9, 0, 7.7], [7.7, 0.2, 7.7], [7.6, -3.9, 7.7]], r = 1.95;
  const box = inRect(2.4, -4.35, 6, 4.5, 0);
  const tankAt = (x, z) => tanks.find(([cx, cz]) => Math.hypot(x - cx, z - cz) <= r);
  return {
    tanks, r,
    inside: (x, z) => box(x, z) || !!tankAt(x, z),
    height: (x, z) => (tankAt(x, z) || [0, 0, 3.8])[2],
  };
})();
// Deterministic scatter of the boundary points along the grid axes, as
// measured on the real scan (up to ±0.45 m).
function scatter(s, amp, seed = 7) {
  let v = seed;
  const rnd = () => { v = (v * 16807) % 2147483647; return v / 2147483647 * 2 - 1; };
  return { ...s, edges: s.edges.map(e => Math.round((e + rnd() * amp) * 100) / 100) };
}

test('four touching tanks beside a box, on a 1 m grid with scattered edges: one rect and four circles', () => {
  for (const amp of [0, 0.45]) {
    const s = scatter(scan(silage.inside, { x0: -10.31, z0: -11.17, x1: 12, z1: 6, step: 1, height: silage.height }), amp);
    const shapes = RS.fit(s);
    assert.equal(shapes.filter(sh => sh.ring).length, 0, `${amp}: ${JSON.stringify(shapes)}`);
    assert.equal(shapes.filter(sh => sh.rect).length, 1, `${amp}: ${JSON.stringify(shapes)}`);
    const circles = shapes.filter(sh => sh.circle);
    assert.equal(circles.length, 4, `${amp}: ${JSON.stringify(shapes)}`);
    for (const [cx, cz] of silage.tanks) {
      assert.ok(circles.some(c => Math.hypot(c.circle[0] - cx, c.circle[1] - cz) <= 0.6 && Math.abs(c.circle[2] - silage.r) <= 0.5),
        `${amp}: no tank at ${cx},${cz}: ${JSON.stringify(circles)}`);
    }
  }
});

test('a narrow strip on a coarse grid with scattered edges is not cut into small circles', () => {
  // Chocolatier Liechti: a 14 × 4 m roof on a 2 m grid; circles one cell in
  // radius cannot be told from boxes, so their points get no extra slack.
  for (const ox of [0, 0.4, 0.9]) {
    const s = scatter(scan(inRect(ox, 0.3, 14, 4, 0), { x0: -12, z0: -8, x1: 12, z1: 8, step: 2 }), 0.5, 7);
    const shapes = RS.fit(s);
    assert.ok(shapes.length >= 1 && !shapes.some(sh => sh.circle), `${ox}: ${JSON.stringify(shapes)}`);
  }
});

// In-game check 2026-11-29, « Silo de ferme alpine. »: two round silos
// (r ≈ 3.1 m, centres 6.2 m apart on a diagonal) on a 1 m grid, and a single
// round silo (r ≈ 2.5 m, conical cap) on a 0.5 m grid. Both scans hold
// circles that explain every sample (score 1), yet the stair-stepped union
// of up to three rects also passed (0.93, 0.98) and won, the circles not
// being 0.35 × closer to the scattered boundary points: the map drew a
// cross of boxes instead of round silos.
const twinSilos = (() => {
  const silos = [[1.66, -2.63, 3.1], [-1.59, 2.65, 3.22]];
  return { silos, inside: (x, z) => silos.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) <= r) };
})();

test('two touching round silos with scattered edges are two circles, not a cross of rects', () => {
  for (const amp of [0, 0.2, 0.3, 0.45]) for (let seed = 1; seed <= 20; seed++) {
    const s = scatter(scan(twinSilos.inside, { x0: -12.32, z0: -16.77, x1: 12, z1: 12, step: 1, rot: -1.169, height: () => 7.3 }), amp, seed);
    const shapes = RS.fit(s);
    assert.equal(shapes.length, 2, `${amp}/${seed}: ${JSON.stringify(shapes)}`);
    for (const [cx, cz, r] of twinSilos.silos) {
      assert.ok(shapes.some(sh => sh.circle && Math.hypot(sh.circle[0] - cx, sh.circle[1] - cz) <= 0.6 && Math.abs(sh.circle[2] - r) <= 0.4),
        `${amp}/${seed}: no silo at ${cx},${cz}: ${JSON.stringify(shapes)}`);
    }
  }
});

test('a small round silo with a conical cap and scattered edges is one circle on a fine grid', () => {
  for (const amp of [0, 0.1, 0.15, 0.22]) for (let seed = 1; seed <= 20; seed++) {
    const s = scatter(scan((x, z) => Math.hypot(x - 0.13, z + 0.07) <= 2.53,
      { x0: -7, z0: -7, x1: 7, z1: 7, step: 0.5, rot: 0.496, height: (x, z) => 9.2 - 0.5 * Math.hypot(x, z) }), amp, seed);
    const shapes = RS.fit(s);
    assert.equal(shapes.length, 1, `${amp}/${seed}: ${JSON.stringify(shapes)}`);
    assert.ok(shapes[0].circle && Math.abs(shapes[0].circle[2] - 2.53) <= 0.3, `${amp}/${seed}: ${JSON.stringify(shapes)}`);
  }
});

test('boxes with scattered edges stay rects when circles would also pass', () => {
  for (const amp of [0, 0.2, 0.45]) for (let seed = 1; seed <= 10; seed++) for (const [step, side] of [[1, 6], [1, 9], [0.5, 4], [2, 12]]) for (const a of [0, 0.4]) {
    const s = scatter(scan(inRect(0.3, -0.2, side, side, a), { x0: -side, z0: -side, x1: side, z1: side, step, rot: a }), amp * step, seed);
    const shapes = RS.fit(s);
    assert.ok(shapes.length >= 1 && !shapes.some(sh => sh.circle), `${amp}/${seed} ${step} m ${side} m ${a}: ${JSON.stringify(shapes)}`);
  }
});
