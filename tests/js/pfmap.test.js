// Run from the repository root: node --test tests/js/pfmap.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/pfmap.js');

const NO = 255, UN = 254;

test('plotLabel names the drawn outline, not what it holds (corrected by Géraud on 2026-11-28)', () => {
  // Fields mode: every field polygon is a "field".
  assert.deepEqual(P.plotLabel('fields', 51, { id: '51', farmlandId: 51 }), { kind: 'field', number: 51, name: null });
  // Farmlands mode: every outline is a "farmland", with or without a field.
  assert.deepEqual(P.plotLabel('farmlands', 51, { id: '51', farmlandId: 51 }), { kind: 'farmland', number: 51, name: null });
  assert.deepEqual(P.plotLabel('farmlands', 50, undefined), { kind: 'farmland', number: 50, name: null });
  // A map that names its farmlands: the name follows the number.
  assert.deepEqual(P.plotLabel('fields', 7, { id: 'North slope', farmlandId: 7 }), { kind: 'field', number: 7, name: 'North slope' });
});

test('maskSentinels removes no-data and unsampled cells from the band input', () => {
  const data = [3, UN, NO, 9];
  assert.deepEqual(Array.from(P.maskSentinels(data, true, NO, UN)), [3, 0, 0, 9]);
  assert.deepEqual(Array.from(P.maskSentinels(data, false, NO, UN)), [3, 255, 255, 9]);
});

test('unsampledMask marks only unsampled cells', () => {
  assert.deepEqual(Array.from(P.unsampledMask([1, UN, NO, UN], UN)), [0, 255, 0, 255]);
});

test('categoryCrop cuts a square binary grid around one category, with a margin', () => {
  // 4 x 4 grid, category 2 in cells (col 1-2, row 1).
  const data = [
    0, 0, 0, 0,
    0, 2, 2, 0,
    0, 0, 0, 0,
    0, 0, 0, 0,
  ];
  const c = P.categoryCrop(data, 4, 2, [1, 1, 2, 1]);
  assert.equal(c.c0, 0);
  assert.equal(c.r0, 0);
  assert.equal(c.size, 4);
  assert.equal(c.grid[1 * 4 + 1], 255);
  assert.equal(c.grid[1 * 4 + 2], 255);
  assert.equal(c.grid[0], 0);
  // The crop never leaves the grid.
  const edge = P.categoryCrop(data, 4, 2, [0, 0, 3, 3]);
  assert.ok(edge.c0 >= 0 && edge.r0 >= 0 && edge.c0 + edge.size <= 4 + 1);
});

test('pfBands give stacked thresholds per layer', () => {
  // pH bands at pH 5.5, 6.0 and 6.5 (states 9, 13, 17), filled below.
  assert.deepEqual(P.PF_BANDS.pf_ph.map(b => [b.t, b.above]), [[17, false], [13, false], [9, false]]);
  // Lime need bands at 1, 4 and 8 steps, filled above.
  assert.deepEqual(P.PF_BANDS.pf_lime.map(b => [b.t, b.above]), [[0, true], [3, true], [7, true]]);
  // Nitrogen bands at 40, 80 and 120 kg/ha (states 9, 17, 25), filled below.
  assert.deepEqual(P.PF_BANDS.pf_nitrogen.map(b => [b.t, b.above]), [[25, false], [17, false], [9, false]]);
});

test('legendColor picks the legend entry at or below a value', () => {
  const legend = [{ value: 0, color: '#ff0000' }, { value: 9, color: '#00ff00' }, { value: 13, color: '#0000ff' }];
  assert.equal(P.legendColor(legend, 10), '#00ff00');
  assert.equal(P.legendColor(legend, 13), '#0000ff');
  assert.equal(P.legendColor([], 5), null);
});

