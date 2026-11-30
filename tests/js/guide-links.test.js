// Run from the repository root: node --test tests/js/guide-links.test.js
// The dashboard's "Guide" links to the Farming Simulator Academy
// (lib/academy.js): a new tab without opener, a label in every language.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../../Server/static/dashboard.html'), 'utf8');
const I18N = path.join(__dirname, '../../Server/static/i18n');

test('the dashboard loads the Academy lib', () => {
  assert.match(html, /<script src="\/lib\/academy\.js"><\/script>/);
});

test('the inline script still parses (a quote slip broke it once)', () => {
  const vm = require('node:vm');
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new vm.Script(m[1]));
});

test('a guide link opens in a new tab without opener', () => {
  const i = html.indexOf('function guideLinkHtml(');
  const fn = html.slice(i, html.indexOf('\n}\n', i));
  assert.match(fn, /target="_blank" rel="noopener"/);
});

test('field soil, stones, crops, strategy and barns carry a guide', () => {
  assert.match(html, /guideLinkHtml\('stones'\)/);
  assert.match(html, /_soilGuidesHtml\(\[/);
  assert.match(html, /guideLinkHtml\(Academy\.cropTopic\(f\.fruitType\)\)/);
  assert.match(html, /guideLinkHtml\(Academy\.cropTopic\(c\.crop\)\)/);
  assert.match(html, /guideLinkHtml\(Academy\.animalTopic\(h\)\)/);
});

test('every language translates the guide label and tooltip', () => {
  const files = fs.readdirSync(I18N).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 14);
  const en = JSON.parse(fs.readFileSync(path.join(I18N, 'en.json'), 'utf8')).common;
  for (const f of files) {
    const c = JSON.parse(fs.readFileSync(path.join(I18N, f), 'utf8')).common;
    for (const k of ['guide', 'guideTitle', 'guideInEnglish', 'guideEnglishTag']) assert.ok(c[k], `${f} ${k}`);
    if (f !== 'en.json') assert.notEqual(c.guideTitle, en.guideTitle, f);
  }
});
