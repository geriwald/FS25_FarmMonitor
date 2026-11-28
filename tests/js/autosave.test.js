// Run from the repository root: node --test tests/js/autosave.test.js
// The one autosave of every settings tab
// (spec: docs/specs/2026-11-28-settings-autosave-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/autosave.js');

// Fake clock: timers run when the test advances time.
function clock() {
  let now = 0, id = 0;
  const timers = new Map();
  return {
    setTimeout: (fn, ms) => { timers.set(++id, { fn, at: now + ms }); return id; },
    clearTimeout: k => timers.delete(k),
    advance(ms) {
      now += ms;
      for (const [k, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= now) { timers.delete(k); t.fn(); }
    },
  };
}

function setup({ fail = null } = {}) {
  const c = clock(), saves = [], status = [];
  const values = {};
  const auto = A.create({
    delayMs: 600, timers: c,
    save: async (target, patch) => {
      if (fail) throw new Error(fail);
      saves.push({ target, patch });
    },
    onStatus: (id, state, msg) => status.push([id, state, msg || '']),
  });
  const read = id => () => values[id];
  return { c, saves, status, values, auto, read };
}
const tick = () => new Promise(r => setImmediate(r));

test('immediate fields save on change', async () => {
  const s = setup();
  s.auto.field('cfg-history', { mode: 'immediate', type: 'bool', key: 'history.enabled', read: s.read('cfg-history') });
  s.values['cfg-history'] = false;
  s.auto.change('cfg-history');
  await s.auto.idle();
  assert.deepEqual(s.saves, [{ target: 'settings', patch: { history: { enabled: false } } }]);
  assert.deepEqual(s.status.at(-1), ['cfg-history', 'saved', '']);
});

test('debounced fields save once, 600 ms after the last keystroke', async () => {
  const s = setup();
  s.auto.field('cfg-warn', { mode: 'debounced', type: 'int', key: 'alerts.warn', min: 0, max: 100, read: s.read('cfg-warn') });
  for (const v of ['4', '40']) { s.values['cfg-warn'] = v; s.auto.input('cfg-warn'); s.c.advance(300); }
  await s.auto.idle();
  assert.equal(s.saves.length, 0, 'not before 600 ms of quiet');
  s.c.advance(300);
  await s.auto.idle();
  assert.deepEqual(s.saves, [{ target: 'settings', patch: { alerts: { warn: 40 } } }]);
});

test('blur saves at once and the pending timer does not save again', async () => {
  const s = setup();
  s.auto.field('cfg-host', { mode: 'debounced', type: 'text', key: 'server.host', required: true, read: s.read('cfg-host') });
  s.values['cfg-host'] = '0.0.0.0';
  s.auto.input('cfg-host');
  s.auto.blur('cfg-host');
  await s.auto.idle();
  s.c.advance(1000);
  await s.auto.idle();
  assert.equal(s.saves.length, 1);
  assert.deepEqual(s.saves[0].patch, { server: { host: '0.0.0.0' } });
});

test('an unchanged value is not saved again', async () => {
  const s = setup();
  s.auto.field('cfg-warn', { mode: 'debounced', type: 'int', key: 'alerts.warn', read: s.read('cfg-warn') });
  s.values['cfg-warn'] = '40';
  s.auto.blur('cfg-warn');
  s.auto.blur('cfg-warn');
  await s.auto.idle();
  assert.equal(s.saves.length, 1);
});

test('an invalid value is never saved and the reason is shown', async () => {
  const s = setup();
  s.auto.field('cfg-port', { mode: 'debounced', type: 'int', key: 'server.port', min: 1, max: 65535, read: s.read('cfg-port') });
  for (const bad of ['', 'abc', '0', '70000', '12.5']) {
    s.values['cfg-port'] = bad;
    s.auto.blur('cfg-port');
    await s.auto.idle();
  }
  assert.equal(s.saves.length, 0);
  assert.equal(s.status.at(-1)[1], 'invalid');
  assert.ok(s.status.every(([, st]) => st === 'invalid'));
  assert.deepEqual(s.status.map(x => x[2]), ['required', 'number', 'min', 'max', 'integer']);
});

test('a group rule blocks both fields until it holds', async () => {
  const s = setup();
  const g = { name: 'inputs', check: v => (v['cfg-crit'] < v['cfg-warn'] ? null : 'order') };
  s.auto.field('cfg-warn', { mode: 'debounced', type: 'int', key: 'alerts.warn', group: g, read: s.read('cfg-warn') });
  s.auto.field('cfg-crit', { mode: 'debounced', type: 'int', key: 'alerts.crit', group: g, read: s.read('cfg-crit') });
  s.values['cfg-warn'] = '40'; s.values['cfg-crit'] = '50';
  s.auto.blur('cfg-crit');
  await s.auto.idle();
  assert.equal(s.saves.length, 0);
  assert.deepEqual(s.status.filter(x => x[1] === 'invalid').map(x => x[0]).sort(), ['cfg-crit', 'cfg-warn']);
  s.values['cfg-crit'] = '20';
  s.auto.blur('cfg-crit');
  await s.auto.idle();
  assert.deepEqual(s.saves.map(x => x.patch), [{ alerts: { warn: 40, crit: 20 } }], 'the group saves together');
});

test('the secret saves on blur or Enter only, never per keystroke, and is cleared', async () => {
  const s = setup();
  let cleared = 0;
  s.auto.field('asst-key', { mode: 'secret', type: 'text', key: 'assistant.apiKey', read: s.read('asst-key'), clear: () => { cleared++; s.values['asst-key'] = ''; } });
  s.values['asst-key'] = 'sk-ant-1';
  s.auto.input('asst-key');
  s.c.advance(5000);
  await s.auto.idle();
  assert.equal(s.saves.length, 0, 'no save while typing');
  s.auto.enter('asst-key');
  await s.auto.idle();
  assert.deepEqual(s.saves.map(x => x.patch), [{ assistant: { apiKey: 'sk-ant-1' } }]);
  assert.equal(cleared, 1, 'the input is emptied after saving');
  s.auto.blur('asst-key');
  await s.auto.idle();
  assert.equal(s.saves.length, 1, 'an empty secret is not sent');
});

test('a server refusal shows its message and is not reported as saved', async () => {
  const s = setup({ fail: '403 Forbidden: foreign origin' });
  s.auto.field('cfg-history', { mode: 'immediate', type: 'bool', key: 'history.enabled', read: s.read('cfg-history') });
  s.values['cfg-history'] = true;
  s.auto.change('cfg-history');
  await s.auto.idle();
  assert.deepEqual(s.status.at(-1), ['cfg-history', 'error', '403 Forbidden: foreign origin']);
  assert.ok(!s.status.some(x => x[1] === 'saved'));
});

test('two quick changes are sent in order, one after the other', async () => {
  const c = clock(), order = [];
  let release;
  const auto = A.create({
    delayMs: 600, timers: c, onStatus: () => {},
    save: async (target, patch) => { order.push('start ' + JSON.stringify(patch)); if (!release) await new Promise(r => { release = r; }); order.push('end'); },
  });
  const v = { a: true, b: true };
  auto.field('a', { mode: 'immediate', type: 'bool', key: 'x.a', read: () => v.a });
  auto.field('b', { mode: 'immediate', type: 'bool', key: 'x.b', read: () => v.b });
  auto.change('a');
  auto.change('b');
  await tick();
  assert.deepEqual(order, ['start {"x":{"a":true}}'], 'the second waits for the first');
  release();
  await auto.idle();
  assert.deepEqual(order, ['start {"x":{"a":true}}', 'end', 'start {"x":{"b":true}}', 'end']);
});

test('fields can target another store (our mod config.xml)', async () => {
  const s = setup();
  s.auto.field('mcfg-main', { mode: 'debounced', type: 'int', key: 'exportIntervals.mainSeconds', min: 1, max: 300, target: 'modConfig', read: s.read('mcfg-main') });
  s.values['mcfg-main'] = '15';
  s.auto.blur('mcfg-main');
  await s.auto.idle();
  assert.deepEqual(s.saves, [{ target: 'modConfig', patch: { exportIntervals: { mainSeconds: 15 } } }]);
});

test('merge deep-merges a patch into a settings object without touching the rest', () => {
  assert.deepEqual(A.merge({ alerts: { warn: 1, crit: 0 }, server: { port: 8080 } }, { alerts: { warn: 40 } }),
    { alerts: { warn: 40, crit: 0 }, server: { port: 8080 } });
});

test('toPatch maps a value to another shape, and after runs once saved', async () => {
  const s = setup();
  const seen = [];
  s.auto.field('asst-clear-key', { mode: 'immediate', type: 'bool', read: s.read('asst-clear-key'),
    toPatch: on => (on ? { assistant: { apiKey: '' } } : {}), after: v => seen.push(v) });
  s.values['asst-clear-key'] = true;
  s.auto.change('asst-clear-key');
  await s.auto.idle();
  assert.deepEqual(s.saves.map(x => x.patch), [{ assistant: { apiKey: '' } }]);
  assert.deepEqual(seen, [true]);
});
