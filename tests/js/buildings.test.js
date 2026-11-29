// Run from the repository root: node --test tests/js/buildings.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../../Server/static/lib/buildings.js');

test('ownerOf tells the player, the map and other farms apart', () => {
  assert.equal(B.ownerOf({ farmId: 1 }, 1), 'own');
  assert.equal(B.ownerOf({ farmId: 0 }, 1), 'map');
  assert.equal(B.ownerOf({}, 1), 'map');
  assert.equal(B.ownerOf({ farmId: 3 }, 1), 'other');
});

test('owner colours come from the shared ownership palette; the fill is neutral', () => {
  const { OWNERSHIP_COLORS } = require('../../Server/static/lib/ownership.js');
  assert.equal(B.OWNER_COLORS.own, OWNERSHIP_COLORS.own);
  assert.equal(B.OWNER_COLORS.other, OWNERSHIP_COLORS.other);
  assert.equal(B.OWNER_COLORS.map, OWNERSHIP_COLORS.map);
  assert.ok(!/4ade80/i.test(Object.values(B.OWNER_COLORS).join()), 'green is kept for fields');
  assert.equal(B.BUILDING_FILL, '#8a7a66');
});

const quad = (x0, z0, x1, z1) => [x0, z0, x1, z0, x1, z1, x0, z1];
const ringArea = ring => { let a = 0; for (let i = 0; i < ring.length; i += 2) { const j = (i + 2) % ring.length; a += ring[i] * ring[j + 1] - ring[j] * ring[i + 1]; } return Math.abs(a) / 2; };

test('unionOutline merges overlapping quads into their real outline, not a hull', () => {
  const rings = B.unionOutline([quad(0, 0, 20, 10), quad(0, 0, 10, 30)]);
  assert.equal(rings.length, 1);
  const a = ringArea(rings[0]);
  assert.ok(Math.abs(a - 400) < 8, `L-shaped area ${a}; a convex hull would be about 500`);
});

test('unionOutline keeps separate bodies apart and a courtyard as a hole', () => {
  assert.equal(B.unionOutline([quad(0, 0, 10, 10), quad(30, 0, 40, 10)]).length, 2);
  const court = B.unionOutline([quad(0, 0, 30, 5), quad(0, 25, 30, 30), quad(0, 0, 5, 30), quad(25, 0, 30, 30)]);
  assert.equal(court.length, 2, 'outer outline + courtyard hole');
});

test('unionOutline simplifies a rotated rectangle to a few corners', () => {
  const c = Math.cos(0.5), s = Math.sin(0.5);
  const rot = (x, z) => [x * c - z * s, x * s + z * c];
  const rings = B.unionOutline([[...rot(0, 0), ...rot(30, 0), ...rot(30, 12), ...rot(0, 12)]]);
  assert.equal(rings.length, 1);
  assert.ok(rings[0].length / 2 <= 8, `${rings[0].length / 2} corners`);
  assert.ok(Math.abs(ringArea(rings[0]) - 360) < 15);
  assert.deepEqual(B.unionOutline([]), []);
});

test('a round silo made of radial quads draws as one filled disc', () => {
  const rim = k => [10 * Math.cos(k * Math.PI / 4), 10 * Math.sin(k * Math.PI / 4)];
  const quads = [];
  for (let k = 0; k < 8; k++) quads.push([0, 0, ...rim(k), ...rim(k + 1), 0, 0]);
  const rings = B.unionOutline(quads);
  assert.equal(rings.length, 1, 'one outline, no star and no hole');
});

// Oracle (cow barn GEA): two covered bodies side by side under one roof line
// plus a canopy from a paint area; the merged outline must contain both bodies.
test('the cow barn oracle: the merged outline contains both main bodies', () => {
  const bodies = [quad(0, 0, 70, 30), quad(0, 34, 70, 64)];
  const canopy = quad(70, 0, 76, 64);
  const rings = B.unionOutline([...bodies, canopy]);
  const inside = (ring, x, z) => { let ins = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { if ((ring[i + 1] > z) !== (ring[j + 1] > z) && x < (ring[j] - ring[i]) * (z - ring[i + 1]) / (ring[j + 1] - ring[i + 1]) + ring[i]) ins = !ins; } return ins; };
  const covered = (x, z) => rings.filter(r => inside(r, x, z)).length % 2 === 1;
  for (const [x, z] of [[35, 15], [35, 49], [2, 2], [68, 62]]) assert.ok(covered(x, z), `point ${x},${z} of a body is inside`);
  assert.ok(!covered(35, 32), 'the gap between the two bodies stays open');
});

test('outlinePath draws the merged outline as one even-odd path in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  const d = B.outlinePath({ areas: [quad(0, 0, 20, 10)] }, toMap);
  assert.match(d, /^M[\d.]+,[\d.]+(L[\d.]+,[\d.]+){3}Z$/);
});

test('a building without areas gets a fallback square around its position', () => {
  const toMap = (x, z) => ({ x, y: z });
  assert.equal(B.outlinePath({ areas: [], x: 100, z: 50 }, toMap, 4), 'M96.0,46.0L104.0,46.0L104.0,54.0L96.0,54.0Z');
  assert.equal(B.outlinePath({ areas: [] }, toMap), '');
});

test('yardsPath draws the yards, merged, or nothing', () => {
  const toMap = (x, z) => ({ x, y: z });
  assert.match(B.yardsPath({ yards: [quad(0, 0, 10, 10), quad(5, 0, 15, 10)] }, toMap), /^M.*Z$/);
  assert.equal(B.yardsPath({ yards: [] }, toMap), '');
  assert.equal(B.yardsPath({}, toMap), '');
});

