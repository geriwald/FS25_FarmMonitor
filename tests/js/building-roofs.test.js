// Run from the repository root: node --test tests/js/building-roofs.test.js
// The Map view draws a building's fitted roof instead of its areas' union
// (spec: docs/specs/2026-11-28-map-building-roofs-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../../Server/static/lib/buildings.js');
const RS = require('../../Server/static/lib/roofshapes.js');

const id = (x, z) => ({ x, y: z });
const ringArea = r => { let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += r[i] * r[j + 1] - r[j] * r[i + 1]; } return Math.abs(a) / 2; };
const area = rings => rings.reduce((s, r) => s + ringArea(r), 0);
const quad = (x0, z0, x1, z1) => [x0, z0, x1, z0, x1, z1, x0, z1];

test('overlapping roof rectangles are merged into one outline, not cut by even-odd', () => {
  const rings = B.roofRings([{ rect: quad(0, 0, 20, 10) }, { rect: quad(0, 0, 10, 30) }]);
  assert.equal(rings.length, 1);
  assert.ok(Math.abs(area(rings) - 400) < 8, `L area ${area(rings)}`);
});

test('a roof circle is drawn as a round ring of its radius', () => {
  const [ring] = B.roofRings([{ circle: [5, -5, 6] }]);
  assert.ok(ring.length >= 64, 'smooth enough');
  for (let i = 0; i < ring.length; i += 2) assert.ok(Math.abs(Math.hypot(ring[i] - 5, ring[i + 1] + 5) - 6) < 0.01);
  assert.ok(Math.abs(area([ring]) - Math.PI * 36) < 1.5);
});

test('a convex hull roof is drawn as it is', () => {
  const ring = [0, 0, 10, 0, 5, 8];
  assert.deepEqual(B.roofRings([{ ring }]), [ring]);
});

test('a building with a fitted roof is drawn from the roof, not from its areas', () => {
  const b = { uniqueId: 'b', x: 0, z: 0, areas: [quad(-50, -50, 50, 50)] };
  const roof = [{ rect: quad(0, 0, 10, 6) }];
  const d = B.outlinePath(b, id, 5, roof);
  assert.match(d, /^M/);
  assert.ok(!d.includes('-50.0'), 'the areas are not drawn');
  assert.equal(B.outlinePath(b, id, 5, []), B.outlinePath(b, id), 'no roof: the areas union, as before');
  assert.equal(B.outlinePath(b, id, 5, undefined), B.outlinePath(b, id));
});

test('a building with a roof is not announced as having no footprint', () => {
  const t = k => k;
  assert.ok(B.tooltip({ name: 'Barn' }, 'own', t).includes('map.buildingNoFootprint'));
  assert.ok(!B.tooltip({ name: 'Barn' }, 'own', t, [{ ring: [0, 0, 1, 0, 0, 1] }]).includes('map.buildingNoFootprint'));
});

test('the layer is redrawn when the roofs change', () => {
  const data = { playerFarmId: 1, buildings: [{ uniqueId: 'b', farmId: 1 }] };
  assert.notEqual(B.signature(data, 'r1'), B.signature(data, 'r2'));
  assert.equal(B.signature(data, 'r1'), B.signature(data, 'r1'));
});

test('the synthetic barn scan (committed) becomes one rectangle roof', () => {
  const scan = JSON.parse(fs.readFileSync(path.join(__dirname, '../../Server/testdata/roofs/synthetic_barn.json')));
  const shapes = RS.fit(scan);
  assert.equal(shapes.length, 1);
  assert.ok(shapes[0].rect, JSON.stringify(shapes));
  const a = area(B.roofRings(shapes));
  assert.ok(a > 80 && a < 260, `area ${a}`);
});

