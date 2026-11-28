// Run from the repository root: node --test tests/js/fleetfilter.test.js
// Fleet filters on the badge taxonomy: a FAMILY row and a DOMAIN row of pills,
// OR inside a row, AND between rows, with faceted counts.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../Server/static/lib/fleetfilter.js');
const V = require('../../Server/static/lib/vehicleicons.js');

const fleet = [
  { id: 't1', category: 'TRACTORSL', motorized: true },      // auto / transport
  { id: 't2', category: 'TRACTORSS', motorized: true },      // auto / transport
  { id: 'h1', category: 'HARVESTERS', motorized: true },     // auto / harvest
  { id: 'c1', category: 'CUTTERS' },                         // tool / harvest
  { id: 'm1', category: 'MOWERS' },                          // tool / forage
  { id: 'w1', category: 'AUGERWAGONS' },                     // trailer / harvest
  { id: 'x1', category: 'NOPE' },                            // tool / misc (fallback)
];
const items = F.facets(fleet, V.classify);
const none = { families: [], domains: [] };

test('facets take family and domain from the badge mapping, no second source', () => {
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  assert.deepEqual([byId.t1.family, byId.t1.domain], ['auto', 'transport']);
  assert.deepEqual([byId.w1.family, byId.w1.domain], ['trailer', 'harvest']);
  assert.deepEqual([byId.x1.family, byId.x1.domain], ['tool', 'misc']);
});

test('no selection keeps every vehicle', () => {
  assert.deepEqual(F.apply(items, none), fleet.map(v => v.id));
});

test('OR inside a row, AND between rows', () => {
  assert.deepEqual(F.apply(items, { families: ['auto'], domains: [] }), ['t1', 't2', 'h1']);
  assert.deepEqual(F.apply(items, { families: ['auto', 'trailer'], domains: [] }), ['t1', 't2', 'h1', 'w1']);
  assert.deepEqual(F.apply(items, { families: [], domains: ['harvest', 'forage'] }), ['h1', 'c1', 'm1', 'w1']);
  assert.deepEqual(F.apply(items, { families: ['tool'], domains: ['harvest'] }), ['c1']);
  assert.deepEqual(F.apply(items, { families: ['trailer'], domains: ['forest'] }), [], 'empty result');
});

test('counts are faceted: each row counts under the other row selection', () => {
  const c0 = F.counts(items, none);
  assert.deepEqual(c0.families, { auto: 3, trailer: 1, tool: 3 });
  assert.equal(c0.domains.harvest, 3);
  assert.equal(c0.domains.soil, 0, 'a pill with no vehicle counts 0 (greyed)');
  assert.equal(Object.keys(c0.domains).length, 8);
  const c1 = F.counts(items, { families: ['tool'], domains: ['harvest'] });
  assert.deepEqual(c1.families, { auto: 1, trailer: 1, tool: 1 }, 'families under the harvest domain');
  assert.deepEqual([c1.domains.harvest, c1.domains.forage, c1.domains.misc, c1.domains.transport], [1, 1, 1, 0], 'domains under the tool family');
});

test('toggle adds or removes a pill value', () => {
  assert.deepEqual(F.toggle([], 'auto'), ['auto']);
  assert.deepEqual(F.toggle(['auto', 'tool'], 'auto'), ['tool']);
});

test('domain swatches take the shape of the one selected family, else a neutral square', () => {
  assert.equal(F.swatchShape(['tool']), 'tool');
  assert.equal(F.swatchShape([]), 'neutral');
  assert.equal(F.swatchShape(['auto', 'tool']), 'neutral');
});

test('a stored selection is read back safely', () => {
  assert.deepEqual(F.parse('{"families":["auto"],"domains":["soil","bogus"]}'), { families: ['auto'], domains: ['soil'] });
  assert.deepEqual(F.parse('not json'), none);
  assert.deepEqual(F.parse(null), none);
});

const { readFileSync } = require('node:fs');
const html = readFileSync('Server/static/dashboard.html', 'utf8');

test('the Vehicles view filters with family and domain pills, not shop categories', () => {
  assert.ok(html.indexOf('<script src="/lib/fleetfilter.js"></script>') > 0);
  assert.ok(!/FLEET_CAT_GROUPS|setFleetCatFilter/.test(html), 'old category buttons are gone');
  assert.match(html, /FleetFilter\.facets\([\s\S]*?VehicleIcons\.classify\)/, 'the badge mapping is the only source');
  assert.match(html, /localStorage\.setItem\(FLEET_FACETS_KEY/, 'selection remembered');
  assert.match(html, /onclick="resetFleetFacets\(\)">\$\{t\('fleet\.filterAll'\)\}/, 'an All button resets the pills');
});

// A fleet card is a root vehicle with its hitched tools: it matches when one of
// its vehicles matches both rows (the seeder behind the AXION 960 is Seeding).
const rigs = [
  { id: 'axion', members: [{ category: 'TRACTORSL', motorized: true }, { category: 'SEEDERS' }, { category: 'SEEDTANKS' }] },
  { id: 'arion', members: [{ category: 'TRACTORSS', motorized: true }, { category: 'MOWERS' }] },
  { id: 'cart', members: [{ category: 'AUGERWAGONS' }] },
];
const rigItems = F.facets(rigs, V.classify);

test('a hitched tool makes its whole card match', () => {
  assert.deepEqual(F.apply(rigItems, { families: [], domains: ['seeding'] }), ['axion']);
  assert.deepEqual(F.apply(rigItems, { families: ['tool'], domains: [] }), ['axion', 'arion']);
});

test('both rows must hold for the same vehicle of the card', () => {
  // the AXION card has a tool (seeder) and a transport vehicle (tractor), but no transport tool
  assert.deepEqual(F.apply(rigItems, { families: ['tool'], domains: ['transport'] }), []);
  assert.deepEqual(F.apply(rigItems, { families: ['auto'], domains: ['transport'] }), ['axion', 'arion']);
});

test('pill counts are cards, a hitched seeder counts for Seeding', () => {
  const c = F.counts(rigItems, { families: [], domains: [] });
  assert.equal(c.domains.seeding, 1);
  assert.equal(c.families.tool, 2);
  assert.equal(c.families.trailer, 1);
});
