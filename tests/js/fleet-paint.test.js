// Run from the repository root: node --test tests/js/fleet-paint.test.js
// The fleet card's side band and the detail panel's split circle are the
// vehicle's paint colours (designColor / baseColor): both say so in a tooltip.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the side band is an element with the "Vehicle colours" tooltip, not a pseudo-element', () => {
  assert.doesNotMatch(html, /\.fleet-cell::before/);
  assert.match(html, /\.fleet-paint \{[^}]*linear-gradient\(to right, var\(--vc1\) 50%, var\(--vc2\) 50%\)/);
  assert.match(html, /<span class="fleet-paint" title="\$\{t\('fleet\.paintColors'\)\}"><\/span>/);
});

test('the detail panel circles carry the same tooltip', () => {
  const swatches = [...html.matchAll(/<svg class="vd-color-swatch"[^`]*?<\/svg>/g)].map(m => m[0]);
  assert.equal(swatches.length, 4);
  for (const s of swatches) assert.match(s, /<title>\$\{t\('fleet\.paintColors'\)\}<\/title>/);
});

test('the tooltip exists in the 14 languages', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const v = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).fleet?.paintColors;
    assert.ok(v && v.length > 3, f);
  }
});
