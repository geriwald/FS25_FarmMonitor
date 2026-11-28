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

    function layers() {
      return [...byId.values()].sort((a, b) => a.order - b.order);
    }

    function get(id) { return byId.get(id); }

    function defaults() {
      const s = {};
      for (const l of layers()) s[l.id] = { on: !!l.defaultOn, opacity: 1 };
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
        if (typeof e.on === 'boolean') s[id].on = e.on;
        if (typeof e.opacity === 'number' && e.opacity >= 0 && e.opacity <= 1) s[id].opacity = e.opacity;
      }
      return s;
    }

    function saveState(state) {
      const out = {};
      for (const l of layers()) if (state[l.id]) out[l.id] = { on: !!state[l.id].on, opacity: state[l.id].opacity ?? 1 };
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

    function groups() {
      const out = [];
      for (const l of layers()) {
        let g = out.find(x => x.id === l.group);
        if (!g) out.push(g = { id: l.group, layers: [] });
        g.layers.push(l);
      }
      return out; // groups follow the rank of their lowest layer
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

    return { register, registerLegend, legendSheet, layers, get, defaults, loadState, saveState, isVisible, pfClipTarget, groups };
  }

  // UI state of the panel and the legend sheet (localStorage fm_mapUi):
  // which legends are unfolded, whether the sheet is open and shows every
  // layer, and the soil scan mode sent to the mod. Bad values fall back.
  const UI_DEFAULTS = { legendOpen: [], sheetOpen: false, sheetAll: false, soilScanMode: 'owned' };

  function loadUiState(raw) {
    const s = { ...UI_DEFAULTS, legendOpen: [] };
    let saved;
    try { saved = JSON.parse(raw); } catch (_) { return s; }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return s;
    if (Array.isArray(saved.legendOpen)) s.legendOpen = saved.legendOpen.filter(id => typeof id === 'string');
    if (typeof saved.sheetOpen === 'boolean') s.sheetOpen = saved.sheetOpen;
    if (typeof saved.sheetAll === 'boolean') s.sheetAll = saved.sheetAll;
    if (saved.soilScanMode === 'owned' || saved.soilScanMode === 'all') s.soilScanMode = saved.soilScanMode;
    return s;
  }

  function saveUiState(s) {
    return JSON.stringify({ legendOpen: s.legendOpen, sheetOpen: s.sheetOpen, sheetAll: s.sheetAll, soilScanMode: s.soilScanMode });
  }

  // A field and its farmland share their number: with Fields on, a farmland
  // that holds a field leaves the label to "Field N" (decision 12).
  function farmlandLabelShown(fieldsVisible, hasField) {
    return !(fieldsVisible && hasField);
  }

  const api = { createRegistry, loadUiState, saveUiState, farmlandLabelShown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MapLayers = api;
})(this);
