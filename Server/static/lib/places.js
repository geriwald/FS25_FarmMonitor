// A place's sheet on the map (spec: docs/specs/2026-11-29-place-sheets-design.md):
// what the place buys from the player, what it sells, and its own price, from
// places.json. Pure functions, unit-tested with node (tests/js/), loaded as-is.
(function (root) {
  // The place of a hotspot or a building: by uniqueId, else by name.
  function find(data, { uniqueId, name } = {}) {
    const list = Array.isArray(data?.places) ? data.places : [];
    return (uniqueId && list.find(p => p.uniqueId === uniqueId))
      || (name && list.find(p => p.name === name)) || null;
  }

  // Its sections, each null when empty. Recipes: what a production point
  // makes, whoever owns it. Sells: best price share of the yearly
  // maximum first (the Goods order); buys: by fill type name.
  function sheet(place) {
    if (!place) return null;
    const sells = (place.sells || []).map(s => ({ ...s, pct: s.maxPrice ? Math.round(s.price / s.maxPrice * 100) : null }))
      .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
    const buys = [...(place.buys || [])].sort((a, b) => a.fillType.localeCompare(b.fillType));
    const recipes = (place.recipes || []).length ? place.recipes : null;
    return { sells: sells.length ? sells : null, buys: buys.length ? buys : null, sale: place.sale || null, recipes };
  }

  // The price share of the yearly maximum in words, for the sheet:
  // best (>= 100), veryGood (>= 95), good (>= 90), low; null without a share.
  function priceLevel(pct) {
    if (pct == null) return null;
    return pct >= 100 ? 'best' : pct >= 95 ? 'veryGood' : pct >= 90 ? 'good' : 'low';
  }

  const api = { find, sheet, priceLevel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Places = api;
})(this);