// Real in-game scans, kept out of the repository (map-derived geometry):
// copy them from modSettings/FS25_FarmMonitor/roofs/ to Server/testdata/local/roofs/.
const local = path.join(__dirname, '../../Server/testdata/local/roofs');
const real = name => JSON.parse(fs.readFileSync(path.join(local, name)));
const GEA = 'placeable8678c0933d50278f19d3d55758f4a3ae.json';
const COOP = 'placeable3cc8155bad733ceb90c403f141bda299.json';
const SILO = 'placeablee98c34c360637f89fa535362771de599.json';
const skip = !fs.existsSync(path.join(local, GEA)) && 'Server/testdata/local/roofs absent (map-derived, not committed)';

test('the GEA cow barn becomes its barn and annex rectangles, about the size of its body', { skip }, () => {
  const shapes = RS.fit(real(GEA));
  assert.ok(shapes.length >= 1 && shapes.length <= 3 && shapes.every(s => s.rect), JSON.stringify(shapes));
  const rings = B.roofRings(shapes);
  assert.equal(rings.length, 1, 'one merged outline');
  const a = area(rings);
  // Body meshes: 53.6 × 27.7 m plus the annex; the 2 m grid holds 389 cells (1556 m²).
  assert.ok(a > 1300 && a < 1800, `area ${a}`);
});

// Since the 1 m grid (2026-11-29) the coop's small round part beside the
// house is a circle of its own; the house stays one rect.
test('the chicken coop gives one rect roof, beside at most a small tank', { skip }, () => {
  const shapes = RS.fit(real(COOP));
  assert.equal(shapes.filter(s => s.rect).length, 1, JSON.stringify(shapes));
  assert.ok(shapes.every(s => s.rect || (s.circle && s.circle[2] < 2)), JSON.stringify(shapes));
  const a = area(B.roofRings(shapes.filter(s => s.rect)));
  const { rows, step } = real(COOP), cells = rows.join('').split('1').length - 1;
  assert.ok(a > cells * step * step * 0.5 && a < cells * step * step * 1.8, `area ${a} for ${cells} cells of ${step} m`);
});

// In-game check 2026-11-29: « Silo de ferme alpine. » comes in two models.
// farmSiloAlpin (x 112) holds two round silos side by side, whose snow caps
// stand at local (0.92, 5.59) and (-2.65, 0.30), 7.14 m up (farmSiloAlpin.i3d);
// farmSiloAlpin2 (x 15.7) is one round silo with a conical cap. Both were
// drawn as a cross of three rects.
const SILO2 = 'placeable27757706435b8df4996d9479faf7162d.json';
test('the twin farm silo is two circles, the small farm silo one', { skip: !fs.existsSync(path.join(local, SILO2)) && 'farm silo scans absent (map-derived, not committed)' }, () => {
  const twin = RS.fit(real(SILO));
  assert.equal(twin.length, 2, JSON.stringify(twin));
  for (const [cx, cz] of [[107.5, -664.5], [111.0, -669.8]]) {
    assert.ok(twin.some(s => s.circle && Math.hypot(s.circle[0] - cx, s.circle[1] - cz) <= 0.6 && s.circle[2] > 2.8 && s.circle[2] < 3.5),
      `no silo at ${cx},${cz}: ${JSON.stringify(twin)}`);
  }
  const one = RS.fit(real(SILO2));
  assert.equal(one.length, 1, JSON.stringify(one));
  assert.ok(one[0].circle && one[0].circle[2] > 2.2 && one[0].circle[2] < 2.9, JSON.stringify(one));
});

// In-game check 2026-11-29: Hay Silage Production (1 m grid) is its box and
// four round tanks, not the box and one ring around the tanks.
const HAY = 'placeable5dfd363d9a39446a5c23012d5c9132cf.json';
test('Hay Silage Production becomes one rect and four circles', { skip: !fs.existsSync(path.join(local, HAY)) && 'Hay Silage scan absent (map-derived, not committed)' }, () => {
  const shapes = RS.fit(real(HAY));
  assert.equal(shapes.filter(s => s.rect).length, 1, JSON.stringify(shapes));
  const circles = shapes.filter(s => s.circle);
  assert.equal(circles.length, 4, JSON.stringify(shapes));
  for (const c of circles) assert.ok(c.circle[2] > 1.5 && c.circle[2] < 2.5 && c.score >= RS.MIN_SCORE, JSON.stringify(c));
  assert.ok(!shapes.some(s => s.ring), JSON.stringify(shapes));
});

