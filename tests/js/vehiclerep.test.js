// Run from the repository root: node --test tests/js/vehiclerep.test.js
// Géraud, 2026-11-29: one setting, Settings › General › Display › Vehicle
// representation: icons, outlines, icons and outlines, or by zoom (the default).
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../Server/static/lib/vehiclerep.js');
const F = require('../../Server/static/lib/footprint.js');

test('four modes, « by zoom » by default', () => {
  assert.deepEqual(R.MODES, ['icons', 'outlines', 'both', 'zoom']);
  assert.equal(R.mode(undefined), 'zoom');
  assert.equal(R.mode('both'), 'both');
  assert.equal(R.mode('sideways'), 'zoom');
});

test('by zoom: one switch for the whole map, at 4 screen px per metre', () => {
  // Géraud, 2026-11-29: every vehicle changes representation at the same
  // moment, whatever its size. A 2048 m map: 0.25 map px per metre at zoom 1.
  assert.equal(R.ZOOM_SWITCH_PX_PER_M, 4);
  const pxPerM = 0.25;
  for (const narrowM of [0.6, 1.35, 2.8, 9]) {
    const minPx = narrowM * pxPerM;
    assert.equal(R.footprintShown('zoom', minPx, pxPerM, 15.9), false, `${narrowM} m at 3.98 px/m: icon`);
    assert.equal(R.footprintShown('zoom', minPx, pxPerM, 16), true, `${narrowM} m at 4 px/m: outline`);
  }
  // A 4096 m map switches at a zoom twice as close.
  assert.equal(R.footprintShown('zoom', 0.3, 0.125, 31.9), false);
  assert.equal(R.footprintShown('zoom', 0.3, 0.125, 32), true);
});

test('icons never draw a footprint; outlines and both do from the readable size on', () => {
  assert.equal(R.footprintShown('icons', 10, 1, 100), false);
  for (const m of ['outlines', 'both']) {
    assert.equal(R.footprintShown(m, 1, 0.25, F.FOOTPRINT_MIN_PX - 0.01), false, `${m}: too thin, the icon stays`);
    assert.equal(R.footprintShown(m, 1, 0.25, F.FOOTPRINT_MIN_PX), true);
  }
});

test('icons over the drawn footprints only with « Icônes et contours »', () => {
  assert.deepEqual(R.MODES.map(R.badgesAlways), [false, false, true, false]);
});

test('the former Layers toggles migrate when the setting is absent', () => {
  const st = (icons, fp) => JSON.stringify({ 'vehicles-icons': { on: icons, d: true }, 'vehicles-footprint': { on: fp, d: true } });
  assert.equal(R.fromLayers(st(true, false)), 'icons');
  assert.equal(R.fromLayers(st(false, true)), 'outlines');
  assert.equal(R.fromLayers(st(true, true)), 'both');
  assert.equal(R.fromLayers(st(false, false)), 'icons', 'both off kept the icons as fallback');
  assert.equal(R.fromLayers(JSON.stringify({ 'vehicles-footprint': { on: false } })), 'icons', 'an entry from before d: default on');
  assert.equal(R.fromLayers(JSON.stringify({ fields: { on: true } })), null, 'never touched: the default applies');
  assert.equal(R.fromLayers(null), null);
  assert.equal(R.fromLayers('{bad'), null);
});

