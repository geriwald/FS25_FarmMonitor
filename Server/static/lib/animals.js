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

  // Days left as a number: one decimal under ten days, whole days above.
  // The dashboard formats it in the page's language (6,7 in French).
  function roundDays(days) {
    return days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  }

  // What the barn makes that its storage does not hold (eggs leave on pallets):
  // the report's outputs whose fill type is not among the storage outputs.
  function palletOutputs(rep, storageOutputs) {
    const held = new Set((storageOutputs || []).map(o => o.fillType));
    return ((rep && rep.outputs) || []).filter(o => !held.has(o.fillType));
  }

  // How to show water: its row, "automatic", nothing when the animals drink
  // none (no water in the report's sources), or "no data" when unknown.
  function waterKind(water, rep) {
    if (water) return 'row';
    if (!rep) return 'unknown';
    if (rep.waterAutomatic) return 'automatic';
    if (rep.waterDays == null && !(rep.sources && 'water' in rep.sources)) return 'none';
    return 'unknown';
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

  // How a stored output shows in Productions. A product that leaves as fast as
  // it is made (milk collected from a 60 000 l tank holding 250 l) shows its
  // daily rate: under 1 % of its storage, a bar says nothing. A storage that
  // fills (a manure heap) keeps its bar. A product the barn does not make
  // (buffalo milk in a cow barn: none stored, no rate) is not shown.
  function outputDisplay(o, rep) {
    const rate = ((rep && rep.outputs) || []).find(r => r.fillType === o.fillType && r.perDay > 0) || null;
    const ratio = o.capacity > 0 ? o.level / o.capacity : null;
    if (rate && (ratio === null || ratio < 0.01)) return { kind: 'rate', rate };
    if (rep && !rate && !(o.level > 0)) return { kind: 'hide', rate: null };
    return { kind: 'bar', rate };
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

  const api = { daysLevel, roundDays, foodRowIndex, worstAutonomy, outputDisplay, robotSection, reportsById, palletOutputs, waterKind };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmAnimals = api;
})(this);
