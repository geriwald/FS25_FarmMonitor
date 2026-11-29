// The crop state layer's colours: the game's map overlay legend
// (MapOverlayGenerator FRUIT_COLOR* constants, linear RGB). The FS25 Lua
// mirror strips those constants; the values are FS22's, which match the FS25
// legend colour for colour. Pure, unit-tested with node (tests/js/), loaded
// as-is by the dashboard.
(function (root) {
  const GAME = {
    // FRUIT_COLORS_GROWING: eight greens, light to dark; four when colour-blind.
    growing: {
      default: [[0.227, 0.5711, 0.0176], [0.1683, 0.4678, 0.0152], [0.1221, 0.3813, 0.013], [0.0823, 0.3006, 0.011],
        [0.0529, 0.2346, 0.0091], [0.0296, 0.1746, 0.0075], [0.0144, 0.1248, 0.006], [0.0048, 0.0844, 0.0048]],
      colorBlind: [[1, 0.9473, 0.227], [1, 0.9046, 0.013], [0.5583, 0.4735, 0.007], [0.2122, 0.1779, 0.0027]],
    },
    harvestReady: { default: [0.7758, 0.3095, 0.013], colorBlind: [0.0561, 0.1384, 0.5841] },   // FRUIT_COLORS_HARVEST
    preparation:  { default: [0.7011, 0.0452, 0.0123], colorBlind: [0.3231, 0.3467, 0.4621] },  // FRUIT_COLOR_REMOVE_TOPS
    withered:     { default: [0.1441, 0.0452, 0.0123], colorBlind: [0.1195, 0.1144, 0.0908] },  // FRUIT_COLOR_WITHERED
    empty:        { default: [0.2647, 0.1038, 0.358], colorBlind: [0.2647, 0.1038, 0.358] },    // FRUIT_COLOR_CUT
  };

  // #rrggbb of a linear RGB colour (0-1), as the server's linearToSRGBHex.
  function linearToHex(c) {
    return '#' + c.map(v => {
      v = Math.min(1, Math.max(0, v));
      v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      return Math.round(v * 255).toString(16).padStart(2, '0');
    }).join('');
  }

  // The colours of the classes. Growing has four shades, one per quarter of
  // growth; the game gives growth state i of n the colour
  // max(floor(#colours / n × i), 1) (1-based), so each quarter's last state
  // takes colours 2, 4, 6, 8 of the eight (1-4 of the colour-blind four).
  function cropStateColors(blind) {
    const mode = blind ? 'colorBlind' : 'default';
    const greens = GAME.growing[mode];
    const growing = [0.25, 0.5, 0.75, 1].map(t => linearToHex(greens[Math.max(Math.floor(greens.length * t), 1) - 1]));
    const out = { growing };
    for (const k of ['harvestReady', 'preparation', 'withered', 'empty']) out[k] = linearToHex(GAME[k][mode]);
    return out;
  }

  // The shade of a growing crop at its progress (0..1), as the raster's quarters.
  function growingColor(progress, blind) {
    const g = cropStateColors(blind).growing;
    return g[Math.min(g.length - 1, Math.max(0, Math.floor(progress * g.length)))];
  }

  const api = { cropStateColors, growingColor, linearToHex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropStateColors = api;
})(this);
