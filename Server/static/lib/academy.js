// Farming Simulator Academy guides (GIANTS, farming-simulator.com) that the
// dashboard's advice links to. Pure, unit-tested with node
// (tests/js/academy.test.js), loaded as-is by the dashboard.
//
// Each guide is one news article; the same news_id serves every language,
// chosen by the `lang` (and `country`) query parameters. The Academy is
// written in English and German only (checked 2026-11-30 against the
// overview, news_id=280): with lang=fr or lang=pl the site shows the English
// text, so every language but German links to the English guide.
(function (root) {
  const BASE = 'https://www.farming-simulator.com/newsArticle.php';
  const LANGS = { en: 'lang=en&country=gb', de: 'lang=de&country=de' };

  // topic -> news_id. Every id was fetched in English and German on 2026-11-30.
  const TOPICS = {
    lime: 291,        // Introduction To Yield Improvement (liming is covered there)
    fertilizer: 292,  // Everything About Fertilizing
    weeds: 293,       // Everything About Weeds
    plow: 294,        // Everything About Plowing & Cultivating
    roll: 295,        // Everything About Soil & Grass Rolling
    mulch: 296,       // Everything About Mulching
    seeding: 317,     // Everything About Seeding & Planting
    stones: 318,      // Everything About Field Stones
    // Crops 101, keyed by the game's fruit type name.
    'crop.WHEAT': 619, 'crop.BARLEY': 620, 'crop.SORGHUM': 630, 'crop.CANOLA': 631,
    'crop.OAT': 632, 'crop.SOYBEAN': 633, 'crop.POTATO': 301, 'crop.SUGARBEET': 302,
    'crop.SUNFLOWER': 303, 'crop.MAIZE': 304, 'crop.POPLAR': 305, 'crop.COTTON': 306,
    'crop.SUGARCANE': 307, 'crop.GRAPE': 299, 'crop.OLIVE': 300, 'crop.CARROT': 502,
    'crop.PARSNIP': 513, 'crop.BEETROOT': 514, 'crop.RICELONGGRAIN': 556, 'crop.RICE': 557,
    'crop.SPINACH': 558, 'crop.GREENBEAN': 560, 'crop.PEA': 561,
    // Animals 101.
    'animal.COW': 336, 'animal.SHEEP': 337, 'animal.CHICKEN': 338, 'animal.HORSE': 339,
    'animal.PIG': 340, 'animal.BEE': 341, 'animal.GOAT': 585, 'animal.WATERBUFFALO': 586,
  };

  // { url, lang } of a topic's guide in the dashboard language (lang: the
  // language the guide is written in), or null when no guide covers it.
  function guide(topic, dashboardLang) {
    const id = TOPICS[topic];
    if (!id) return null;
    const lang = String(dashboardLang || '').slice(0, 2) === 'de' ? 'de' : 'en';
    return { url: `${BASE}?${LANGS[lang]}&news_id=${id}`, lang };
  }

  function cropTopic(fruitType) {
    const topic = 'crop.' + fruitType;
    return TOPICS[topic] ? topic : null;
  }

  // A barn's guide: goats live in sheep barns and water buffalo in cow
  // barns, told apart by their subtype.
  function animalTopic(h) {
    if (!h) return null;
    const subs = (h.clusters || []).map(c => String(c.subType || ''));
    if (subs.some(s => s.startsWith('GOAT'))) return 'animal.GOAT';
    if (subs.some(s => s.includes('BUFFALO'))) return 'animal.WATERBUFFALO';
    const topic = 'animal.' + h.animalType;
    return TOPICS[topic] ? topic : null;
  }

  const api = { TOPICS, guide, cropTopic, animalTopic };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Academy = api;
})(this);
