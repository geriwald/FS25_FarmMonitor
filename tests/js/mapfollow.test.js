// Run from the repository root: node --test tests/js/mapfollow.test.js
// "Follow the player" on the Map view (Géraud, 2026-11-29): the map keeps the
// local player centred at the current zoom and glides with each update.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../Server/static/lib/mapfollow.js');

test('panFor: the pan that puts a map point at the centre of the view', () => {
  assert.deepEqual(F.panFor({ x: 512, y: 512 }, 1, 800, 600), { panX: -112, panY: -212 });
  assert.deepEqual(F.panFor({ x: 100, y: 200 }, 2, 800, 600), { panX: 200, panY: -100 });
});

test('centreOf is the inverse of panFor', () => {
  const p = F.panFor({ x: 333, y: 444 }, 3.5, 1280, 720);
  const c = F.centreOf(p.panX, p.panY, 3.5, 1280, 720);
  assert.ok(Math.abs(c.x - 333) < 1e-9 && Math.abs(c.y - 444) < 1e-9);
});

test('a zoom keeps the followed point at the centre', () => {
  const pt = { x: 600, y: 300 };
  for (const z of [0.5, 1, 7, 30]) {
    const p = F.panFor(pt, z, 1000, 800);
    assert.deepEqual(F.centreOf(p.panX, p.panY, z, 1000, 800), pt);
  }
});

test('glide: linear from the start point to the target, then stays there', () => {
  const a = { x: 0, y: 100 }, b = { x: 200, y: 300 };
  assert.deepEqual(F.glide(a, b, 0, 2000), a);
  assert.deepEqual(F.glide(a, b, 500, 2000), { x: 50, y: 150 });
  assert.deepEqual(F.glide(a, b, 2000, 2000), b);
  assert.deepEqual(F.glide(a, b, 9000, 2000), b);
  assert.deepEqual(F.glide(a, b, 10, 0), b, 'no duration: at the target');
});

test('localPlayer: the entry flagged local, else the only player', () => {
  const car = { id: 1, type: 'TRACTOR', x: 0, z: 0 };
  const me = { id: 'player_1', type: 'PLAYER', x: 5, z: 6 };
  const other = { id: 'player_2', type: 'PLAYER', x: 7, z: 8 };
  assert.equal(F.localPlayer([car, me]), me, 'singleplayer: the only player');
  assert.equal(F.localPlayer([car, other, { ...me, isLocal: true }]).id, 'player_1');
  assert.equal(F.localPlayer([car, me, other]), null, 'several players, none flagged: nobody to follow');
  assert.equal(F.localPlayer([car]), null);
  assert.equal(F.localPlayer(undefined), null);
});
