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

test('shapes gives one polygon per area, in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  const shapes = B.shapes({ areas: [[0, 0, 10, 0, 10, 4, 0, 4], [20, 20, 22, 20, 22, 22, 20, 22]] }, toMap);
  assert.deepEqual(shapes, ['0.0,0.0 5.0,0.0 5.0,2.0 0.0,2.0', '10.0,10.0 11.0,10.0 11.0,11.0 10.0,11.0']);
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
