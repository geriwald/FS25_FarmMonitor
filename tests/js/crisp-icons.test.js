// Run from the repository root: node --test tests/js/crisp-icons.test.js
// Our icons stay crisp outside the map: whole-pixel sizes and offsets, strokes
// that keep about a pixel at the size of use, and no legacy frame around them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const P = require('../../Server/static/lib/poiicons.js');
const PR = require('../../Server/static/lib/producticons.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const rule = sel => (html.match(new RegExp(`^\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm')) || [])[1];

test('a place pin is a whole number of pixels high at every size', () => {
  for (let s = 12; s <= 48; s++) {
    const h = +P.pinSvg('COW', s, '').match(/height="([\d.]+)"/)[1];
    assert.equal(h, Math.round(h), `pin ${s} px wide is ${h} px high`);
  }
});

test('product tags: geometricPrecision, no crisp edges, strokes of at least 2 units on the tag', () => {
  const src = readFileSync('Server/static/lib/producticons.js', 'utf8');
  assert.ok(!/crispEdges|optimizeSpeed/.test(src));
  const svg = PR.productBadge('HERBICIDE', 16) + PR.productBadge('LIQUIDMANURE', 16) + PR.productBadge('DRYGRASS', 16) + PR.productBadge('GRASS_WINDROW', 16);
  assert.match(svg, /shape-rendering="geometricPrecision"/);
  // glyphs are drawn at scale 0.8 inside the tag: 2.5 units there = 2 units on the tag
  for (const m of svg.matchAll(/<g transform="translate\([^)]*\) scale\(([\d.]+)\)">([\s\S]*?)<\/g>/g)) {
    const k = +m[1];
    for (const w of [...m[2].matchAll(/stroke-width="([\d.]+)"/g)].map(x => +x[1])) assert.ok(w * k >= 2, `stroke ${w} x ${k}`);
  }
});

test('the husbandry card shows the pin alone, 32 px, without the old round frame', () => {
  assert.match(html, /husbandryIconHtml\(h\.animalType, inPanel \? ICON_PX\.detail : ICON_PX\.title\)/);
  const box = rule('.animal-icon');
  assert.ok(box, '.animal-icon rule');
  assert.ok(!/background|border-radius/.test(box), 'no round background left');
  assert.ok(!rule('.animal-icon svg'), 'no rule forcing the size of nested svgs');
});

test('inline icons sit on whole pixels', () => {
  assert.match(rule('.inline-icon'), /vertical-align: -?\d+px/);
});
