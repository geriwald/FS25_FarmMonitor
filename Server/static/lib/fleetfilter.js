// Fleet filters on the badge taxonomy (Vehicles view): a FAMILY row and a
// DOMAIN row of pills, OR inside a row, AND between rows, with faceted counts.
// Pure functions, unit-tested with node (tests/js/) and loaded as-is by the
// dashboard. Families and domains come from VehicleIcons.classify, passed in:
// the badge mapping stays the only source of truth.
(function (root) {
  const FAMILIES = ['auto', 'trailer', 'tool'];
  const DOMAINS = ['soil', 'seeding', 'care', 'forage', 'harvest', 'transport', 'forest', 'misc'];

  // A fleet card is a root vehicle with its hitched tools. items: [{id, members:
  // [{category, motorized}]}] or a single vehicle [{id, category, motorized}]
  // → [{id, family, domain, vehicles: [{family, domain}]}] (family/domain of the root).
  function facets(items, classify) {
    return items.map(it => {
      const vehicles = (it.members || [it]).map(m => {
        const f = classify(m.category, m.motorized);
        return { family: f.family, domain: f.domain };
      });
      return { id: it.id, family: vehicles[0].family, domain: vehicles[0].domain, vehicles };
    });
  }

  const inRow = (sel, v) => !sel.length || sel.includes(v);
  // Both rows must hold for the same vehicle of the card.
  const passes = (v, sel) => inRow(sel.families, v.family) && inRow(sel.domains, v.domain);

  // Ids of the cards with at least one vehicle passing the selection, in input order.
  function apply(items, sel) {
    return items.filter(i => i.vehicles.some(v => passes(v, sel))).map(i => i.id);
  }

  // Each pill counts the cards it would show, under the other row's selection.
  function counts(items, sel) {
    const families = Object.fromEntries(FAMILIES.map(f => [f, 0]));
    const domains = Object.fromEntries(DOMAINS.map(d => [d, 0]));
    for (const i of items) {
      for (const f of FAMILIES) if (i.vehicles.some(v => v.family === f && inRow(sel.domains, v.domain))) families[f]++;
      for (const d of DOMAINS) if (i.vehicles.some(v => v.domain === d && inRow(sel.families, v.family))) domains[d]++;
    }
    return { families, domains };
  }

  function toggle(list, value) {
    return list.includes(value) ? list.filter(v => v !== value) : [...list, value];
  }

  // Domain swatches take the shape of the one selected family, else neutral.
  function swatchShape(families) {
    return families.length === 1 ? families[0] : 'neutral';
  }

  // A stored selection, read back with unknown values dropped.
  function parse(text) {
    try {
      const o = JSON.parse(text);
      return {
        families: (o && Array.isArray(o.families) ? o.families : []).filter(f => FAMILIES.includes(f)),
        domains: (o && Array.isArray(o.domains) ? o.domains : []).filter(d => DOMAINS.includes(d)),
      };
    } catch (_) {
      return { families: [], domains: [] };
    }
  }

  const api = { FAMILIES, DOMAINS, facets, apply, counts, toggle, swatchShape, parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FleetFilter = api;
})(this);
