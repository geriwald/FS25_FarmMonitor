// Run from the repository root: node --test tests/js/map-pf-nneed.test.js
// The nitrogen need layer in the dashboard (spec:
// docs/specs/2026-11-29-map-pf-nitrogen-need-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const src = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');

test('the need layer is a PF layer; the layer panel holds no planned-crop selector (Géraud, 2026-11-29)', () => {
  assert.match(src, /pf_n_need: \{ labelKey: 'map\.pfNNeed', tooltipKey: 'map\.pfNNeedTip' \}/);
  assert.ok(!/pf-planned-crop|_pfPlannedCrop|_pfCropQuery/.test(src));
  assert.match(src, /fetch\(`\/api\/map\/layer\/\$\{name\}\?t=\$\{Date\.now\(\)\}`\)/);
});

test('each field card sets its planned crop, from a list or a Strategy suggestion', () => {
  const fn = name => (src.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`)) || [])[1] || '';
  assert.match(fn('_fieldCardHtml'), /_plannedCropHtml\(/);
  assert.match(fn('_playerFieldCardHtml'), /_plannedCropHtml\(/);
  assert.match(fn('_strategyBlockHtml'), /onclick="setPlannedCrop\(\$\{farmlandId\}, '\$\{c\.crop\}'\)"/);
  assert.match(fn('setPlannedCrop'), /_settingsSave\('settings', CropLayer\.plannedPatch\(/);
  assert.match(fn('renderCrops'), /CropLayer\.cropMarkers\(appData\?\.fields, pfState\.playerFields, _plannedCropsNow\(\)\)/);
  assert.match(fn('renderCrops'), /\{ planned: !!m\.planned \}/);
});

test('settings writes go one after the other, whoever starts them', () => {
  const fn = (src.match(/async function _settingsSave\(target, patch\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  assert.match(fn, /_settingsQueue = _settingsQueue\.then\(/);
});

test('no-crop cells get a hatch of their own, in the map and the legend', () => {
  assert.match(src, /<pattern id="pf-hatch-nocrop"/);
  assert.match(src, /PFMap\.unsampledMask\(layer\.data, layer\.noCropVal\)/);
  assert.match(src, /t\('map\.pfNoCrop'\)/);
});

test('the field card and the tooltip give the field need', () => {
  assert.match(src, /t\('fields\.pfNNeed', \{ kgHa: pf\.nNeed\.kgHa, kg: fmtNum\(pf\.nNeed\.kg\) \}\)/);
});

test('the map draws each need band in its legend colour, the colour-blind one when set', () => {
  assert.ok(!/PF_N_NEED_COLOR\b/.test(src), 'no single need colour left');
  assert.match(src, /const colors = PFMap\.legendSpec\(name, layer\.legend, layer\.limeLPerHaPerStep, colorBlindOn\(\)\)\.bands\.map\(b => b\.color\);/);
});

test('the need legend gives even ranges: 1 to 39, 40 to 79, 80 and more (Lead, 2026-11-29)', () => {
  assert.match(src, /PFMap\.nNeedRanges\(spec\.bands\)/);
  assert.match(src, /t\('map\.pfLegend\.nNeedRange', \{ from: fmt\(r\.from\), to: fmt\(r\.to\) \}\)/);
  assert.match(src, /t\('map\.pfLegend\.nNeedAndMore', \{ kg: fmt\(r\.from\) \}\)/);
  for (const lang of ['en', 'fr', 'de', 'es', 'pt', 'nl', 'pl', 'cs', 'hu', 'ro', 'tr', 'ja', 'ko', 'zh']) {
    const d = JSON.parse(require('node:fs').readFileSync(`Server/static/i18n/${lang}.json`, 'utf8'));
    assert.ok(d.map.pfLegend.nNeedRange && d.map.pfLegend.nNeedAndMore, lang);
    assert.ok(!d.map.pfLegend.nNeedAbove && !d.map.pfLegend.nNeedFrom, lang + ': the old labels go');
  }
});
