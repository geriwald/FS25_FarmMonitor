// Run from the repository root: node --test tests/js/soil-bars.test.js
// Lead's reader pass, 2026-11-29: « Mauvaises herbes » and « Fertilisation »
// overflowed the 44 px label column over their bars. The labels size their
// column, whole, in every language; the bars of both groups line up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('one soil grid whose label columns fit the longest label', () => {
  assert.match(html, /\.soil-bars \{[^}]*grid-template-columns: max-content minmax\(24px, 1fr\) auto max-content minmax\(24px, 1fr\) auto;/);
  assert.match(html, /\.soil-bar-row \{ display: contents; \}/);
  assert.doesNotMatch(html, /grid-template-columns: 44px 1fr 28px/);
  assert.match(html, /<div class="soil-bars">\$\{chipsMain\}<div class="soil-bars-gap"><\/div>\$\{chipsExtra\}<\/div>/);
  assert.match(html, /\.soil-bars-gap \{ grid-column: 1 \/ -1;/);
});
