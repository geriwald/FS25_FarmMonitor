// Display helpers for the strategy report (/api/strategy). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard. The
// server does every computation; these only pick, label and format.
(function (root) {
  // Best crops of a field, in the server's order (margin per hectare). With
  // onlyMine, crops the farm cannot both sow and harvest are left out.
  function topCrops(report, farmlandId, n, onlyMine) {
    const field = ((report && report.fields) || []).find(f => f.farmlandId === farmlandId);
    if (!field) return [];
    const crops = (field.crops || []).filter(c => !onlyMine || !c.equipment || c.equipment.withMyEquipment);
    return crops.slice(0, n);
  }

  // Game period 1 is March.
  function periodMonth(period) {
    return ((period + 1) % 12) + 1;
  }

  // One line per need: the owning tool when the farm has one, otherwise the
  // equipment category the game lists; owned is null when unknown.
  function equipmentLine(e) {
    const label = need => (need.owned && need.by) ? need.by : ((need.categories || []).join(' / ') || null);
    return {
      sow: label(e.sow), sowOwned: e.sow.owned,
      harvest: label(e.harvest), harvestOwned: e.harvest.owned,
    };
  }

  // What the margins leave out or do not know yet.
  function caveats(report) {
    const out = ['machines'];
    if (report.careMultiplierMeasured === false) out.push('care');
    if (report.careMultiplierMeasured === true) out.push('careBonus');
    if (report.priceMultiplierKnown === false) out.push('price');
    if (report.fleetKnown === false) out.push('fleet');
    return out;
  }

  const api = { topCrops, periodMonth, equipmentLine, caveats };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmStrategy = api;
})(this);