// The Settings cards show each mode far and close, drawn by the map's own
// components (no game capture in the repo): tractor + cultivator, a trailer.
const count = (s, re) => (s.match(re) || []).length;
const badges = svg => count(svg, /<svg x=/g);
const outlines = svg => count(svg, /<rect x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*" fill="#/g);

test('illustrations: icons far and close; outlines far and close; both; by zoom switches', () => {
  const ill = (m, v) => R.illustration(m, v);
  for (const v of ['far', 'near']) {
    assert.equal(outlines(ill('icons', v)), 0);
    assert.equal(badges(ill('icons', v)), 3, 'tractor, its cultivator behind it, the trailer');
    assert.equal(outlines(ill('outlines', v)), 3);
    assert.equal(badges(ill('outlines', v)), 0);
    assert.equal(outlines(ill('both', v)), 3);
    assert.equal(badges(ill('both', v)), 3);
  }
  // The cards' scales sit on either side of the map's switch.
  assert.ok(3 < R.ZOOM_SWITCH_PX_PER_M && R.ZOOM_SWITCH_PX_PER_M <= 7);
  assert.equal(ill('zoom', 'far'), ill('icons', 'far'));
  assert.equal(ill('zoom', 'near'), ill('outlines', 'near'));
  assert.match(ill('icons', 'far'), /<polyline /, 'the cultivator rides behind its tractor');
  assert.match(ill('icons', 'far'), /^<svg width="168" height="112" viewBox="0 0 168 112" aria-hidden="true">/);
});

const { readFileSync, readdirSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('Settings › Display: four clickable cards, saved as vehicleRepresentation', () => {
  assert.match(html, /\['cfg-vehicle-rep', \{ mode: 'immediate', type: 'text', key: 'vehicleRepresentation', after: applyVehicleRep \}\]/);
  const cards = fn('vehicleRepCardsHtml');
  assert.match(cards, /role="radiogroup"/);
  assert.match(cards, /<input type="radio" name="vehicle-rep"/);
  assert.match(cards, /VehicleRep\.illustration\(m, v\)/);
  assert.match(cards, /view\(m, 'far'\)\}\$\{view\(m, 'near'\)/);
  assert.match(html, /\.rep-card:has\(input:checked\) \{/);
  assert.match(fn('pickVehicleRep'), /dispatchEvent\(new Event\('change'\)\)/);
  assert.match(fn('applyVehicleRep'), /applyFootprintVisibility[\s\S]*refreshVehicleMarkers\(\);[\s\S]*refreshMapLegend\(\);/);
});

test('the migration writes only into settings read from the server, once', () => {
  assert.match(html, /const _legacyVehicleRep = VehicleRep\.fromLayers\(_lsGet\('fm_mapLayers'\)\);/);
  assert.match(fn('migrateVehicleRep'), /if \(globalSettings\.vehicleRepresentation \|\| !_legacyVehicleRep\) return;/);
  assert.match(html, /loadGlobalSettings\(\)\.then\(ok => \{ if \(ok\) migrateVehicleRep\(\); applyVehicleRep\(\); \}\);/);
  assert.match(fn('loadGlobalSettings'), /return true;[\s\S]*return false;/);
});

test('the labels in the 14 languages; « Contour des véhicules » in the legend', () => {
  const fr = JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8'));
  assert.deepEqual(['vehicleRep', 'vehicleRepIcons', 'vehicleRepOutlines', 'vehicleRepBoth', 'vehicleRepZoom', 'viewFar', 'viewNear'].map(k => fr.settings[k]),
    ['Représentation des véhicules', 'Icônes', 'Contours', 'Icônes et contours', 'Selon le zoom', 'De loin', 'De près']);
  assert.match(fr.settings.vehicleRepHint, /véhicules : /);
  assert.equal(fr.map.legendItem.vehicleOutlines, 'Contour des véhicules');
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8'));
    for (const k of ['vehicleRep', 'vehicleRepHint', 'vehicleRepIcons', 'vehicleRepOutlines', 'vehicleRepBoth', 'vehicleRepZoom', 'viewFar', 'viewNear'])
      assert.ok(d.settings[k], `${f} settings.${k}`);
    assert.ok(d.map.legendItem.vehicleOutlines, `${f} map.legendItem.vehicleOutlines`);
    assert.equal(d.map.layer.vehiclesFootprint, undefined, `${f}: no Layers switch left for the outlines`);
  }
});

test('the map passes its scale, not each combination\'s length', () => {
  const f = fn('applyFootprintVisibility');
  assert.match(f, /VehicleRep\.footprintShown\(vehicleRep\(\), parseFloat\(fp\.dataset\.minPx\), mapPxPerMetre\(\), mapZoom\)/);
  assert.match(fn('mapPxPerMetre'), /MAP_PX \/ \(\(appData\?\.mapMeta\?\.terrainSize \|\| 2048\) \* 2\)/);
  assert.doesNotMatch(html, /lenPx/);
});
