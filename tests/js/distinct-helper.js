// Shared by the stepped-layer tests: consecutive steps at least
// BandFill.MIN_DELTA_E apart (CIE76) and of different lightness.
const assert = require('node:assert/strict');
const B = require('../../Server/static/lib/bandfill.js');

function assertDistinct(colors, label) {
  for (let i = 1; i < colors.length; i++) {
    const d = B.deltaE(colors[i - 1], colors[i]);
    assert.ok(d >= B.MIN_DELTA_E, `${label}: ${colors[i - 1]} → ${colors[i]} ΔE ${d.toFixed(1)}`);
    assert.notEqual(Math.round(B.lab(colors[i])[0]), Math.round(B.lab(colors[i - 1])[0]), `${label}: same L*`);
  }
}

module.exports = { assertDistinct };
