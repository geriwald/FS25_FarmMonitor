// Run from the repository root: node --test tests/js/map-legend-card.test.js
// Spec: docs/specs/2026-11-28-map-legend-card-design.md. The panel only
// chooses; a card on the right reads the legends of the visible layers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');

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
  assert.match(css, /right: calc\(16px \+ var\(--map-cover, 0px\)\)/);
  assert.match(css, /max-height: calc\(100% - \d+px\)/);
  const gap = +css.match(/max-height: calc\(100% - (\d+)px\)/)[1];
  // Controls: one row of 36px buttons, 16px from the bottom; the card starts 16px from the top, 16px above them.
  assert.ok(gap >= 16 + 36 + 16 + 16, `gap ${gap}`);
  assert.match(html, /\.mp-body \{[^}]*overflow-y: auto/);
});

// Géraud via the Lead: no colour swatch, gradient or hatch is left in the
// selection panel; per layer it keeps its name, checkbox, opacity and sub-options.
test('the selection panel draws no legend element for any layer', () => {
  const panel = ['_mapLayerRowHtml', 'buildMapLayersPanel', '_pfGroupExtraHtml', '_iconSizeHtml'].map(fn).join('\n');
  assert.doesNotMatch(panel, /legend-(item|bar|dot|step)|swatch|Swatch|pf-steps|hatch|data:image/);
  assert.doesNotMatch(html, /mapLayers\.register\(\{[^}]*\bswatch:/, 'no layer registers a panel swatch');
  assert.doesNotMatch(html, /^\s*swatch: /m, 'no layer registers a panel swatch');
});


// Géraud via the Lead: a legend is titled with the exact name of its layer in
// the panel, and its entries never use another layer's name.

// Géraud via the Lead, 2026-11-29 (decision 8 of the legend card spec): the
// card takes the panel's groups as headings, Ownership first; under each, one
// line per visible layer, a symbol and a name, and nothing else.
const reg = id => {
  const i = html.search(new RegExp(`mapLayers\\.register(Legend)?\\(\\{\\s*id: '${id}'`));
  assert.ok(i >= 0, id);
  const line = html.slice(i, html.indexOf('\n', i));
  return line.trimEnd().endsWith('});') ? line : html.slice(i, html.indexOf('\n});', i));
};

test('the card reads legendCard: groups as headings, one line per layer', () => {
  assert.match(html, /<div class="map-legend-card" id="map-legend-card"><\/div>/);
  const card = fn('refreshMapLegend');
  assert.match(card, /mapLayers\.legendCard\(_mapLayerStateNow\(\)\)/);
  assert.match(card, /available/);
  assert.match(card, /<h4 class=\"mp-cat\">\$\{t\('map\.group\.' \+ g\.id\)\}<\/h4>/);
  assert.match(card, /_legendLinesHtml\(item\.legend\(\)\)/);
  assert.doesNotMatch(card, /ls-label|ls-item/, 'no layer title above its lines');
  assert.match(card, /map\.legendNothing/);
  assert.match(html, /\.mp-cat \{[^}]*text-transform: uppercase;/);
});

test('every legend returns [symbol, name] lines; the name is its layer name or a short legend item', () => {
  const blocks = html.split(/mapLayers\.register(?:Legend)?\(\{/).slice(1).map(b => b.slice(0, b.search(/\n\}\)\)?;/)));
  assert.ok(blocks.length >= 15, `${blocks.length} registrations read`);
  for (const block of blocks) {
    const legend = (block.match(/legend: ([\s\S]*)/) || [])[1];
    if (!legend) continue;
    assert.doesNotMatch(legend, /legend-item|<div/, 'lines, not markup: ' + block.slice(0, 60));
    for (const [, key] of legend.matchAll(/t\('([\w.]+)'/g))
      assert.ok(/^map\.(legendItem|owner|vehicles\.family|pfLegend|pfUnsampled|legend(Growing|HarvestReady|Preparation|Withered|Empty))/.test(key), `legend text ${key} in ${block.slice(0, 60)}`);
  }
});

test('Land: Farmland, Field, Original boundaries; no line for the background', () => {
  assert.match(reg('farmlands'), /t\('map\.legendItem\.farmland'\)\]\]/);
  assert.match(reg('fields'), /t\('map\.legendItem\.workedOutline'\)\]\]/);
  assert.match(reg('field-polygons'), /t\('map\.legendItem\.originalBoundaries'\)\]\]/);
  assert.doesNotMatch(reg('background'), /legend:/);
  for (const [lang, want] of [['fr', ['Parcelle', 'Champ', 'Limites d’origine']], ['en', ['Farmland', 'Field', 'Original boundaries']]]) {
    const li = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).map.legendItem;
    assert.deepEqual([li.farmland, li.workedOutline, li.originalBoundaries], want, lang);
  }
});

