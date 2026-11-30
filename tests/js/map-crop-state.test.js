// Run from the repository root: node --test tests/js/map-crop-state.test.js
// Fields draws only the worked-ground outline; the crop state is its own
// data layer, on by default, filling the fields under the outlines
// (spec: docs/specs/2026-11-28-map-layers-panel-design.md, decision 11).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const M = require('../../Server/static/lib/maplayers.js');

const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
const block = (re) => { const m = html.match(re); return m && m[0]; };
const registerBlock = id => block(new RegExp(`mapLayers\\.register\\(\\{\\s*id: '${id}',[\\s\\S]*?\\n\\}\\);`));
const fnBlock = name => block(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));

test('Fields has no fill: its outlines and map polygons are drawn empty', () => {
  const ground = fnBlock('renderGroundFields');
  assert.ok(ground, 'renderGroundFields not found');
  assert.match(ground, /setAttribute\('fill', 'none'\)/);
  assert.doesNotMatch(ground, /fieldFill/);
  const polys = fnBlock('renderFieldPolygons');
  assert.doesNotMatch(polys, /_fieldGrowthColor/);
});

test('Crop state is its own soil layer, on by default, with opacity and the growth legend', () => {
  const b = registerBlock('crop-state');
  assert.ok(b, 'crop-state layer not registered');
  assert.match(b, /group: 'soil'/);
  assert.match(b, /defaultOn: true/);
  assert.match(b, /opacity: true/);
  assert.doesNotMatch(b, /parent:/);
  assert.match(b, /legend: \(\) => \(\{ sub: _layerName\('crop-state'\)/);
  // Solid state colours (Lead, 2026-11-29: stepped layers are solid, the slider sets the group opacity).
  assert.match(fnBlock('renderCropStateFill'), /_cropStateFill\(/);
});

test('the original field boundaries say what they are', () => {
  assert.match(registerBlock('field-polygons'), /tipKey: 'map\.layer\.fieldPolygonsTip'/);
});

test('crop state shows with Fields off, and Fields shows without crop state', () => {
  const r = M.createRegistry();
  r.register({ id: 'crop-state', group: 'soil', order: 15, defaultOn: true, labelKey: 'c', opacity: true });
  r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'f' });
  const s = r.defaults();
  s.fields.on = false;
  assert.equal(r.isVisible(s, 'crop-state'), true);
  s.fields.on = true;
  s['crop-state'].on = false;
  assert.equal(r.isVisible(s, 'fields'), true);
  assert.deepEqual(r.layers().map(l => l.id), ['crop-state', 'fields'], 'the fill draws under the outlines');
});

// The crop raster follows each live crop scan: the server announces it on
// /api/events as "cropLive" (spec: 2026-11-30-map-crop-state-live-design.md,
// decision 9), handled before the map view's 30 s reload throttle.
test('a finished live crop scan refetches the crop raster at once', () => {
  const sse = block(/es\.onmessage = e => \{[\s\S]*?\n {2}\};/);
  assert.ok(sse, 'SSE handler not found');
  const crop = sse.indexOf("e.data === 'cropLive'");
  assert.ok(crop >= 0, 'no cropLive message handling');
  assert.ok(crop < sse.indexOf("e.data !== 'update'"), 'cropLive is handled before the update filter');
  assert.match(sse, /e\.data === 'cropLive'[\s\S]*?mapLayerVisible\('crop-state'\)[\s\S]*?renderCropState\([^;]*, true\);/);
});

test('without a live scan the crop raster is polled only for a game save, every 30 s', () => {
  const fn = block(/async function renderCropState\([\s\S]*?\n\}\n/);
  assert.match(fn, /_cropRasterAt > 30000/);
});
