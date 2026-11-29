// Run from the repository root: node --test tests/js/worker-done.test.js
// Spec: docs/specs/2026-11-29-worker-done-signal-design.md
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const W = require('../../Server/static/lib/workerdone.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

test('an entry becomes an alert: finished in green, a problem in orange with its reason', () => {
  assert.deepEqual(W.alertOf({ vehicleId: '7', field: 53, kind: 'finished', reason: 'finished' }),
    { level: 'done', textKey: 'alerts.workerFinished', reasonKey: null, field: 53, vehicleId: '7' });
  assert.deepEqual(W.alertOf({ vehicleId: '7', field: 53, kind: 'problem', reason: 'outOfFuel' }),
    { level: 'warn', textKey: 'alerts.workerProblem', reasonKey: 'alerts.workerReason.outOfFuel', field: 53, vehicleId: '7' });
  assert.equal(W.alertOf({ vehicleId: '7', field: 53, kind: 'problem', reason: 'somethingNew' }).reasonKey, 'alerts.workerReason.unknown');
});

test('the map badge pulses green or orange until the entry clears, softly', () => {
  assert.match(fn('applyWorkerDonePulse'), /classList\.toggle\('worker-done', !!e\)/);
  assert.match(fn('applyWorkerDonePulse'), /classList\.toggle\('worker-problem', !!e && e\.kind === 'problem'\)/);
  assert.match(html, /@keyframes worker-done-pulse/);
  assert.match(html, /\.vehicle-pos\.worker-done \.vehicle-badge \{[^}]*animation: worker-done-pulse 2\.4s ease-in-out infinite;/);
  assert.match(html, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.vehicle-pos\.worker-done \.vehicle-badge \{ animation: none;/);
  assert.match(html, /addTapListener\(bp, \(\) => \{ ackWorkerDone\(v\.id\); openMapDetail\('vehicle', v\.id\); \}\);/);
  assert.match(fn('ackWorkerDone'), /fetch\('\/api\/worker-done\/ack\?id=' \+ encodeURIComponent\(id\), \{ method: 'POST' \}\)/);
});

test('the list comes from the server with the data and every vehicle update', () => {
  assert.match(html, /d\.workerDone = wr\.ok \? await wr\.json\(\) : \[\];/);
  assert.match(html, /appData\.workerDone = wd\.ok \? await wd\.json\(\) : appData\.workerDone;/);
});

test('alert rows: the setting, the vehicle badge, a click that centres the map', () => {
  const c = fn('collectAllAlerts');
  assert.match(c, /if \(alertThresholds\(\)\.workerDone\)/);
  assert.match(c, /WorkerDone\.alertOf\(e\)/);
  assert.match(c, /onclick: `goToVehicleOnMap\('\$\{e\.vehicleId\}'\)`/);
  assert.match(html, /workerDone: +a\.workerDone +\?\? true,/);
  assert.match(html, /\['cfg-worker-done', \{ mode: 'immediate', type: 'bool', key: 'alerts\.workerDone'/);
  const row = fn('alertRowHtml');
  assert.match(row, /a\.onclick \? ` onclick="\$\{a\.onclick\}" style="cursor:pointer"`/);
  assert.match(row, /a\.level === 'done'/);
});

test('the worker is named on the fleet card, in the detail and in the map tooltip', () => {
  assert.equal((html.match(/state\.workerName \? t\('fleet\.statusWorker', \{ name: state\.workerName \}\) : t\('fleet\.statusAIActive'\)/g) || []).length, 1);
  assert.match(html, /rootState\.workerName \? t\('fleet\.statusWorker', \{ name: rootState\.workerName \}\) : t\('fleet\.statusAIActive'\)/);
  assert.match(html, /if \(v\.isAIActive && v\.workerName\) txt \+= '\\n' \+ t\('fleet\.statusWorker', \{ name: v\.workerName \}\);/);
});

test('the texts exist in the 14 languages', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8'));
    assert.match(d.fleet.statusWorker, /\{\{name\}\}/, f);
    assert.match(d.alerts.workerFinished, /\{\{field\}\}/, f);
    assert.match(d.alerts.workerProblem, /\{\{reason\}\}[\s\S]*\{\{field\}\}|\{\{field\}\}[\s\S]*\{\{reason\}\}/, f);
    for (const r of W.REASONS) assert.ok(d.alerts.workerReason?.[r], `${f} workerReason.${r}`);
    assert.ok(d.alerts.workerSrc && d.home.badgeDone && d.settings.alertWorkersTitle && d.settings.alertWorkerDone, f);
  }
});

test('alert settings sections are plain names, not "Alert thresholds – …"', () => {
  for (const f of readdirSync('Server/static/i18n').filter(f => f.endsWith('.json'))) {
    const s = JSON.parse(readFileSync('Server/static/i18n/' + f, 'utf8')).settings;
    for (const k of ['alertSilosTitle', 'alertStallsTitle', 'alertFieldsTitle', 'alertSalesTitle', 'alertWorkersTitle'])
      assert.doesNotMatch(s[k], /seuil|threshold|schwell|umbral|limiar|drempel|prog|práh|küszöb|prag|eşik|しきい|기준|阈值/i, `${f} ${k}: ${s[k]}`);
  }
});
