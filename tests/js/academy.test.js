// Run from the repository root: node --test tests/js/academy.test.js
// Links from the dashboard's advice to the matching Farming Simulator Academy
// guide (farming-simulator.com, GIANTS). Every guide is one news article per
// topic; its language is the `lang` query parameter, and the Academy is
// written in English and German only (checked 2026-11-30).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/academy.js');

const BASE = 'https://www.farming-simulator.com/newsArticle.php';
const DASHBOARD_LANGS = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh'];

test('a soil topic links to its guide, in German for German', () => {
  assert.deepEqual(A.guide('stones', 'de'), { url: `${BASE}?lang=de&country=de&news_id=318`, lang: 'de' });
  assert.deepEqual(A.guide('weeds', 'en'), { url: `${BASE}?lang=en&country=gb&news_id=293`, lang: 'en' });
});

test('a language the Academy is not written in falls back to English', () => {
  assert.deepEqual(A.guide('lime', 'fr'), { url: `${BASE}?lang=en&country=gb&news_id=291`, lang: 'en' });
  assert.equal(A.guide('plow', 'ja').lang, 'en');
  assert.equal(A.guide('plow', undefined).lang, 'en');
  assert.equal(A.guide('plow', 'de-AT').lang, 'de');
});

test('every topic resolves in every dashboard language', () => {
  for (const topic of Object.keys(A.TOPICS)) {
    for (const lang of DASHBOARD_LANGS) {
      const g = A.guide(topic, lang);
      assert.match(g.url, /^https:\/\/www\.farming-simulator\.com\/newsArticle\.php\?lang=(en&country=gb|de&country=de)&news_id=\d+$/, `${topic}/${lang}`);
    }
  }
});

test('an unknown topic has no guide', () => {
  assert.equal(A.guide('fishing', 'en'), null);
  assert.equal(A.guide(null, 'en'), null);
});

test('crops: a guide for the crops the Academy covers, none for grass', () => {
  assert.equal(A.cropTopic('WHEAT'), 'crop.WHEAT');
  assert.match(A.guide(A.cropTopic('RICELONGGRAIN'), 'en').url, /news_id=556$/);
  assert.match(A.guide(A.cropTopic('BEETROOT'), 'en').url, /news_id=514$/);
  assert.equal(A.cropTopic('GRASS'), null);
  assert.equal(A.cropTopic('OILSEEDRADISH'), null);
  assert.equal(A.cropTopic(''), null);
});

test('animals: the species guide, goats and water buffalo by their subtype', () => {
  assert.match(A.guide(A.animalTopic({ animalType: 'COW', clusters: [{ subType: 'COW_HOLSTEIN' }] }), 'en').url, /news_id=336$/);
  assert.match(A.guide(A.animalTopic({ animalType: 'CHICKEN' }), 'en').url, /news_id=338$/);
  assert.match(A.guide(A.animalTopic({ animalType: 'SHEEP', clusters: [{ subType: 'GOAT' }] }), 'en').url, /news_id=585$/);
  assert.match(A.guide(A.animalTopic({ animalType: 'COW', clusters: [{ subType: 'COW_WATERBUFFALO' }] }), 'en').url, /news_id=586$/);
  assert.equal(A.animalTopic({ animalType: 'GOOSE' }), null);
  assert.equal(A.animalTopic(null), null);
});
