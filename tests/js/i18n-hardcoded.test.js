// Run from the repository root: node --test tests/js/
// Guards against visible dashboard text that bypasses i18n.
//  - Static HTML: every visible text node and title/placeholder/aria-label/alt
//    attribute must be covered by the matching data-i18n-* attribute.
//  - Inline JS: string literals and template-literal text must not contain
//    German words (the old hardcoded UI language).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DASHBOARD = path.join(__dirname, '../../Server/static/dashboard.html');
const I18N_DIR = path.join(__dirname, '../../Server/static/i18n');
const src = fs.readFileSync(DASHBOARD, 'utf8');

// Text that is legitimately identical in every language.
const HTML_TEXT_ALLOWLIST = new Set([
  'FarmMonitor', 'AutoDrive', 'Courseplay', 'km/h', 'kW', 'PS', 'DEF', 'ha', 'l', '%', '€',
  'Auto', 'AD', 'CP', 'OK', 'FS25', 'FS25 FarmMonitor',
  // Chemistry symbols (soil pH, nitrogen)
  'pH', 'N',
  // AutoDrive logo, split in two coloured spans
  'AUTO', 'DRIVE',
  // Native language names in the language picker
  'Deutsch', 'English', 'Français', 'Español', 'Polski', 'Čeština', 'Română', 'Magyar',
  'Nederlands', 'Português', 'Türkçe', '日本語', '中文', '한국어',
]);

