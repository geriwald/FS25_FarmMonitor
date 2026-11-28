// Run from the repository root: node --test tests/js/viewstate.test.js
// The current view survives a reload (URL hash, then localStorage), and the
// map keeps its centre and zoom per map.
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../Server/static/lib/viewstate.js');

const known = ['home', 'map', 'fields', 'husbandries'];

test('the start view: the URL hash first, then the stored view, then home', () => {
  assert.equal(V.startView('#map', 'fields', known), 'map');
  assert.equal(V.startView('', 'fields', known), 'fields');
  assert.equal(V.startView('#nope', 'fields', known), 'fields', 'an unknown hash falls back');
  assert.equal(V.startView('', 'gone', known), 'home', 'an unknown stored view falls back');
  assert.equal(V.startView(null, null, known), 'home');
  assert.equal(V.viewFromHash('#husbandries', known), 'husbandries');
  assert.equal(V.viewFromHash('#map?x=1', known), 'map', 'extra after the view is ignored');
});

test('the map position is kept per map, as a centre in map pixels and a zoom', () => {
  assert.notEqual(V.mapViewKey('MapAlpine'), V.mapViewKey('MapUS'));
  assert.equal(V.mapViewKey(null), V.mapViewKey(undefined));
  // A 1000×600 container, zoom 4, panned so that map pixel (300, 200) is centred.
  const pan = V.panFor({ cx: 300, cy: 200, zoom: 4 }, 1000, 600);
  assert.deepEqual(pan, { panX: 500 - 1200, panY: 300 - 800 });
  const view = V.viewOf(pan.panX, pan.panY, 4, 1000, 600);
  assert.deepEqual(view, { cx: 300, cy: 200, zoom: 4 });
  assert.deepEqual(V.decodeMapView(V.encodeMapView(view)), view);
  // Another container size keeps the same centre.
  assert.deepEqual(V.viewOf(V.panFor(view, 1400, 900).panX, V.panFor(view, 1400, 900).panY, 4, 1400, 900), view);
});

test('a broken or out-of-range position is ignored', () => {
  assert.equal(V.decodeMapView('{bad'), null);
  assert.equal(V.decodeMapView(null), null);
  assert.equal(V.decodeMapView(JSON.stringify({ cx: 'a', cy: 1, zoom: 2 })), null);
  assert.equal(V.decodeMapView(JSON.stringify({ cx: 5000, cy: 1, zoom: 2 })), null);
  assert.equal(V.decodeMapView(JSON.stringify({ cx: 5, cy: 1, zoom: 0 })), null);
});

test('centring on a field from a card wins over the kept position', () => {
  assert.equal(V.mapStart(true, { cx: 1, cy: 1, zoom: 2 }), 'focus');
  assert.equal(V.mapStart(false, { cx: 1, cy: 1, zoom: 2 }), 'saved');
  assert.equal(V.mapStart(false, null), 'default');
});

test('writes are throttled while panning and zooming', () => {
  assert.equal(V.shouldSave(1000, 0, 500), true);
  assert.equal(V.shouldSave(1200, 1000, 500), false);
  assert.equal(V.shouldSave(1500, 1000, 500), true);
});

test('the dashboard wires the view and the map position through ViewState', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /showView\(ViewState\.startView\(location\.hash, _lsGet\('fm_view'\), _knownViews\(\)\), \{ replace: true \}\)/);
  assert.match(html, /window\.addEventListener\('popstate', followHash\)/);
  assert.match(html, /_lsSet\('fm_view', name\)/);
  assert.match(html, /_restoreMapView\(\);\n    initMapLayers\(\);/);
  assert.match(html, /ViewState\.mapStart\(_mapFocusPending, saved\)/);
  assert.match(html, /_mapFocusPending = !!fr;\n  showView\('map'\);/);
});
