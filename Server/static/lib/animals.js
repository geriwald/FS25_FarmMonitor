// Display helpers for the animals report (/api/animals). Pure functions, so
// they are unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const ORDER = ['ok', 'warn', 'crit'];

  function daysLevel(days, th) {
    if (days == null) return null;
    if (days < th.daysCrit) return 'crit';
    if (days < th.daysWarn) return 'warn';
    return 'ok';
  }

  function roundDays(days) {
    return days < 10 ? days.toFixed(1) : String(Math.round(days));
  }

  // Index of the food row the building's foodDays belongs to: the limiting
  // group (PARALLEL) or the group eaten next (SERIAL). Row titles carry a
  // "(NN%)" suffix, so they are matched by prefix.
  function foodRowIndex(rep, rows) {
    if (!rep || rep.foodDays == null || !rep.limitingGroup) return -1;
    return rows.findIndex(r => (r.title || '').startsWith(rep.limitingGroup));
  }

  function worstAutonomy(rep, th) {
    if (!rep) return null;
    let worst = null;
    for (const d of [rep.foodDays, rep.waterDays, rep.strawDays]) {
      const l = daysLevel(d, th);
      if (l && (worst === null || ORDER.indexOf(l) > ORDER.indexOf(worst))) worst = l;
    }
    return worst;
  }

  function mainRevenue(rep) {
    if (!rep || !(rep.revenuePerMonth > 0)) return null;
    const top = rep.outputs.reduce((a, o) => (o.revenuePerMonth > (a ? a.revenuePerMonth : 0) ? o : a), null);
    return { total: rep.revenuePerMonth, fillType: top.fillType, station: top.station };
  }

  // Same thousands separator as the dashboard's fmt() (de-DE in every language).
  function formatMoney(amount, symbol) {
    return Math.round(amount).toLocaleString('de-DE') + ' ' + symbol;
  }

  // Feeding-robot barns replace the trough rows with a robot section: the
  // robot's stock per product, or a warning when it cannot be read.
  function robotSection(rep) {
    if (!rep || !rep.feedingRobot) return null;
    if (rep.robotStore === 'unknown') return { readable: false };
    return { readable: true, stock: rep.robotStock || [] };
  }

  function reportsById(report) {
    const byId = {};
    for (const h of (report && report.husbandries) || []) byId[h.uniqueId] = h;
    return byId;
  }

  const api = { daysLevel, roundDays, foodRowIndex, worstAutonomy, mainRevenue, formatMoney, robotSection, reportsById };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmAnimals = api;
})(this);
