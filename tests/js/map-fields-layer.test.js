// Run from the repository root: node --test tests/js/map-fields-layer.test.js
// The Fields layer draws the worked ground; the map's planned field polygons
// are only a dotted watermark, a sub-layer off by default
// (spec: docs/specs/2026-11-28-map-layers-panel-design.md, decision 10).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const M = require('../../Server/static/lib/maplayers.js');

const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
const registerBlock = id => {
  const m = html.match(new RegExp(`mapLayers\\.register\\(\\{\\s*id: '${id}',[\\s\\S]*?\\n\\}\\);`));
  return m && m[0];
};

test('Worked ground is no longer a sub-layer: it is what Fields draws', () => {
  assert.equal(registerBlock('groundfields'), null);
  assert.match(html, /<g id="layer-groundfields"[^>]*data-layer-of="fields"/);
});

test("the map's planned outlines are a sub-layer of Fields, off by default", () => {
  const b = registerBlock('field-polygons');
  assert.ok(b, 'field-polygons layer not registered');
  assert.match(b, /parent: 'fields'/);
  assert.match(b, /defaultOn: false/);
});

test('with Fields on and the planned outlines off, only the worked ground shows', () => {
  const r = M.createRegistry();
  r.register({ id: 'fields', group: 'land', order: 40, defaultOn: true, labelKey: 'f' });
  r.register({ id: 'field-polygons', group: 'land', order: 41, defaultOn: false, labelKey: 'p', parent: 'fields' });
  const s = r.defaults();
  assert.equal(r.isVisible(s, 'fields'), true);
  assert.equal(r.isVisible(s, 'field-polygons'), false);
  s['field-polygons'].on = true;
  s.fields.on = false;
  assert.equal(r.isVisible(s, 'field-polygons'), false, 'the watermark follows Fields');
  assert.equal(r.pfClipTarget(s), 'farmlands');
});
