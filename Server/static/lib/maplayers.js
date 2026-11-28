// Layer registry of the Map view (spec: docs/specs/2026-11-28-map-layers-panel-design.md).
// Pure functions, unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  function createRegistry() {
    const byId = new Map();
    const legendEntries = [];

    function register(layer) {
      if (!layer || typeof layer.id !== 'string' || !layer.id) throw new Error('map layer: missing id');
      if (typeof layer.order !== 'number') throw new Error(`map layer ${layer.id}: missing order`);
      if (!layer.group) throw new Error(`map layer ${layer.id}: missing group`);
      if (!layer.labelKey) throw new Error(`map layer ${layer.id}: missing labelKey`);
      if (byId.has(layer.id) || legendEntries.some(e => e.id === layer.id)) throw new Error(`map layer ${layer.id}: already registered`);
      byId.set(layer.id, { defaultOn: false, opacity: false, ...layer });
      return byId.get(layer.id);
    }

    // A layer drawn in see-through paths (intensity) starts its slider at 50 %,
    // which is today's look; 100 % is full opacity (see intensityFactor).
    function defaultOpacity(l) {
      return l.intensity ? 0.5 : 1;
    }

    function layers() {
      return [...byId.values()].sort((a, b) => a.order - b.order);
    }

    function get(id) { return byId.get(id); }

    function defaults() {
      const s = {};
      for (const l of layers()) s[l.id] = { on: !!l.defaultOn, opacity: defaultOpacity(l) };
      return s;
    }

    function loadState(raw) {
      const s = defaults();
      let saved;
      try { saved = JSON.parse(raw); } catch (_) { return s; }
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return s;
      for (const id of Object.keys(s)) {
        const e = saved[id];
        if (!e || typeof e !== 'object') continue;
        // An entry records the default in force when it was written (d). One
        // still equal to it was never touched, and follows the current default.
        // An entry from before d compares with the layer's former default.
        const l = byId.get(id);
        const writtenDefault = typeof e.d === 'boolean' ? e.d : (l.formerDefaultOn ?? !!l.defaultOn);
        if (typeof e.on === 'boolean' && e.on !== writtenDefault) s[id].on = e.on;
        // Opacity likewise: an entry still at the default it was written with
        // (od; 1 before od existed) follows the current default.
        const writtenOpacity = typeof e.od === 'number' ? e.od : 1;
        if (typeof e.opacity === 'number' && e.opacity >= 0 && e.opacity <= 1 && e.opacity !== writtenOpacity) s[id].opacity = e.opacity;
      }
      return s;
    }

    function saveState(state) {
      const out = {};
      for (const l of layers()) if (state[l.id]) out[l.id] = { on: !!state[l.id].on, opacity: state[l.id].opacity ?? 1, d: !!l.defaultOn, od: defaultOpacity(l) };
      return JSON.stringify(out);
    }

    function isVisible(state, id) {
      const l = byId.get(id);
      if (!l || !state[id] || !state[id].on) return false;
      return l.parent ? isVisible(state, l.parent) : true;
    }

    function pfClipTarget(state) {
      return isVisible(state, 'fields') ? 'fields' : 'farmlands';
    }

    // The panel: groups in GROUP_ORDER (unknown groups after them, by the rank
    // of their lowest layer), layers by panelOrder, which defaults to the
    // stacking order and never changes it.
    function groups() {
      const panel = l => l.panelOrder ?? l.order;
      const out = [];
      for (const l of layers()) {
        let g = out.find(x => x.id === l.group);
        if (!g) out.push(g = { id: l.group, layers: [] });
        g.layers.push(l);
      }
      for (const g of out) g.layers.sort((a, b) => panel(a) - panel(b));
      const rank = g => { const i = GROUP_ORDER.indexOf(g.id); return i < 0 ? GROUP_ORDER.length : i; };
      return out.map((g, i) => [g, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([g]) => g);
    }

    // A legend that belongs to no single layer (the ownership palette): shown
    // in the legend sheet when one of the layers in `when` is visible.
    function registerLegend(entry) {
      if (byId.has(entry.id) || legendEntries.some(e => e.id === entry.id)) throw new Error(`map legend ${entry.id}: already registered`);
      legendEntries.push({ group: entry.id, ...entry });
    }

    // The legend sheet: every legend to show, grouped, in stacking order.
    function legendSheet(state, opts) {
      const all = !!(opts && opts.all);
      const items = layers().filter(l => l.legend && (all || isVisible(state, l.id)))
        .concat(legendEntries.filter(e => all || e.when.some(id => isVisible(state, id))))
        .sort((a, b) => a.order - b.order);
      const out = [];
      for (const item of items) {
        let g = out.find(x => x.id === item.group);
        if (!g) out.push(g = { id: item.group, items: [] });
        g.items.push(item);
      }
      return out;
    }

    // The legend card: the Ownership palette first when it applies, then the
    // panel's groups in panel order, each with its visible layers that have a
    // legend (spec map-legend-card, decision 8).
    function legendCard(state) {
      const out = legendEntries.filter(e => e.when.some(id => isVisible(state, id)))
        .map(e => ({ id: e.id, items: [e] }));
      for (const g of groups()) {
        const items = g.layers.filter(l => l.legend && isVisible(state, l.id));
        if (items.length) out.push({ id: g.id, items });
      }
      return out;
    }

    return { register, registerLegend, legendSheet, legendCard, layers, get, defaults, loadState, saveState, isVisible, pfClipTarget, groups };
  }

  // Slider of an intensity layer → factor on its paths' own opacity: 0 at 0 %,
  // 1 (today's look) at 50 %, 4 at 100 % (capped at full opacity by the paths).
  function intensityFactor(s) {
    return s <= 0.5 ? s / 0.5 : 1 + (s - 0.5) / 0.5 * 3;
  }

  // Order of the groups in the layer panel (spec map-layers-panel, decision 13).
  const GROUP_ORDER = ['land', 'soil', 'pf', 'icons', 'buildings', 'transport'];

  // UI state of the map (localStorage fm_mapUi): whether the legend card is
  // collapsed. Bad values fall back.
  const UI_DEFAULTS = { legendCollapsed: false };

  function loadUiState(raw) {
    const s = { ...UI_DEFAULTS };
    let saved;
    try { saved = JSON.parse(raw); } catch (_) { return s; }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return s;
    if (typeof saved.legendCollapsed === 'boolean') s.legendCollapsed = saved.legendCollapsed;
    return s;
  }

  function saveUiState(s) {
    return JSON.stringify({ legendCollapsed: s.legendCollapsed });
  }

  // A field and its farmland share their number: with Fields on, a farmland
  // that holds a field leaves the label to "Field N" (decision 12).
  function farmlandLabelShown(fieldsVisible, hasField) {
    return !(fieldsVisible && hasField);
  }

  const api = { createRegistry, loadUiState, saveUiState, farmlandLabelShown, GROUP_ORDER, intensityFactor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MapLayers = api;
})(this);
