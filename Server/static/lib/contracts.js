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

  const api = { splitHours, splitDays, rows, typeKey, efficiencyPct };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmContracts = api;
})(this);