// Géraud, 2026-11-29: a poorly fitted roof (chicken coop 0.733, farm silo
// 0.568) or one reduced to a line (manure-heap extension) is worse than the
// areas' union it replaced.
test('a roof scoring under 0.85 or thinner than a metre falls back to the areas union', () => {
  const b = { uniqueId: 'b', x: 0, z: 0, areas: [quad(-10, -10, 10, 10)] };
  const good = [{ rect: quad(0, 0, 10, 6), score: 0.969 }];
  assert.equal(B.ROOF_MIN_SCORE, 0.85);
  assert.equal(B.roofFor(b, good), good, 'a good roof is kept');
  assert.equal(B.roofFor(b, [{ ring: [0, 0, 12, 0, 12, 12], score: 0.733 }]), null, 'chicken coop');
  assert.equal(B.roofFor(b, [{ rect: quad(0, 0, 10, 6), score: 1 }, { ring: [0, 0, 9, 0, 9, 9], score: 0.568 }]), null, 'one poor part is enough');
  assert.equal(B.roofFor(b, [{ rect: quad(0, 0, 14, 0.5), score: 1 }]), null, 'manure-heap extension: a line');
  assert.equal(B.roofFor(b, [{ circle: [0, 0, 6], score: 0.9 }])?.length, 1, 'a round roof is kept');
  assert.equal(B.roofFor(b, undefined), null);
  assert.equal(B.roofFor(b, []), null);
  const bare = { uniqueId: 'c', x: 0, z: 0, areas: [] };
  const poor = [{ ring: [0, 0, 12, 0, 12, 12], score: 0.6 }];
  assert.equal(B.roofFor(bare, poor), poor, 'without areas a poor roof still beats a square marker');
});

// Verification 2026-11-29: six map buildings with good scores fell back to
// their areas only because a thin filler part was under a metre (the
// tailor's 0.8 m strip beside its 714 m² roof, the biogas plant's 0.3 m lip,
// the concrete plant's railing lines). The filler is dropped and the rest
// drawn, when it still covers ROOF_MIN_KEPT of the roof cells.
test('thin filler parts are dropped and the rest of the roof drawn, when it covers enough of the roof cells', () => {
  const b = { uniqueId: 'b', preplaced: true, x: 0, z: 0, areas: [quad(-40, -40, 40, 40)] };
  const body = { rect: quad(0, 0, 20, 36), score: 1, foreign: 0, roofArea: 746 };
  const strip = { rect: quad(-0.8, 16, 0, 22), score: 1, foreign: 0, roofArea: 746 };
  assert.equal(B.ROOF_MIN_KEPT, 0.75);
  assert.deepEqual(B.roofFor(b, [body, strip]), [body], 'tailor: the strip is dropped, the body kept');
  const lip = { rect: quad(0, 0, 0.3, 7), score: 1, foreign: 0, roofArea: 100 };
  const small = { rect: quad(2, 0, 10, 8), score: 1, foreign: 0, roofArea: 100 };
  assert.equal(B.roofFor(b, [small, lip]), null, 'the rest covers 64 % of the roof cells: areas');
  const walls = [quad(0, 0, 1, 15.5), quad(0, 15.5, 20.5, 16.5), quad(19.5, 0, 20.5, 15.5)]
    .map(rect => ({ rect, score: 1, foreign: 0, roofArea: 53 }));
  assert.equal(B.roofFor(b, walls), null, 'bunker silo: 1 m walls only, nothing left: areas');
});

