// Run from the repository root: node --test tests/js/vehicle-hitch-pins.test.js
// Bug (Géraud, 2026-11-29, icons only): a tool hitched to a tractor after the
// page had drawn it showed twice, once behind the tractor (hitch) and once on
// its own. Its pin kept the rootId it was built with (itself), so the marker
// logic took it for a standalone vehicle. The pins follow the hitching.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const V = require('../../Server/static/lib/vehicleicons.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('a stale rootId shows a hitched tool twice (the marker logic trusts the pins)', () => {
  // Icons only: the tool rides behind its root; its own badge is hidden.
  const fresh = V.markerVisibility([{ id: 't', rootId: 't', fpShown: false }, { id: 'm', rootId: 't', fpShown: false }], true);
  assert.equal(fresh.own.m, false);
  assert.equal(fresh.hitchTool.m, true);
  // The same tool whose pin still says it is its own root: its badge comes back.
  const stale = V.markerVisibility([{ id: 't', rootId: 't', fpShown: false }, { id: 'm', rootId: 'm', fpShown: false }], true);
  assert.equal(stale.own.m, true);
});

test('every update writes the current rootId on both pins of a vehicle', () => {
  const upd = fn('updateVehicles');
  const i = upd.indexOf('// A tool hitched or unhitched since its pin was built');
  assert.ok(i > upd.indexOf('} else {'), 'after the build / move branches, so on every update');
  const after = upd.slice(i);
  assert.match(after, /const rid = String\(v\.rootId \?\? v\.id\);/);
  assert.match(after, /el\.dataset\.rootId = rid;/);
  assert.match(after, /const bpin = document\.getElementById\('vb-' \+ v\.id\);\s*if \(bpin\) bpin\.dataset\.rootId = rid;/);
});
