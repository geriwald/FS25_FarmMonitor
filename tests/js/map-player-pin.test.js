// Run from the repository root: node --test tests/js/map-player-pin.test.js
// The player's position: a row-sized marker drawn above every other layer
// and pin (Lead, 2026-11-29).
const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');

test('the player has the topmost map layer, under no pin, never catching taps', () => {
  const svg = html.match(/<svg[^>]*id="map-svg"[\s\S]*?<\/svg>/)[0];
  const orders = [...svg.matchAll(/<g id="layer-([\w-]+)" data-order="([\d.]+)"/g)].map(m => [m[1], +m[2]]);
  const last = orders[orders.length - 1];
  assert.equal(last[0], 'player', 'the player layer is the last <g> of the map');
  assert.ok(orders.every(([id, o]) => id === 'player' || o < last[1]));
  assert.ok(last[1] > 999, 'above the layers mapLayerG creates without a rank (999)');
  assert.match(svg, /<g id="layer-player" data-order="[\d.]+" pointer-events="none">/);
});

test('the player pin goes to that layer, at row size', () => {
  const upd = html.match(/function updateVehicles\([\s\S]*?\n\}\n/)[0];
  assert.match(upd, /playerLayer\.appendChild\(el\)/);
  assert.doesNotMatch(upd, /layer\.insertBefore\(el, layer\.firstChild\)/);
  assert.match(upd, /#layer-player \[id\^="vm-"\]/, 'a player who leaves is removed');
  const rr = +upd.match(/const rr = (\d+);/)[1];
  const arrow = +upd.match(/-\(rr \+ (\d+)\)/)[1];
  const extent = 2 * rr + arrow;
  assert.ok(extent >= 20 && extent <= 24, `circle and arrow span ${extent} px`);
});