test('tooltip names the building and its owner, and flags a missing footprint', () => {
  const t = k => ({ 'map.buildingOwner.own': 'Yours', 'map.buildingNoFootprint': 'no footprint' })[k];
  assert.equal(B.tooltip({ name: 'Cow barn', areas: [[0, 0, 1, 0, 1, 1, 0, 1]] }, 'own', t), 'Cow barn · Yours');
  assert.equal(B.tooltip({ name: 'Scale', areas: [] }, 'own', t), 'Scale · Yours · no footprint');
});

test('signature changes only when the drawn content changes', () => {
  const a = { playerFarmId: 1, buildings: [{ uniqueId: 'x', farmId: 1, areas: [[0, 0, 1, 0, 1, 1, 0, 1]] }] };
  const same = JSON.parse(JSON.stringify(a));
  const sold = { playerFarmId: 1, buildings: [] };
  assert.equal(B.signature(a), B.signature(same));
  assert.notEqual(B.signature(a), B.signature(sold));
  assert.equal(B.signature(null), '');
});

test('building outlines stay thin at every map zoom', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const m = html.match(/#layer-buildings path\.building-body \{([^}]*)\}/);
  assert.ok(m, '#layer-buildings path.building-body rule not found');
  assert.match(m[1], /stroke-width:\s*calc\(\s*0\.8px\s*\/\s*var\(--map-zoom, 1\)\s*\)/);
  const y = html.match(/#layer-buildings path\.building-yards \{([^}]*)\}/);
  assert.ok(y && /stroke: none/.test(y[1]), 'yards are a light fill without a line');
  assert.doesNotMatch(html, /show-yards/, 'yards are drawn with the buildings');
});

test('fencePath draws segments as one SVG path in map coordinates', () => {
  const toMap = (x, z) => ({ x: x / 2, y: z / 2 });
  assert.equal(B.fencePath([[0, 0, 10, 0], [10, 0, 10, 4]], toMap), 'M0.0,0.0L5.0,0.0M5.0,0.0L5.0,2.0');
  assert.equal(B.fencePath([], toMap), '');
  assert.equal(B.fencePath(undefined, toMap), '');
});

test('signature also changes with pens and decorative fences', () => {
  const base = { playerFarmId: 1, buildings: [{ uniqueId: 'a', farmId: 1, areas: [] }], fences: [] };
  const withPen = { ...base, buildings: [{ ...base.buildings[0], fence: [[0, 0, 1, 1]] }] };
  const withDeco = { ...base, fences: [{ uniqueId: 'f', segments: [[0, 0, 1, 1]] }] };
  assert.notEqual(B.signature(base), B.signature(withPen));
  assert.notEqual(B.signature(base), B.signature(withDeco));
});

// A click on a building opens the richest sheet we have for it, by uniqueId:
// production > husbandry > silo or storage > selling station > the building.
test('detailKind picks the sheet of a clicked building, in that order of priority', () => {
  const data = {
    productions: { productions: [{ uniqueId: 'p1', name: 'Hay Silage Production' }] },
    husbandries: { husbandries: [{ uniqueId: 'h1', name: 'Étable', animalType: 'COW' }] },
    silos: { silos: [{ uniqueId: 's1', name: 'Silo de ferme alpine' }, { uniqueId: 'h1', name: 'Étable (lisier)' }] },
    goods: { goods: [{ fillType: 'MILK', title: 'Lait', maxPrice: 1, sellingStations: [{ name: 'Fromagerie', price: 0.9 }] }] },
  };
  const k = (uniqueId, extra = {}) => B.detailKind({ uniqueId, name: 'x', type: 'MISC', ...extra }, data).kind;
  assert.equal(k('p1'), 'production');
  assert.equal(k('h1'), 'husbandry', 'a husbandry wins over its own manure silo');
  assert.equal(k('s1'), 'silo');
  assert.equal(k('z', { type: 'SELLING_STATION', name: 'Fromagerie' }), 'station');
  assert.equal(k('z'), 'building');
  assert.equal(B.detailKind({ uniqueId: 'p1' }, data).production.name, 'Hay Silage Production');
});

test('a click on a building opens its sheet in the map detail panel, through the tap listener', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const render = html.slice(html.indexOf('function renderBuildings'), html.indexOf('\n}\n', html.indexOf('function renderBuildings')));
  assert.match(render, /addTapListener\(el, \(\) => openMapDetail\('building', b\.uniqueId\)\)/);
  const open = html.slice(html.indexOf('function openMapDetail'), html.indexOf('function closeMapDetail'));
  assert.match(open, /Buildings\.detailKind\(/);
  for (const reuse of ['_productionCardHtml(', 'renderHusbandryCard(', '_siloCardHtml(']) assert.ok(open.includes(reuse), reuse);
  assert.match(open, /placeSheetTitle\(b\.type, b\.name, /, 'our pin in the title bar of every place sheet');
  assert.match(open, /goToProduction\(/, 'a production sheet links to its view');
});

// The map sheet's title bar names the building: its line carries the rest.
test('facts are the tooltip without the name', () => {
  const t = k => ({ 'map.buildingOwner.own': 'Yours', 'map.buildingNoFootprint': 'no footprint' })[k] || k;
  assert.equal(B.facts({ name: 'A · B', areas: [] }, 'own', t), 'Yours · no footprint');
  assert.equal(B.facts({ name: 'Barn', areas: [[0, 0, 1, 0, 1, 1, 0, 1]] }, 'own', t), 'Yours');
});
