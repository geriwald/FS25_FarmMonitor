// Run from the repository root: node --test tests/js/fill-icons.test.js
// Every view shows a fill type through one switch, fillTypeIcon: crop diamond,
// product tag or husbandry pin; no emoji and no older fill type icon left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`))[0];

test('fillTypeIcon delegates to the three components', () => {
  const f = fn('fillTypeIcon');
  assert.match(f, /ProductIcons\.route\(fillType\)/);
  assert.match(f, /_cropIconAny\(/);
  assert.match(fn('_cropIconAny'), /cropIconHtml\(/);
  assert.match(f, /ProductIcons\.productBadge\(/);
  assert.match(f, /placeIconHtml\(/);
  assert.ok(html.indexOf('<script src="/lib/producticons.js"></script>') > 0);
});

test('silos, goods, productions, husbandries, history and contracts use the switch', () => {
  assert.match(html, /\$\{fillTypeIcon\(s\.fillType, ICON_PX\.row\)\}\$\{s\.fillTypeTitle/, 'bunker silos');
  assert.equal((html.match(/\$\{fillTypeIcon\(c\.fillType, ICON_PX\.row\)\}<span>\$\{c\.title \|\| c\.fillType\}<\/span>/g) || []).length, 1, 'pallets and object storages, one row');
  assert.match(html, /metricRow\(fillTypeIcon\(c\.fillType, ICON_PX\.row\) \+ \(c\.title \|\| c\.fillType\)/, 'silos');
  assert.equal((html.match(/good-title">\$\{fillTypeIcon\(g\.fillType, ICON_PX\.(title|nav)\)\}/g) || []).length, 2, 'goods (card at 32 px, navigation inline)');
  assert.match(html, /s\.icon = fillTypeIcon\(s\.key, ICON_PX\.nav\)/, 'history');
  assert.ok((html.match(/metricRow\(fillTypeIcon\([io]\.fillType, ICON_PX\.row\)/g) || []).length >= 5, 'production inputs/outputs and husbandry outputs');
  assert.match(html, /<td>\$\{contractFillIcon\(c\)\}/, 'contracts');
});

test('no fill type label keeps a bare crop icon, and no emoji stands for a place or a product', () => {
  assert.ok(!/cropIconHtml\((s|g)\.fillType\)|cropIconHtml\(s\.key\)/.test(html), 'crop-only icon left on a fill type');
  assert.ok(!/[\u{1F3EA}\u{1F33E}\u{1F95B}\u{1F95A}\u{1F404}\u{1F416}\u{1F411}\u{1FAB5}\u{26FD}]/u.test(html), 'emoji icon left');
});
