// Run from the repository root: node --test tests/js/ad-panel.test.js
// Vehicle sheet tabs and AutoDrive dropdown wiring in the dashboard
// (spec: docs/specs/2026-12-02-ad-panel-ux-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync, readdirSync } = require('node:fs');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i) + 2);
};

test('the sheet has a tab bar and the AutoDrive content inside it, no side column', () => {
  assert.match(html, /<div class="vd-tabs" id="vd-tabs" role="tablist" hidden><\/div>/);
  assert.match(html, /<div class="vd-ad-inner" id="vd-ad-inner" hidden><\/div>/);
  assert.doesNotMatch(html, /id="vd-ad-tab"|id="vd-ad-panel"|toggleAdPanel/);
  const main = html.slice(html.indexOf('<div class="vd-main">'), html.indexOf('<div class="vd-ad-inner"'));
  assert.ok(main.indexOf('id="vd-actions"') < main.indexOf('id="vd-tabs"'), 'the action button sits above the tabs');
});

test('the dropdown logic is loaded', () => {
  assert.match(html, /<script src="\/lib\/adpick\.js"><\/script>/);
});

test('the former apply button and the auto-open option are gone', () => {
  assert.doesNotMatch(html, /vd-ad-btn-apply|fleet\.adApply|autoOpenAD|fss-auto-ad|tp-ad-autoopen/);
});

test('the open list is outside the sheet and does not close it', () => {
  const click = html.slice(html.indexOf("document.addEventListener('click', function(e) {\n  if (!_vdRootId"));
  assert.match(click.slice(0, 400), /#ad-dd-list/);
});

test('each slot sends one command carrying only its own field', () => {
  const sent = [];
  const ctx = {
    AD_CONFIRM_MS: 6000,
    _adVehicleState: () => ({ netId: '77' }),
    _adCmd: (vid, nid, cmd, extra) => sent.push({ vid, nid, cmd, ...extra }),
    setTimeout: () => 0,
  };
  vm.runInNewContext(fn('_adPickSend') + '\nthis._adPickSend = _adPickSend;', ctx);
  ctx._adPickSend('471894', 'm1', 22);
  ctx._adPickSend('471894', 'm2', 5);
  ctx._adPickSend('471894', 'mode', 3);
  ctx._adPickSend('471894', 'ft:WHEAT', true);
  assert.deepEqual(sent, [
    { vid: '471894', nid: '77', cmd: 'autodrive.configure', mode: '', marker1: '22', marker2: '', fillType: '' },
    { vid: '471894', nid: '77', cmd: 'autodrive.configure', mode: '', marker1: '', marker2: '5', fillType: '' },
    { vid: '471894', nid: '77', cmd: 'autodrive.configure', mode: '3', marker1: '', marker2: '', fillType: '' },
    { vid: '471894', nid: '77', cmd: 'autodrive.toggleFillType', fillType: 'WHEAT' },
  ]);
});

test('every language labels the Vehicle tab, the pending icon and the refusal', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const fleet = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).fleet;
    for (const k of ['tabVehicle', 'adPendingConfirm', 'adNotAccepted']) {
      assert.ok(fleet[k] && fleet[k].trim(), `${f}: fleet.${k}`);
    }
  }
});