const GERMAN_WORDS = [
  'EIN', 'AUS', 'kein', 'keine', 'keinen', 'nicht', 'und', 'oder', 'mit', 'für', 'über',
  'von', 'bei', 'nach', 'noch', 'wird', 'werden', 'ist', 'sind', 'Alle', 'alle', 'Lade',
  'Laden', 'Fehler', 'Speichern', 'Gespeichert', 'Abbrechen', 'Schließen', 'Zurück',
  'Weiter', 'Stunden', 'Std', 'Tage', 'Minuten', 'Fahrzeug', 'Fahrzeuge', 'Feld', 'Felder',
  'Gerät', 'Geräte', 'Lager', 'Ware', 'Waren', 'Preis', 'Menge', 'Gesamt', 'Aktuell',
  'Unbekannt', 'unbekannt', 'Leer', 'leer', 'Voll', 'voll', 'Wartet', 'Ziel', 'Sonstiges',
  'Spieler', 'Karte', 'Ernte', 'Wachstum', 'Tiere', 'Stall', 'Produktion', 'Verkauf',
  'Einstellungen', 'Anzeigen', 'anzeigen', 'Ausblenden', 'Bitte', 'Wähle', 'Keine', 'Kein',
  'Entfernen', 'beliebig', 'Stopp', 'Schaden', 'Lackabnutzung', 'Einsteigen', 'Verkaufsstation',
  'Stk', 'Ergebnisse', 'Mitte', 'auf', 'Links', 'Rechts', 'Hinten', 'Vorne',
  'Hinfahren',
  // German unit abbreviations (Betriebsstunden, Monate, Stunden)
  'Bh', 'Mon', 'Std',
];
const GERMAN_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_.-])(?:${GERMAN_WORDS.join('|')})(?![\\p{L}\\p{N}_-])|[äöüÄÖÜß]`, 'u');

// JS lines whose German literals are intentional, as "line-substring" markers.
// Keep each entry justified.
// Matched against the literal itself.
const JS_ALLOWLIST = [
  // Native language name in the language picker
  'Türkçe',
];

function lineOf(text, idx) {
  let n = 1;
  for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

// ── HTML part ───────────────────────────────────────────────
function scanHtml(html) {
  const findings = [];
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
    'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline',
    'polygon', 'ellipse', 'stop', 'use']);
  const ATTRS = { title: 'data-i18n-title', placeholder: 'data-i18n-placeholder',
    'aria-label': 'data-i18n-label', alt: 'data-i18n-label' };
  const stack = [];
  const re = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[2]) {
      const name = m[2].toLowerCase();
      const at = stack.map(e => e.name).lastIndexOf(name);
      if (at >= 0) stack.length = at;
    } else if (m[3]) {
      const name = m[3].toLowerCase();
      const attrs = {};
      for (const a of m[4].matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+))?/g)) {
        attrs[a[1].toLowerCase()] = a[3] ?? a[4] ?? a[2] ?? '';
      }
      for (const [attr, keyAttr] of Object.entries(ATTRS)) {
        const v = attrs[attr];
        if (v && /\p{L}/u.test(v) && !(keyAttr in attrs) && !HTML_TEXT_ALLOWLIST.has(v.trim())) {
          findings.push(`L${lineOf(html, m.index)} ${name}[${attr}]: ${v}`);
        }
      }
      if (!m[5] && !VOID.has(name)) stack.push({ name, keyed: 'data-i18n-text' in attrs });
    } else if (m[6]) {
      const txt = m[6].replace(/&[a-z]+;|&#\d+;/g, ' ').replace(/\s+/g, ' ').trim();
      if (!txt || !/\p{L}/u.test(txt) || HTML_TEXT_ALLOWLIST.has(txt)) continue;
      if (stack.some(e => e.keyed)) continue;
      findings.push(`L${lineOf(html, m.index)} text: ${txt}`);
    }
  }
  return findings;
}

// ── JS part ─────────────────────────────────────────────────
// Minimal tokenizer: yields string literals and the static parts of template
// literals, skipping comments and regex literals.
function jsStrings(code, offset) {
  const out = [];
  let i = 0;
  let prev = ''; // last significant char, to tell regex from division
  const push = (s, at) => out.push({ s, at: at + offset });
  function readTemplate() { // i points after the opening backtick
    let start = i, buf = '';
    while (i < code.length) {
      const c = code[i];
      if (c === '\\') { buf += code.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { push(buf, start); i++; return; }
      if (c === '$' && code[i + 1] === '{') {
        push(buf, start); buf = ''; i += 2;
        readCode('}');
        start = i;
        continue;
      }
      buf += c; i++;
    }
  }
  function readCode(closer) {
    let depth = 0;
    while (i < code.length) {
      const c = code[i];
      if (c === '/' && code[i + 1] === '/') { while (i < code.length && code[i] !== '\n') i++; continue; }
      if (c === '/' && code[i + 1] === '*') { i = code.indexOf('*/', i + 2) + 2; continue; }
      if (c === '"' || c === "'") {
        const start = i; i++;
        while (i < code.length && code[i] !== c && code[i] !== '\n') i += code[i] === '\\' ? 2 : 1;
        push(code.slice(start + 1, i), start); i++; prev = 'a'; continue;
      }
      if (c === '`') { i++; readTemplate(); prev = 'a'; continue; }
      if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /\b(return|typeof|case)\s*$/.test(code.slice(Math.max(0, i - 8), i)))) {
        i++; let inClass = false;
        while (i < code.length && (code[i] !== '/' || inClass) && code[i] !== '\n') {
          if (code[i] === '\\') i++;
          else if (code[i] === '[') inClass = true;
          else if (code[i] === ']') inClass = false;
          i++;
        }
        i++; while (/[a-z]/.test(code[i] || '')) i++;
        prev = 'a'; continue;
      }
      if (closer) {
        if (c === '{') depth++;
        else if (c === '}') { if (depth === 0) { i++; return; } depth--; }
      }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  readCode(null);
  return out;
}

