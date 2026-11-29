// Soil layers whose density-map states are not ordered by severity, classed
// by state instead of by threshold (spec:
// docs/specs/2026-11-29-map-stepped-layers-design.md, weed amendment). Pure,
// unit-tested with node (tests/js/), loaded as-is by the dashboard.
(function (root) {
  // data/maps/maps_weed.xml: 1-2 young (invisible), 3-5 growing (yield
  // factors 0.5, 0.75, 1.0), 6 damaged by the weeder (factor 0.5, still
  // green in the game), 7-9 killed by the herbicide, not gone yet (brown in
  // the game). The other soil layers are monotonic.
  const SOIL_STATES = {
    weed: { maxVal: 9, steps: { 1: 1, 2: 1, 3: 2, 4: 2, 6: 2, 5: 3 }, apart: [7, 8, 9] },
  };

  // The game's map colours, linear RGB as in <mapColors> of
  // data/maps/maps_stones.xml and maps_weed.xml; base/MapOverlayGenerator.lua
  // passes them to the overlay as they are (stoneSystem/weedSystem:getColors()).
  // One colour per step of the dashboard, then the colour of the states set apart.
  // Stones: steps are states 2, 3, 4. Weeds: the game's own weed greens are
  // too close to tell three steps apart, so young (1-2), penalizing (3, 4, 6)
  // and heavy (5) take the game's growing greens 1, 5 and 8 of
  // MapOverlayGenerator.FRUIT_COLORS_GROWING (light, mid, dark); killed (7-9)
  // the weed brown. Colour-blind: maps_weed.xml's own yellows.
  const GAME_COLORS = {
    stone: {
      default:    [[0.995, 0.685, 0], [0.846, 0.216, 0], [0.695, 0.007, 0]],
      colorBlind: [[0.995, 0.685, 0], [0.846, 0.216, 0], [0.695, 0.007, 0]],
    },
    weed: {
      default:    [[0.227, 0.5711, 0.0176], [0.0529, 0.2346, 0.0091], [0.0048, 0.0844, 0.0048]],
      colorBlind: [[1.0000, 0.9473, 0.2270], [1.0000, 0.9046, 0.0130], [0.5583, 0.4735, 0.0070]],
      apart:      { default: [0.1441, 0.0452, 0.0123], colorBlind: [0.1195, 0.1144, 0.0908] },
    },
  };

  // #rrggbb of a linear RGB colour (0-1), as the server's linearToSRGBHex.
  function linearToHex(c) {
    return '#' + c.map(v => {
      v = Math.min(1, Math.max(0, v));
      v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      return Math.round(v * 255).toString(16).padStart(2, '0');
    }).join('');
  }

  // A layer's game colours for the current colour-blind setting: its steps
  // and the colour of its states set apart (null when none); null for a
  // layer the game does not colour this way.
  function gameColors(name, blind) {
    const g = GAME_COLORS[name];
    if (!g) return null;
    const mode = blind ? 'colorBlind' : 'default';
    return { steps: g[mode].map(linearToHex), apart: g.apart ? linearToHex(g.apart[mode]) : null };
  }

  // The state behind an exported value (Lua writes floor(state / maxVal × 255)).
  function stateOf(value, maxVal) {
    return Math.round(value * maxVal / 255);
  }

  // Per cell, its step rank (0 = none) and whether it is set apart
  // (killed weeds: 255 in `apart`).
  function rankGrid(data, spec) {
    const ranks = new Uint8Array(data.length), apart = new Uint8Array(data.length);
    const set = new Set(spec.apart);
    for (let i = 0; i < data.length; i++) {
      const s = stateOf(data[i], spec.maxVal);
      if (set.has(s)) apart[i] = 255;
      else ranks[i] = spec.steps[s] || 0;
    }
    return { ranks, apart };
  }

  const api = { SOIL_STATES, stateOf, rankGrid, linearToHex, gameColors };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SoilStates = api;
})(this);
