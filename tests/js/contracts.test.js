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
  assert.deepEqual(C.travel({ travelKnown: true, travelKm: 1.074487, travelHours: 0.035816 }), { km: '1.1', min: 2, source: 'estimated', offNetwork: false });
  assert.equal(C.travel({ travelKnown: false, travelKm: null }), null);
  assert.equal(C.travel({}), null);
});

test('travel says whether the distance follows the road or is estimated', () => {
  const road = C.travel({ travelKnown: true, travelKm: 1.255, travelHours: 0.0418, travelSource: 'road' });
  assert.equal(road.source, 'road');
  assert.equal(road.offNetwork, false);
  const off = C.travel({ travelKnown: true, travelKm: 1, travelHours: 0.03, travelSource: 'estimated', travelNote: 'off network' });
  assert.equal(off.source, 'estimated');
  assert.equal(off.offNetwork, true);
});

test('the travel assumption names the measured detour, the assumed one, or the straight line', () => {
  const base = { fieldEfficiency: 0.75, roadSpeedKmh: 30, maxOffRoadM: 750 };
  assert.deepEqual(C.travelAssumption({ ...base, roadNetwork: true, detourFactor: 1.49287, detourMeasured: true, detourTrips: 36 }),
    { key: 'contracts.travelRoadMeasured', vars: { detour: '1.49', trips: 36, speed: 30, maxOffRoad: 750 } });
  assert.equal(C.travelAssumption({ ...base, roadNetwork: true, detourFactor: 1.3, detourMeasured: false, detourTrips: 1 }).key, 'contracts.travelRoadAssumed');
  assert.deepEqual(C.travelAssumption({ ...base, roadNetwork: false, detourFactor: 1.3 }),
    { key: 'contracts.travelStraight', vars: { detour: '1.3', trips: undefined, speed: 30, maxOffRoad: 750 } });
});

test('assumptions lists every assumed factor of the report', () => {
  assert.deepEqual(C.assumptions({ fieldEfficiency: 0.75, detourFactor: 1.3, roadSpeedKmh: 30 }), { pct: 75, detour: 1.3, speed: 30 });
});
