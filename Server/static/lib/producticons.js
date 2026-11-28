// Product icons: every fill type that is not a crop (crops keep their diamond)
// nor a live animal (husbandry pin). Option A of the 2026-11-28 board, chosen by
// Géraud: a tag with a cut corner and an eyelet, colour by product family,
// pictogram by product. Pure, unit-tested with node (tests/js/), loaded as-is by
// the dashboard. Inline fills only (see ai/vehicle_icons.md).
(function (root) {
  // Colour by product family, outside every other palette (dE >= 23); ink is
  // the pictogram colour that keeps a contrast of at least 4.5.
  const FAMILIES = {
    animal:    { color: '#fde7c4', ink: '#1c1917' },
    processed: { color: '#86198f', ink: '#ffffff' },
    input:     { color: '#3f6212', ink: '#ffffff' },
    fodder:    { color: '#65a30d', ink: '#1c1917' },
    wood:      { color: '#c08457', ink: '#1c1917' },
  };

  // Pictograms in a 24x24 box; 'cut' parts are drawn in the tag colour (holes).
  const GLYPHS = {
    'milk': [['path', 'M9,2 H15 V5 L17.5,9 V21 Q17.5,22.5 16,22.5 H8 Q6.5,22.5 6.5,21 V9 L9,5 Z'], ['rect', 6.5, 12, 11, 5, 0, 'cut']],
    'egg': [['path', 'M4,13.5 A5,7 0 1 0 14,13.5 A5,7 0 1 0 4,13.5 Z'], ['path', 'M12.8,15.5 A4.2,6 0 1 0 21.2,15.5 A4.2,6 0 1 0 12.8,15.5 Z']],
    'wool': [['circle', 7, 13, 4.5], ['circle', 12, 9.5, 5], ['circle', 17, 13, 4.5], ['circle', 12, 16, 5]],
    'honey': [['rect', 5, 6, 14, 3, 1], ['path', 'M5.5,10 H18.5 V19.5 Q18.5,22 16,22 H8 Q5.5,22 5.5,19.5 Z'], ['rect', 5.5, 13, 13, 4, 0, 'cut']],
    'manure': [['path', 'M2,21 Q5,11 12,10 Q19,11 22,21 Z'], ['line', 'M8,7 Q7,5 8,3 M12,7 Q11,5 12,3 M16,7 Q15,5 16,3', 2]],
    'slurry': [['path', 'M12,2 C17,9 19,13 19,16 A7,7 0 0 1 5,16 C5,13 7,9 12,2 Z']],
    'flour': [['path', 'M8,3 H16 L14.5,6 Q20,9 20,16 Q20,22 12,22 Q4,22 4,16 Q4,9 9.5,6 Z'], ['line', 'M9,6 H15', 2]],
    'bread': [['path', 'M3,17 Q3,7 12,7 Q21,7 21,17 Z'], ['line', 'M8,10 L10,14 M12,9.5 L14,13.5 M16,10 L18,14', 2, 'cut']],
    'cheese': [['path', 'M2.5,18 L20,8 L21.5,18 Z'], ['circle', 9, 15, 1.6, 'cut'], ['circle', 15, 13, 1.4, 'cut'], ['rect', 2.5, 18, 19, 3, 0.5]],
    'sugar': [['rect', 3, 11, 9, 9, 1.5], ['rect', 12.5, 11, 9, 9, 1.5], ['rect', 7.5, 3, 9, 8, 1.5]],
    'oil': [['path', 'M10,2 H14 V5 L16.5,8 V21 Q16.5,22.5 15,22.5 H9 Q7.5,22.5 7.5,21 V8 L10,5 Z'], ['path', 'M12,11 C14,14 14.5,15.5 14.5,16.5 A2.5,2.5 0 0 1 9.5,16.5 C9.5,15.5 10,14 12,11 Z', 'cut']],
    'planks': [['rect', 2, 5, 20, 4, 0.8], ['rect', 2, 10.5, 20, 4, 0.8], ['rect', 2, 16, 20, 4, 0.8]],
    'clothes': [['path', 'M8,3 L3,6 L5,10.5 L7.5,9.5 V21 H16.5 V9.5 L19,10.5 L21,6 L16,3 Q12,7 8,3 Z']],
    'fertilizer': [['circle', 7, 8, 2.6], ['circle', 14, 6, 2.6], ['circle', 10.5, 13, 2.6], ['circle', 17.5, 12, 2.6], ['circle', 6.5, 18, 2.6], ['circle', 14, 18.5, 2.6]],
    'lime': [['path', 'M2,21 L9,9 L13,15 L16,11 L22,21 Z'], ['circle', 17, 5, 2]],
    'seeds': [['path', 'M4,13 A3,5 0 1 0 10,13 A3,5 0 1 0 4,13 Z'], ['path', 'M10,9 A3,5 0 1 0 16,9 A3,5 0 1 0 10,9 Z'], ['path', 'M14.5,15 A3,5 0 1 0 20.5,15 A3,5 0 1 0 14.5,15 Z']],
    'herbicide': [['path', 'M8,8 H15 V21 Q15,22 14,22 H9 Q8,22 8,21 Z'], ['path', 'M9.5,4 H17 V7 H9.5 Z'], ['line', 'M17,5.5 H21 M19,2.5 L21.5,1 M19,8.5 L21.5,10', 1.8]],
    'diesel': [['path', 'M4,7 L9,3 H19 Q20,3 20,4 V21 Q20,22 19,22 H5 Q4,22 4,21 Z'], ['line', 'M9,10 L15,17 M15,10 L9,17', 2, 'cut']],
    'silage': [['circle', 12, 12, 9.5], ['line', 'M3.5,9 Q12,13 20.5,9 M3.5,15 Q12,19 20.5,15', 2, 'cut']],
    'hay': [['circle', 12, 12, 9.5], ['ring', 12, 12, 5.5, 2, 'cut'], ['circle', 12, 12, 1.6, 'cut']],
    'straw': [['rect', 2.5, 6, 19, 12, 1.5], ['line', 'M2.5,10 H21.5 M2.5,14 H21.5', 2, 'cut']],
    'grass': [['line', 'M5,21 Q6,13 3,7 M9,21 Q9,12 8,4 M13,21 Q13,11 15,4 M17,21 Q18,14 21,9', 2.4]],
    'wood': [['circle', 8, 15, 6], ['circle', 17, 15, 5], ['circle', 12.5, 7, 4.5], ['ring', 8, 15, 2.6, 1.6, 'cut'], ['ring', 17, 15, 2, 1.6, 'cut']],
    'chips': [['path', 'M3,10 L8,7 L10,11 L5,13 Z'], ['path', 'M12,5 L18,4 L17,9 L12,9 Z'], ['path', 'M10,15 L16,13 L18,18 L12,20 Z'], ['path', 'M3,17 L8,16 L7,21 L3,20 Z']],
    crate: [['rect', 3, 6, 18, 14, 1.5], ['line', 'M3,11 H21 M9,6 V20 M15,6 V20', 2, 'cut']],
  };

  // Fill type → [family, glyph]. Built per glyph for readability.
  const PRODUCT = {};
  const put = (names, family, glyph) => { for (const n of names.split(/\s+/)) PRODUCT[n] = { family, glyph }; };
  put('MILK MILK_BOTTLED BUFFALOMILK BUFFALOMILK_BOTTLED GOATMILK GOATMILK_BOTTLED', 'animal', 'milk');
  put('EGG', 'animal', 'egg');
  put('WOOL', 'animal', 'wool');
  put('HONEY', 'animal', 'honey');
  put('MANURE', 'animal', 'manure');
  put('LIQUIDMANURE', 'animal', 'slurry');
  put('FLOUR RICEFLOUR', 'processed', 'flour');
  put('BREAD CAKE RICEROLLS', 'processed', 'bread');
  put('CHEESE BUFFALOMOZZARELLA GOATCHEESE BUTTER', 'processed', 'cheese');
  put('SUGAR', 'processed', 'sugar');
  put('CANOLA_OIL SUNFLOWER_OIL OLIVE_OIL RICE_OIL GRAPEJUICE', 'processed', 'oil');
  put('CLOTHES FABRIC', 'processed', 'clothes');
  put('CANNED_PEAS CEMENT CEMENTBRICKS CEREAL CHOCOLATE FURNITURE JARRED_GREENBEAN NOODLESOUP PAPERROLL CARTONROLL PIANO ' +
      'POTATOCHIPS PREFABWALL PRESERVEDBEETROOT PRESERVEDCARROTS PRESERVEDPARSNIP RAISINS RICE_BAGS RICE_BOXES ROOFPLATES ROPE ' +
      'SOUPCANSBEETROOT SOUPCANSCARROTS SOUPCANSMIXED SOUPCANSPARSNIP SOUPCANSPOTATO SPINACH_BAGS TOYTRACTOR WAGON BATHTUB ' +
      'BARREL BUCKET FERMENTEDNAPACABBAGE', 'processed', 'crate');
  put('FERTILIZER LIQUIDFERTILIZER MINERAL_FEED', 'input', 'fertilizer');
  put('LIME ROADSALT', 'input', 'lime');
  put('SEEDS LIQUIDSEEDTREATMENT RICESAPLINGS TREESAPLINGS', 'input', 'seeds');
  put('HERBICIDE SILAGE_ADDITIVE', 'input', 'herbicide');
  put('DIESEL DEF METHANE ELECTRICCHARGE', 'input', 'diesel');
  put('WATER GROUNDWATER DIGESTATE', 'input', 'slurry');
  put('BALE_NET BALE_TWINE BALE_WRAP TARP', 'input', 'crate');
  put('DRYGRASS DRYGRASS_WINDROW ROUNDBALE ROUNDBALE_DRYGRASS ROUNDBALE_GRASS ROUNDBALE_COTTON', 'fodder', 'hay');
  put('STRAW SQUAREBALE SQUAREBALE_DRYGRASS SQUAREBALE_GRASS SQUAREBALE_COTTON', 'fodder', 'straw');
  put('SILAGE FORAGE FORAGE_MIXING PIGFOOD', 'fodder', 'silage');
  put('GRASS_WINDROW CHAFF', 'fodder', 'grass');
  put('WOOD TREE ROUNDBALE_WOOD SQUAREBALE_WOOD', 'wood', 'wood');
  put('WOODCHIPS', 'wood', 'chips');
  put('PLANKS BOARDS WOODBEAM', 'wood', 'planks');

  // Field crops of the base game (their *_CUT windrows too) and greenhouse produce keep the crop diamond.
  const CROPS = new Set(('BARLEY BEETROOT CANOLA CARROT COTTON GRAPE GRASS GREENBEAN MAIZE MEADOW OAT OILSEEDRADISH OLIVE ' +
    'PARSNIP PEA POPLAR POTATO RICE RICELONGGRAIN SORGHUM SOYBEAN SPINACH SUGARBEET SUGARCANE SUNFLOWER WHEAT ' +
    'LETTUCE TOMATO STRAWBERRY CHILLI GARLIC SPRING_ONION NAPACABBAGE ENOKI OYSTER').split(' '));
  const LIVE = /^(COW_|PIG_|SHEEP_|HORSE_|GOAT$|CHICKEN)/;
  const NONE = new Set(['AIR', 'UNKNOWN', 'SNOW', 'STONE', 'WEED']);   // never stored

  // → {kind: 'product', family, glyph} | {kind: 'crop'} | {kind: 'live'} | {kind: 'none'}
  function classify(name) {
    if (PRODUCT[name]) return { kind: 'product', ...PRODUCT[name] };
    if (CROPS.has(name) || (name && name.endsWith('_CUT') && CROPS.has(name.slice(0, -4)))) return { kind: 'crop' };
    if (LIVE.test(name || '')) return { kind: 'live' };
    if (NONE.has(name)) return { kind: 'none' };
    return { kind: 'product', family: 'processed', glyph: 'crate', fallback: true };   // a mod's fill type
  }

  function darker(hex, f = 0.55) {
    return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('');
  }

  // Glyphs are drawn at scale 0.8 inside the tag: 2.5 units here keep 2 on the tag.
  const MIN_STROKE = 2.5;
  function glyphMarkup(name, ink, cut) {
    return GLYPHS[name].map(p => {
      const col = p[p.length - 1] === 'cut' ? cut : ink;
      switch (p[0]) {
        case 'rect': return `<rect x="${p[1]}" y="${p[2]}" width="${p[3]}" height="${p[4]}" rx="${p[5]}" fill="${col}"/>`;
        case 'circle': return `<circle cx="${p[1]}" cy="${p[2]}" r="${p[3]}" fill="${col}"/>`;
        case 'path': return `<path d="${p[1]}" fill="${col}"/>`;
        case 'ring': return `<circle cx="${p[1]}" cy="${p[2]}" r="${p[3]}" fill="none" stroke="${col}" stroke-width="${Math.max(p[4], MIN_STROKE)}"/>`;
        default: return `<path d="${p[1]}" fill="none" stroke="${col}" stroke-width="${Math.max(p[2], MIN_STROKE)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
    }).join('');
  }

  const TAG = 'M5.5,3.5 H21 L29,11.5 V26 Q29,29 26,29 H5.5 Q3,29 3,26 V6 Q3,3.5 5.5,3.5 Z';

  // The tag of a product, `size` px; '' for crops, live animals and non-stock.
  // An icon's tooltip (spec 2026-11-29-icon-family-tooltips): given a title,
  // the SVG is named for hover and screen readers; without one, hidden from them.
  const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const a11y = title => title ? `role="img" aria-label="${_esc(title)}"` : 'aria-hidden="true"';
  const titleTag = title => title ? `<title>${_esc(title)}</title>` : '';

  function productBadge(fillType, size = 24, title) {
    const c = classify(fillType);
    if (c.kind !== 'product') return '';
    const { color, ink } = FAMILIES[c.family];
    return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" shape-rendering="geometricPrecision" ${a11y(title)}>${titleTag(title)}`
      + `<path d="${TAG}" fill="${color}" stroke="${darker(color)}" stroke-width="1.6"/>`
      + `<circle cx="23.2" cy="9.4" r="1.7" fill="${darker(color, 0.35)}"/>`
      + `<g transform="translate(5.6 7.4) scale(0.8)">${glyphMarkup(c.glyph, ink, color)}</g></svg>`;
  }

  // The one switch every view uses: crop → diamond, product → tag, live animal
  // → the husbandry pin of its species (no goat pin: the nearest, sheep).
  const SPECIES = [['COW_', 'COW'], ['PIG_', 'PIG'], ['SHEEP_', 'SHEEP'], ['HORSE_', 'HORSE'], ['CHICKEN', 'CHICKEN'], ['GOAT', 'SHEEP']];
  function route(fillType) {
    if (!fillType) return { kind: 'none' };
    const c = classify(fillType);
    if (c.kind === 'crop') return { kind: 'crop', type: fillType };
    if (c.kind === 'product') return { kind: 'product', type: fillType };
    if (c.kind === 'live') return { kind: 'place', type: SPECIES.find(([p]) => fillType.startsWith(p))[1] };
    return { kind: 'none' };
  }

  // The product a contract is about, from its mission type; null for soil work
  // and for harvests (their crop is the field's, known to the caller).
  const MISSION_FILL = {
    fertilizeMission: 'FERTILIZER', herbicideMission: 'HERBICIDE', limeMission: 'LIME', sowMission: 'SEEDS',
    mowMission: 'GRASS', tedderMission: 'DRYGRASS_WINDROW', baleMission: 'SQUAREBALE', baleWrapMission: 'SILAGE',
    treeTransportMission: 'WOOD', deadwoodMission: 'WOOD', woodHarvestMission: 'WOOD',
  };
  function missionFillType(type) {
    return MISSION_FILL[type] || null;
  }

  const api = { FAMILIES, GLYPHS, classify, productBadge, route, missionFillType };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ProductIcons = api;
})(this);
