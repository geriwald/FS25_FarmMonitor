// Run from the repository root: node --test tests/js/topbar.test.js
// Géraud, 2026-11-29: with a side panel pushing the page, the top bar wrapped
// onto two lines. On a desktop it keeps one line: the title never breaks, and
// the least useful pills step aside as the bar narrows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the pills carry their priority', () => {
  assert.match(html, /<span class="pill top-opt-1"><span data-i18n-text="header.autoRefresh">/);
  assert.match(html, /<span class="pill top-opt-2" id="server-version-pill"/);
  assert.match(html, /<span class="pill top-opt-2" id="mod-version-pill"/);
  assert.match(html, /<span class="pill top-opt-3"><span data-i18n-text="header.farm">/);
  assert.match(html, /<h1 class="top-opt-4">FS25 <span>FarmMonitor<\/span><\/h1>/, 'last, the name beside the logo');
});

test('on a desktop the bar keeps one line and drops pills by priority', () => {
  const desk = html.slice(html.indexOf('/* The top bar on one line'));
  assert.match(desk, /@media \(min-width: 861px\) \{[\s\S]*?\.topbar \{ container: topbar \/ inline-size; \}/);
  assert.match(desk, /\.top-meta \{ flex-wrap: nowrap; min-width: 0; \}/);
  assert.match(desk, /\.brand h1, \.pill \{ white-space: nowrap; \}/);
  for (const [w, n] of [[1100, 1], [900, 2], [760, 3], [640, 4]])
    assert.match(desk, new RegExp(`@container topbar \\(max-width: ${w}px\\) \\{ \\.topbar \\.top-opt-${n} \\{ display: none; \\} \\}`));
});
