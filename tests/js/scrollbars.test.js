// Run from the repository root: node --test tests/js/scrollbars.test.js
// Scroll bars follow the dark theme everywhere: one global rule, none per panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');

test('the dark theme declares color-scheme: dark on its root', () => {
  assert.match(html.match(/\n  :root \{[^}]*\}/)[0], /color-scheme: dark;/);
});

test('one global thin, discreet scroll bar, standard and WebKit', () => {
  assert.match(html, /\n  \* \{ scrollbar-width: thin; scrollbar-color: var\(--scrollbar\) transparent; \}/);
  assert.match(html, /::-webkit-scrollbar \{ width: 8px; height: 8px; \}/);
  assert.match(html, /::-webkit-scrollbar-thumb \{[^}]*background: var\(--scrollbar\);/);
  assert.match(html, /::-webkit-scrollbar-track \{ background: transparent; \}/);
  assert.match(html, /--scrollbar: +rgba\(255,255,255,\.18\);/);
});

test('no panel sets its own scroll bar colour', () => {
  assert.equal((html.match(/scrollbar-color:/g) || []).length, 1);
});