test('ownerColor follows the farmland.xml owner', () => {
  assert.notEqual(P.ownerColor('own'), P.ownerColor('forSale'));
  assert.notEqual(P.ownerColor('own'), P.ownerColor('other'));
  assert.equal(P.ownerColor(undefined), P.ownerColor('forSale'));
});

test('fieldPF formats a field summary, and says when the soil was never sampled', () => {
  const byId = P.pfFieldsById({ fields: [
    { farmlandId: 53, sampledPct: 100, phMean: 6.88, limeL: 20, nMean: 209, soilPct: { 2: 11, 3: 27, 4: 62 } },
    { farmlandId: 2, sampledPct: 0, phMean: null, limeL: null, nMean: null, soilPct: { 2: 100 } },
  ] });
  assert.deepEqual(P.fieldPF(byId[53]), { sampled: true, sampledPct: 100, ph: '6.88', limeL: 20, nKg: 209, nNeed: null, soil: [[4, 62], [3, 27], [2, 11]] });
  assert.deepEqual(P.fieldPF(byId[2]), { sampled: false, sampledPct: 0, ph: null, limeL: null, nKg: null, nNeed: null, soil: [[2, 100]] });
  assert.equal(P.fieldPF(undefined), null);
});

test('playerOnlyFields lists own fields that have no map Field, by number', () => {
  const rep = { fields: [
    { farmlandId: 55, areaHa: 2.92, owned: true, hasMapField: false },
    { farmlandId: 51, areaHa: 0.58, owned: true, hasMapField: true },
    { farmlandId: 48, areaHa: 3.1, owned: false, hasMapField: false },
    { farmlandId: 54, areaHa: 0.4, owned: true, hasMapField: false },
  ] };
  assert.deepEqual(P.playerOnlyFields(rep).map(f => f.farmlandId), [54, 55]);
  assert.deepEqual(P.playerOnlyFields(undefined), []);
});

test('fieldAreaById gives the worked area of each field, for every farmland', () => {
  const byId = P.fieldAreaById({ fields: [{ farmlandId: 52, areaHa: 1.13 }, { farmlandId: 55, areaHa: 2.92 }] });
  assert.equal(byId[52], 1.13);
  assert.equal(byId[55], 2.92);
  assert.equal(byId[1], undefined);
});

test('outlineLoops turns the server rings into map points, largest first', () => {
  const toMap = (x, z) => ({ x: x + 100, y: z + 100 });
  const rings = [
    [0, 0, 1, 0, 1, 1],                // area 0.5
    [0, 0, 10, 0, 10, 10, 0, 10],      // area 100
  ];
  const loops = P.outlineLoops(rings, toMap);
  assert.equal(loops.length, 2);
  assert.deepEqual(loops[0][0], { x: 100, y: 100 });
  assert.deepEqual(loops[0][2], { x: 110, y: 110 });
  assert.equal(loops[0].length, 4);
  assert.equal(loops[1].length, 3);
  assert.deepEqual(P.outlineLoops(undefined, toMap), []);
});

test('legendSpec gives each PF band its bound in real units, mildest first', () => {
  const legend = [{ value: 8, color: '#00aa00' }, { value: 12, color: '#dddd00' }, { value: 16, color: '#ff0000' }];
  const ph = P.legendSpec('pf_ph', legend);
  assert.equal(ph.kind, 'bands');
  // Bands below states 17, 13 and 9: pH under 6.5, 6.0 and 5.5.
  assert.deepEqual(ph.bands.map(b => b.bound), [6.5, 6, 5.5]);
  assert.deepEqual(ph.bands.map(b => b.color), ['#ff0000', '#dddd00', '#00aa00'], 'distinct already: kept');
  // Lime: more than 0, 3 and 7 steps of 730 l/ha.
  assert.deepEqual(P.legendSpec('pf_lime', null, 730).bands.map(b => b.bound), [730, 2920, 5840]);
  // Nitrogen: under 120, 80 and 40 kg/ha.
  assert.deepEqual(P.legendSpec('pf_nitrogen', legend).bands.map(b => b.bound), [120, 80, 40]);
});

