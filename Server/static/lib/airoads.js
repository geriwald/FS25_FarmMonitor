// Helpers for the AI worker roads layer of the Map view
// (spec: docs/specs/2026-11-28-map-ai-roads-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const TRAFFIC_COLOR = '#9aa4b1';

  // colorsys.hsv_to_rgb, as the fs25-ai-network Python tool uses it.
  function hsvToRgb(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i;
    const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  }

  // Colour of part n (1 = largest): golden-ratio hue steps, as in the Python tool.
  function partColor(n) {
    const rgb = hsvToRgb(((n - 1) * 0.618) % 1, 0.9, 1.0);
    return '#' + rgb.map(c => Math.floor(c * 255).toString(16).padStart(2, '0')).join('');
  }

  function pathD(points, toMap) {
    return (points || []).map(([x, z], i) => {
      const p = toMap(x, z);
      return `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join('');
  }

  // The legend shows the `max` largest parts; the others are counted.
  function legendParts(parts, max) {
    const list = parts || [];
    return {
      shown: list.slice(0, max).map(p => ({ ...p, color: partColor(p.id) })),
      more: Math.max(0, list.length - max),
      splines: list.reduce((n, p) => n + p.splines, 0),
    };
  }

  const api = { TRAFFIC_COLOR, partColor, pathD, legendParts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AIRoads = api;
})(this);
