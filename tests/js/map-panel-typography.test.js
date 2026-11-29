// Run from the repository root: node --test tests/js/map-panel-typography.test.js
// The map's Layers panel and Legend card share one typography (the Lead for
// Géraud, 2026-11-29): one set of classes for title bar, category, sub-group
// and item; the case comes from CSS, never from the strings.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};
const rule = sel => {
  const all = [...html.matchAll(new RegExp(`\\n\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`, 'g'))];
  assert.equal(all.length, 1, `one rule for ${sel}`);
  return all[0][1];
};

test('both panels have the same title bar: an uppercase, letter-spaced title', () => {
  const layers = fn('buildMapLayersPanel'), legend = fn('refreshMapLegend');
  assert.match(layers, /<button type="button" class="mp-head" onclick="toggleMapLayers\(\)"[^`]*`\s*\+ `<span class="mp-title">\$\{t\('map\.layersTitle'\)\}<\/span>/);
  assert.match(legend, /<button type="button" class="mp-head" onclick="toggleMapLegend\(\)"[^`]*`\s*\+ `<span class="mp-title">\$\{t\('map\.legendSheet'\)\}<\/span>/);
  const title = rule('.mp-title');
  assert.match(title, /text-transform: uppercase;/);
  assert.match(title, /letter-spacing: \.06em;/);
  assert.match(rule('.mp-head'), /padding: 8px 10px 8px 14px;/);
  assert.doesNotMatch(html, /\.layers-title|\.mlc-head|class="layers-title"|class="mlc-head"/, 'no panel-specific title style left');
});

test('categories: one uppercase muted style in both panels', () => {
  assert.match(fn('buildMapLayersPanel'), /<div class="mp-cat">\$\{t\('map\.group\.' \+ g\.id\)\}<\/div>/);
  assert.match(fn('refreshMapLegend'), /<h4 class="mp-cat">\$\{t\('map\.group\.' \+ g\.id\)\}<\/h4>/);
  const cat = rule('.mp-cat');
  assert.match(cat, /font-size: 10px;/);
  assert.match(cat, /text-transform: uppercase;/);
  assert.doesNotMatch(html, /legend-section-title|\.mlc-body h4/);
});

test('sub-groups are sentence case semi-bold, items regular, same size in both panels', () => {
  assert.match(fn('_legendLinesHtml'), /<div class="mp-sub">\$\{legend\.sub\}<\/div>/);
  assert.match(fn('_legendLinesHtml'), /<div class="legend-item mp-item">/);
  assert.match(fn('_mapLayerRowHtml'), /<label class="layer-toggle mp-item"/);
  const sub = rule('.mp-sub'), item = rule('.mp-item');
  assert.match(sub, /font-weight: 600;/);
  assert.doesNotMatch(sub, /text-transform/);
  assert.match(item, /font-weight: 400;/);
  assert.match(item, /line-height: 18px;/);
  assert.doesNotMatch(html, /\.ls-sub|\.ls-label/);
});

test('both panels lay out the same: same body padding, same gap, same divider between groups', () => {
  assert.match(rule('.mp-body'), /padding: 0 14px 10px;[^}]*gap: 5px;/);
  assert.match(fn('buildMapLayersPanel'), /<div class="mp-body">\$\{groups\.join\('<div class="legend-divider"><\/div>'\)\}<\/div>/);
  assert.match(fn('refreshMapLegend'), /\.join\('<div class="legend-divider"><\/div>'\)/);
  assert.match(html, /\.map-legend\.collapsed \.mp-body, \.map-legend-card\.collapsed \.mp-body \{ display: none; \}/);
});

test('titles and categories are written in sentence case in the 14 languages', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const m = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).map;
    for (const s of [m.layersTitle, m.legendSheet, ...Object.values(m.group)]) {
      const cased = s !== s.toLowerCase() || s !== s.toUpperCase();
      if (!cased) continue;   // Japanese, Korean, Chinese
      assert.equal(s[0], s[0].toUpperCase(), `${f}: ${s} starts with a capital`);
      assert.notEqual(s, s.toUpperCase(), `${f}: ${s} is not written in capitals`);
    }
  }
});
