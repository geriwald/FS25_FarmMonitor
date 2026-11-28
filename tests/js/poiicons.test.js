// Run from the repository root: node --test tests/js/poiicons.test.js
// Point-of-interest pins (option A of the 2026-11-28 board, chosen by Géraud):
// a pin whose tip marks the place, colour by kind of place.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/poiicons.js');
const V = require('../../Server/static/lib/vehicleicons.js');

test('every hotspot type maps to a kind of place, unknown ones to other', () => {
  assert.equal(P.kindOf('SELLING_STATION'), 'sell');
  assert.equal(P.kindOf('PRODUCTION_POINT'), 'prod');
  for (const t of ['COW', 'PIG', 'SHEEP', 'CHICKEN', 'HORSE', 'GOOSE', 'RABBIT', 'BEE']) assert.equal(P.kindOf(t), 'farm', t);
  for (const t of ['FUEL', 'SHOP', 'NOPE', undefined]) assert.equal(P.kindOf(t), 'other', String(t));
});

test('one colour per kind of place, husbandry all in one magenta', () => {
  assert.equal(P.KINDS.farm.color, '#db2777');
  assert.equal(P.colorOf('COW'), P.colorOf('CHICKEN'));
  assert.notEqual(P.colorOf('SELLING_STATION'), P.colorOf('PRODUCTION_POINT'));
});

test('the pictogram keeps a contrast of at least 4.5 on its pin', () => {
  for (const k of Object.keys(P.KINDS)) assert.equal(P.KINDS[k].ink, V.inkOn(P.KINDS[k].color), k);
  assert.equal(P.KINDS.other.ink, '#1c1917');
});

test('pin markup is inline-fill SVG with the pictogram inside', () => {
  const svg = P.pinSvg('COW', 26, '<svg viewBox="0 0 512 512"><path d="M0 0"/></svg>');
  assert.ok(!/<style|class=/.test(svg));
  assert.match(svg, /^<svg [^>]*width="26"/);
  assert.ok(svg.includes('#db2777') && svg.includes('M0 0'));
});

test('the tip sits exactly on the place: anchor offset of the pin', () => {
  const a = P.tipOffset(26);
  // viewBox 0 -1 32 42, tip at (16, 39): 40/42 of the height above, half the width left
  assert.equal(a.x, -13);
  assert.ok(Math.abs(a.y - -Math.round(26 * 42 / 32) * (40 / 42)) < 1e-9, 'tip on the place, height in whole pixels');
});

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the dashboard draws every place with the same pin component', () => {
  assert.ok(html.indexOf('<script src="/lib/poiicons.js"></script>') > 0);
  const fn = html.match(/function renderHotspotPins\([\s\S]*?\n\}/)[0];
  assert.match(fn, /poiPin\(hs\.type, pinPx, false\)/);
  assert.match(fn, /PoiIcons\.tipOffset\(pinPx\)/, 'tip anchored on the place');
  assert.ok(!/setAttribute\('rx'/.test(fn), 'no more square tiles');
  assert.match(html, /function husbandryIconHtml\(type\) \{\s*return poiPin\(type, ICON_PX\.\w+\);/);
});

test('a titled place pin carries <title> and aria-label', () => {
  const s = P.pinSvg('CHICKEN', 32, '', 'Place · Livestock · Chickens');
  assert.match(s, /role="img" aria-label="Place · Livestock · Chickens"/);
  assert.match(s, /<title>Place · Livestock · Chickens<\/title>/);
});
