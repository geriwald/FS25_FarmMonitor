// Run from the repository root: node --test tests/js/recorder.test.js
// AD trajectory recorder block in the vehicle detail panel
// (spec: docs/specs/2026-12-02-ad-trajectory-recorder-design.md, section 6,
// acceptance criterion 14).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const R = require('../../Server/static/lib/recorder.js');

const html = readFileSync('Server/static/dashboard.html', 'utf8');
const en = JSON.parse(readFileSync('Server/static/i18n/en.json', 'utf8'));
const fn = name => {
  const i = html.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} exists`);
  return html.slice(i, html.indexOf('\n}\n', i));
};

// Fixtures: the mod's recordings/status.json.
const base = { at: '2026-12-02T15:30:12', supported: true, vehicles: [], writing: [], lastWritten: null, lastError: null };
const idle = { ...base };
const armed = { ...base, vehicles: [{ id: '471894', netId: '12345', state: 'armed', mode: 'auto', label: 'curve-R10', durationMs: 0, samples: 0 }] };
const recording = { ...base, vehicles: [{ id: '471894', netId: '12345', state: 'recording', mode: 'manual', label: 'curve-R10', durationMs: 72500, samples: 4350 }] };
const writing = { ...base, writing: [{ name: '2026-12-02_153012_curve-R10', id: '471894' }] };
const t = k => 'T(' + k + ')';
const render = (status, extra = {}) => R.blockHtml({ status, vehicleId: '471894', netId: '12345', label: '', t, ...extra });

test('the state of a vehicle comes from the status file', () => {
  assert.equal(R.stateOf(null, '471894'), 'unsupported');
  assert.equal(R.stateOf({ ...base, supported: false }, '471894'), 'unsupported');
  assert.equal(R.stateOf(idle, '471894'), 'idle');
  assert.equal(R.stateOf(armed, '471894'), 'armed');
  assert.equal(R.stateOf(recording, '471894'), 'recording');
  assert.equal(R.stateOf(writing, '471894'), 'writing');
  assert.equal(R.stateOf(recording, '999'), 'idle', 'another vehicle is idle');
  assert.equal(R.stateOf({ ...armed, vehicles: [{ ...armed.vehicles[0], id: 471894 }] }, '471894'), 'armed', 'ids compare as strings');
});

test('idle: a label field, Record and Auto', () => {
  const h = render(idle, { label: 'my "run"' });
  assert.match(h, /class="vd-rec"/);
  assert.match(h, /<input[^>]*class="vd-rec-label"[^>]*value="my &quot;run&quot;"/);
  assert.match(h, /onclick="_recStart\('471894', '12345', 'manual'\)"[^>]*>T\(record\)</);
  assert.match(h, /onclick="_recStart\('471894', '12345', 'auto'\)"[^>]*>T\(auto\)</);
  assert.doesNotMatch(h, /_recStop/);
});

test('armed: waiting for AutoDrive, and Stop', () => {
  const h = render(armed);
  assert.match(h, /T\(armedWaiting\)/);
  assert.match(h, /onclick="_recStop\('471894', '12345'\)"[^>]*>T\(stop\)</);
  assert.doesNotMatch(h, /_recStart/);
});

test('recording: a red dot, mm:ss, the sample count, and Stop', () => {
  const h = render(recording);
  assert.match(h, /class="vd-rec-dot"/);
  assert.match(h, />01:12</);
  assert.match(h, /4350 T\(samples\)/);
  assert.match(h, /onclick="_recStop\('471894', '12345'\)"/);
});

test('writing: Saving… until the pair is written', () => {
  const h = render(writing);
  assert.match(h, /T\(saving\)/);
  assert.doesNotMatch(h, /_recStart|_recStop/);
});

test('the last recording links its CSV and JSON; an error shows inline', () => {
  const h = render({ ...idle, lastWritten: '2026-12-02_153012_curve-R10', lastError: 'vehicle not found' });
  assert.match(h, /T\(last\)/);
  assert.match(h, /href="\/api\/recordings\/2026-12-02_153012_curve-R10\.csv" download/);
  assert.match(h, /href="\/api\/recordings\/2026-12-02_153012_curve-R10\.json" download/);
  assert.match(h, /class="vd-rec-error"[^>]*>vehicle not found</);
  assert.match(render({ ...idle, lastError: '<b>' }), />&lt;b&gt;</, 'the error is escaped');
});

test('no block when the recorder is not supported here', () => {
  assert.equal(render(null), '');
  assert.equal(render({ ...base, supported: false }), '');
});

test('mm:ss', () => {
  assert.equal(R.fmtDuration(0), '00:00');
  assert.equal(R.fmtDuration(72500), '01:12');
  assert.equal(R.fmtDuration(3600000 + 61000), '61:01');
});

test('the buttons post the expected command bodies', () => {
  assert.deepEqual(R.startBody('471894', '12345', 'manual', 'curve-R10'),
    { cmd: 'recorder.start', uniqueId: '471894', netId: '12345', mode: 'manual', value: 'curve-R10' });
  assert.deepEqual(R.startBody(471894, null, 'auto', ''),
    { cmd: 'recorder.start', uniqueId: '471894', netId: '', mode: 'auto', value: '' });
  assert.deepEqual(R.stopBody('471894', '12345'), { cmd: 'recorder.stop', uniqueId: '471894', netId: '12345' });
  assert.match(fn('_recStart'), /Recorder\.startBody\(id, netId, mode, _recLabel\)/);
  assert.match(fn('_recStop'), /Recorder\.stopBody\(id, netId\)/);
  assert.match(fn('_recPost'), /fetch\('\/api\/command', \{ method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}, body: JSON\.stringify\(body\) \}\)/);
});

test('the dashboard loads the lib, renders the block in the AD panel and follows the recorder event', () => {
  assert.match(html, /<script src="\/lib\/recorder\.js"><\/script>/);
  assert.match(fn('_renderAdPanel'), /<div id="vd-recorder"><\/div>/);
  assert.match(fn('_renderAdPanel'), /_renderRecorder\(id\)/);
  assert.match(fn('_renderRecorder'), /Recorder\.blockHtml\(/);
  assert.match(html, /if \(e\.data === 'recorder'\) \{\s*loadRecorderStatus\(\);\s*return;\s*\}/);
  assert.match(fn('loadRecorderStatus'), /fetch\('\/api\/recordings'\)/);
});

test('every recorder label exists in English, with a built-in English fallback', () => {
  for (const k of R.KEYS) {
    assert.ok(en.recorder && en.recorder[k], `en.json recorder.${k}`);
    assert.equal(R.EN[k], en.recorder[k], `fallback recorder.${k} matches en.json`);
  }
});
