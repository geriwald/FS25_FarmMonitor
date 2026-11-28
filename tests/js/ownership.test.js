// Run from the repository root: node --test tests/js/ownership.test.js
// The ownership palette and its legend (lib/ownership.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const O = require('../../Server/static/lib/ownership.js');

test('the legend lists your farm, another farm and for sale; the map’s own things keep their grey without a line', () => {
  assert.deepEqual(O.LEGEND, ['own', 'other', 'forSale']);
  assert.equal(O.OWNERSHIP_COLORS.map, '#94a3b8', 'objects of the map are still drawn in slate');
  const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');
  assert.match(html, /legend: \(\) => Ownership\.LEGEND\.map\(k => \[k, 'map\.owner\.' \+ k\]\)/);
});

test('« Votre ferme » in French, and every language has exactly the three legend labels', () => {
  for (const lang of ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh']) {
    const owner = JSON.parse(fs.readFileSync(`Server/static/i18n/${lang}.json`, 'utf8')).map.owner;
    assert.deepEqual(Object.keys(owner).sort(), ['forSale', 'other', 'own'], lang);
  }
  const fr = JSON.parse(fs.readFileSync('Server/static/i18n/fr.json', 'utf8')).map;
  assert.equal(fr.owner.own, 'Votre ferme');
  assert.equal(fr.buildingOwner.own, 'Votre ferme', 'the building tooltip says the same');
});
