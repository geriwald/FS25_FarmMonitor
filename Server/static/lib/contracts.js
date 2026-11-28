// Display helpers for the contracts report (/api/contracts). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard. The
// server does every computation; these only format and label.
(function (root) {
  function splitHours(hours) {
    if (hours == null) return null;
    const total = Math.round(hours * 60);
    return { h: Math.floor(total / 60), min: total % 60 };
  }

  function splitDays(hours) {
    const total = Math.max(0, Math.floor(hours));
    return { d: Math.floor(total / 24), h: total % 24 };
  }

  // The server already ranks the contracts: timed ones by €/h, then untimed
  // ones by reward. Only timed contracts get a rank number.
  function rows(report) {
    let rank = 0;
    return ((report && report.contracts) || []).map(c => ({
      ...c,
      rank: c.timed ? ++rank : null,
      untimed: !c.timed,
      leased: !!(c.machine && c.machine.source === 'lease'),
    }));
  }

  function typeKey(type) {
    return `contracts.types.${type || 'unknown'}`;
  }

  function efficiencyPct(report) {
    if (!report || report.fieldEfficiency == null) return null;
    return Math.round(report.fieldEfficiency * 100);
  }

  // One-way trip to the field, or null when a position is unknown.
  function travel(c) {
    if (!c || !c.travelKnown || c.travelKm == null) return null;
    return {
      km: c.travelKm.toFixed(1), min: Math.round((c.travelHours || 0) * 60),
      source: c.travelSource || 'estimated', offNetwork: c.travelNote === 'off network',
    };
  }

  // The travel sentence of the assumptions note (contracts spec, version 3):
  // on the road network with a measured or an assumed detour, or straight.
  function travelAssumption(report) {
    const key = !report.roadNetwork ? 'contracts.travelStraight'
      : report.detourMeasured ? 'contracts.travelRoadMeasured' : 'contracts.travelRoadAssumed';
    const detour = String(Math.round(report.detourFactor * 100) / 100);
    return { key, vars: { detour, trips: report.detourTrips, speed: report.roadSpeedKmh, maxOffRoad: report.maxOffRoadM } };
  }

  // The assumed factors behind every work and travel time.
  function assumptions(report) {
    return { pct: efficiencyPct(report), detour: report.detourFactor, speed: report.roadSpeedKmh };
  }

  const api = { splitHours, splitDays, rows, typeKey, efficiencyPct, travel, travelAssumption, assumptions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmContracts = api;
})(this);
