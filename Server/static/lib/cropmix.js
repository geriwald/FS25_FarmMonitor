// Mixed crops: which of the player's fields hold more than one crop, from
// the per-field crop areas the server measures on the crop raster
// (/api/fields/crops). Pure functions, unit-tested with node (tests/js/)
// and loaded as-is by the dashboard.
// Spec: docs/specs/2026-11-30-mixed-crops-alert-design.md
(function (root) {
  // A crop counts when it covers at least MIN_SHARE of the sown area and at
  // least MIN_HA hectares, whichever is larger: under that it is edge pixels.
  const MIN_SHARE = 0.05;
  const MIN_HA = 0.05;

  // The crop aliases (lib/cropicons.js), looked up when used: in the browser
  // the two scripts load in any order.
  const icons = () => (typeof module !== 'undefined' && module.exports ? require('./cropicons.js') : root.CropIcons);

  // Grass and meadow (and their aliases) are one crop.
  function familyOf(fruit) {
    const key = String(fruit || '').toLowerCase();
    return icons().ALIASES[key] || key;
  }

  // One field's composition from its server entry ({ bareHa, crops: [{ fruit,
  // ha, cutHa }] }): the sown area, the bare and harvested areas, and the
  // significant crops, largest first, each with its share of the sown area.
  // Mown grass is still grass; any other cut pixel is harvested stubble.
  function composition(entry) {
    const fams = new Map();
    let harvestedHa = 0;
    for (const c of (entry && entry.crops) || []) {
      const family = familyOf(c.fruit);
      const grass = family === 'grass';
      const ha = (c.ha || 0) + (grass ? c.cutHa || 0 : 0);
      if (!grass) harvestedHa += c.cutHa || 0;
      if (ha <= 0) continue;
      const f = fams.get(family) || { family, ha: 0, fruit: c.fruit, best: 0 };
      f.ha += ha;
      if (ha > f.best) { f.best = ha; f.fruit = c.fruit; }
      fams.set(family, f);
    }
    const all = [...fams.values()];
    const sownHa = all.reduce((s, f) => s + f.ha, 0);
    const min = Math.max(MIN_SHARE * sownHa, MIN_HA);
    const crops = all.filter(f => f.ha >= min)
      .sort((a, b) => b.ha - a.ha || a.family.localeCompare(b.family))
      .map(f => ({ fruit: f.fruit, family: f.family, ha: f.ha, share: sownHa > 0 ? f.ha / sownHa : 0 }));
    return { sownHa, bareHa: (entry && entry.bareHa) || 0, harvestedHa, crops, mixed: crops.length >= 2 };
  }

  // The compositions by farmland id, from the server's report.
  function byFarmland(report) {
    const out = {};
    for (const e of (report && report.fields) || []) out[e.farmlandId] = composition(e);
    return out;
  }

  // The mixed field's crops as one line: icon, name and share of each crop,
  // joined by a middle dot. h gives icon(fruit), title(fruit) (escaped) and
  // pct(whole percent).
  function cropsHtml(comp, h) {
    return comp.crops.map(c => `<span class="mix-crop">${h.icon(c.fruit)}${h.title(c.fruit)} ${h.pct(Math.round(c.share * 100))}</span>`).join(' · ');
  }

  const api = { MIN_SHARE, MIN_HA, familyOf, composition, byFarmland, cropsHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropMix = api;
})(this);
