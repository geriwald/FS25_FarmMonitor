// Run from the repository root: node --test tests/js/sidepanels.test.js
// The side panels (map sheets, vehicle detail, assistant) and what they hide
// of the map (Géraud, 2026-11-29: the legend and the zoom buttons stay visible
// while a sheet is open, and move back when it closes).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const S = require('../../Server/static/lib/sidepanels.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('nothing open, nothing covered', () => {
  assert.deepEqual(S.layout([], 'overlay', { viewportW: 1400, mapRight: 1378 }), { push: false, pageW: 0, mapW: 0, cover: 0 });
});

test('a map sheet covers its width of the map', () => {
  assert.equal(S.layout([{ scope: 'map', width: 380 }], 'overlay', { viewportW: 1400, mapRight: 1378 }).cover, 380);
});

test('a page panel covers the map minus the gutter between the map and the window edge', () => {
  assert.equal(S.layout([{ scope: 'page', width: 550 }], 'overlay', { viewportW: 1400, mapRight: 1378 }).cover, 528);
  assert.equal(S.layout([{ scope: 'page', width: 10 }], 'overlay', { viewportW: 1400, mapRight: 1378 }).cover, 0, 'never negative');
  assert.equal(S.layout([{ scope: 'page', width: 550 }, { scope: 'map', width: 380 }], 'overlay', { viewportW: 1400, mapRight: 1378 }).cover, 528, 'the widest wins');
});

test('the legend card and the zoom buttons move by what is covered', () => {
  assert.match(html, /\.map-legend-card \{[^}]*right: calc\(16px \+ var\(--map-cover, 0px\)\)/);
  assert.match(html, /\.map-controls \{[^}]*right: calc\(16px \+ var\(--map-cover, 0px\)\)/);
  assert.match(html, /<script src="\/lib\/sidepanels\.js"><\/script>/);
  const upd = fn('updateSidePanels');
  assert.match(upd, /SidePanels\.layout\(/);
  assert.match(upd, /setProperty\('--map-cover', `\$\{l\.cover\}px`\)/);
  for (const sel of ['#map-detail-panel', '#vehicle-detail-overlay', '#assistant-panel'])
    assert.ok(html.includes(`sel: '${sel}'`), sel);
});

// Géraud, 2026-11-29: the three zoom buttons side by side.
test('the zoom buttons sit side by side, the legend card ends above them', () => {
  const css = html.match(/\.map-controls \{[^}]*\}/)[0];
  assert.match(css, /flex-direction: row/);
  assert.match(html, /\.map-legend-card \{[^}]*max-height: calc\(100% - 84px\)/);
});
