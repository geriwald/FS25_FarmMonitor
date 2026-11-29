// Run from the repository root: node --test tests/js/map-panel-titles.test.js
// The map's Layers panel and Legend card fold from anywhere on their title
// bar, and their text is never selected (Géraud, 2026-11-29).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('the whole legend title bar is the fold button', () => {
  const legend = fn('refreshMapLegend');
  assert.match(legend, /<button type="button" class="mp-head" onclick="toggleMapLegend\(\)" aria-expanded="\$\{!collapsed\}" title="\$\{t\('map\.legendCollapse'\)\}">/);
  assert.match(legend, /<span class="mlc-fold" aria-hidden="true">/);
  assert.doesNotMatch(legend, /<button class="mlc-fold"/, 'no second, smaller button');
});

test('the Layers panel folds from its whole title bar, and remembers it', () => {
  const panel = fn('buildMapLayersPanel');
  assert.match(panel, /<button type="button" class="mp-head" onclick="toggleMapLayers\(\)" aria-expanded="\$\{!collapsed\}" title="\$\{t\('map\.layersCollapse'\)\}">/);
  assert.match(panel, /panel\.classList\.toggle\('collapsed', collapsed\)/);
  assert.match(fn('toggleMapLayers'), /_mapUi\.layersCollapsed = !_mapUi\.layersCollapsed;\s*_saveMapUi\(\);\s*buildMapLayersPanel\(\);/);
  assert.match(html, /\.map-legend\.collapsed \.mp-body, \.map-legend-card\.collapsed \.mp-body \{ display: none; \}/);
  for (const f of require('node:fs').readdirSync('Server/static/i18n').filter(f => f.endsWith('.json')))
    assert.ok(JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).map.layersCollapse, f);
});

test('both title bars are buttons with a pointer from end to end', () => {
  assert.match(html, /\.mp-head \{[^}]*width: 100%;[^}]*cursor: pointer;[^}]*background: none;[^}]*border: none;/);
});

// Géraud, 2026-11-29: a double click on a title bar selected its text.
test('the Layers panel and the Legend card never select their text', () => {
  assert.match(html, /\.map-legend, \.map-legend-card \{ -webkit-user-select: none; user-select: none; \}/);
});