test('a part is thin by its narrowest width, so a small square roof is not a line', () => {
  const b = { uniqueId: 'b', x: 0, z: 0, areas: [quad(-1, -1, 1, 1)] };
  const charger = [{ rect: [-891.3, -806.2, -890.8, -807.9, -889.2, -807.3, -889.8, -805.7], score: 1, foreign: 0, roofArea: 4 }];
  assert.equal(B.roofFor(b, charger), charger, 'charging station: a 1.7 m square');
  assert.equal(B.roofFor(b, [{ ring: [0, 0, 14, 0, 14, 0.6], score: 1 }]), null, 'a sliver ring is still a line');
});

test('fitted shapes carry the area of the roof cells they were fitted to', () => {
  const s = { x0: 0, z0: 0, nx: 8, nz: 6, step: 2, rot: 0,
    rows: ['00000000', '01111000', '01111000', '01111000', '01111001', '00000000'], edges: [] };
  const shapes = RS.fit(s);
  assert.ok(shapes.length >= 1);
  for (const sh of shapes) assert.equal(sh.roofArea, 64, 'the 16 roof cells of 4 m², not the lone speck');
});

test('the map, the tooltip and the sheet all take the roof through roofFor', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../Server/static/dashboard.html'), 'utf8');
  assert.match(html, /const roof = Buildings\.roofFor\(b, roofsState\.shapes\[b\.uniqueId\]\);/);
  assert.match(html, /Buildings\.facts\(b, owner, t, Buildings\.roofFor\(b, roofsState\.shapes\[b\.uniqueId\]\)\)/);
  assert.equal((html.match(/roofsState\.shapes\[b\.uniqueId\]/g) || []).length, 3, 'no other use of the raw roof than roofFor and missedRoof');
});

