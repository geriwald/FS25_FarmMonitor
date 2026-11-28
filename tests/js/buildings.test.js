// Run from the repository root: node --test tests/js/buildings.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../../Server/static/lib/buildings.js');

test('ownerOf tells the player, the map and other farms apart', () => {
  assert.equal(B.ownerOf({ farmId: 1 }, 1), 'own');
  assert.equal(B.ownerOf({ farmId: 0 }, 1), 'map');
  assert.equal(B.ownerOf({}, 1), 'map');
  assert.equal(B.ownerOf({ farmId: 3 }, 1), 'other');
});

test('each owner has its colour', () => {
  assert.equal(B.OWNER_COLORS.own, '#4ade80');
  assert.equal(B.OWNER_COLORS.other, '#f59e0b');
  assert.equal(B.OWNER_COLORS.map, '#94a3b8');
});

test('shapes draws one convex hull per building, in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  const shapes = B.shapes({ areas: [[0, 0, 10, 0, 10, 4, 0, 4], [20, 20, 22, 20, 22, 22, 20, 22]] }, toMap);
  assert.equal(shapes.length, 1);
  assert.equal(shapes[0], '0.0,0.0 5.0,0.0 11.0,10.0 11.0,11.0 10.0,11.0 0.0,2.0');
});

test('convexHull turns an L of two quads into its outline', () => {
  // A 10x2 bar and a 2x8 bar sharing the corner (0,0).
  const hull = B.convexHull([[0, 0], [10, 0], [10, 2], [0, 2], [0, 0], [2, 0], [2, 8], [0, 8]]);
  assert.deepEqual(hull, [[0, 0], [10, 0], [10, 2], [2, 8], [0, 8]]);
});

test('convexHull turns a round silo made of radial quads into one octagon', () => {
  // Eight thin quads from the centre to the rim: drawn one by one they make a star.
  const rim = k => [Math.round(10 * Math.cos(k * Math.PI / 4) * 1000) / 1000, Math.round(10 * Math.sin(k * Math.PI / 4) * 1000) / 1000];
  const pts = [];
  for (let k = 0; k < 8; k++) pts.push([0, 0], rim(k), rim(k + 1), [0, 0]);
  const hull = B.convexHull(pts);
  assert.equal(hull.length, 8);
  assert.ok(!hull.some(([x, z]) => x === 0 && z === 0), 'the centre is not on the outline');
});

test('convexHull of identical quads is that quad, and degenerate input is safe', () => {
  const q = [[0, 0], [4, 0], [4, 3], [0, 3]];
  assert.deepEqual(B.convexHull([...q, ...q, ...q]), q);
  assert.deepEqual(B.convexHull([[1, 1]]), [[1, 1]]);
  assert.deepEqual(B.convexHull([]), []);
});

test('a building without areas gets a fallback square around its position', () => {
  const toMap = (x, z) => ({ x, y: z });
  assert.deepEqual(B.shapes({ areas: [], x: 100, z: 50 }, toMap, 4),
    ['96.0,46.0 104.0,46.0 104.0,54.0 96.0,54.0']);
  assert.deepEqual(B.shapes({ areas: [] }, toMap), []);
});

test('tooltip names the building and its owner, and flags a missing footprint', () => {
  const t = k => ({ 'map.buildingOwner.own': 'Yours', 'map.buildingNoFootprint': 'no footprint' })[k];
  assert.equal(B.tooltip({ name: 'Cow barn', areas: [[0, 0, 1, 0, 1, 1, 0, 1]] }, 'own', t), 'Cow barn · Yours');
  assert.equal(B.tooltip({ name: 'Scale', areas: [] }, 'own', t), 'Scale · Yours · no footprint');
});

test('signature changes only when the drawn content changes', () => {
  const a = { playerFarmId: 1, buildings: [{ uniqueId: 'x', farmId: 1, areas: [[0, 0, 1, 0, 1, 1, 0, 1]] }] };
  const same = JSON.parse(JSON.stringify(a));
  const sold = { playerFarmId: 1, buildings: [] };
  assert.equal(B.signature(a), B.signature(same));
  assert.notEqual(B.signature(a), B.signature(sold));
  assert.equal(B.signature(null), '');
});

test('building outlines stay thin at every map zoom', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const m = html.match(/#layer-buildings polygon \{([^}]*)\}/);
  assert.ok(m, '#layer-buildings polygon rule not found');
  assert.match(m[1], /stroke-width:\s*calc\(\s*0\.8px\s*\/\s*var\(--map-zoom, 1\)\s*\)/);
});

test('fencePath draws segments as one SVG path in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  assert.equal(B.fencePath([[0, 0, 10, 0], [10, 0, 10, 4]], toMap), 'M0.0,0.0L5.0,0.0M5.0,0.0L5.0,2.0');
  assert.equal(B.fencePath([], toMap), '');
  assert.equal(B.fencePath(undefined, toMap), '');
});

test('signature also changes with pens and decorative fences', () => {
  const base = { playerFarmId: 1, buildings: [{ uniqueId: 'a', farmId: 1, areas: [] }], fences: [] };
  const withPen = { ...base, buildings: [{ ...base.buildings[0], fence: [[0, 0, 1, 1]] }] };
  const withDeco = { ...base, fences: [{ uniqueId: 'f', segments: [[0, 0, 1, 1]] }] };
  assert.notEqual(B.signature(base), B.signature(withPen));
  assert.notEqual(B.signature(base), B.signature(withDeco));
});
