// Point-of-interest pins on the Map view and wherever a place appears
// (option A of the 2026-11-28 board, chosen by Géraud). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
// Same visual language as the vehicle badges: flat fill, darker outline of the
// same hue, white halo, pictogram with a contrast of at least 4.5. The pin is
// the shape of places; its tip marks the exact position. Inline fills only.
(function (root) {
  // One colour per family: the tile colour of the in-game map legend
  // (Géraud, 2026-11-29): unloading/selling, loading/fuel, productions,
  // animals, others. Pictograms are white as in the game; on the two light
  // tiles white alone is too faint, so it gets a thin dark outline (edge).
  const EDGE_CYAN = '#0a5354', EDGE_YELLOW = '#4d4a05';
  const KINDS = {
    sell:  { color: '#8d0d5f', ink: '#ffffff' },
    prod:  { color: '#16c6c8', ink: '#ffffff', edge: EDGE_CYAN },
    farm:  { color: '#166a5f', ink: '#ffffff' },
    fuel:  { color: '#264bb0', ink: '#ffffff' },
    shop:  { color: '#cdc60d', ink: '#ffffff', edge: EDGE_YELLOW },
    train: { color: '#cdc60d', ink: '#ffffff', edge: EDGE_YELLOW },
    store: { color: '#264bb0', ink: '#ffffff' },
    other: { color: '#cdc60d', ink: '#ffffff', edge: EDGE_YELLOW },
  };
  const FARM = new Set(['COW', 'PIG', 'SHEEP', 'CHICKEN', 'HORSE', 'GOOSE', 'RABBIT', 'GOAT', 'BUFFALO']);
  // The game's PlaceableHotspot types (and our placeable types) by family.
  // STORAGE is ours: an unloading hotspot that sells nothing (a farm silo).
  const TYPE_KIND = {
    SELLING_STATION: 'sell', UNLOADING: 'sell', UNLOADING_PALLET: 'sell',
    PRODUCTION_POINT: 'prod',
    FUEL: 'fuel', ELECTRICITY: 'fuel',
    SHOP: 'shop', SHOP_ANIMAL: 'farm',
    TRAIN: 'train', UNLOADING_TRAIN: 'train',
    LOADING: 'store', STORAGE: 'store',
  };

  function kindOf(type) {
    return TYPE_KIND[type] || (FARM.has(type) ? 'farm' : 'other');
  }

  // The type a hotspot is drawn by: the game's own hotspot type when the
  // export has it (hotspotType), else our placeable type.
  function hotspotKey(hs) {
    const type = (hs && hs.type) || 'MISC';
    const game = hs && hs.hotspotType;
    if (!game || game === type) return type;
    if (game === 'UNLOADING') return type === 'SELLING_STATION' ? type : 'STORAGE';
    return game;
  }

  // The legend: each family once, with a type drawn in it.
  const LEGEND = [['sell', 'SELLING_STATION'], ['prod', 'PRODUCTION_POINT'], ['farm', 'COW'], ['fuel', 'FUEL'],
    ['shop', 'SHOP'], ['train', 'TRAIN'], ['store', 'STORAGE'], ['other', 'MISC']];
  const colorOf = type => KINDS[kindOf(type)].color;
  const inkOf = type => KINDS[kindOf(type)].ink;
  const edgeOf = type => KINDS[kindOf(type)].edge;

  function darker(hex, f = 0.55) {
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('');
  }

  // viewBox 0 -1 32 42; the tip is at (16, 39).
  const PIN = 'M16 39 C16 39 3.5 25 3.5 15.5 A12.5 12.5 0 0 1 28.5 15.5 C28.5 25 16 39 16 39 Z';
  const VB_W = 32, VB_H = 42, TIP_X = 16, TIP_Y_FROM_TOP = 40;

  // A pin `size` px wide; `picto` is the pictogram as a complete <svg> whose
  // own viewBox and fills/strokes are set by the caller (it is placed in the
  // round head of the pin).
  // An icon's tooltip (spec 2026-11-29-icon-family-tooltips): given a title,
  // the SVG is named for hover and screen readers; without one, hidden from them.
  const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const a11y = title => title ? `role="img" aria-label="${_esc(title)}"` : 'aria-hidden="true"';
  const titleTag = title => title ? `<title>${_esc(title)}</title>` : '';

  function pinSvg(type, size, picto, title) {
    const { color } = KINDS[kindOf(type)];
    const head = (picto || '').replace(/^<svg\b/, '<svg x="7" y="6.5" width="18" height="18"');
    return `<svg width="${size}" height="${Math.round(size * VB_H / VB_W)}" viewBox="0 -1 ${VB_W} ${VB_H}" overflow="visible" shape-rendering="geometricPrecision" ${a11y(title)}>${titleTag(title)}`
      + `<path d="${PIN}" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-opacity="0.85"/>`
      + `<path d="${PIN}" fill="${color}" stroke="${darker(color)}" stroke-width="1.6"/>`
      + head + '</svg>';
  }

  // Where to put the pin's top-left corner so its tip lands on the place.
  function tipOffset(size) {
    const h = Math.round(size * VB_H / VB_W);   // whole pixels, as pinSvg
    return { x: -size * TIP_X / VB_W, y: -h * TIP_Y_FROM_TOP / VB_H };
  }

  const api = { KINDS, LEGEND, kindOf, hotspotKey, colorOf, inkOf, edgeOf, pinSvg, tipOffset };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PoiIcons = api;
})(this);
