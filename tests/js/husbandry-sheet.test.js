// Run from the repository root: node --test tests/js/husbandry-sheet.test.js
// The husbandry sheet, in the Livestock view and in the map's detail panel
// (Lead's reader review of Géraud's Poulailler sheet, 2026-11-29).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

// Géraud, 2026-11-29: the barn's map sheet looks like every place sheet
// (the Menuiserie): pin and name in the panel's title bar, species under it.
test('in the map panel the barn sheet has the title bar of every place sheet, no head of its own', () => {
  const card = fn('renderHusbandryCard');
  assert.match(card, /const inPanel = idx === null;/);
  assert.match(card, /const head = inPanel \? '' : `\s*<div class="animal-head">/, 'no head inside the panel');
  assert.match(card, /husbandryIconHtml\(h\.animalType, ICON_PX\.title\)/);
  assert.match(card, /\$\{h\.uniqueId \? visBtn\(h\.uniqueId\) \+ teleportBtn\(h\.uniqueId\) : ''\}/);
  const open = fn('openMapDetail');
  assert.equal((open.match(/husbandryTitle\(/g) || []).length, 2, 'both the hotspot and the building path');
  assert.doesNotMatch(open, /renderHusbandryCard\([^)]*\); titleStr = ''; titleHtml = '';/, 'the title bar is never emptied');
  assert.match(fn('husbandryTitle'), /placeSheetTitle\(h\.animalType, h\.name, animalName\(h\.animalType\)/);
  assert.match(fn('_mdpTitleHtml'), /<span class="mdp-subtitle">\$\{_esc\(titleSub\)\}<\/span>/);
});

test('Productions lists what the barn makes, eggs on pallets included, with their daily rate', () => {
  const card = fn('renderHusbandryCard');
  assert.match(card, /FarmAnimals\.palletOutputs\(rep, stored\)/);
  assert.match(card, /t\('husbandries\.perDay', \{ amount: FarmFormat\.withUnit\(fmt\(Math\.round\(o\.perDay\)\), 'L'\) \}\)/);
  const A = require('../../Server/static/lib/animals.js');
  const rep = { outputs: [{ fillType: 'EGG', perDay: 1000 }, { fillType: 'MILK', perDay: 6000 }] };
  assert.deepEqual(A.palletOutputs(rep, [{ fillType: 'MILK' }]).map(o => o.fillType), ['EGG']);
  assert.deepEqual(A.palletOutputs(rep, []).map(o => o.fillType), ['EGG', 'MILK']);
  assert.deepEqual(A.palletOutputs(null, []), []);
});

test('Water: a row, "automatic", nothing when the animals drink none, "no data" only when unknown', () => {
  const A = require('../../Server/static/lib/animals.js');
  assert.equal(A.waterKind({ value: 5 }, {}), 'row');
  assert.equal(A.waterKind(null, { waterAutomatic: true }), 'automatic');
  assert.equal(A.waterKind(null, { waterDays: null, sources: { EGG: 'nominal', food: 'nominal' } }), 'none');
  assert.equal(A.waterKind(null, { waterDays: null, sources: { water: 'nominal' } }), 'unknown');
  assert.equal(A.waterKind(null, undefined), 'unknown');
  assert.match(fn('renderHusbandryCard'), /FarmAnimals\.waterKind\(h\.water, rep\)/);
});

test('every number of the sheet goes through FarmFormat, in the language of the page', () => {
  for (const name of ['renderHusbandryCard', 'metricRow']) {
    const f = fn(name);
    assert.doesNotMatch(f, /toFixed\(/, name);
    assert.doesNotMatch(f, /\}%(?!")/, `${name}: a percent written by hand (bar widths aside)`);
  }
  assert.match(fn('metricRow'), /FarmFormat\.formatPercent\(p, getCurrentLang\(\)\)/);
  assert.match(fn('renderHusbandryCard'), /fmt\(FarmAnimals\.roundDays\(d\)\)/);
  const A = require('../../Server/static/lib/animals.js');
  assert.equal(A.roundDays(6.68), 6.7);
  assert.equal(A.roundDays(13.2), 13);
});

test('a percent inside a game label gets the language\'s own spacing', () => {
  assert.match(fn('renderHusbandryCard'), /_percentsIn\(f\.title \|\| t\('husbandries\.food'\)\)/);
  const f = new Function('FarmFormat', 'getCurrentLang', html.match(/const _percentsIn = [^\n]*/)[0] + '; return _percentsIn;')(
    require('../../Server/static/lib/format.js'), () => 'fr');
  // The language's own percent form (narrow or plain no-break space, as the runtime's ICU gives it).
  assert.equal(f('Céréales (100%)'), `Céréales (${require('../../Server/static/lib/format.js').formatPercent(100, 'fr')})`);
});

test('the per-day label exists in the 14 languages', () => {
  for (const file of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json')))
    assert.match(JSON.parse(readFileSync('Server/static/i18n/' + file, 'utf8')).husbandries.perDay, /\{\{amount\}\}/, file);
});

test('the pin column is as wide as its pin, so a 64 px pin is never cut', () => {
  const css = html.match(/\.animal-icon \{[^}]*\}/)[0];
  assert.doesNotMatch(css, /width: 32px/);
  assert.match(css, /flex-shrink: 0;/);
});

// Géraud's GEA cow barn sheet, 2026-11-29: straw twice, an empty milk bar, cut labels.
test('the bedding straw is named apart from the robot\'s straw, in the 14 languages', () => {
  const card = fn('renderHusbandryCard');
  assert.match(card, /metricRow\(t\('husbandries\.bedding'\), h\.straw\.value/);
  const want = { fr: 'Litière (paille)', en: 'Bedding (straw)', de: 'Einstreu (Stroh)' };
  for (const file of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const h = JSON.parse(readFileSync('Server/static/i18n/' + file, 'utf8')).husbandries;
    assert.ok(h.bedding, file);
    const lang = file.replace('.json', '');
    if (want[lang]) assert.equal(h.bedding, want[lang], file);
  }
});

test('an output shows its daily rate when its storage fill means nothing, its bar otherwise', () => {
  const A = require('../../Server/static/lib/animals.js');
  const rep = { outputs: [
    { fillType: 'MILK', perDay: 6000, revenuePerMonth: 16215.6, station: 'Chocolatier' },
    { fillType: 'MANURE', perDay: 8100, revenuePerMonth: 0 },
    { fillType: 'LIQUIDMANURE', perDay: 10150, revenuePerMonth: 0 }] };
  const milk = A.outputDisplay({ fillType: 'MILK', level: 250, capacity: 60000 }, rep);
  assert.equal(milk.kind, 'rate', 'milk at 0.4 % of a huge tank');
  assert.equal(milk.rate.perDay, 6000);
  assert.equal(A.outputDisplay({ fillType: 'LIQUIDMANURE', level: 9179, capacity: 600000 }, rep).kind, 'bar', '1.5 % is a fill');
  assert.equal(A.outputDisplay({ fillType: 'MANURE', level: 900000, capacity: 4000000 }, rep).kind, 'bar', 'a manure heap filling up');
  assert.equal(A.outputDisplay({ fillType: 'BUFFALOMILK', level: 0, capacity: 60000 }, rep).kind, 'hide', 'cows make no buffalo milk');
  assert.equal(A.outputDisplay({ fillType: 'MILK', level: 0, capacity: 60000 }, undefined).kind, 'bar', 'no report: the storage is all we know');
  assert.equal(A.outputDisplay({ fillType: 'WOOL', level: 30, capacity: 0 }, { outputs: [] }).kind, 'bar');
  const card = fn('renderHusbandryCard');
  assert.match(card, /FarmAnimals\.outputDisplay\(o, rep\)/);
  assert.match(card, /rateRow\(/);
  assert.match(card, /o\.revenuePerMonth > 0/, 'the revenue per month goes with its product');
});

test('the sheet\'s row labels wrap, never cut, and the bars keep their column', () => {
  const css = html.match(/\.animal-card \.metric > span:first-child \{[^}]*\}/);
  assert.ok(css, 'the husbandry rows override the metric label cut');
  assert.match(css[0], /white-space: normal/);
  assert.match(css[0], /text-overflow: clip/);
  assert.match(css[0], /overflow: visible/);
  const rate = html.match(/\.hus-rate \{[^}]*\}/)[0];
  assert.match(rate, /grid-template-columns: clamp\(96px, 36%, 140px\) 1fr/, 'the rate sits where the bars sit');
});

// Géraud's GEA barn at 40 %, 2026-11-29: the cows were just bought; their
// health rises, so the banner stays green with a recovery line.
test('health: an alert only when it falls or stays flat, a recovery line otherwise', () => {
  const status = fn('husStatus');
  assert.match(status, /const health = husHealth\(h\);/);
  assert.match(status, /if \(health\?\.kind === 'alert'\) \{ escalate\(health\.level\); hints\.push\(husHealthText\(health\)\); \}/);
  const health = fn('husHealth');
  for (const call of ['FarmAnimals.healthStatus(', 'FarmAnimals.healthTrend(hist.husbandries', 'FarmAnimals.recentArrivals(hist.husbandries, hist.farm', 'FarmAnimals.emptySupplies(h'])
    assert.ok(health.includes(call), call);
  const view = fn('renderHusbandries');
  assert.match(view, /const infos = husHealthInfos\(all\);/);
  assert.equal((view.match(/\$\{infoHtml\}/g) || []).length, 2, 'under the green banner and the warning band');
  assert.match(fn('renderHusbandryCard'), /healthState\?\.kind === 'info' \? `<p class="health-info"/);
  assert.match(fn('loadData'), /d\.husHistory = await _loadHusHistory\(d\.farm\?\.gameTime\?\.monotonicDay\);/);
  assert.match(fn('_loadHusHistory'), /fromDay=\$\{day - 1\}/);
});

