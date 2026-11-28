// Run from the repository root: node --test tests/js/sidebar-stacking.test.js
// The nav tooltips are drawn inside the sidebar's stacking context, so the
// sidebar must sit above every overlay of the map view, or the tooltips slide
// under the map legend.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const css = readFileSync('Server/static/dashboard.html', 'utf8');

function zIndexOf(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = css.match(new RegExp(`^\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm'));
  assert.ok(block, `rule ${selector} not found`);
  const z = block[1].match(/z-index:\s*(\d+)/);
  assert.ok(z, `rule ${selector} has no z-index`);
  return Number(z[1]);
}

test('sidebar stacks above the map overlays', () => {
  const sidebar = zIndexOf('.sidebar');
  for (const overlay of ['.map-legend', '.map-controls', '.mdp']) {
    assert.ok(sidebar > zIndexOf(overlay), `.sidebar (${sidebar}) must be above ${overlay} (${zIndexOf(overlay)})`);
  }
});