test('legendSpec lists the soil types the server sends', () => {
  const spec = P.legendSpec('pf_soil', [{ value: 1, color: '#1' }, { value: 3, color: '#3' }]);
  assert.equal(spec.kind, 'categories');
  assert.deepEqual(spec.items, [{ value: 1, color: '#1' }, { value: 3, color: '#3' }]);
});

test('an owned farmland is drawn off-white: green is kept for fields', () => {
  assert.equal(P.ownerColor('own'), '#e2e8f0');
  assert.equal(P.ownerColor('other'), '#f59e0b');
  assert.equal(P.ownerColor('forSale'), '#9ca3af');
});

test('resolveFieldClick finds a map field, or a field the player made', () => {
  const fieldsData = { fields: [{ id: '51', farmlandId: 51, owned: true }, { id: '60', farmlandId: 60, owned: false }] };
  const player = { fields: [
    { farmlandId: 51, owned: true, hasMapField: true, areaHa: 0.58 },
    { farmlandId: 55, owned: true, hasMapField: false, areaHa: 2.92 },
    { farmlandId: 47, owned: false, hasMapField: false, areaHa: 0.1 },
  ] };
  assert.deepEqual(P.resolveFieldClick(51, fieldsData, player), { kind: 'map', id: '51' });
  assert.deepEqual(P.resolveFieldClick(55, fieldsData, player), { kind: 'player', id: 55 });
  // Fields of other farms open nothing, whatever their source.
  assert.equal(P.resolveFieldClick(60, fieldsData, player), null);
  assert.equal(P.resolveFieldClick(47, fieldsData, player), null);
  assert.equal(P.resolveFieldClick(99, fieldsData, player), null);
  // Without the player report, map fields still open.
  assert.deepEqual(P.resolveFieldClick(51, fieldsData, null), { kind: 'map', id: '51' });
});

test('presenceLayers claims the live PF export while PF data is on screen', () => {
  // Map with a PF layer on.
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: ['weed'], pfLayers: 1, fieldDetail: false }), ['weed', 'pfLive']);
  // Map without PF: soil layers only.
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: ['weed'], pfLayers: 0, fieldDetail: false }), ['weed']);
  // A field's detail open on the map shows its PF block.
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: [], pfLayers: 0, fieldDetail: true }), ['pfLive']);
  // The Fields view shows PF blocks; soil layers are a map matter.
  assert.deepEqual(P.presenceLayers({ view: 'fields', soilLayers: ['weed'], pfLayers: 0, fieldDetail: false }), ['pfLive']);
  assert.deepEqual(P.presenceLayers({ view: 'home', soilLayers: ['weed'], pfLayers: 1, fieldDetail: false }), []);
});

test('asOfKey says live, or the time of the newest map', () => {
  assert.equal(P.asOfKey(true), 'map.pfAsOfLive');
  // Not live: "updated at HH:MM", live maps or savegame alike (Lead, 2026-11-28).
  assert.equal(P.asOfKey(false), 'map.pfUpdatedAt');
});

test('legendColor and legendSpec take PF colour-blind colours when the setting is on', () => {
  const legend = [{ value: 8, color: '#a00000', colorBlind: '#0000aa' }, { value: 12, color: '#b00000' }];
  assert.equal(P.legendColor(legend, 9, true), '#0000aa');
  assert.equal(P.legendColor(legend, 9, false), '#a00000');
  // No colour-blind variant: the normal colour.
  assert.equal(P.legendColor(legend, 13, true), '#b00000');
  const soil = P.legendSpec('pf_soil', [{ value: 1, color: '#111111', colorBlind: '#222222' }], 730, true);
  assert.equal(soil.items[0].color, '#222222');
  assert.equal(P.legendSpec('pf_ph', legend, 730, true).bands[2].color, '#0000aa');
});

