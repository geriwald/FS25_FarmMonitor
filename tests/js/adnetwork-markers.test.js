// Run from the repository root: node --test tests/js/adnetwork-markers.test.js
// AutoDrive destinations on the Map view
// (spec: docs/specs/2026-11-30-map-autodrive-network-design.md, addendum 2026-12-02).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const AD = require('../../Server/static/lib/adnetwork.js');

test('the destination pin is dark with a white outline and a white dot', () => {
  const svg = AD.markerPinSvg(14);
  assert.match(svg, /^<svg width="14" height="19"/);
  assert.match(svg, new RegExp(`fill="${AD.MARKER.color}"`));
  assert.match(svg, /stroke="#ffffff"/);
  assert.match(svg, /<circle [^>]*fill="#ffffff"/);
  assert.equal(AD.MARKER.color.toLowerCase() < '#40', true, 'a dark body');
});

test('the pin tip lands on the node', () => {
  assert.deepEqual(AD.markerTipOffset(14), { x: -7, y: -19 });
});

test('the pin is smaller than a point of interest', () => {
  assert.equal(AD.markerPx(28), 17);
  assert.ok(AD.markerPx(28) < 28);
});

const m = (name, x, y) => ({ name, x, y });

test('below 2 m per pixel the map shows the pins alone', () => {
  const ms = [m('Farm', 100, 100), m('Silo', 300, 300)];
  // 0.25 map px per metre (2048 m terrain), zoom 1.9: 0.475 px/m, under the threshold.
  assert.deepEqual(AD.namesShown(ms, 0.25, 1.9, 14), [false, false]);
  assert.deepEqual(AD.namesShown(ms, 0.25, 2, 14), [true, true]);
  assert.equal(AD.LABEL_MIN_PX_PER_M, 0.5);
});

test('a name that would overlap an earlier one stays hidden, the earlier in alphabetical order wins', () => {
  // Two destinations 2 map units apart at zoom 4: 8 screen px, names collide.
  const ms = [m('Zeta', 100, 100), m('Alpha', 100, 102)];
  assert.deepEqual(AD.namesShown(ms, 0.25, 4, 14), [false, true]);
  // Far apart: both show.
  assert.deepEqual(AD.namesShown([m('Zeta', 100, 100), m('Alpha', 100, 200)], 0.25, 4, 14), [true, true]);
});

test('a name never covers another pin', () => {
  // B's pin sits just right of A's pin, where A's name would go.
  const ms = [m('A', 100, 100), m('B', 105, 98)];
  const shown = AD.namesShown(ms, 0.25, 4, 14);
  assert.equal(shown[0], false);
  assert.equal(shown[1], true);
});

test('the name box sits right of the pin, at the height of its head', () => {
  const b = AD.labelBox(0, 0, 'Farm', 14);
  assert.ok(b.x0 > 7, 'starts right of the pin');
  assert.ok(b.y0 < -10 && b.y1 > -19 && b.y1 < 0, 'beside the head, above the tip');
  assert.ok(AD.labelBox(0, 0, 'A much longer destination name', 14).x1 > b.x1);
});

const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
const fnBlock = name => { const r = html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`)); return r && r[0]; };

test('a Destinations sub-layer under the road layer, on by default, only with the AutoDrive network', () => {
  const reg = html.match(/mapLayers\.register\(\{\s*id: 'ad-markers',[\s\S]*?\n\}\);/);
  assert.ok(reg, 'ad-markers registered');
  assert.match(reg[0], /parent: 'ai-roads'/);
  assert.match(reg[0], /defaultOn: true/);
  assert.match(reg[0], /labelKey: 'map\.layer\.adMarkers'/);
  assert.match(reg[0], /available: \(\) => !!adNetState\.data/);
  assert.match(reg[0], /hide-ad-markers/);
  assert.match(html, /#layer-ai-roads\.hide-ad-markers \.ad-marker \{ display: none; \}/);
});

test('the network draws a pin per destination with its name and a tooltip', () => {
  const r = fnBlock('renderADMarkers');
  assert.ok(r, 'renderADMarkers');
  assert.match(r, /ADNetwork\.markerPinSvg\(/);
  assert.match(r, /classList\.add\('ad-marker'\)/);
  assert.match(r, /t\('map\.adMarker\.tooltip', \{ group: [^,]+, id: [^}]+\}\)/);
  assert.match(fnBlock('renderADNetwork'), /renderADMarkers\(g, ctx\)/);
});

test('every zoom keeps the pins screen-sized and re-decides which names fit', () => {
  const t = fnBlock('applyMapTransform');
  assert.match(t, /\.ad-marker/);
  assert.match(t, /_applyADMarkerNames\(\)/);
  assert.match(fnBlock('_applyADMarkerNames'), /ADNetwork\.namesShown\(/);
});

test('every language names the Destinations sub-layer and the tooltip', () => {
  for (const f of fs.readdirSync('Server/static/i18n')) {
    const mm = JSON.parse(fs.readFileSync(`Server/static/i18n/${f}`, 'utf8')).map;
    assert.ok(mm.layer.adMarkers, `${f}: map.layer.adMarkers`);
    assert.ok(mm.adMarker && /\{\{group\}\}/.test(mm.adMarker.tooltip) && /\{\{id\}\}/.test(mm.adMarker.tooltip), `${f}: map.adMarker.tooltip`);
  }
});
