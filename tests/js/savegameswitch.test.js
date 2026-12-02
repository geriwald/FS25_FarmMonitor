// Run from the repository root: node --test tests/js/savegameswitch.test.js
// The dashboard loads per-savegame data once (map image, points of interest,
// AutoDrive network, ...). When the game switches savegame while the page is
// open, the page must notice it and start over.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../Server/static/lib/savegameswitch.js');

test('a different savegame id after a known one is a switch', () => {
  assert.equal(S.hasSwitched('FS25_Flat.2026-12-02', 'FS25_Alpine.2026-11-26'), true);
});

test('the first id seen is not a switch', () => {
  assert.equal(S.hasSwitched(null, 'FS25_Alpine.2026-11-26'), false);
  assert.equal(S.hasSwitched(undefined, 'FS25_Alpine.2026-11-26'), false);
  assert.equal(S.hasSwitched('', 'FS25_Alpine.2026-11-26'), false);
});

test('the same id, or a missing id while the files rewrite, is not a switch', () => {
  assert.equal(S.hasSwitched('A', 'A'), false);
  assert.equal(S.hasSwitched('A', null), false);
  assert.equal(S.hasSwitched('A', undefined), false);
  assert.equal(S.hasSwitched('A', ''), false);
});

test('the id comes from the map meta', () => {
  assert.equal(S.idOf({ mapMeta: { savegameId: 'X' } }), 'X');
  assert.equal(S.idOf({}), null);
  assert.equal(S.idOf(null), null);
});
