// Run from the repository root: node --test tests/js/map-follow-player.test.js
// "Suivre le joueur" (Géraud, 2026-11-29): a Layers-panel checkbox that keeps
// the local player centred; a drag unchecks it, a zoom keeps following.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('Server/static/dashboard.html', 'utf8');

const fn = name => html.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];

test('the checkbox is a row of the Icons group, persisted with the layers, off by default', () => {
  const reg = html.match(/mapLayers\.register\(\{\s*id: 'follow-player'[\s\S]*?\n\}\);/);
  assert.ok(reg, 'follow-player is registered in the layers registry');
  assert.match(reg[0], /group: 'icons'/);
  assert.match(reg[0], /defaultOn: false/);
  assert.match(reg[0], /labelKey: 'map\.layer\.followPlayer'/);
  const after = +html.match(/id: 'player-labels'[^\n]*panelOrder: (\d+)/)[1];
  assert.ok(+reg[0].match(/panelOrder: (\d+)/)[1] > after, 'listed after the player names');
  assert.match(html, /<script src="\/lib\/mapfollow\.js"><\/script>/);
});

test('each vehicle update glides the map to the local player', () => {
  assert.match(fn('updateVehicles'), /_followMapUpdate\(/);
  assert.match(fn('_followMapUpdate'), /MapFollow\.localPlayer\(/);
  assert.match(fn('_followGlideTo'), /MapFollow\.glide\(/);
  assert.match(fn('_followGlideTo'), /requestAnimationFrame/);
});

test('a drag, by mouse or finger, unchecks it; centring or a focus elsewhere too', () => {
  const inter = fn('initMapInteraction');
  const moves = inter.match(/addEventListener\('(?:mousemove|touchmove)'[\s\S]*?\n {2}\}/g);
  assert.equal(moves.length, 2);
  assert.match(moves[0], /_mapGesture\.dragged\(\)[\s\S]*stopMapFollow\(\)/);
  assert.match(moves[1], /Math\.hypot\([\s\S]*> 5\)[\s\S]*stopMapFollow\(\)/, 'a finger: its own 5 px threshold');
  assert.match(inter, /'map-center'\)[^\n]*stopMapFollow\(\)/);
  assert.match(fn('goToVehicleOnMap'), /stopMapFollow\(\)/);
  assert.match(fn('stopMapFollow'), /setMapLayerOn\('follow-player', false\)/);
});

test('a zoom while following pivots around the player at the centre', () => {
  const inter = fn('initMapInteraction');
  assert.match(inter, /addEventListener\('wheel'[\s\S]*?mapFollowing\(\)/);
  assert.match(inter, /'map-zoom-in'\)[^\n]*_zoomMapBy\(/);
  assert.match(inter, /'map-zoom-out'\)[^\n]*_zoomMapBy\(/);
  assert.match(fn('_zoomMapBy'), /mapFollowing\(\)/);
});

test('the label exists in every language, translated', () => {
  const dir = 'Server/static/i18n/';
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 14);
  const labels = {};
  for (const f of files) {
    const s = JSON.parse(fs.readFileSync(dir + f, 'utf8')).map?.layer?.followPlayer;
    assert.ok(typeof s === 'string' && s.trim(), `${f}: map.layer.followPlayer`);
    labels[f] = s;
  }
  for (const f of files) if (f !== 'en.json') assert.notEqual(labels[f], labels['en.json'], `${f} is translated`);
});
