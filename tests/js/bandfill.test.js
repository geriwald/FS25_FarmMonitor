// Run from the repository root: node --test tests/js/bandfill.test.js
// Stepped layers: exclusive regions, solid colours, distinct steps
// (spec: docs/specs/2026-11-29-map-stepped-layers-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('../../Server/static/lib/bandfill.js');
const { assertDistinct } = require('./distinct-helper.js');

// A 20 × 20 grid rising from the top row (0) to the bottom (190), with a
// bump, and three nested steps (> 50, > 100, > 150).
const res = 20;
const data = Array.from({ length: res * res }, (_, i) => Math.min(254, Math.floor(i / res) * 10 + ((i % res) > 12 ? 25 : 0)));
const thresholds = [50, 100, 150];

test('every point lies in at most one step, and in one exactly where the mildest step covers it', () => {
  const perStep = thresholds.map(t => B.marchingSquares(data, res, t, true, 1, 0, 0));
  const exclusive = B.exclusiveSteps(perStep);
  let covered = 0;
  for (let y = -0.75; y < res; y += 0.5) {
    for (let x = -0.75; x < res; x += 0.5) {
      const n = exclusive.filter(loops => B.insideEvenOdd(loops, x, y)).length;
      assert.ok(n <= 1, `(${x}, ${y}) lies in ${n} steps`);
      assert.equal(n === 1, B.insideEvenOdd(perStep[0], x, y), `(${x}, ${y})`);
      covered += n;
    }
  }
  assert.ok(covered > 100, 'the steps cover part of the grid');
});

test('Lab round trip, and a colour distance in CIE76', () => {
  for (const hex of ['#ef4444', '#1d4ed8', '#fdd0a2', '#000000', '#ffffff']) assert.equal(B.hexOfLab(B.lab(hex)), hex);
  assert.ok(B.deltaE('#000000', '#ffffff') > 99);
});


test('distinct spreads too-close steps apart, keeping their order and hue', () => {
  // PrecisionFarming.xml's nitrogen reds under 80 and under 40 kg N/ha.
  const reds = ['#ff8800', '#fd2c00', '#fd0c00'];
  const out = B.distinct(reds);
  assertDistinct(out, 'nitrogen reds');
  assert.equal(out[0], reds[0], 'the first step keeps its colour');
  const hue = h => Math.atan2(B.lab(h)[2], B.lab(h)[1]);
  assert.ok(Math.abs(hue(out[2]) - hue(reds[2])) < 0.15, 'hue kept');
});

test('one colour in n steps: light to full, distinct', () => {
  for (const hex of ['#ef4444', '#9ca3af', '#a78bfa', '#34d399', '#1d4ed8', '#92400e', '#60a5fa']) {
    for (const n of [2, 3]) assertDistinct(B.steps(hex, n), `${hex} × ${n}`);
  }
  assert.deepEqual(B.steps('#ef4444', 1), ['#ef4444']);
});


const html = require('node:fs').readFileSync('Server/static/dashboard.html', 'utf8');
const SOIL = Function(`return ${html.match(/const SOIL_LAYER_COLORS = (\{[\s\S]*?\n\});/)[1]}`)();
const SOIL_BANDS = Function(`return ${html.match(/const SOIL_LAYER_BANDS = (\{[\s\S]*?\n\});/)[1]}`)();

test('every soil layer: its steps are distinct, and its legend shows those exact colours', () => {
  // Stones and weeds take the game's colours (soilstates.test.js).
  for (const [name, bands] of Object.entries(SOIL_BANDS)) if (SOIL[name]) assertDistinct(B.steps(SOIL[name], bands.length), name);
  assert.match(html, /function _soilStepColors\(name\) \{[\s\S]*?return BandFill\.steps\(SOIL_LAYER_COLORS\[name\] \|\| '#ffffff', \(SOIL_LAYER_BANDS\[name\] \|\| \[\]\)\.length\);/);
  const legend = (html.match(/function _soilLegend\(name\) \{([\s\S]*?)\n\}/) || [])[1];
  assert.match(legend, /_symBar\(colors\[i\]\)/);
  assert.ok(!/rgba\(\$\{rgb\}/.test(html), 'no stacked rgba swatches left');
});

test('crop state colours are distinct from one state to the next', () => {
  assert.match(html, /const CROP_STATE_COLORS = /);
  const m = html.match(/BandFill\.distinct\((\[[^\]]+\])\)/);
  assert.ok(m, 'crop state palette spread by distinct');
  assertDistinct(B.distinct(JSON.parse(m[1].replace(/'/g, '"'))), 'crop state');
});