test('Buildings: one line, a building inside its dashed fence, named Buildings', () => {
  assert.match(reg('buildings'), /legend: \(\) => \[\[_symBuilding\(\), t\('map\.legendItem\.buildingsAndPens'\)\]\]/);
  assert.match(fn('_symBuilding'), /stroke-dasharray/);
});

test('Icons: the vehicle families, one line per layer, no domain, hitch or player line', () => {
  const v = reg('vehicle-pins');
  for (const f of ['auto', 'trailer', 'tool']) assert.match(v, new RegExp(`'${f}'`));
  assert.doesNotMatch(v, /badgeMarkup|DOMAIN|legendPlayer/);
  assert.doesNotMatch(reg('player-labels'), /legend:/);
});


// Géraud via the Lead, 2026-11-29: a layer with several values shows its name
// as a subtitle, then one line per value; the symbols sit in one column.
test('the card renders lines and subtitled lists through one line builder', () => {
  const card = fn('refreshMapLegend');
  assert.match(card, /_legendLinesHtml\(item\.legend\(\)\)/);
  const b = fn('_legendLinesHtml');
  assert.match(b, /<div class="mp-sub">\$\{legend\.sub\}<\/div>/);
  assert.match(b, /<span class="ls-sym">\$\{sym\}<\/span>/);
  assert.match(html, /\.ls-sym \{[^}]*width: 26px;[^}]*justify-content: center;/);
});

test('crop state, soil and PF layers list their values under their name', () => {
  assert.match(reg('crop-state'), /legend: \(\) => \(\{ sub: _layerName\('crop-state'\), lines: \[/);
  for (const k of ['legendGrowing', 'legendHarvestReady', 'legendPreparation', 'legendWithered', 'legendEmpty']) assert.match(reg('crop-state'), new RegExp(k));
  assert.match(html, /legend: \(\) => _soilLegend\(name\),/);
  assert.match(fn('_soilLegend'), /SOIL_LAYER_BANDS\[name\]/);
  assert.match(fn('_soilLegend'), /split\('→'\)/);
  assert.match(html, /legend: \(\) => _pfLegend\(name\),/);
  const pf = fn('_pfLegend');
  assert.match(pf, /map\.pfLegend\./);
  assert.match(pf, /\[_symBar\(_PF_HATCH\), t\('map\.pfUnsampled'\)\]\]/, 'the hatch is the last line');
});

test('every multi-band soil layer has one label per band in every language', () => {
  const bands = { weed: 3, stone: 3, spray: 2, lime: 3 };
  for (const f of require('node:fs').readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const m = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).map;
    for (const [k, n] of Object.entries(bands)) {
      const tip = m['soil' + k[0].toUpperCase() + k.slice(1) + 'Tip'];
      assert.equal(tip.split('→').length, n, `${f} ${k}: ${tip}`);
    }
    for (const k of ['phBelow', 'limeFrom', 'nitrogenBelow']) assert.ok(m.pfLegend?.[k], `${f} pfLegend.${k}`);
  }
});

test('Land symbols are rectangles in the map style; Buildings a filled block with a dashed pen beside it', () => {
  assert.match(reg('farmlands'), /_symDashRect\(/);
  assert.match(reg('fields'), /_symRect\(`1\.5px solid \$\{LandStyle\.LAND_STYLE\.field\.stroke\}`, LandStyle\.LAND_STYLE\.field\.fill\)/);
  assert.match(reg('field-polygons'), /_symDashRect\(/);
  const b = fn('_symBuilding');
  assert.match(b, /<rect x="0\.5" y="1\.5" width="11" height="9"[^>]*fill="\$\{Buildings\.BUILDING_FILL\}"/);
  assert.match(b, /<rect x="11\.5" y="2\.5" width="10" height="7"[^>]*fill="none"[^>]*stroke-dasharray/);
});

test('every legend value starts with a capital, whatever the language', () => {
  assert.match(fn('_soilLegend'), /\.map\(x => x\.trim\(\)\)\.map\(_capital\)/);
});

test('Crops lists a sown and a planned icon under its name', () => {
  const c = reg('crops');
  assert.match(c, /legend: \(\) => \{[\s\S]*sub: _layerName\('crops'\), lines: \[/);
  assert.match(c, /t\('map\.legendItem\.cropSown'\)/);
  assert.match(c, /\{ halo: false, planned: true \}[\s\S]*t\('map\.legendItem\.cropPlanned'\)/);
  for (const f of require('node:fs').readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const li = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).map.legendItem;
    assert.ok(li.cropSown && li.cropPlanned, f);
  }
});

// Géraud, 2026-11-29: the planned crop's legend says what it means.
test('the planned crop legend reads « Culture prévue », as the field card, in every language', () => {
  for (const f of require('node:fs').readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8'));
    assert.equal(d.map.legendItem.cropPlanned, d.fields.plannedCrop, f);
  }
  assert.equal(JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).map.legendItem.cropPlanned, 'Culture prévue');
  // Both icons in one box wide enough for the outline, so they share a size;
  // 16 px, the legend's symbol height (.ls-sym > svg); the outline may spill
  // a pixel past the tight box. Wheat stands for any crop.
  assert.match(reg('crops'), /<svg width="16" height="16" viewBox="-2 -2 36 36" overflow="visible">\$\{CropLayer\.markerMarkup\('wheat', opts\)\}/);
});

// Géraud via the Lead, 2026-11-29: a legend line says what a symbol MEANS,
// never what it looks like (the symbol is drawn beside it).
test('no legend value describes a colour, a pattern or a shape, in any language', () => {
  const bad = /hachur|pointill|couleur|hatch|dotted|dashed|colou?r|stripe|schraff|gestrichelt|farbe/i;
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const m = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).map;
    const values = [m.pfUnsampled, m.pfNoCrop, ...Object.values(m.legendItem), ...Object.values(m.owner), ...Object.values(m.pfLegend),
      m.legendGrowing, m.legendHarvestReady, m.legendPreparation, m.legendWithered, m.legendEmpty,
      m.soilWeedTip, m.soilStoneTip, m.soilSprayTip, m.soilLimeTip];
    for (const v of values) assert.doesNotMatch(v, bad, `${f}: ${v}`);
  }
});

test('every symbol sits centred in a fixed box, scaled to fit, the text starting at the same x', () => {
  assert.match(html, /\.ls-sym \{[^}]*width: 26px;[^}]*height: 18px;[^}]*align-items: center;[^}]*justify-content: center;/);
  assert.match(html, /\.ls-sym > svg \{ height: 16px; width: auto; max-width: 22px; \}/);
});

