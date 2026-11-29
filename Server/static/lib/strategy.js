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
    const out = {
      sow: label(e.sow), sowOwned: e.sow.owned,
      harvest: label(e.harvest), harvestOwned: e.harvest.owned,
    };
    // A windrow crop (grass): the tool that picks the windrow up, by name
    // when owned; null lets the view say which kinds of tool would do.
    if (e.pickup) Object.assign(out, { pickup: (e.pickup.owned && e.pickup.by) || null, pickupOwned: e.pickup.owned });
    return out;
  }

  // What the margins leave out or do not know yet.
  function caveats(report) {
    const out = [report.equipmentCostKnown ? 'running' : 'machines'];
    if (report.careMultiplierMeasured === false) out.push('care');
    if (report.careMultiplierMeasured === true) out.push('careBonus');
    if (report.priceMultiplierKnown === false) out.push('price');
    if (report.fleetKnown === false) out.push('fleet');
    return out;
  }

  // The equipment a crop needs and the farm lacks (null without the shop
  // catalogue): its cost, the items, the harvests that pay it back on the
  // field (-1: never) and the margin per hectare amortised over the horizon.
  function buyLine(c) {
    if (!c || !c.toBuy) return null;
    return {
      cost: c.toBuy.cost || 0, items: (c.toBuy.items || []).map(i => i.name),
      payback: c.paybackHarvests ?? 0, amortised: c.amortisedMarginPerHa ?? c.marginPerHa,
      available: c.toBuy.available !== false,
    };
  }

  // When to sow and sell, as i18n keys with their period: the sowing period
  // first when the crop cannot be sown now.
  function timeLine(c) {
    const out = [];
    if (c.sowPeriod) out.push({ key: 'strategy.sowFrom', period: c.sowPeriod });
    out.push(c.soldAtHarvest ? { key: 'strategy.sellAtHarvest' } : { key: 'strategy.sellIn', period: c.bestPeriod });
    if (c.priceToCheck) out.push({ key: 'strategy.priceToCheck' });
    return out;
  }

  // Several harvests per cycle (the margin is then per year): null for one.
  function cycleLine(c) {
    if (c.cycleYears > 1) return { key: 'strategy.cycle', n: c.harvests || 1, years: c.cycleYears };
    if (c.harvests > 1) return { key: 'strategy.harvestsPerYear', n: c.harvests };
    return null;
  }

  // The planting material when it is not seeds: priced, or to plan when the
  // game gives it no price.
  function plantLine(c) {
    if (!c.seedFillType) return null;
    return { key: c.seedCostUnknown ? 'strategy.plantUnpriced' : 'strategy.plantingMaterial', fillType: c.seedFillType };
  }

  // A bulky crop's load to haul per hectare and year: whole tonnes, or
  // litres to the thousand.
  function haulLine(c) {
    const h = c.haul;
    if (!h) return null;
    if (h.tonnes) return { key: 'strategy.haulTonnes', n: Math.round(h.tonnes) };
    return { key: 'strategy.haulLitres', n: Math.round(h.litres / 1000) * 1000 };
  }

  const api = { topCrops, periodMonth, equipmentLine, caveats, buyLine, timeLine, cycleLine, plantLine, haulLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmStrategy = api;
})(this);
