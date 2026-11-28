// Run from the repository root: node --test tests/js/footprint.test.js
// Vehicle footprints (spec: docs/specs/2026-11-28-vehicle-footprints-design.md).
// The pin frame before rotation points forward to -y; the game box is centred at
// (widthOffset, lengthOffset) in the root node frame, X to the vehicle's left.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../Server/static/lib/footprint.js');

const tractor = { width: 2.75, length: 5.4, widthOffset: 0, lengthOffset: -0.26 };

test('footprintRect scales the box and centres it on the offsets', () => {
  const r = F.footprintRect(tractor, 0.25);
  assert.equal(r.w, 0.6875);
  assert.equal(r.h, 1.35);
  assert.equal(r.x, -0.6875 / 2);
  assert.ok(Math.abs(r.y - (0.065 - 0.675)) < 1e-9, `y ${r.y}`);
});

test('footprintRect maps a sideways offset to -x', () => {
  const r = F.footprintRect({ width: 2, length: 4, widthOffset: 1, lengthOffset: 0 }, 1);
  assert.equal(r.x + r.w / 2, -1);
});

test('footprintRect returns null without a usable size', () => {
  assert.equal(F.footprintRect(null, 1), null);
  assert.equal(F.footprintRect({ width: 0, length: 4 }, 1), null);
  assert.equal(F.footprintRect({ width: 3 }, 1), null);
});

test('showFootprint switches when the narrow side reaches 5 screen pixels', () => {
  // narrow side 2.75 m × 0.25 px/m = 0.6875 svg px → threshold zoom 7.27…
  assert.equal(F.FOOTPRINT_MIN_PX, 5);
  assert.equal(F.showFootprint(tractor, 0.25, 7.2), false);
  assert.equal(F.showFootprint(tractor, 0.25, 7.3), true);
  assert.equal(F.showFootprint({ width: 8, length: 2, widthOffset: 0, lengthOffset: 0 }, 1, 2.5), true);
  assert.equal(F.showFootprint({ width: 8, length: 2, widthOffset: 0, lengthOffset: 0 }, 1, 2.4), false);
  assert.equal(F.showFootprint(null, 0.25, 30), false);
});

test('chevronPoints puts the tip at the front of the rectangle, inside it', () => {
  const r = F.footprintRect(tractor, 1);
  const pts = F.chevronPoints(r).split(' ').map(p => p.split(',').map(Number));
  assert.equal(pts.length, 3);
  const [tip, a, b] = pts;
  assert.ok(tip[1] < a[1] && tip[1] < b[1], 'tip is the frontmost point (smallest y)');
  assert.ok(Math.abs(tip[0] - (r.x + r.w / 2)) < 1e-9, 'tip on the centre line');
  for (const [x, y] of pts) {
    assert.ok(x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h, `point ${x},${y} inside`);
  }
});

test('sizeSignature changes with the size and is empty without one', () => {
  assert.equal(F.sizeSignature(null), '');
  assert.notEqual(F.sizeSignature(tractor), F.sizeSignature({ ...tractor, length: 6 }));
  assert.equal(F.sizeSignature(tractor), F.sizeSignature({ ...tractor }));
});

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the dashboard loads the footprint module before its main script', () => {
  const lib = html.indexOf('<script src="/lib/footprint.js"></script>');
  assert.ok(lib > 0, 'script tag missing');
  assert.ok(lib < html.indexOf('function updateVehicles('), 'module loaded after use');
});

test('footprint outlines keep their screen width at every zoom', () => {
  assert.match(html, /\.vehicle-footprint rect \{[^}]*stroke-width: calc\(0\.6px \/ var\(--map-zoom, 1\)\);/);
});

test('zooming re-evaluates which of icon or footprint shows', () => {
  const fn = html.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/);
  assert.ok(fn, 'applyMapTransform not found');
  assert.match(fn[1], /\.vehicle-footprint'\)\.forEach\(applyFootprintVisibility\)/);
});

test('the map publishes its zoom for the stroke widths', () => {
  const fn = html.match(/function applyMapTransform\(\) \{([\s\S]*?)\n\}/);
  assert.match(fn[1], /setProperty\('--map-zoom'/);
});

test('paintOrder draws the larger footprint underneath', () => {
  const sz = (w, l) => ({ width: w, length: l, widthOffset: 0, lengthOffset: 0 });
  // cutter (12 x 1.8) on its cutter trailer (3 x 13): trailer below, cutter on top
  assert.deepEqual(F.paintOrder([{ id: 'cutter', size: sz(12, 1.8) }, { id: 'trailer', size: sz(3, 13) }]), ['trailer', 'cutter']);
  // pallet on a flatbed
  assert.deepEqual(F.paintOrder([{ id: 'pallet', size: sz(1.2, 0.8) }, { id: 'flatbed', size: sz(2.5, 8) }]), ['flatbed', 'pallet']);
});

test('paintOrder keeps input order on equal areas and puts unsized vehicles on top', () => {
  const s = { width: 3, length: 6, widthOffset: 0, lengthOffset: 0 };
  assert.deepEqual(F.paintOrder([{ id: 'a', size: s }, { id: 'b', size: s }, { id: 'c', size: s }]), ['a', 'b', 'c']);
  assert.deepEqual(F.paintOrder([{ id: 'nosize', size: null }, { id: 'big', size: s }]), ['big', 'nosize']);
});

test('paintOrder leaves a tractor and its towed tool both drawn', () => {
  const o = F.paintOrder([{ id: 'tractor', size: { width: 2.95, length: 5.5 } }, { id: 'mower', size: { width: 11, length: 2.5 } }]);
  assert.deepEqual([...o].sort(), ['mower', 'tractor']);
});

test('updateVehicles stacks the pins with paintOrder', () => {
  const fn = html.match(/function updateVehicles\([\s\S]*?\n\}/)[0];
  assert.match(fn, /applyPaintOrder\(layer, sizeById\)/);
  assert.match(html, /function applyPaintOrder\(layer, sizeById\) \{[\s\S]*?Footprint\.paintOrder\(/);
});

// Géraud via the Lead, 2026-11-29: the heading chevron is filled for a
// self-propelled vehicle, an outline only for a trailer or a tool.
test('chevronFilled: filled for self-propelled vehicles, outline for trailers and tools', () => {
  assert.equal(F.chevronFilled('auto'), true);
  assert.equal(F.chevronFilled('trailer'), false);
  assert.equal(F.chevronFilled('tool'), false);
});

test('the map and the legend draw the hollow chevron for non self-propelled vehicles', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /if \(!Footprint\.chevronFilled\(family\)\) chevron\.classList\.add\('hollow'\);/);
  assert.match(html, /\.vehicle-footprint polygon\.hollow \{ fill: none;[^}]*stroke: #000;/);
  assert.match(html, /buildFootprint\(size, color, svgPxPerM, fn\?\.family\)/);
  assert.match(html, /<polygon points="3,6 7,3\.5 7,8\.5" fill="none" stroke="#000"/, 'legend: the hollow chevron beside the filled one');
});