// Nitrogen need (spec: docs/specs/2026-11-29-map-pf-nitrogen-need-design.md).
test('nitrogen need: bands of kg N/ha missing, no-crop cells left out of them', () => {
  // Integer kg/ha cells: above 0 is a need > 0, above 39 is >= 40, above 79 is >= 80.
  assert.deepEqual(P.PF_BANDS.pf_n_need.map(b => [b.t, b.above]), [[0, true], [39, true], [79, true]]);
  const spec = P.legendSpec('pf_n_need', null);
  assert.deepEqual(spec.bands.map(b => b.bound), [0, 40, 80], 'labelled > 0, >= 40, >= 80');
  const NO = 255, UN = 254, NC = 252;
  assert.deepEqual(Array.from(P.maskSentinels([40, NC, UN, NO], true, NO, UN, NC)), [40, 0, 0, 0]);
  assert.deepEqual(Array.from(P.unsampledMask([40, NC, UN, NC], NC)), [0, 255, 0, 255], 'the no-crop hatch');
});

test('fieldPF carries the field nitrogen need when the server gives one', () => {
  const f = { farmlandId: 53, sampledPct: 100, phMean: 6.88, limeL: 20, nMean: 209, soilPct: { 4: 62 }, nNeed: { kgHa: 8, kg: 11.87 } };
  assert.deepEqual(P.fieldPF(f).nNeed, { kgHa: 8, kg: 11.87 });
  assert.equal(P.fieldPF({ ...f, nNeed: undefined }).nNeed, null);
});

// CIE76 colour distance, on sRGB hex colours.
function lab(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92));
  const [x, y, z] = [
    (c[0] * 0.4124 + c[1] * 0.3576 + c[2] * 0.1805) / 0.95047,
    c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722,
    (c[0] * 0.0193 + c[1] * 0.1192 + c[2] * 0.9505) / 1.08883,
  ].map(v => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));

test('nitrogen need: three clearly distinct steps, light to dark, colour-blind variant too (Lead, 2026-11-29)', () => {
  for (const blind of [false, true]) {
    const colors = P.legendSpec('pf_n_need', null, null, blind).bands.map(b => b.color);
    assert.equal(colors.length, 3);
    for (let i = 1; i < 3; i++) {
      assert.ok(deltaE(colors[i - 1], colors[i]) >= 25, `${blind ? 'blind' : 'normal'} ${colors[i - 1]} vs ${colors[i]}: ΔE ${deltaE(colors[i - 1], colors[i]).toFixed(1)}`);
      assert.ok(lab(colors[i])[0] < lab(colors[i - 1])[0] - 15, 'each step darker');
    }
  }
  assert.notDeepEqual(P.legendSpec('pf_n_need', null, null, true).bands.map(b => b.color),
    P.legendSpec('pf_n_need', null, null, false).bands.map(b => b.color));
});

test('nitrogen need ranges, as the computation bounds them: 1-39, 40-79, 80 and more', () => {
  assert.deepEqual(P.nNeedRanges(P.legendSpec('pf_n_need', null).bands), [{ from: 1, to: 39 }, { from: 40, to: 79 }, { from: 80, to: null }]);
});

