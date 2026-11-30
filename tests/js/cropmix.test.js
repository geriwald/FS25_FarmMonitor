// Run from the repository root: node --test tests/js/cropmix.test.js
// Mixed crops alert (lib/cropmix.js and its wiring in the dashboard).
// Spec: docs/specs/2026-11-30-mixed-crops-alert-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const M = require('../../Server/static/lib/cropmix.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};
const LANGS = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh'];

test('the thresholds are 5 % of the sown area and 0.05 ha, kept in one place', () => {
  assert.equal(M.MIN_SHARE, 0.05);
  assert.equal(M.MIN_HA, 0.05);
});

test('grass and meadow are one crop, named after the larger one', () => {
  assert.equal(M.familyOf('MEADOW'), 'grass');
  assert.equal(M.familyOf('MEADOWALPIN'), 'grass');
  assert.equal(M.familyOf('GRASS'), 'grass');
  assert.equal(M.familyOf('WHEAT'), 'wheat');
  const c = M.composition({ bareHa: 0, crops: [{ fruit: 'GRASS', ha: 0.5, cutHa: 0 }, { fruit: 'MEADOW', ha: 0.3, cutHa: 0 }] });
  assert.equal(c.mixed, false);
  assert.equal(c.crops.length, 1);
  assert.equal(c.crops[0].fruit, 'GRASS');
  assert.ok(Math.abs(c.crops[0].ha - 0.8) < 1e-9);
});

test('mown grass is still grass; wheat stubble is harvested, not a crop', () => {
  // Field 51 of the savegame of 29 November, 23:50: mown grass, meadow and wheat.
  const c = M.composition({ bareHa: 0.002, crops: [
    { fruit: 'GRASS', ha: 0.0071, cutHa: 0.4753 }, { fruit: 'MEADOW', ha: 0.1616, cutHa: 0 },
    { fruit: 'WHEAT', ha: 0.0959, cutHa: 0 }, { fruit: 'PLANE_3', ha: 0.0036, cutHa: 0 }] });
  assert.equal(c.mixed, true);
  assert.deepEqual(c.crops.map(x => [x.family, Math.round(x.share * 100)]), [['grass', 87], ['wheat', 13]]);
  const stubble = M.composition({ bareHa: 0, crops: [{ fruit: 'WHEAT', ha: 0, cutHa: 1.2 }, { fruit: 'MAIZE', ha: 0.8, cutHa: 0 }] });
  assert.equal(stubble.mixed, false, 'harvested wheat next to maize is not a mixed field');
  assert.ok(Math.abs(stubble.harvestedHa - 1.2) < 1e-9);
  assert.equal(stubble.sownHa, 0.8);
});

test('a second crop counts from the larger of 5 % and 0.05 ha', () => {
  const mix = (main, second) => M.composition({ bareHa: 0, crops: [{ fruit: 'WHEAT', ha: main, cutHa: 0 }, { fruit: 'GRASS', ha: second, cutHa: 0 }] }).mixed;
  // A 10 ha field: 5 % is 0.5 ha, more than 0.05 ha.
  assert.equal(mix(9.6, 0.4), false, '4 % of a large field is edge noise');
  assert.equal(mix(9.5, 0.5), true, '5 % of a large field counts');
  // A 0.5 ha field: 5 % is 0.025 ha, less than 0.05 ha.
  assert.equal(mix(0.46, 0.04), false, '8 % but under 0.05 ha');
  assert.equal(mix(0.45, 0.05), true, '0.05 ha counts');
  assert.equal(M.composition({ bareHa: 1, crops: [] }).mixed, false, 'an empty field is not mixed');
});

test('compositions are keyed by farmland', () => {
  const by = M.byFarmland({ fields: [{ farmlandId: 51, bareHa: 0, crops: [{ fruit: 'WHEAT', ha: 1, cutHa: 0 }, { fruit: 'GRASS', ha: 1, cutHa: 0 }] }] });
  assert.equal(by[51].mixed, true);
  assert.deepEqual(M.byFarmland(null), {});
});

test('the line lists each crop with its icon, name and share, largest first', () => {
  const c = M.composition({ bareHa: 0, crops: [{ fruit: 'GRASS', ha: 0.38, cutHa: 0 }, { fruit: 'WHEAT', ha: 0.62, cutHa: 0 }] });
  const out = M.cropsHtml(c, { icon: f => `<i>${f}</i>`, title: f => ({ WHEAT: 'Blé', GRASS: 'Herbe' })[f], pct: p => `${p} %` });
  assert.equal(out, '<span class="mix-crop"><i>WHEAT</i>Blé 62 %</span> · <span class="mix-crop"><i>GRASS</i>Herbe 38 %</span>');
});

test('the field card, the player-made card and the alerts carry the mixed crops line', () => {
  assert.match(fn('_mixedCropsHtml'), /CropMix\.cropsHtml\(/);
  assert.match(fn('_mixedCropsHtml'), /_cropIconAny\(f, ICON_PX\.row\)/);
  assert.match(fn('_fieldCardHtml'), /\$\{_mixedCropsLineHtml\(f\.farmlandId\)\}/);
  assert.match(fn('_playerFieldCardHtml'), /\$\{_mixedCropsLineHtml\(f\.farmlandId\)\}/);
  assert.match(fn('collectAllAlerts'), /const mix = pfState\.cropMix\[f\.farmlandId\];\n\s*if \(mix && mix\.mixed\)\s+alerts\.push\(\{ src: fSrc, text: _mixedCropsHtml\(mix\), level: 'warn' \}\);/);
  assert.match(fn('refreshPF'), /fetch\(`\/api\/fields\/crops\?t=\$\{Date\.now\(\)\}`\)/);
  assert.match(fn('refreshPF'), /pfState\.cropMix = CropMix\.byFarmland\(/);
  assert.match(html, /<script src="\/lib\/cropmix\.js"><\/script>/);
});

test('the map marker of a mixed field carries a warning dot and says why', () => {
  assert.match(fn('renderCrops'), /const mix = pfState\.cropMix\[m\.farmlandId\];/);
  assert.match(fn('renderCrops'), /mix && mix\.mixed \? CropLayer\.mixedDot\(\) : ''/);
  const CL = require('../../Server/static/lib/croplayer.js');
  assert.match(CL.mixedDot(), /<circle [^>]*fill="#f59e0b"/);
});

test('« Cultures mélangées » in every language, French with a no-break space before the colon', () => {
  for (const lang of LANGS) {
    const s = JSON.parse(readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).fields.mixedCrops;
    assert.ok(s && s.includes('{{crops}}'), lang);
  }
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).fields.mixedCrops;
  assert.equal(fr, 'Cultures mélangées : {{crops}}');
});
