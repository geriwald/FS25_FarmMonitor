// Run from the repository root: node --test tests/js/croppicker.test.js
// Géraud, 2026-11-29: every crop choice is a button with the crop's icon and
// name that opens one modal, the crops grouped by category, each with its
// icon, sorted by name in each group.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const I = require('../../Server/static/lib/cropicons.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('every crop drawn has a category, one table', () => {
  const grouped = new Set(I.GROUPS.flatMap(([, crops]) => crops));
  for (const k of I.KEYS) if (k !== 'generic') assert.ok(grouped.has(k), `${k} has a group`);
  assert.deepEqual(I.GROUPS.map(([g]) => g), ['cereals', 'oilseeds', 'roots', 'vegetables', 'forage', 'special']);
  assert.equal(I.groupOf('MEADOW'), 'forage');
  assert.equal(I.groupOf('RICELONGGRAIN'), 'cereals');
  assert.equal(I.groupOf('MODCROP'), 'other');
});

test('groupCrops keeps the table order, sorts by title in each group, unknown crops last', () => {
  const crops = [
    { name: 'WHEAT', title: 'Blé' }, { name: 'BARLEY', title: 'Orge' }, { name: 'OAT', title: 'Avoine' },
    { name: 'POTATO', title: 'Pomme de terre' }, { name: 'MODCROP', title: 'Lin' }, { name: 'GRASS', title: 'Herbe' },
  ];
  const g = I.groupCrops(crops, 'fr');
  assert.deepEqual(g.map(x => x.group), ['cereals', 'roots', 'forage', 'other']);
  assert.deepEqual(g[0].crops.map(c => c.name), ['OAT', 'WHEAT', 'BARLEY']);
  assert.equal(g[3].crops[0].name, 'MODCROP');
});

test('no crop <select> is left: the crop choices are the picker button', () => {
  assert.doesNotMatch(fn('_plannedCropHtml'), /<select/);
  assert.match(fn('_plannedCropHtml'), /cropPickerButtonHtml\('planned', current, \[farmlandId\]/);
  assert.doesNotMatch(html, /class="seed-select"/);
  assert.match(html, /cropPickerButtonHtml\('seed', activeSeed, \[f\.id, fieldAreaHa\]\)/);
});

test('the picker: icon rows of 32, the current crop highlighted, a pick closes it, Escape and × close it', () => {
  const open = fn('openCropPicker');
  assert.match(open, /CropIcons\.groupCrops\(/);
  assert.match(fn('_cropPickerItemHtml'), /_cropIconAny\(name, ICON_PX\.row\)/);
  assert.match(fn('_cropPickerItemHtml'), /aria-current="true"/);
  assert.match(fn('pickCrop'), /closeCropPicker\(\);/);
  assert.match(html, /if \(e\.key !== 'Escape' \|\| !_cropPicker\) return;\s*e\.stopImmediatePropagation\(\);\s*closeCropPicker\(\);/);
  assert.match(html, /<button type="button" class="cp-close" onclick="closeCropPicker\(\)" data-i18n-title="common\.close"/);
});

test('the picker speaks the 14 languages', () => {
  const keys = ['groups.cereals', 'groups.oilseeds', 'groups.roots', 'groups.vegetables', 'groups.forage', 'groups.special', 'groups.other'];
  for (const f of readdirSync('Server/static/i18n')) {
    const j = JSON.parse(readFileSync(`Server/static/i18n/${f}`, 'utf8'));
    for (const k of keys) {
      const v = k.split('.').reduce((o, p) => o && o[p], j.cropPicker);
      assert.ok(typeof v === 'string' && v.length, `${f}: cropPicker.${k}`);
    }
  }
});

// Géraud, 2026-11-29: the field card's « Culture prévue » shows the map's
// planned marker, its label centred on it.
test('the planned crop row: the dashed marker of the map, the label centred on it', () => {
  const icon = fn('plannedCropIconHtml');
  assert.match(icon, /viewBox="-4 -4 40 40"/);
  assert.match(icon, /\{ halo: false, planned: true \}/);
  assert.match(icon, /CropLayer\.plannedOutline\(\)/, 'nothing planned: the dashed outline alone');
  assert.match(fn('_plannedCropHtml'), /<span class="planned-crop-label">\$\{plannedCropIconHtml\(current, ICON_PX\.row\)\}<span>\$\{t\('fields\.plannedCrop'\)\}<\/span><\/span>/);
  assert.match(html, /\.planned-crop-label \{ display: flex; align-items: center;/);
  // The legend draws the same marker.
  assert.match(html, /\[icon\(\{ halo: false, planned: true \}\), t\('map\.legendItem\.cropPlanned'\)\]/);
});

// The modal's display: flex must not override its hidden attribute: closed, it is not drawn.
test('the closed picker is not drawn', () => {
  assert.match(html, /<div id="crop-picker" class="crop-picker"[^>]* hidden>/);
  assert.match(html, /\.crop-picker\[hidden\], \.cp-backdrop\[hidden\] \{ display: none; \}/);
});

// Lead's reader pass, 2026-11-29: the planned row's marker already shows the
// crop, so its picker button shows the name only.
test('the planned row shows its crop once: the button carries the name only', () => {
  assert.match(fn('_plannedCropHtml'), /cropPickerButtonHtml\('planned', current, \[farmlandId\], \{ icon: false \}\)/);
  assert.match(fn('cropPickerButtonHtml'), /\$\{icon \? '' : ' data-noicon="1"'\}/);
  assert.match(fn('_cropPickerLabelHtml'), /current && icon \? _cropIconAny\(current, ICON_PX\.row\) : ''/);
  assert.match(fn('pickCrop'), /_cropPickerLabelHtml\(kind, name, !btn\.dataset\.noicon\)/);
});

test('« none » starts with a capital, as every name of the list', () => {
  for (const f of readdirSync('Server/static/i18n')) {
    const v = JSON.parse(readFileSync(`Server/static/i18n/${f}`, 'utf8')).fields.plannedNone;
    assert.equal(v, v.charAt(0).toLocaleUpperCase() + v.slice(1), `${f}: ${v}`);
  }
});

// Géraud, 2026-11-30: the glyphs carry their own colours, so no view waits
// for the crop colour table any more (a sheet opened early drew grey before).
test('crop icons draw at once, from the glyph alone', () => {
  for (const name of ['cropIconHtml', 'plannedCropIconHtml']) {
    assert.doesNotMatch(fn(name), /cropState|refreshCropColors|inkOn/, name);
    assert.match(fn(name), /CropLayer\.markerMarkup\((key|CropIcons\.keyFor\(name\)), \{ halo: false/, name);
  }
  assert.doesNotMatch(html, /function refreshCropColors|\/api\/crops\/colors/);
});
