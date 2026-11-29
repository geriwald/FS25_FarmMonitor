// Run from the repository root: node --test tests/js/icon-tooltips.test.js
// Spec: docs/specs/2026-11-29-icon-family-tooltips-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('the helpers build "Family · Domain · Function" from the taxonomy names', () => {
  const v = fn('vehicleTitle');
  assert.match(v, /VehicleIcons\.classify\(category, motorized\)/);
  assert.match(v, /VEHICLE_FAMILY_KEYS\[f\.family\]/);
  assert.match(v, /VEHICLE_DOMAIN_KEYS\[f\.domain\]/);
  assert.match(fn('productTitle'), /t\('icons\.product'\)[\s\S]*PRODUCT_FAMILY_KEYS\[c\.family\]/);
  assert.match(fn('cropTitle'), /t\('icons\.crop'\)/);
  assert.match(fn('placeTitle'), /t\('icons\.place'\)[\s\S]*PLACE_KIND_KEYS\[PoiIcons\.kindOf\(type\)\][\s\S]*map\.poi\./);
  assert.match(html, /const _titleLine = parts => parts\.filter\(Boolean\)\.filter\(\(p, i, a\) => p !== a\[i - 1\]\)\.join\(' · '\);/);
});

test('the components get their title from the helpers, never from a view', () => {
  assert.match(fn('vehicleBadgeHtml'), /VehicleIcons\.vehicleBadge\(vehicle, size, vehicleTitle\(vehicle\?\.category, vehicle\?\.motorized\)\)/);
  assert.match(fn('fillTypeIcon'), /ProductIcons\.productBadge\(r\.type, px, productTitle\(r\.type\)\)/);
  assert.match(fn('poiPin'), /PoiIcons\.pinSvg\(type, size, poiPicto\(type, PoiIcons\.inkOf\(type\), PoiIcons\.edgeOf\(type\)\), titled === false \? undefined : placeTitle\(type\)\)/);
  assert.match(fn('cropIconHtml'), /<title>\$\{_esc\(cropTitle\(name\)\)\}<\/title>/);
  assert.match(fn('cropIconHtml'), /role="img" aria-label="\$\{_esc\(cropTitle\(name\)\)\}"/);
  const outside = html.replace(/function vehicleBadgeHtml\([\s\S]*?\n\}\n/, '').replace(/function fillTypeIcon\([\s\S]*?\n\}\n/, '').replace(/function poiPin\([\s\S]*?\n\}\n/, '');
  for (const call of ['VehicleIcons.vehicleBadge(', 'ProductIcons.productBadge(', 'PoiIcons.pinSvg('])
    assert.ok(!outside.includes(call), `${call} called outside its helper`);
  for (const m of html.matchAll(/VehicleIcons\.vehicleBadgeByName\(([^)]*)\)/g)) assert.match(m[1], /vehicleTitleOf/, m[0]);
});

test('on the map, the family line joins the tooltip a marker already has', () => {
  assert.match(html, /if \(v\.type !== 'PLAYER' && catById\[String\(v\.id\)\] !== undefined\) txt \+= '\\n' \+ vehicleTitle\(catById\[String\(v\.id\)\], v\.motorized\);/);
  assert.match(html, /\$\{poiPin\(key, pinPx, false\)\}/);
  assert.match(html, /t\.textContent = `\$\{hs\.name\}\\n\$\{placeTitle\(key\)\}`;/);
  assert.match(html, /title\.textContent = `\$\{t\('icons\.crop'\)\} · \$\{m\.planned \? _cropTitle\(m\.title\) : m\.title\} – \$\{t\(CROP_STATE_KEYS\[m\.state\]\)\}`;/);
});

test('the words exist in the 14 languages', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const i = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).icons;
    assert.ok(i && i.product && i.crop && i.place, f);
    for (const k of ['animal', 'processed', 'input', 'fodder', 'wood']) assert.ok(i.productFamily?.[k], `${f} productFamily.${k}`);
    for (const k of ['sell', 'prod', 'farm', 'other']) assert.ok(i.placeKind?.[k], `${f} placeKind.${k}`);
  }
});

// Lead's reader review: one object, one singular function name from our taxonomy
// (not the game's plural shop category), and the badge's own domain.
test('the function is the taxonomy\'s singular name, in the 14 languages', () => {
  const V = require('../../Server/static/lib/vehicleicons.js');
  assert.match(fn('vehicleTitle'), /t\('icons\.function\.' \+ f\.glyph\)/);
  assert.doesNotMatch(fn('vehicleTitle'), /fleetCategoryLabel/);
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const fns = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).icons.function;
    for (const g of Object.keys(V.GLYPHS)) assert.ok(fns?.[g], `${f} icons.function.${g}`);
  }
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).icons.function;
  assert.deepEqual([fr.header, fr.sprayer, fr.tipper], ['Barre de coupe', 'Pulvérisateur', 'Benne']);
});
