// Run from the repository root: node --test tests/js/map-pf-nneed.test.js
// The nitrogen need layer in the dashboard (spec:
// docs/specs/2026-11-29-map-pf-nitrogen-need-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const src = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');

test('the need layer is a PF layer, fetched with the planned crop', () => {
  assert.match(src, /pf_n_need: \{ labelKey: 'map\.pfNNeed', tooltipKey: 'map\.pfNNeedTip' \}/);
  assert.match(src, /\/api\/map\/layer\/\$\{name\}\$\{_pfCropQuery\(name\)\}/);
  assert.match(src, /fetch\(`\/api\/pf\/fields\?crop=\$\{encodeURIComponent\(_pfPlannedCrop\)\}/);
  assert.match(src, /id="pf-planned-crop"/);
});

test('no-crop cells get a hatch of their own, in the map and the legend', () => {
  assert.match(src, /<pattern id="pf-hatch-nocrop"/);
  assert.match(src, /PFMap\.unsampledMask\(layer\.data, layer\.noCropVal\)/);
  assert.match(src, /t\('map\.pfNoCrop'\)/);
});

test('the field card and the tooltip give the field need', () => {
  assert.match(src, /t\('fields\.pfNNeed', \{ kgHa: pf\.nNeed\.kgHa, kg: fmtNum\(pf\.nNeed\.kg\) \}\)/);
});
