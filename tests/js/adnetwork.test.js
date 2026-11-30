// Run from the repository root: node --test tests/js/adnetwork.test.js
// Spec: docs/specs/2026-11-30-map-autodrive-network-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const AD = require('../../Server/static/lib/adnetwork.js');

test('two colours only, one per class, none for direction', () => {
  assert.deepEqual(Object.keys(AD.CLASSES).sort(), ['main', 'secondary']);
  assert.equal(AD.CLASSES.main.color, '#8fb8ff');
  assert.equal(AD.CLASSES.secondary.color, '#ffb366');
});

test('the secondary roads draw above the main ones', () => {
  assert.deepEqual(AD.DRAW_ORDER, ['main', 'secondary']);
});

test('segmentsD draws every connection of a class as one path of M/L segments', () => {
  const nodes = [0, 0, 10, 4, 20, 0];
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  assert.equal(AD.segmentsD(nodes, [0, 1, 1, 2], toMap), 'M0,0L5,2M5,2L10,0');
  assert.equal(AD.segmentsD(nodes, [], toMap), '');
});

test('segmentsD keeps a hundredth of a map unit', () => {
  const toMap = x => ({ x: x / 3, y: 0 });
  assert.equal(AD.segmentsD([0, 0, 1, 0], [0, 1], toMap), 'M0,0L0.33,0');
});

test('a lane width in metres becomes map units: the overview covers twice the terrain', () => {
  // 2048 m terrain on a 1024-unit map: one unit is 4 m.
  assert.equal(AD.metresToMap(4, 2048, 1024), 1);
  assert.equal(AD.metresToMap(3, 4096, 1024), 0.375);
});

test('lanes are a real road width, with a screen floor when zoomed out', () => {
  assert.equal(AD.CLASSES.main.laneM, 4);
  assert.equal(AD.CLASSES.secondary.laneM, 2);
  assert.equal(AD.CLASSES.main.minPx, 2);
  assert.equal(AD.CLASSES.secondary.minPx, 1);
  assert.equal(AD.CLASSES.secondary.laneM * 2, AD.CLASSES.main.laneM);
});

test('the road layer reads AutoDrive when the network exists, else the worker roads', () => {
  assert.equal(AD.roadLabelKey(true), 'map.layer.adRoads');
  assert.equal(AD.roadLabelKey(false), 'map.layer.aiRoads');
});

test('the legend symbol is a thick round line under the group opacity', () => {
  const sym = AD.legendSymbol('#8fb8ff');
  assert.match(sym, /<g opacity="0\.7">/);
  assert.match(sym, /stroke="#8fb8ff"/);
  assert.match(sym, /stroke-linecap="round"/);
  assert.match(sym, /stroke-width="6"/);
  assert.match(AD.legendSymbol('#ffb366', AD.CLASSES.secondary.laneM), /stroke-width="3"/);
  assert.doesNotMatch(sym.replace('<g opacity="0.7">', ''), /opacity/);
});

const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
test('the map draws one opaque path per class inside a translucent group', () => {
  const render = html.match(/function renderADNetwork\([\s\S]*?\n\}\n/)[0];
  assert.match(render, /setAttribute\('opacity', String\(ADNetwork\.GROUP_OPACITY\)\)/);
  assert.match(render, /ADNetwork\.segmentsD\(d\.nodes, d\[cls\], ctx\.toMap\)/);
  assert.doesNotMatch(render, /stroke-opacity/);
  const css = html.match(/#layer-ai-roads \.ad-road[^}]*\}/)[0];
  assert.match(css, /stroke-linecap: round/);
  assert.match(css, /stroke-linejoin: round/);
  assert.match(css, /pointer-events: none/);
});

test('the road layer keeps one toggle and switches its legend to the two road classes', () => {
  const reg = html.match(/mapLayers\.register\(\{\s*id: 'ai-roads',[\s\S]*?\n\}\);/)[0];
  assert.match(reg, /available: \(\) => !!\(aiRoadsState\.data \|\| adNetState\.data\)/);
  assert.match(reg, /t\('map\.legendItem\.adRoadMain'\)/);
  assert.match(reg, /t\('map\.legendItem\.adRoadSecondary'\)/);
  assert.doesNotMatch(html, /id: 'ad-roads'/);
});

const fs = require('node:fs');
test('every language names the AutoDrive roads and their two classes', () => {
  for (const f of fs.readdirSync('Server/static/i18n')) {
    const m = JSON.parse(fs.readFileSync(`Server/static/i18n/${f}`, 'utf8')).map;
    assert.ok(m.layer.adRoads, `${f}: map.layer.adRoads`);
    assert.ok(m.legendItem.adRoadMain && m.legendItem.adRoadSecondary, `${f}: map.legendItem.adRoadMain/adRoadSecondary`);
  }
});
