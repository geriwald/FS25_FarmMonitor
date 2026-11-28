// Run from the repository root: node --test tests/js/assistant.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../Server/static/lib/assistant.js');

test('goals are the five player goals of the spec', () => {
  assert.deepEqual(A.GOALS, ['learn', 'machines', 'realism', 'challenge', 'relaxed']);
});

test('requestBody appends the question and keeps the last 40 messages', () => {
  const history = [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }];
  assert.deepEqual(A.requestBody(history, '  How full is silo A?  '),
    { messages: [...history, { role: 'user', text: 'How full is silo A?' }] });
  const long = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: String(i) }));
  const body = A.requestBody(long, 'q');
  assert.ok(body.messages.length <= 40 && body.messages.length >= 39, 'at most 40 messages');
  assert.equal(body.messages[0].role, 'user', 'the kept history starts with a user turn');
  assert.equal(body.messages.at(-1).text, 'q');
});

test('requestBody refuses an empty question', () => {
  assert.equal(A.requestBody([], '   '), null);
});

test('settingsPatch sends a key only when one was typed', () => {
  const form = { backend: 'api', model: '', goal: 'realism', goalNote: ' hard mode ', apiKey: '' };
  assert.deepEqual(A.settingsPatch(form), { backend: 'api', model: '', goal: 'realism', goalNote: 'hard mode' });
  assert.equal(A.settingsPatch({ ...form, apiKey: ' sk-new ' }).apiKey, 'sk-new');
  assert.equal(A.settingsPatch({ ...form, clearKey: true }).apiKey, '');
  assert.equal(A.settingsPatch({ ...form, backend: 'nope' }).backend, '');
});

test('settingsPatch keeps an unknown goal out', () => {
  assert.equal(A.settingsPatch({ backend: 'claude-cli', goal: 'cheat' }).goal, 'learn');
});

test('errorKey maps server answers to i18n keys', () => {
  assert.equal(A.errorKey(409), 'assistant.errNotConfigured');
  assert.equal(A.errorKey(403), 'assistant.errLocalOnly');
  assert.equal(A.errorKey(504), 'assistant.errTimeout');
  assert.equal(A.errorKey(502), 'assistant.errBackend');
  assert.equal(A.errorKey(0), 'assistant.errNetwork');
});
