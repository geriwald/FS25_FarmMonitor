// Run from the repository root: node --test tests/js/map-overlays.test.js
// Lead's reader pass, 2026-11-29: pins showed through the zoom buttons. The
// map's layers stack in their own context under the controls and the panels,
// and the buttons are opaque, as the Legend and the Layers panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('every map layer stacks under the controls and the panels', () => {
  assert.match(html, /\.map-inner \{[^}]*z-index: 0;/);
  assert.match(html, /\.map-controls \{[^}]*z-index: 10;/);
  assert.match(html, /\.map-legend \{[^}]*z-index: 10;/);
  assert.match(html, /\.map-legend-card \{[^}]*z-index: 10;/);
});

test('the zoom buttons are opaque', () => {
  assert.match(html, /\.map-btn \{[^}]*background: #1e281e;/);
  assert.match(html, /\.map-btn:hover \{ background: #324632; \}/);
});
