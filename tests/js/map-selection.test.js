// Run from the repository root: node --test tests/js/map-selection.test.js
// The object whose sheet is open is outlined on the map (Géraud, 2026-11-29):
// a 3 px amber outline with a dark halo, kept while the sheet is open.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('every clickable object carries its selection key', () => {
  assert.match(fn('renderFieldPolygons'), /el\.dataset\.sel = `field:\$\{f\.id\}`;/);
  assert.match(fn('_wireFieldClick'), /path\.dataset\.sel = `\$\{target\.kind === 'map' \? 'field' : 'playerField'\}:\$\{target\.id\}`;/);
  assert.match(fn('renderBuildings'), /el\.dataset\.sel = `building:\$\{b\.uniqueId\}`;/);
  assert.match(fn('renderHotspotPins'), /g\.dataset\.sel = `hotspot:\$\{hsIdx\}`;/);
  const veh = fn('updateVehicles');
  assert.match(veh, /el\.dataset\.sel = `vehicle:\$\{v\.id\}`;/);
  assert.match(veh, /bp\.dataset\.sel = el\.dataset\.sel;/);
});

test('opening a sheet selects its object, closing it clears the selection', () => {
  assert.match(fn('openMapDetail'), /closeVehicleDetail\(\);[\s\S]*setMapSelection\(`\$\{type\}:\$\{id\}`\);/);
  assert.match(fn('closeMapDetail'), /setMapSelection\(null\);/);
  assert.match(fn('openVehicleDetail'), /closeMapDetail\(\);[\s\S]*setMapSelection\(`vehicle:\$\{id\}`\);/);
  assert.match(fn('closeVehicleDetail'), /setMapSelection\(null\);/);
});

test('the selection survives the map redraws', () => {
  assert.match(fn('renderMap'), /_applyMapSelection\(\);$/);
  assert.match(fn('renderGroundFields'), /_applyMapSelection\(\);/);
  assert.match(fn('startVehicleTracking'), /updateVehicles\(data, appData\.mapMeta\.terrainSize \|\| 2048\);\s*_applyMapSelection\(\);/);
});

test('shapes get an amber outline over a dark halo, pins an amber contour', () => {
  assert.match(html, /<g id="layer-selection" data-order="54"><\/g>/);
  const apply = fn('_applyMapSelection');
  assert.match(apply, /'sel-halo', 'sel-line'/);
  assert.match(apply, /classList\.add\('map-selected'\)/);
  assert.match(html, /#layer-selection \.sel-line, \.vehicle-footprint \.sel-line \{[^}]*stroke: #ffb300;[^}]*stroke-width: calc\(3px \/ var\(--map-zoom, 1\)\)/);
  assert.match(html, /#layer-selection \.sel-halo, \.vehicle-footprint \.sel-halo \{[^}]*stroke: rgba\(0,0,0,\.75\);[^}]*stroke-width: calc\(7px \/ var\(--map-zoom, 1\)\)/);
  assert.match(html, /#layer-selection \{ pointer-events: none; \}/);
  assert.match(html, /\.hotspot-pin\.map-selected > g, \.map-selected \.vehicle-badge \{\s*filter:[^}]*#ffb300/);
});

// Géraud, 2026-11-29: a place is one object, its pin and its building alike.
// Whichever is clicked, both are outlined; a field's crop marker with its outline.
test('a place pin and its building polygon are outlined together', () => {
  assert.match(fn('renderBuildings'), /el\.dataset\.place = b\.uniqueId;/);
  assert.match(fn('renderHotspotPins'), /if \(hs\.uniqueId\) g\.dataset\.place = hs\.uniqueId;/);
  const apply = fn('_applyMapSelection');
  assert.match(apply, /const places = new Set\(direct\.map\(el => el\.dataset\.place\)\.filter\(Boolean\)\);/);
  assert.match(apply, /\[data-place\]/);
});

test('a field selection outlines its crop marker too', () => {
  assert.match(fn('_wireFieldClick'), /if \(path\.tagName === 'path' \|\| path\.classList\.contains\('crop-marker'\)\) path\.dataset\.sel = /);
  assert.match(html, /\.crop-marker\.map-selected > svg \{\s*filter:[^}]*#ffb300/);
});

// Géraud, 2026-11-29: a selected vehicle is outlined like a place, its icon
// with the amber contour and its footprint with the 3 px amber outline over
// the dark halo; the sheet shows the whole combination, so every vehicle
// hitched to the same root is outlined with it, whichever was clicked.
test('a selected vehicle: its combination, icons and footprints alike', () => {
  const apply = fn('_applyMapSelection');
  assert.match(apply, /const roots = new Set\(direct\.filter\(el => el\.classList\.contains\('vehicle-pos'\)\)\.map\(el => el\.dataset\.rootId\)\);/);
  assert.match(apply, /#map-svg \.vehicle-pos\[data-root-id\]/);
  assert.match(apply, /el\.querySelector\('\.vehicle-footprint > rect'\)/);
  assert.match(apply, /#map-svg \.vehicle-footprint \.sel-halo, #map-svg \.vehicle-footprint \.sel-line/);
  assert.match(html, /#layer-selection \.sel-halo, \.vehicle-footprint \.sel-halo \{[^}]*stroke: rgba\(0,0,0,\.75\);[^}]*calc\(7px/);
  assert.match(html, /#layer-selection \.sel-line, \.vehicle-footprint \.sel-line \{[^}]*stroke: #ffb300;[^}]*calc\(3px/);
  // Both pins of a vehicle open its sheet: the footprint (vm-) and the badge (vb-).
  const veh = fn('updateVehicles');
  assert.match(veh, /addTapListener\(el, \(\) => openMapDetail\('vehicle', v\.id\)\);/);
  assert.match(veh, /addTapListener\(bp, /);
});
