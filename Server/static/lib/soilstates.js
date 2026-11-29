// Soil layers whose density-map states are not ordered by severity, classed
// by state instead of by threshold (spec:
// docs/specs/2026-11-29-map-stepped-layers-design.md, weed amendment). Pure,
// unit-tested with node (tests/js/), loaded as-is by the dashboard.
(function (root) {
  // data/maps/maps_weed.xml: 1-2 young (invisible), 3-5 growing (yield
  // factors 0.5, 0.75, 1.0), 6 damaged by the weeder (factor 0.5, still
  // green in the game), 7-9 killed by the herbicide, not gone yet (the
  // game's brown, sRGB of linear 0.1441 0.0452 0.0123). The other soil
  // layers are monotonic.
  const SOIL_STATES = {
    weed: { maxVal: 9, steps: { 1: 1, 2: 1, 3: 2, 4: 2, 6: 2, 5: 3 }, apart: [7, 8, 9], apartColor: '#6b3c1c' },
  };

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

  const api = { SOIL_STATES, stateOf, rankGrid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SoilStates = api;
})(this);
