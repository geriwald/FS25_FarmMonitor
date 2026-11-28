// Run from the repository root: node --test tests/js/settings-autosave.test.js
// The settings tabs wired to the one Autosave
// (spec: docs/specs/2026-11-28-settings-autosave-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
const settings = between('function renderSettings()', 'let modConfigCache');
const assistant = between('function assistantSettingsBlock()', 'async function refreshAssistantStatus');

test('no Save button left in the settings', () => {
  for (const src of [settings, assistant]) {
    assert.ok(!/onclick="save[A-Za-z]*\(/.test(src), 'no save button');
    assert.ok(!/t\('settings\.save'\)|t\('assistant\.save'\)/.test(src), 'no Save label');
  }
  for (const fn of ['saveAlertSettings', 'saveFieldAlertSettings', 'saveSiloAlertSettings', 'saveServerSettings', 'saveModConfig', 'saveAssistantSettings'])
    assert.ok(!html.includes(`function ${fn}(`), `${fn} is gone`);
});

test('six tabs: general, alerts, visibility, assistant, FarmMonitor, third-party mods', () => {
  const tabs = [...between('const TABS = [', '];').matchAll(/\['([a-z]+)', 'settings\.tab/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['general', 'alerts', 'visibility', 'assistant', 'farmmonitor', 'thirdparty']);
  assert.match(settings, /onclick="switchSettingsTab\('\$\{id\}'\)"/);
  assert.match(settings, /storedTab === 'mod' \? 'farmmonitor'/, 'a stored Mod tab opens FarmMonitor');
  assert.match(settings, /panel\('assistant', assistantSettingsBlock\(\)\)/, 'the assistant block lives in its tab');
  assert.ok(!/panel\('general', [^\n]*assistantSettingsBlock/.test(settings), 'and no longer in General');
});

test('one autosave for every tab', () => {
  assert.match(html, /<script src="\/lib\/autosave\.js"><\/script>/);
  assert.equal((html.match(/Autosave\.create\(/g) || []).length, 1, 'one Autosave.create');
  assert.match(settings, /bindSettingsAutosave\(\)/);
  const table = between('const SETTINGS_FIELDS', '\n];');
  for (const id of ['cfg-port', 'cfg-host', 'cfg-history', 'cfg-colorblind', 'cfg-warn', 'cfg-crit', 'cfg-sell-now',
    'cfg-silo-warn', 'asst-key', 'asst-clear-key', 'asst-model', 'mcfg-main', 'mcfg-perflog', 'tp-ad-pulse'])
    assert.ok(table.includes(`'${id}'`), id);
  assert.match(table, /\['plow', 'fert', 'lime', 'mulch', 'weed', 'stone'\]\.flatMap/, 'the six field thresholds');
  assert.match(table, /'asst-key',\s*\{\s*mode: 'secret'/);
  assert.match(table, /'cfg-port',[^\n]*restart: true/);
});

test('a server refusal is an error, not a silent success', () => {
  const fn = between('async function saveGlobalSettings', '\n}\n');
  assert.match(fn, /if \(!res\.ok\) throw/);
});

test('General: Language, then Accessibility (applies at once), then the restart-bound Server block', () => {
  const general = settings.slice(settings.indexOf("panel('general'"), settings.indexOf("panel('alerts'"));
  const order = ['languageBlock', 'accessibilityBlock', 'serverBlock'].map(b => general.indexOf('${' + b + '}'));
  assert.ok(order.every(i => i > 0) && order[0] < order[1] && order[1] < order[2], String(order));
  const server = between('const serverBlock = `', '</div>`;');
  assert.ok(!server.includes('cfg-colorblind'), 'colour-blind is not among the restart-bound settings');
  const access = between('const accessibilityBlock = `', '</div>`;');
  assert.ok(access.includes('cfg-colorblind') && access.includes("t('settings.accessibility')"));
  // Every field of the Server block needs a restart; nothing else does.
  const table = between('const SETTINGS_FIELDS', '\n];');
  for (const id of ['cfg-port', 'cfg-host', 'cfg-data', 'cfg-mods', 'cfg-history'])
    assert.match(table, new RegExp(`'${id}',[^\\n]*restart: true`), id);
  assert.equal((table.match(/restart: true/g) || []).length, 5, 'no other field claims a restart');
  for (const id of ['cfg-port', 'cfg-host', 'cfg-data', 'cfg-mods', 'cfg-history']) assert.ok(server.includes(`id="${id}"`), id);
});
