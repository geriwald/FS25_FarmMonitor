// Run from the repository root: node --test tests/js/croplayer.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/croplayer.js');

const fieldsData = {
  fields: [
    { id: '51', farmlandId: 51, owned: true, cx: 10, cz: 20, fieldArea: 0.58, fruitType: 'WHEAT', fruitTitle: 'Wheat', growthStage: 3 },
    { id: '52', farmlandId: 52, owned: true, cx: 30, cz: 40, fieldArea: 1.1, fruitType: '', fruitTitle: '' },
    { id: '60', farmlandId: 60, owned: false, cx: 0, cz: 0 },
    { id: '53', farmlandId: 53, owned: true, cx: 5, cz: 5, fieldArea: 1.5, fruitType: 'CANOLA', fruitTitle: 'Canola', harvestReady: true },
  ],
  playerMadeFields: [
    { id: '55', farmlandId: 55, owned: true, playerMade: true, cx: -100, cz: 50, area: 4.66, fruitType: 'MAIZE', fruitTitle: 'Maize', withered: true },
    { id: '56', farmlandId: 56, owned: true, playerMade: true, fruitType: '' },
  ],
};

test('cropMarkers lists every own field with a crop, map or player-made', () => {
  const m = C.cropMarkers(fieldsData);
  assert.deepEqual(m.map(x => x.farmlandId), [51, 53, 55]);
  assert.deepEqual(m[0], { farmlandId: 51, crop: 'wheat', title: 'Wheat', state: 'growing', x: 10, z: 20, areaHa: 0.58 });
  assert.equal(m[2].areaHa, 4.66, 'player-made fields use the farmland area');
  assert.equal(m[2].state, 'withered');
  assert.deepEqual(C.cropMarkers(null), []);
});

test('stateKey names the growth state, most urgent first', () => {
  assert.equal(C.stateKey({ withered: true, harvestReady: true }), 'withered');
  assert.equal(C.stateKey({ harvestReady: true }), 'harvestReady');
  assert.equal(C.stateKey({ needsPreparation: true }), 'needsPreparation');
  assert.equal(C.stateKey({ cut: true }), 'cut');
  assert.equal(C.stateKey({}), 'growing');
});

test('markerVisible hides the marker when the field is smaller on screen than it', () => {
  // 1 ha is 100 m across; at 0.5 px per metre and zoom 1 that is 50 px.
  assert.equal(C.markerVisible(1, 0.5, 1, 20), true);
  assert.equal(C.markerVisible(1, 0.5, 0.3, 20), false);
  assert.equal(C.markerVisible(0.01, 0.5, 30, 20), true);
});

test('markerMarkup draws the validated rounded diamond (Géraud chose B on 2026-11-28)', () => {
  const svg = C.markerMarkup('#ceab4f', '#1c1917', '<path d="M0 0"/>');
  // White halo first, then the shape with a darker outline of the same hue.
  const rects = svg.match(/<rect [^>]*>/g);
  assert.equal(rects.length, 2);
  assert.match(rects[0], /x="4\.6" y="4\.6" width="22\.8" height="22\.8" rx="4\.5" transform="rotate\(45 16 16\)"/);
  assert.match(rects[0], /fill="none" stroke="#ffffff" stroke-width="3\.4" stroke-opacity="0\.85"/);
  assert.match(rects[1], /fill="#ceab4f" stroke="#715e2b" stroke-width="1\.6"/);
  assert.match(svg, /<g transform="translate\(7\.6 7\.6\) scale\(0\.7\)" color="#1c1917" fill="currentColor"><path d="M0 0"\/><\/g>/);
  // Off the map, no halo.
  assert.equal(C.markerMarkup('#ceab4f', '#1c1917', '', { halo: false }).match(/<rect /g).length, 1);
});

test('labelRow centres the marker and the field label as one row', () => {
  // Marker 24 px, gap 4 px, label 40 px: the row is 68 px wide, centred on 0.
  const r = C.labelRow(40, 24, 4);
  assert.equal(r.markerDx, -22);
  assert.equal(r.textDx, 14);
  // Left edge of the marker and right edge of the label are symmetric.
  assert.equal(r.markerDx - 12, -(r.textDx + 20));
});