test('health thresholds: 70 / 50 by default, in Settings › Alerts › Livestock, autosaved', () => {
  const th = fn('alertThresholds');
  assert.match(th, /healthWarn:\s+a\.healthWarn\s+\?\? 70/);
  assert.match(th, /healthCrit:\s+a\.healthCrit\s+\?\? 50/);
  assert.match(html, /\['cfg-health-warn', \{ \.\.\._pct, key: 'alerts\.healthWarn', group: _G\.health/);
  assert.match(html, /\['cfg-health-crit', \{ \.\.\._pct, key: 'alerts\.healthCrit', group: _G\.health/);
  assert.match(html, /health: _grp\('health', _below\('cfg-health-crit', 'cfg-health-warn'\)\)/);
  assert.match(html, /thresholdRow\(t\('settings\.alertHealth'\), t\('settings\.alertHealthHint'\), \[[\s\S]{0,200}id: 'cfg-health-warn'[\s\S]{0,200}id: 'cfg-health-crit'/);
});

test('the health lines exist in the 14 languages', () => {
  const keys = ['healthFalling', 'healthFlat', 'healthWithCause', 'healthCauseFood', 'healthCauseWater', 'healthCauseBedding',
    'healthRecovering', 'healthRecoveringBought', 'healthRecoveringBorn', 'healthTrendUnknown'];
  for (const file of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('Server/static/i18n/' + file, 'utf8'));
    for (const k of keys) assert.ok(d.husbandries[k], `${file} husbandries.${k}`);
    assert.match(d.husbandries.healthRecoveringBought, /\{\{count\}\}[\s\S]*|\{\{day\}\}/, file);
    assert.ok(d.settings.alertHealth && d.settings.alertHealthHint, file);
  }
  assert.equal(JSON.parse(readFileSync('Server/static/i18n/fr.json', 'utf8')).husbandries.healthRecoveringBought,
    'En récupération : {{count}} animaux achetés le jour {{day}}, santé en hausse');
});

// Géraud, 2026-11-29: one section for water and bedding, right after feeding.
test('water and bedding share one section, after the feeding one, absent when both are', () => {
  const card = fn('renderHusbandryCard');
  assert.match(card, /const waterBedding = water \|\| straw\s*\? `<div class="sub-label">\$\{t\('husbandries\.waterAndBedding'\)\}<\/div>\$\{water\}\$\{straw\}`\s*: '';/);
  assert.match(card, /\$\{food\}\s*\$\{waterBedding\}\s*\$\{outputs\}/);
  assert.doesNotMatch(card, /<div class="sub-label">\$\{t\('husbandries\.(water|bedding)'\)\}<\/div>/, 'no section of their own');
  const want = { fr: 'Eau et litière', en: 'Water and bedding', de: 'Wasser und Einstreu' };
  for (const file of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const h = JSON.parse(readFileSync('Server/static/i18n/' + file, 'utf8')).husbandries;
    assert.ok(h.waterAndBedding, file);
    const lang = file.replace('.json', '');
    if (want[lang]) assert.equal(h.waterAndBedding, want[lang], file);
  }
});

// Géraud, 2026-11-29: the barn's status (OK, À surveiller…) sits in its title
// bar, right of the name, in the map sheet as in the Livestock card.
test('the barn status is in the title bar, never at the bottom of the sheet', () => {
  assert.match(fn('husbandryTitle'), /statusBadge\(husStatus\(h\)\.level\)/);
  assert.match(fn('_mdpTitleHtml'), /titleStatus \? `<span class="mdp-status">\$\{titleStatus\}<\/span>` : ''/);
  const card = fn('renderHusbandryCard');
  assert.match(card, /<span class="animal-type-tag">\$\{animalName\(h\.animalType\)\}<\/span>\s*<\/div>\s*\$\{statusBadge\(level\)\}/, 'right of the name, before the buttons');
  assert.equal((card.match(/statusBadge\(/g) || []).length, 1, 'once, in the head');
  assert.match(card, /\$\{hintsHtml \? `<div class="card-footer">\$\{hintsHtml\}<\/div>` : ''\}/);
});
