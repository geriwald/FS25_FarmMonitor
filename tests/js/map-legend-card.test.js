// Run from the repository root: node --test tests/js/map-legend-card.test.js
// Spec: docs/specs/2026-11-28-map-legend-card-design.md. The panel only
// chooses; a card on the right reads the legends of the visible layers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('the panel carries no legend, no fold and no Legend button', () => {
  const row = fn('_mapLayerRowHtml'), panel = fn('buildMapLayersPanel');
  assert.doesNotMatch(row, /legend|layer-fold/);
  assert.doesNotMatch(panel, /openLegendSheet|buildLegendSheet/);
});

test('the legend sheet and the per-row fold are gone', () => {
  for (const name of ['openLegendSheet', 'setLegendSheetAll', 'buildLegendSheet', 'toggleMapLayerLegend', '_mapLayerLegendOpen'])
    assert.doesNotMatch(html, new RegExp(`\\b${name}\\b`), name);
  assert.doesNotMatch(html, /id="map-legend-sheet"/);
});

test('the card reads the registry, visible and available layers only', () => {
  assert.match(html, /<div class="map-legend-card" id="map-legend-card"><\/div>/);
  const card = fn('refreshMapLegend');
  assert.match(card, /mapLayers\.legendSheet\(_mapLayerStateNow\(\)\)/);
  assert.doesNotMatch(card, /all:/, 'visible layers only');
  assert.match(card, /available/);
  assert.match(card, /map\.legendNothing/);
});

test('the card follows every switch, the colour-blind toggle and the PF bands', () => {
  assert.match(fn('buildMapLayersPanel'), /refreshMapLegend\(\)/);
  assert.match(fn('applyColorBlind'), /refreshMapLegend\(\)/);
  assert.match(fn('renderPFLayer'), /refreshMapLegend\(\)/);
});

test('the card folds, and its fold survives a reload', () => {
  const toggle = fn('toggleMapLegend');
  assert.match(toggle, /_mapUi\.legendCollapsed = /);
  assert.match(toggle, /_saveMapUi\(\)/);
  assert.match(fn('refreshMapLegend'), /_mapUi\.legendCollapsed/);
});

test('the card ends above the zoom buttons and scrolls', () => {
  const css = html.match(/\.map-legend-card \{[^}]*\}/)[0];
  assert.match(css, /right: 16px/);
  assert.match(css, /max-height: calc\(100% - \d+px\)/);
  const gap = +css.match(/max-height: calc\(100% - (\d+)px\)/)[1];
  // Controls: 3 buttons of 36px, 2 gaps of 6px, 16px from the bottom; the card starts 16px from the top.
  assert.ok(gap >= 16 + 3 * 36 + 2 * 6 + 16 + 8, `gap ${gap}`);
  assert.match(html, /\.mlc-body \{[^}]*overflow-y: auto/);
});

// Géraud via the Lead: no colour swatch, gradient or hatch is left in the
// selection panel; per layer it keeps its name, checkbox, opacity and sub-options.
test('the selection panel draws no legend element for any layer', () => {
  const panel = ['_mapLayerRowHtml', 'buildMapLayersPanel', '_pfGroupExtraHtml', '_soilScanControlsHtml'].map(fn).join('\n');
  assert.doesNotMatch(panel, /legend-(item|bar|dot|step)|swatch|Swatch|pf-steps|hatch|data:image/);
  assert.doesNotMatch(html, /mapLayers\.register\(\{[^}]*\bswatch:/, 'no layer registers a panel swatch');
  assert.doesNotMatch(html, /^\s*swatch: /m, 'no layer registers a panel swatch');
});

test('the PF hatch for unsampled soil lives in the card only', () => {
  assert.match(fn('_pfLegendHtml'), /map\.pfUnsampled/);
});

// Géraud via the Lead: a legend is titled with the exact name of its layer in
// the panel, and its entries never use another layer's name.
test('every legend is titled with its layer name, and names no other layer', () => {
  assert.match(fn('_mapLayerRowHtml'), /<span>\$\{t\(l\.labelKey\)\}<\/span>/);
  assert.match(fn('refreshMapLegend'), /<div class="ls-label">\$\{t\(item\.labelKey\)\}<\/div>/);
  // The label is only left out for a shared legend titled by its own group.
  assert.match(fn('refreshMapLegend'), /item\.labelKey !== 'map\.group\.' \+ g\.id/);
  const names = new Set([...html.matchAll(/labelKey: '([\w.]+)'/g)].map(m => m[1]));
  const blocks = html.split(/mapLayers\.register(?:Legend)?\(\{/).slice(1).map(b => b.slice(0, b.search(/\n\}\)\)?;/)));
  assert.ok(blocks.length >= 20, `${blocks.length} registrations read`);
  for (const block of blocks) {
    const id = (block.match(/id: ('[\w-]+'|'soil-' \+ name|name)/) || [])[1];
    const legend = (block.match(/legend: ([\s\S]*)/) || [])[1];
    if (!legend) continue;
    for (const [, key] of legend.matchAll(/t\('([\w.]+)'/g)) {
      assert.ok(!key.startsWith('map.layer.') && !names.has(key), `${id}: its legend names a layer (${key})`);
    }
  }
});