function scanJs(html) {
  const findings = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    const code = m[1];
    const base = m.index + m[0].indexOf(code);
    for (const { s, at } of jsStrings(code, base)) {
      const ln = lineOf(html, at);
      const lineText = html.split('\n')[ln - 1];
      if (/console\.(log|warn|error|info|debug)\(/.test(lineText)) continue;
      if (JS_ALLOWLIST.some(w => s.includes(w))) continue;
      if (GERMAN_RE.test(s)) findings.push(`L${ln} js: ${s.trim().slice(0, 120)}`);
      // Markup built in JS: literal text nodes and visible attributes must go through t()
      for (const x of s.matchAll(/>([^<>]*\p{L}[^<>]*)</gu)) {
        // Flag emojis (regional indicators) prefix the native language names
        const txt = x[1].replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '').trim();
        if (txt && !HTML_TEXT_ALLOWLIST.has(txt)) findings.push(`L${ln} js-markup: ${txt.slice(0, 120)}`);
      }
      for (const x of s.matchAll(/\b(title|placeholder|aria-label|alt)="([^"$]*\p{L}[^"$]*)"/gu)) {
        if (!HTML_TEXT_ALLOWLIST.has(x[2])) findings.push(`L${ln} js-markup ${x[1]}: ${x[2].slice(0, 120)}`);
      }
    }
  }
  return findings;
}

test('the German detector catches unit abbreviations next to a value', () => {
  for (const text of ['6220 Bh.', '2 Mon.', '3 Std.', '4 Stk.']) {
    assert.ok(GERMAN_RE.test(text), `${text} should be flagged`);
  }
  for (const text of ['6.2 h', '2 mo.', 'Monitor', 'Month']) {
    assert.ok(!GERMAN_RE.test(text), `${text} should not be flagged`);
  }
});

test('static HTML text and attributes are covered by data-i18n-*', () => {
  const f = scanHtml(src);
  assert.deepEqual(f, [], `${f.length} unkeyed HTML strings:\n${f.join('\n')}`);
});

test('inline JS contains no hardcoded German UI strings', () => {
  const f = scanJs(src);
  assert.deepEqual(f, [], `${f.length} German JS strings:\n${f.join('\n')}`);
});

test('every data-i18n-* key and literal t() key exists in de, en and fr', () => {
  const keys = new Set();
  for (const m of src.matchAll(/data-i18n-(?:text|title|label|placeholder)="([^"]+)"/g)) keys.add(m[1]);
  for (const m of src.matchAll(/\bt\('([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)'/g)) keys.add(m[1]);
  for (const lang of ['de', 'en', 'fr']) {
    const dict = JSON.parse(fs.readFileSync(path.join(I18N_DIR, `${lang}.json`), 'utf8'));
    const has = k => k.split('.').reduce((o, p) => (o == null ? o : o[p]), dict) !== undefined;
    // i18next plural keys live as key_one / key_other
    const missing = [...keys].filter(k => !has(k) && !has(`${k}_other`));
    assert.deepEqual(missing, [], `${lang}.json misses ${missing.length} keys:\n${missing.join('\n')}`);
  }
});

test('all i18n files are valid JSON with the same key set as de', () => {
  const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) ? flat(v, `${p}${k}.`) : [`${p}${k}`]);
  const ref = new Set(flat(JSON.parse(fs.readFileSync(path.join(I18N_DIR, 'de.json'), 'utf8'))));
  for (const file of fs.readdirSync(I18N_DIR).filter(f => f.endsWith('.json'))) {
    const keys = new Set(flat(JSON.parse(fs.readFileSync(path.join(I18N_DIR, file), 'utf8'))));
    const missing = [...ref].filter(k => !keys.has(k));
    assert.deepEqual(missing, [], `${file} misses ${missing.length} keys present in de.json:\n${missing.slice(0, 50).join('\n')}`);
  }
});

test('maps of translation keys are always read through t(), never shown raw', () => {
  const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
  const maps = [...html.matchAll(/const ([A-Z_]+) *= *\{[^}]*:'[a-z]+\.[a-zA-Z]+'/g)].map(m => m[1]);
  assert.ok(maps.includes('FLEET_FUEL_LABELS'));
  for (const name of maps) {
    for (const m of html.matchAll(new RegExp(`(.{0,3})${name}\\[`, 'g'))) assert.ok(m[1].endsWith('t('), `${name}[…] used without t(): «${m[0]}»`);
  }
  assert.ok(!html.includes("'Kraftstoff'"), 'no German fallback label');
});
