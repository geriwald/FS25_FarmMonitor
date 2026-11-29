// Crop pictograms for the Map view's Crops layer: one monochrome glyph per
// crop, drawn from scratch in the flat language of the vehicle badges
// (lib/vehicleicons.js). Each glyph is the inner markup of a 0 0 24 24
// viewBox, filled shapes only, fill="currentColor": the layer sets the
// colour (black or white for contrast) and the badge around it.
// Pure functions, unit-tested with node (tests/js/), loaded as-is.
(function (root) {
  const F = 'fill="currentColor"';
  const E = (cx, cy, rx, ry, rot = 0) =>
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${rot ? ` transform="rotate(${rot} ${cx} ${cy})"` : ''} ${F}/>`;
  const C = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" ${F}/>`;
  const R = (x, y, w, h, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${F}/>`;
  const P = (d, evenodd = false) => `<path d="${d}"${evenodd ? ' fill-rule="evenodd"' : ''} ${F}/>`;

  const sunflower = () => {
    let s = C(12, 12, 3.4);
    for (let i = 0; i < 8; i++) {
      const a = i * 45, rad = a * Math.PI / 180;
      s += E(+(12 + 7.2 * Math.sin(rad)).toFixed(2), +(12 - 7.2 * Math.cos(rad)).toFixed(2), 1.9, 3, a);
    }
    return s;
  };

  const GLYPHS = {
    // Cereals
    wheat: R(11, 12, 2, 10.5, 0.9) + E(12, 3.6, 1.7, 2.6)
      + E(9.9, 7, 1.6, 2.6, -28) + E(14.1, 7, 1.6, 2.6, 28)
      + E(9.9, 10.4, 1.6, 2.6, -28) + E(14.1, 10.4, 1.6, 2.6, 28)
      + E(9.9, 13.8, 1.6, 2.6, -28) + E(14.1, 13.8, 1.6, 2.6, 28),
    barley: R(11, 12, 2, 10.5, 0.9)
      + E(10.3, 8, 1.3, 2.2, -20) + E(13.7, 8, 1.3, 2.2, 20) + E(10.3, 11, 1.3, 2.2, -20)
      + E(13.7, 11, 1.3, 2.2, 20) + E(10.3, 14, 1.3, 2.2, -20) + E(13.7, 14, 1.3, 2.2, 20)
      + P('M10.4,6.6 L6.8,0.8 L8.2,0.4 L11.4,6.2 Z M11.4,5.6 L11.6,0 L12.6,0 L12.6,5.6 Z M13.6,6.6 L17.2,0.8 L15.8,0.4 L12.6,6.2 Z'),
    oat: R(11, 3, 2, 19.5, 0.9) + E(12, 3.4, 1.5, 2.5)
      + P('M11.2,6 L7.6,6.8 L7.6,7.8 L11.2,7.4 Z M12.8,6 L16.4,6.8 L16.4,7.8 L12.8,7.4 Z'
        + ' M11.2,12 L8.9,12.8 L8.9,13.8 L11.2,13.4 Z M12.8,12 L15.1,12.8 L15.1,13.8 L12.8,13.4 Z')
      + E(7.2, 10.3, 1.6, 2.8, 12) + E(16.8, 10.3, 1.6, 2.8, -12) + E(8.6, 16.3, 1.5, 2.6, 12) + E(15.4, 16.3, 1.5, 2.6, -12),
    rice: P('M6,22.5 C7,14 10,6 16,3.6 L16.8,5.2 C11.5,7.4 8.7,14.5 8.2,22.5 Z')
      + E(15.2, 7.6, 1.4, 2.4, 25) + E(17.6, 10, 1.4, 2.4, 20) + E(18.9, 13.4, 1.4, 2.4, 8)
      + E(12.4, 9.8, 1.4, 2.4, 32) + E(14.5, 12.8, 1.4, 2.4, 18),
    ricelonggrain: P('M6,22.5 C7,14 10,6 16,3.6 L16.8,5.2 C11.5,7.4 8.7,14.5 8.2,22.5 Z')
      + E(15.4, 8, 1, 3.3, 28) + E(18.2, 11.6, 1, 3.3, 14) + E(12.2, 10.6, 1, 3.3, 34) + E(14.8, 14.4, 1, 3.3, 20),
    sorghum: R(11, 10, 2, 12.5, 0.9) + E(12, 6.2, 3.4, 5.4) + E(16, 16.6, 1.5, 4.4, 42) + E(8.2, 18.6, 1.3, 3.6, -40),
    maize: P('M12,2.6 A3.7,7.4 0 1,1 11.99,2.6 Z M10.2,5.4 h1.4 v9 h-1.4 Z M12.4,5.4 h1.4 v9 h-1.4 Z', true)
      + P('M12,22.5 C6,19.5 5,13.5 7.2,9 C7.8,14 9.8,17.4 12,18.6 Z')
      + P('M12,22.5 C18,19.5 19,13.5 16.8,9 C16.2,14 14.2,17.4 12,18.6 Z'),
    // Oil and protein crops
    canola: E(12, 3.9, 1.9, 2.5) + E(12, 9.7, 1.9, 2.5) + E(9.1, 6.8, 2.5, 1.9) + E(14.9, 6.8, 2.5, 1.9)
      + R(11, 12.6, 2, 9.9, 0.9) + E(15.6, 17, 1.7, 3.6, 45) + C(7.6, 14.6, 1.7),
    sunflower: sunflower(),
    soybean: C(7.5, 16.6, 3.3) + C(11.8, 12.2, 3.4) + C(16.1, 7.9, 3.3) + P('M16.6,5 L19.6,1.8 L20.7,2.9 L18.1,5.8 Z'),
    // Roots and tubers
    potato: P('M3.4,13.4 a8.6,6.4 -18 1,0 17.2,-2.8 a8.6,6.4 -18 1,0 -17.2,2.8 Z'
      + ' M8.2,11.6 a1.1,1.1 0 1,0 2.2,0 a1.1,1.1 0 1,0 -2.2,0 Z M13.4,14.4 a1.1,1.1 0 1,0 2.2,0 a1.1,1.1 0 1,0 -2.2,0 Z'
      + ' M14.1,9 a1,1 0 1,0 2,0 a1,1 0 1,0 -2,0 Z', true),
    sugarbeet: P('M6.4,10.2 C6.4,8.6 17.6,8.6 17.6,10.2 C17.6,15 14,19 12,23.2 C10,19 6.4,15 6.4,10.2 Z')
      + E(8.9, 4.6, 1.9, 4, -25) + E(12, 3.8, 1.9, 4.2) + E(15.1, 4.6, 1.9, 4, 25),
    beetroot: C(12, 14, 5.6) + P('M11,19 L12,23.6 L13,19 Z') + E(9.9, 4.9, 1.7, 3.8, -20) + E(14.1, 4.9, 1.7, 3.8, 20),
    carrot: P('M8.4,9.2 C8.4,7.9 15.6,7.9 15.6,9.2 L12.7,23.2 L11.3,23.2 Z')
      + E(9.9, 4.5, 1.2, 3.6, -25) + E(12, 3.6, 1.2, 3.8) + E(14.1, 4.5, 1.2, 3.6, 25),
    parsnip: P('M7.4,9.6 C7.4,7.8 16.6,7.8 16.6,9.6 L12.8,23.2 L11.2,23.2 Z M9.3,12.4 h5.4 v1.4 h-5.4 Z M10.2,16.2 h3.6 v1.4 h-3.6 Z', true)
      + E(10.1, 4.4, 2, 3.4, -30) + E(13.9, 4.4, 2, 3.4, 30),
    oilseedradish: P('M4.2,20.6 C3.4,12 8,4 19.8,3 C20.6,13 14.6,20.4 4.2,20.6 Z M5.4,19.8 L17.6,5.4 L18.2,6 L6,20.4 Z', true)
      + P('M2.4,22.6 L4.6,19.4 L5.8,20.4 L3.4,23.4 Z'),
    // Industrial crops
    sugarcane: P('M6.4,4 h2.6 v18.5 h-2.6 Z M10.9,1.5 h2.6 v21 h-2.6 Z M15.4,5 h2.6 v17.5 h-2.6 Z'
      + ' M6.4,9.6 h2.6 v1.4 h-2.6 Z M6.4,15.6 h2.6 v1.4 h-2.6 Z M10.9,7.4 h2.6 v1.4 h-2.6 Z M10.9,14 h2.6 v1.4 h-2.6 Z'
      + ' M15.4,11 h2.6 v1.4 h-2.6 Z M15.4,17 h2.6 v1.4 h-2.6 Z', true)
      + E(19.6, 6.6, 1.3, 4.6, 32),
    cotton: C(9, 8.6, 3.4) + C(15, 8.6, 3.4) + C(12, 5.3, 3.4) + C(12, 10.4, 3.1)
      + P('M7.2,14.2 L12,17.2 L16.8,14.2 L15.4,17 L12,19.2 L8.6,17 Z') + R(11, 18.8, 2, 4, 0.9),
    // Permanent crops and trees
    grape: P('M11.6,1.6 h1.4 v4.6 h-1.4 Z') + E(16.4, 3.4, 2.8, 1.6, -20)
      + C(7.7, 8.6, 2.1) + C(12, 8.6, 2.1) + C(16.3, 8.6, 2.1) + C(9.85, 12.5, 2.1) + C(14.15, 12.5, 2.1) + C(12, 16.4, 2.1),
    olive: P('M3,20 L19,4 L20.2,5.2 L4.2,21.2 Z') + E(8.4, 12, 1.2, 3.6, -40) + E(16.2, 9.6, 1.2, 3.6, 40)
      + E(14.6, 14.4, 2.3, 3.1, -20) + E(9.6, 18.6, 2.1, 2.9, -20),
    poplar: P('M12,1.4 C16.6,6 16.6,15 12,19.2 C7.4,15 7.4,6 12,1.4 Z') + R(11, 18.4, 2, 5, 0.6),
    // Vegetables
    greenbean: P('M4.6,3.6 C9,3.8 11.2,9 12.6,12.8 C14,16.8 16.4,19.6 20.2,20.2 C19.8,21.6 18.9,22.4 17.6,22.4'
      + ' C13.4,22 11.3,18.4 9.9,14.8 C8.5,11 7,7 4.2,5.4 Z') + P('M3,2.6 L5.2,3.4 L4.6,5.2 Z'),
    pea: P('M2.8,11.4 C6,19.4 18,19.4 21.2,11.4 C17.6,15.6 6.4,15.6 2.8,11.4 Z')
      + C(7.4, 11.4, 2) + C(12, 12, 2.1) + C(16.6, 11.4, 2) + P('M19.5,9.5 C20.5,7 22.5,6.5 22.8,8 C22,7.6 21,8.2 20.6,10 Z'),
    spinach: P('M11.4,21 C3,19.6 2,10 6.4,4.6 C12.4,6.6 14,14.2 11.4,21 Z M10.6,19 L6.6,7.6 L7.4,7.4 L11.4,18.8 Z', true)
      + P('M12.6,21 C21,19.6 22,10 17.6,4.6 C11.6,6.6 10,14.2 12.6,21 Z M13.4,19 L17.4,7.6 L16.6,7.4 L12.6,18.8 Z', true),
    // Grassland
    grass: P('M4,22.5 C4.5,15 3.5,10 2,6 C5,9.5 6.4,15 6.4,22.5 Z M9,22.5 C9,14 8.5,8 7,2.5 C10.5,8 11.4,14 11.2,22.5 Z'
      + ' M13.4,22.5 C13.5,14 14.5,8 17,3.5 C15.6,9 15.6,15 15.6,22.5 Z M18,22.5 C18.5,16 19.5,12 22,8.5 C21.2,13 20.4,17 20.2,22.5 Z'),
    // Unknown crop (e.g. from a mod): a sprout.
    generic: R(11, 10, 2, 11, 0.9)
      + P('M12,11 C8,11 4.5,8.5 4,4.5 C8,4.5 11.5,7 12,11 Z M12,9 C12.5,5 15.5,2.5 20,2.5 C19.5,6.5 16,9 12,9 Z')
      + P('M5,22.5 C8,19.6 16,19.6 19,22.5 Z'),
  };

  // Map-specific variants that draw as a base crop.
  const ALIASES = { meadow: 'grass', meadowalpin: 'grass' };

  function keyFor(fruitName) {
    const key = String(fruitName || '').toLowerCase();
    if (GLYPHS[key]) return key;
    return ALIASES[key] || 'generic';
  }

  function glyph(id) {
    return GLYPHS[id] || GLYPHS.generic;
  }

  // The crop categories of the crop picker, in display order: one table.
  // A crop missing here (a mod's) falls in 'other', shown last.
  const GROUPS = [
    ['cereals', ['wheat', 'barley', 'oat', 'rice', 'ricelonggrain', 'sorghum', 'maize']],
    ['oilseeds', ['canola', 'sunflower', 'soybean']],
    ['roots', ['potato', 'sugarbeet', 'beetroot', 'carrot', 'parsnip']],
    ['vegetables', ['greenbean', 'pea', 'spinach']],
    ['forage', ['grass', 'meadow', 'meadowalpin', 'oilseedradish']],
    ['special', ['sugarcane', 'cotton', 'grape', 'olive', 'poplar']],
  ];

  function groupOf(fruitName) {
    const key = String(fruitName || '').toLowerCase();
    const hit = GROUPS.find(([, crops]) => crops.includes(key));
    return hit ? hit[0] : 'other';
  }

  // Crops ({ name, title }) by category, in the table's order, sorted by
  // title within each; empty categories left out.
  function groupCrops(crops, locale) {
    const order = [...GROUPS.map(([g]) => g), 'other'];
    return order.map(group => ({
      group,
      crops: crops.filter(c => groupOf(c.name) === group)
        .sort((a, b) => String(a.title || a.name).localeCompare(String(b.title || b.name), locale)),
    })).filter(g => g.crops.length);
  }

  const api = { keyFor, glyph, KEYS: Object.keys(GLYPHS), GROUPS, groupOf, groupCrops };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CropIcons = api;
})(this);
