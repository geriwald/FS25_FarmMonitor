// One shared size for every map marker: vehicle badges, hitched tools, crop
// diamonds and place pins. Pure, unit-tested with node (tests/js/), loaded as-is
// by the dashboard. The S / M / L setting multiplies every base size; the bases
// are multiples of 8 so the 32-unit icon viewBoxes scale cleanly at M.
(function (root) {
  const LEVELS = { S: 0.75, M: 1, L: 1.25 };
  const BASE = { vehicle: 32, tool: 24, crop: 32, poi: 32 };

  function level(v) {
    return Object.prototype.hasOwnProperty.call(LEVELS, v) ? v : 'M';
  }

  function size(kind, lvl) {
    return Math.round(BASE[kind] * LEVELS[level(lvl)]);
  }

  // Map coordinate v moved so that pan + v * zoom (its screen position under
  // #map-inner's translate/scale) is a whole pixel: edges stay crisp instead
  // of being spread over two half-lit pixels.
  function snap(v, pan, zoom) {
    return (Math.round(pan + v * zoom) - pan) / zoom;
  }

  const api = { LEVELS, BASE, level, size, snap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IconScale = api;
})(this);
