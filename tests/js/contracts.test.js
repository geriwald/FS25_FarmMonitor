// Run from the repository root: node --test tests/js/contracts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../Server/static/lib/contracts.js');

test('splitHours turns hours into whole hours and minutes', () => {
  assert.deepEqual(C.splitHours(0.964444), { h: 0, min: 58 });
  assert.deepEqual(C.splitHours(1.0833), { h: 1, min: 5 });
  assert.deepEqual(C.splitHours(2.999), { h: 3, min: 0 });
  assert.equal(C.splitHours(null), null);
});

test('splitDays turns the time left into days and hours', () => {
  assert.deepEqual(C.splitDays(29.5), { d: 1, h: 5 });
  assert.deepEqual(C.splitDays(5.2), { d: 0, h: 5 });
  assert.deepEqual(C.splitDays(-1), { d: 0, h: 0 });
});

test('rows keeps the server order and marks untimed contracts', () => {
  const rep = { contracts: [
    { uniqueId: 'a', type: 'plowMission', farmlandId: 58, timed: true, eurPerHour: 6004.49, workHours: 0.9644, machine: { source: 'lease', name: 'Juwel 8' } },
    { uniqueId: 'b', type: 'harvestMission', farmlandId: 10, timed: false, reason: 'harvest timing is not in this version', reward: 9000 },
  ] };
  const rows = C.rows(rep);
  assert.deepEqual(rows.map(r => r.uniqueId), ['a', 'b']);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[0].leased, true);
  assert.equal(rows[1].rank, null);
  assert.equal(rows[1].untimed, true);
  assert.deepEqual(C.rows(undefined), []);
});

test('typeKey maps a mission type to its translation key', () => {
  assert.equal(C.typeKey('plowMission'), 'contracts.types.plowMission');
  assert.equal(C.typeKey(''), 'contracts.types.unknown');
});

test('efficiencyPct shows the assumed field efficiency as a percentage', () => {
  assert.equal(C.efficiencyPct({ fieldEfficiency: 0.75 }), 75);
  assert.equal(C.efficiencyPct({}), null);
});

test('travel gives the one-way distance, or null when a position is unknown', () => {
  assert.deepEqual(C.travel({ travelKnown: true, travelKm: 1.074487, travelHours: 0.035816 }), { km: '1.1', min: 2 });
  assert.equal(C.travel({ travelKnown: false, travelKm: null }), null);
  assert.equal(C.travel({}), null);
});

test('assumptions lists every assumed factor of the report', () => {
  assert.deepEqual(C.assumptions({ fieldEfficiency: 0.75, detourFactor: 1.3, roadSpeedKmh: 30 }), { pct: 75, detour: 1.3, speed: 30 });
});