test('every Icons layer has a subtitle and its values; the buildings line names pens too', () => {
  for (const id of ['crops', 'vehicle-pins', 'hotspots']) assert.match(reg(id), new RegExp(`sub: _layerName\\('${id}'\\)`), id);
  assert.match(reg('hotspots'), /PLACE_KIND_KEYS/);
  // The vehicles: their icons, then « Contour des véhicules » unless drawn as icons only.
  assert.match(reg('vehicle-pins'), /if \(vehicleRep\(\) === 'icons'\) return icons;/);
  assert.match(reg('vehicle-pins'), /sub: t\('map\.legendItem\.vehicleOutlines'\), lines: \[\[outline\(false\), t\('map\.vehicles\.familyAuto'\)\], \[outline\(true\), t\('map\.legendItem\.trailerOrTool'\)\]\]/);
  assert.match(fn('_legendLinesHtml'), /legend\.map\(_legendLinesHtml\)/);
  assert.match(reg('buildings'), /t\('map\.legendItem\.buildingsAndPens'\)/);
});

test('every legend value starts with a capital, unless its first word is a unit like pH', () => {
  assert.match(fn('_legendLinesHtml'), /_capital\(label\)/);
  const cap = new Function('getCurrentLang', html.match(/const _capital = [^\n]*/)[0] + '; return _capital;')(() => 'fr');
  assert.equal(cap('à partir de 0 kg N/ha'), 'À partir de 0 kg N/ha');
  assert.equal(cap('pH sous 6,5'), 'pH sous 6,5');
  assert.equal(cap('young'), 'Young');
});

// Géraud, 2026-11-29: field names read through the panels; both are opaque.
test('the Legend and the Layers panel are opaque', () => {
  const css = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(css, /\.map-legend \{[^}]*background: #141c14;/);
  assert.match(css, /\.map-legend-card \{[^}]*background: #141c14;/);
  assert.doesNotMatch(css, /rgba\(20,28,20,\.85\)/);
});
