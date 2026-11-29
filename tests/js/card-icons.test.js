// Run from the repository root: node --test tests/js/card-icons.test.js
// Icons in the webapp's cards take their size from IconScale.CARD, never from
// a number written at the call (Géraud via the Lead, 2026-11-29).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const HELPERS = ['fillTypeIcon', 'cropIconHtml', 'placeIconHtml', 'poiPin', 'vehicleBadgeHtml',
  'VehicleIcons.vehicleBadge', 'VehicleIcons.vehicleBadgeByName', 'ProductIcons.productBadge'];

// Every call of a helper with its argument text (not its definition).
function calls(name) {
  const out = [];
  const re = new RegExp(`(?<![\\w.])${name.replace('.', '\\.')}\\(`, 'g');
  for (const m of html.matchAll(re)) {
    if (html.slice(Math.max(0, m.index - 9), m.index).endsWith('function ')) continue;
    let depth = 1, i = m.index + m[0].length;
    while (depth && i < html.length) { const c = html[i++]; if (c === '(') depth++; else if (c === ')') depth--; }
    out.push({ args: html.slice(m.index + m[0].length, i - 1), line: html.slice(0, m.index).split('\n').length });
  }
  return out;
}
const lastArg = args => { let depth = 0, cut = 0; for (let i = 0; i < args.length; i++) { const c = args[i]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; else if (c === ',' && !depth) cut = i + 1; } return cut ? args.slice(cut).trim() : null; };

test('the card sizes come from IconScale.CARD', () => {
  assert.match(html, /const ICON_PX = IconScale\.CARD;/);
  for (const old of ['ICON_INLINE_PX', 'ICON_HEAD_PX', 'ICON_GOOD_TITLE_PX', 'ICON_GOOD_ROW_PX'])
    assert.doesNotMatch(html, new RegExp(old), old);
});

test('no icon size is written as a number at a call, and none is left to a default', () => {
  for (const name of HELPERS) {
    for (const c of calls(name)) {
      const size = lastArg(c.args);
      assert.ok(size, `${name} at line ${c.line} passes no size: (${c.args})`);
      assert.doesNotMatch(size, /^\d/, `${name} at line ${c.line}: size ${size} written as a number`);
    }
  }
  for (const name of ['fillTypeIcon', 'cropIconHtml', 'placeIconHtml'])
    assert.doesNotMatch(html, new RegExp(`function ${name}\\([^)]*=`), `${name} has no default size`);
});

const at = (needle) => { const i = html.indexOf(needle); assert.ok(i >= 0, needle); return html.slice(i, i + 400); };

test('card rows take 24 px, card titles 32 px', () => {
  // Silos and storage rows, production inputs and outputs, field crops, contracts.
  assert.match(at('<span>${fillTypeIcon(s.fillType'), /fillTypeIcon\(s\.fillType, ICON_PX\.row\)/);
  assert.match(at('return metricRow(fillTypeIcon(i.fillType'), /ICON_PX\.row/);
  assert.match(at('<h3>${placeIconHtml(\'PRODUCTION_POINT\''), /ICON_PX\.title/);
  assert.match(html, /husbandryIconHtml\(h\.animalType, ICON_PX\.title\)/);
  assert.match(at('<span class="good-title">${fillTypeIcon(g.fillType, ICON_PX.title)'), /ICON_PX\.title/);
});

test('rows keep their bars and numbers aligned with the larger icons', () => {
  const metric = html.match(/\n  \.metric \{[^}]*\}/)[0];
  assert.match(metric, /grid-template-columns: clamp\(96px, 36%, 140px\) 1fr auto;/);
  assert.match(html, /\.metric\.has-badge \{ grid-template-columns: clamp\(96px, 36%, 140px\) 1fr auto auto; \}/);
  assert.match(html, /\.metric > span:first-child \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
  assert.match(html, /\.metric > span:first-child \.inline-icon \{ vertical-align: middle; \}/);
});

test('a 24 px icon heading an alert or a crop line stays centred on its text', () => {
  assert.match(html, /\.alert-text > \.inline-icon, \.alert-text > svg\.inline-icon \{ vertical-align: middle; \}/);
  assert.match(html, /\.strategy-crop \{[^}]*align-items: center;/);
  assert.match(html, /\.strategy-crop \.inline-icon \{ vertical-align: middle; \}/);
});

test('a best-crops name stays right of its icon, wrapping in its own column', () => {
  // « Riz long grain » wrapped « grain » under its 32 px diamond (2026-11-29).
  assert.match(html, /\.strategy-crop-name \{[^}]*display: flex;[^}]*align-items: center;[^}]*flex: 0 1 auto;/);
  assert.match(html, /\.strategy-crop-name > \.inline-icon \{[^}]*flex-shrink: 0;/);
  const i = html.indexOf('function _strategyBlockHtml(');
  const fn = html.slice(i, html.indexOf('\n}\n', i));
  assert.match(fn, /<span class="strategy-crop-name">\$\{cropIconHtml\(c\.crop, ICON_PX\.row\)\}<span>\$\{_cropTitle\(c\.crop\)\}<\/span><\/span>/);
});

test('a fleet card shows its vehicle at title size, a hitched tool at row size', () => {
  assert.match(html, /<span class="vbadge">\$\{vehicleBadgeHtml\(\{ category: meta\.category, motorized: state\.motorized \}, isAttached \? ICON_PX\.row : ICON_PX\.title\)\}<\/span>/);
});
