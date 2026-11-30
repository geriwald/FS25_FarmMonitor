// Run from the repository root: node --test tests/js/livestatus.test.js
// The header pill tells apart a running game, a paused game, a stopped game
// and a lost server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const L = require('../../Server/static/lib/livestatus.js');

test('fresh exports with a reachable server read as a running game', () => {
  assert.equal(L.stateOf({ serverOk: true, ageMs: 0 }), 'live');
  assert.equal(L.stateOf({ serverOk: true, ageMs: L.STALE_AFTER_MS }), 'live');
});

test('old or missing exports read as a stopped game', () => {
  assert.equal(L.stateOf({ serverOk: true, ageMs: L.STALE_AFTER_MS + 1 }), 'stopped');
  assert.equal(L.stateOf({ serverOk: true, ageMs: null }), 'stopped');
});

test('a lost server wins over any export age', () => {
  assert.equal(L.stateOf({ serverOk: false, ageMs: 0 }), 'unreachable');
  assert.equal(L.stateOf({ serverOk: false, ageMs: null }), 'unreachable');
});

test('a paused game reads as paused, whatever the export age', () => {
  assert.equal(L.stateOf({ serverOk: true, ageMs: 5 * 60 * 1000, paused: true }), 'paused');
  assert.equal(L.stateOf({ serverOk: true, ageMs: 0, paused: true }), 'paused');
  assert.equal(L.stateOf({ serverOk: true, ageMs: null, paused: true }), 'paused');
});

test('a lost server wins over a pause', () => {
  assert.equal(L.stateOf({ serverOk: false, ageMs: 0, paused: true }), 'unreachable');
});

test('an unpaused flag changes nothing', () => {
  assert.equal(L.stateOf({ serverOk: true, ageMs: L.STALE_AFTER_MS + 1, paused: false }), 'stopped');
  assert.equal(L.stateOf({ serverOk: true, ageMs: 0, paused: false }), 'live');
});

test('the threshold leaves room for many missed 2 s vehicle exports and three 10 s main ones', () => {
  assert.equal(L.STALE_AFTER_MS, 30000);
});

test('each state has its label and dot', () => {
  assert.deepEqual(L.PILL.live, { textKey: 'header.live', labelClass: 'c-green', dotClass: 'live-dot' });
  assert.deepEqual(L.PILL.stopped, { textKey: 'header.gameStopped', labelClass: 'c-muted', dotClass: 'live-dot stopped' });
  assert.deepEqual(L.PILL.paused, { textKey: 'header.gamePaused', labelClass: 'c-orange', dotClass: 'live-dot paused', tipKey: 'header.gamePausedTip' });
  assert.deepEqual(L.PILL.unreachable, { textKey: 'header.serverUnreachable', labelClass: 'c-red', dotClass: 'live-dot disconnected' });
});

test('every language names the four states and the last-data tooltip', () => {
  for (const f of readdirSync('Server/static/i18n')) {
    const h = JSON.parse(readFileSync(`Server/static/i18n/${f}`, 'utf8')).header;
    for (const k of ['live', 'gameStopped', 'gamePaused', 'gamePausedTip', 'serverUnreachable', 'lastGameData', 'noGameData']) {
      assert.ok(h[k], `${f} header.${k}`);
    }
    assert.match(h.lastGameData, /\{\{time\}\}/, `${f} header.lastGameData has {{time}}`);
    assert.match(h.gamePausedTip, /\{\{time\}\}/, `${f} header.gamePausedTip has {{time}}`);
  }
});

test('the dashboard polls /api/status and renders the pill from the state', () => {
  const html = readFileSync('Server/static/dashboard.html', 'utf8');
  assert.ok(html.includes('<script src="/lib/livestatus.js"></script>'));
  assert.ok(html.includes("fetch('/api/status'"));
  assert.ok(html.includes('LiveStatus.stateOf('));
  assert.match(html, /\.live-dot\.paused\s*\{/, 'paused dot style');
  assert.ok(html.includes('paused: _live.paused'), 'the pill passes the paused flag');
});
