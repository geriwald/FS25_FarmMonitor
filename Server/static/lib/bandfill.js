// Stepped map layers (soil, Precision Farming, nitrogen need): each step is
// an exclusive region in a solid colour, and the layer's slider sets the
// opacity of the layer's group, so steps stay apart at any opacity
// (spec: docs/specs/2026-11-29-map-stepped-layers-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  // Marching Squares: closed contour loops of a flat res×res value grid.
  // above=true fills cells where value > threshold, above=false where
  // value < threshold. Loops are arrays of {x, y} map points.
  function marchingSquares(data, res, threshold, above, cellSize, ox, oy, noDataVal) {
    function val(r, c) {
      if (r < 0 || r >= res || c < 0 || c >= res) return above ? 0 : 255;
      return data[r * res + c];
    }
    function inside(r, c) { const v = val(r, c); return above ? v > threshold : v < threshold; }

    // Snap to the exact cell boundary when one neighbour is the non-field
    // sentinel (noDataVal), so fills do not bleed into roads. With the
    // centre-anchored lattice the cell boundary lies at t = 0.5.
    function interpT(v0, v1) {
      if (noDataVal !== undefined && (v0 === noDataVal) !== (v1 === noDataVal)) return 0.5;
      return (v0 === v1) ? 0.5 : Math.max(0, Math.min(1, (threshold - v0) / (v1 - v0)));
    }
    function hEdge(r, c) {
      const t = interpT(val(r, c), val(r, c + 1));
      return { key: `h${r}_${c}`, x: ox + (c + t) * cellSize, y: oy + r * cellSize };
    }
    function vEdge(r, c) {
      const t = interpT(val(r, c), val(r + 1, c));
      return { key: `v${r}_${c}`, x: ox + c * cellSize, y: oy + (r + t) * cellSize };
    }

    const segments = [];
    for (let r = -1; r < res; r++) {
      for (let c = -1; c < res; c++) {
        const mask = (inside(r, c) ? 8 : 0) | (inside(r, c + 1) ? 4 : 0) |
                     (inside(r + 1, c + 1) ? 2 : 0) | (inside(r + 1, c) ? 1 : 0);
        if (mask === 0 || mask === 15) continue;
        const T = () => hEdge(r, c), B = () => hEdge(r + 1, c);
        const L = () => vEdge(r, c), R = () => vEdge(r, c + 1);
        switch (mask) {
          case 1: segments.push([L(), B()]); break;
          case 2: segments.push([B(), R()]); break;
          case 3: segments.push([L(), R()]); break;
          case 4: segments.push([T(), R()]); break;
          case 5: segments.push([T(), R()]); segments.push([B(), L()]); break;
          case 6: segments.push([T(), B()]); break;
          case 7: segments.push([T(), L()]); break;
          case 8: segments.push([T(), L()]); break;
          case 9: segments.push([T(), B()]); break;
          case 10: segments.push([T(), L()]); segments.push([B(), R()]); break;
          case 11: segments.push([T(), R()]); break;
          case 12: segments.push([L(), R()]); break;
          case 13: segments.push([B(), R()]); break;
          case 14: segments.push([L(), B()]); break;
        }
      }
    }

    const coords = new Map(), graph = new Map();
    for (const [p0, p1] of segments) {
      coords.set(p0.key, { x: p0.x, y: p0.y });
      coords.set(p1.key, { x: p1.x, y: p1.y });
      if (!graph.has(p0.key)) graph.set(p0.key, []);
      if (!graph.has(p1.key)) graph.set(p1.key, []);
      graph.get(p0.key).push(p1.key);
      graph.get(p1.key).push(p0.key);
    }
    const visited = new Set();
    const loops = [];
    for (const startKey of graph.keys()) {
      if (visited.has(startKey)) continue;
      const loop = [];
      let cur = startKey, prev = null;
      for (let i = 0; i < 50000; i++) {
        visited.add(cur);
        loop.push(coords.get(cur));
        const next = (graph.get(cur) || []).find(n => n !== prev);
        if (!next || next === startKey || visited.has(next)) break;
        prev = cur; cur = next;
      }
      if (loop.length >= 3) loops.push(loop);
    }
    return loops;
  }

  // Steps are nested (each stricter threshold lies inside the previous one),
  // so step i alone is its loops with the next step's loops cut out: drawn
  // with fill-rule evenodd, the two sets of loops leave a hole where the next
  // step lies. The last step keeps its own loops.
  function exclusiveSteps(loopsPerStep) {
    return loopsPerStep.map((loops, i) => (i + 1 < loopsPerStep.length ? [...loops, ...loopsPerStep[i + 1]] : loops));
  }

  // Even-odd point-in-loops test (ray casting).
  function insideEvenOdd(loops, x, y) {
    let inside = false;
    for (const l of loops) {
      for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
        if ((l[i].y > y) !== (l[j].y > y) && x < (l[j].x - l[i].x) * (y - l[i].y) / (l[j].y - l[i].y) + l[i].x) inside = !inside;
      }
    }
    return inside;
  }

  // ── Colours ──
  const lin = v => (v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92);
  const gam = v => (v > 0.0031308 ? 1.055 * v ** (1 / 2.4) - 0.055 : 12.92 * v);
  const fLab = v => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fInv = v => (v ** 3 > 0.008856 ? v ** 3 : (v - 16 / 116) / 7.787);

  function lab(hex) {
    const c = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
    const x = fLab((c[0] * 0.4124 + c[1] * 0.3576 + c[2] * 0.1805) / 0.95047);
    const y = fLab(c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722);
    const z = fLab((c[0] * 0.0193 + c[1] * 0.1192 + c[2] * 0.9505) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }

  function hexOfLab([L, a, b]) {
    const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
    const X = fInv(fx) * 0.95047, Y = fInv(fy), Z = fInv(fz) * 1.08883;
    const rgb = [
      X * 3.2406 - Y * 1.5372 - Z * 0.4986,
      -X * 0.9689 + Y * 1.8758 + Z * 0.0415,
      X * 0.0557 - Y * 0.2040 + Z * 1.0570,
    ];
    return '#' + rgb.map(v => Math.round(Math.max(0, Math.min(1, gam(v))) * 255).toString(16).padStart(2, '0')).join('');
  }

  function deltaE(h1, h2) {
    const a = lab(h1), b = lab(h2);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }

  const MIN_DELTA_E = 25;

  // Consecutive steps at least MIN_DELTA_E apart: a step too close to the
  // previous one keeps its hue and moves away from it in lightness, in the
  // direction it already leans (darker when as light or darker).
  function distinct(colors) {
    const out = colors.slice(0, 1);
    for (let i = 1; i < colors.length; i++) {
      const prev = out[i - 1];
      let c = colors[i];
      const [L0] = lab(prev);
      const [L, A, B] = lab(c);
      const dir = L > L0 ? 1 : -1;
      for (let k = 1; deltaE(prev, c) < MIN_DELTA_E && k <= 40; k++) {
        c = hexOfLab([Math.max(4, Math.min(96, L + dir * 2 * k)), A, B]);
        if (k === 40 || (dir < 0 && L + dir * 2 * k <= 4) || (dir > 0 && L + dir * 2 * k >= 96)) {
          // No room left that way: go the other way from the previous step.
          for (let m = 1; deltaE(prev, c) < MIN_DELTA_E && m <= 45; m++) c = hexOfLab([Math.max(4, Math.min(96, L0 - dir * 2 * m)), A, B]);
          break;
        }
      }
      out.push(c);
    }
    return out;
  }

  // n solid steps of one colour, light to full: the colour mixed with white,
  // then spread apart by distinct().
  function steps(hex, n) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const mix = t => '#' + rgb.map(v => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('');
    const raw = Array.from({ length: n }, (_, i) => (n === 1 ? hex : mix(0.65 * (n - 1 - i) / (n - 1))));
    return distinct(raw);
  }

  const api = { marchingSquares, exclusiveSteps, insideEvenOdd, lab, hexOfLab, deltaE, distinct, steps, MIN_DELTA_E };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BandFill = api;
})(this);
