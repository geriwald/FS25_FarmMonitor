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

  // Icons outside the map, one size per context (not scaled by S / M / L):
  // the side nav, a legend and an icon inside a sentence 16, an icon heading a
  // card row 32, a card title 48, a panel header 64, the map detail sheet's header 64.
  const CARD = Object.freeze({ nav: 16, row: 32, title: 48, header: 64, detail: 64 });

  const api = { LEVELS, BASE, CARD, level, size, snap };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IconScale = api;
})(this);