// The real PrecisionFarming.xml legends (as /api/map/layer serves them).
const REAL = {
  pf_ph: [{ value: 0, color: '#dc0805', colorBlind: '#582308' }, { value: 3, color: '#e21905', colorBlind: '#67310d' }, { value: 5, color: '#e93704', colorBlind: '#7a4515' }, { value: 7, color: '#f66403', colorBlind: '#926122' }, { value: 9, color: '#f6ad01', colorBlind: '#a67c2f' }, { value: 11, color: '#ded003', colorBlind: '#c8a454' }, { value: 13, color: '#a6ba05', colorBlind: '#ffe5b8' }, { value: 15, color: '#69a109', colorBlind: '#ffffff' }, { value: 17, color: '#378b0e', colorBlind: '#c2edf4' }, { value: 19, color: '#238523', colorBlind: '#60ada1' }, { value: 21, color: '#0e7d30', colorBlind: '#3a8a77' }, { value: 23, color: '#0164af', colorBlind: '#2c7464' }, { value: 25, color: '#0a3080', colorBlind: '#134c3b' }, { value: 29, color: '#0a1760', colorBlind: '#0c3d2e' }],
  pf_nitrogen: [{ value: 0, color: '#fd0000', colorBlind: '#5a2508' }, { value: 5, color: '#fd0c00', colorBlind: '#703b11' }, { value: 9, color: '#fd1b00', colorBlind: '#8e5d1f' }, { value: 13, color: '#fd2c00', colorBlind: '#af8535' }, { value: 17, color: '#fd5200', colorBlind: '#f2d090' }, { value: 21, color: '#ff8800', colorBlind: '#ffffff' }, { value: 25, color: '#9c8301', colorBlind: '#9cdadc' }, { value: 29, color: '#527f03', colorBlind: '#409280' }],
};
const { assertDistinct } = require('./distinct-helper.js');

test('every stepped PF layer has distinct consecutive steps, normal and colour-blind (Lead, 2026-11-29)', () => {
  for (const blind of [false, true]) {
    for (const name of ['pf_ph', 'pf_nitrogen', 'pf_lime', 'pf_n_need']) {
      assertDistinct(P.legendSpec(name, REAL[name] || null, 730, blind).bands.map(b => b.color), `${name}${blind ? ' blind' : ''}`);
    }
  }
  // The game's order and general hue stay: under 120 kg N/ha is still orange.
  assert.equal(P.legendSpec('pf_nitrogen', REAL.pf_nitrogen).bands[0].color, '#ff8800');
});

// Clipping per layer (Lead and Géraud, 2026-11-29): the soil type on every
// farmland of the player, whole (a fixed property of the land, shown before
// buying, to decide where to grow a field); the measured values on the
// player's fields only. Whether the Fields layer shows changes neither.
test('clipFor: soil type to the whole farmlands, pH, lime, nitrogen and its need to the fields', () => {
  assert.equal(P.clipFor('pf_soil'), 'farmlands');
  for (const name of ['pf_ph', 'pf_lime', 'pf_nitrogen', 'pf_n_need']) assert.equal(P.clipFor(name), 'fields', name);
});

test('the dashboard clips each PF layer by clipFor, not by the Fields layer', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const fn = (html.match(/function _applyPFClip\(\) \{([\s\S]*?)\n\}/) || [])[1] || '';
  assert.match(fn, /PFMap\.clipFor\(name\)/);
  assert.ok(!/_mapLayerStateNow|mapLayerVisible\('fields'\)/.test(fn), 'the Fields layer\'s state plays no part');
  assert.ok(!/pfClipTarget/.test(html));
});

test('presenceLayers claims the live crop scan while the map shows the crop state layer', () => {
  // Spec: docs/specs/2026-11-30-map-crop-state-live-design.md.
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: [], pfLayers: 0, fieldDetail: false, cropState: true }), ['cropLive']);
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: ['weed'], pfLayers: 1, fieldDetail: false, cropState: true }), ['weed', 'pfLive', 'cropLive']);
  // The layer off, or another view: no scan.
  assert.deepEqual(P.presenceLayers({ view: 'map', soilLayers: [], pfLayers: 0, fieldDetail: false, cropState: false }), []);
  assert.deepEqual(P.presenceLayers({ view: 'fields', soilLayers: [], pfLayers: 0, fieldDetail: false, cropState: true }), ['pfLive']);
  assert.deepEqual(P.presenceLayers({ view: 'home', soilLayers: [], pfLayers: 0, fieldDetail: false, cropState: true }), []);
});
