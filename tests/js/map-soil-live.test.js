// Run from the repository root: node --test tests/js/map-soil-live.test.js
// The soil layers follow each soil dump of the mod and the PF layers each
// live PF export: the server announces them on /api/events as "soilDump"
// and "pfLive" (spec: docs/specs/2026-11-30-map-soil-live-cadence-design.md,
// decisions 8 and 9), handled before the map view's 30 s reload throttle.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
const sse = (html.match(/es\.onmessage = e => \{[\s\S]*?\n {2}\};/) || [])[0];

test('a finished soil dump refetches the shown soil layers at once', () => {
  assert.ok(sse, 'SSE handler not found');
  const at = sse.indexOf("e.data === 'soilDump'");
  assert.ok(at >= 0, 'no soilDump message handling');
  assert.ok(at < sse.indexOf("e.data !== 'update'"), 'soilDump is handled before the update filter');
  assert.match(sse, /e\.data === 'soilDump'[\s\S]*?currentView === 'map'[\s\S]*?refreshActiveSoilLayers\(\);[\s\S]*?return;/);
});

test('a finished live PF export runs the PF refresh at once', () => {
  const at = sse.indexOf("e.data === 'pfLive'");
  assert.ok(at >= 0, 'no pfLive message handling');
  assert.ok(at < sse.indexOf("e.data !== 'update'"), 'pfLive is handled before the update filter');
  assert.match(sse, /e\.data === 'pfLive'[\s\S]*?refreshPF\(\);[\s\S]*?return;/);
});