test('a round roof is drawn without stair-steps: outline corners keep sub-pixel precision', () => {
  // 0.25 map px per metre (the Map view's scale): a 3 m tank spans 1.5 px.
  const toMap = (x, z) => ({ x: x * 0.25, y: z * 0.25 });
  const d = B.outlinePath({ areas: [] }, toMap, 5, [{ circle: [10, 20, 3], score: 1 }]);
  const pts = [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(m => [+m[1], +m[2]]);
  assert.equal(pts.length, 72);
  for (const [x, y] of pts) {
    const r = Math.hypot(x - 2.5, y - 5);
    assert.ok(Math.abs(r - 0.75) < 0.002, `corner ${x},${y} off the circle by ${(r - 0.75).toFixed(4)} px`);
  }
});

// Verification 2026-11-29: the Chocolatier (a square ring of map buildings,
// 300 rays rejected on another placeable's geometry for 42 roof cells) was
// drawn as a thin bar; the dealer and the supermarket likewise. The oil mill
// (roof far smaller than its yard-wide areas, but nothing rejected) and the
// farm silos on their large levelled pad keep their roofs.
test('a map building whose roof the scan mostly missed falls back to its areas', () => {
  const ring = { uniqueId: 'choc', preplaced: true, x: 0, z: 0, areas: [quad(-25, -20, 25, 20)] };
  const sliver = [{ rect: quad(-20, 10, 20, 14), score: 0.95, foreign: 7.1 }];
  assert.equal(B.ROOF_MIN_COVER, 0.5);
  assert.equal(B.roofFor(ring, sliver), null, 'a roof covering 8 % of the areas, mostly hidden: areas');
  const oilMill = [{ rect: quad(-10, -10, 4, 4), score: 0.95, foreign: 0.01 }];
  assert.equal(B.roofFor(ring, oilMill), oilMill, 'small but nothing hidden: the roof stays');
  const wide = [{ rect: quad(-24, -19, 24, 19), score: 0.95, foreign: 3 }];
  assert.equal(B.roofFor(ring, wide), wide, 'hits rejected, but the roof covers the areas: it stays');
  const placed = { ...ring, preplaced: false };
  assert.equal(B.roofFor(placed, sliver), sliver, "a player's building: its own subtree is the roof, kept");
  const silos = [{ circle: [-5, 0, 4], score: 0.97, foreign: 5.5 }, { circle: [5, 0, 4], score: 0.97, foreign: 5.5 }];
  assert.equal(B.roofFor({ ...ring, preplaced: false }, silos), silos, 'the two farm silos on their pad');
});

test('fitted shapes carry the share of rays rejected on other placeables', () => {
  const s = { x0: 0, z0: 0, nx: 6, nz: 6, step: 2, rot: 0, foreignHits: 32,
    rows: ['000000', '011110', '011110', '011110', '011110', '000000'], edges: [] };
  const shapes = RS.fit(s);
  assert.ok(shapes.length >= 1);
  for (const sh of shapes) assert.equal(sh.foreign, 2, JSON.stringify(sh));
  assert.equal(RS.fit({ ...s, foreignHits: undefined })[0].foreign, 0);
});

// Lead, 2026-11-29: the areas drawn for a map building whose roof the scan
// mostly missed (the Chocolatier's courtyard) are an approximation, drawn
// dashed and translucent like a building without areas.
test('a mostly missed roof is flagged, and drawn in the fallback style', () => {
  const ring = { uniqueId: 'choc', preplaced: true, x: 0, z: 0, areas: [quad(-25, -20, 25, 20)] };
  const sliver = [{ rect: quad(-20, 10, 20, 14), score: 0.95, foreign: 7.1 }];
  assert.equal(B.missedRoof(ring, sliver), true);
  assert.equal(B.missedRoof(ring, [{ rect: quad(-10, -10, 4, 4), score: 0.95, foreign: 0.01 }]), false, 'oil mill');
  assert.equal(B.missedRoof({ ...ring, preplaced: false }, sliver), false, "a player's building keeps its roof");
  assert.equal(B.missedRoof(ring, undefined), false);
  assert.equal(B.missedRoof({ ...ring, areas: [] }, sliver), false);
  const html = fs.readFileSync(path.join(__dirname, '../../Server/static/dashboard.html'), 'utf8');
  assert.match(html, /else if \(!\(b\.areas \|\| \[\]\)\.length \|\| Buildings\.missedRoof\(b, roofsState\.shapes\[b\.uniqueId\]\)\) g\.classList\.add\('building-fallback'\);/);
});

// Verification 2026-11-29 on the live scans (map-derived, not committed;
// buildings.json is the FarmMonitor export of the same savegame).
const LIVE = path.join(__dirname, '../../Server/testdata/local/buildings.json');
test('live: thin fillers dropped for the tailor, the biogas plant and the concrete plant; walls and rims still fall back', { skip: !(fs.existsSync(LIVE) && fs.existsSync(path.join(local, 'preplaced_tailorAlpin_41eb64aeec7aac1cc1aa88d2d9cc007c.json'))) && 'live scans absent (map-derived, not committed)' }, () => {
  const buildings = JSON.parse(fs.readFileSync(LIVE)).buildings;
  const drawn = file => { const scan = real(file); return B.roofFor(buildings.find(b => b.uniqueId === scan.uniqueId), RS.fit(scan)); };
  const tailor = drawn('preplaced_tailorAlpin_41eb64aeec7aac1cc1aa88d2d9cc007c.json');
  assert.equal(tailor?.length, 1, 'the tailor: its body rect');
  assert.ok(drawn('preplaced_alpsBGA_a20286451df36555cc712a019d281874.json')?.length >= 1, 'the biogas plant');
  assert.ok(drawn('preplaced_quarryAlpin_641103bcd3b22e2df603414e29054c7f.json')?.length >= 5, 'the concrete plant');
  assert.equal(drawn('preplaced_chargingStation_9adf26f37c74ac52008371b18ce575c2.json')?.length, 1, 'the charging station, a 1.7 m square');
  assert.equal(drawn('preplaced_bgaBunkerSilo_6077501f9b8f9cce7404c5a3ca507941.json'), null, 'bunker silo: 1 m walls only');
  assert.equal(drawn('placeableb686896c4e3e27ef8dbaf2c22aaf1f92.json'), null, 'slurry tank extension: its open rim');
});
