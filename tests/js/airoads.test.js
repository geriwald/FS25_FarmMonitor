// Run from the repository root: node --test tests/js/airoads.test.js
// Spec: docs/specs/2026-11-28-map-ai-roads-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/airoads.js');

// One discreet colour for every worker road (Lead, 2026-11-29: a colour per
// road part meant nothing to the player): AutoDrive's own course colour on
// the game map, linear (0.3, 0.5, 0.56) in FS25_AutoDrive scripts/AutoDrive.lua
// (AutoDrive.drawRouteOnMap), shown in sRGB.
test('every worker road takes AutoDrive\'s course colour', () => {
  assert.equal(A.ROAD_COLOR, '#95bcc5');
});

test('pathD draws a spline as one SVG path in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  assert.equal(A.pathD([[0, 0], [10, 4], [20, 0]], toMap), 'M0.0,0.0L5.0,2.0L10.0,0.0');
  assert.equal(A.pathD([], toMap), '');
});

const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
test('the map and its legend draw the roads in that one colour, the tooltip names the road', () => {
  const render = html.match(/function renderAIRoads\([\s\S]*?\n\}\n/)[0];
  assert.match(render, /add\('ai-road', AIRoads\.ROAD_COLOR, s, t\('map\.aiRoads\.tooltip', \{ name: s\.name, n: s\.part \}\)\)/);
  const reg = html.match(/mapLayers\.register\(\{\s*id: 'ai-roads',[\s\S]*?\n\}\);/)[0];
  // The fallback branch of the legend, when the savegame has no AutoDrive network.
  assert.match(reg, /: \[\[_symLine\(`2px solid \$\{AIRoads\.ROAD_COLOR\}`\), _layerName\('ai-roads'\)\]\]/);
  assert.doesNotMatch(html, /AIRoads\.(partColor|legendParts)/);
});
