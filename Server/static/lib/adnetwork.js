// Helpers for the AutoDrive network on the Map view
// (spec: docs/specs/2026-11-30-map-autodrive-network-design.md). Pure
// functions, unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  // Two colours only, no colour for direction. They echo AutoDrive's own map
  // scheme (dual connections blue, subprio orange) and stay clear of the crop
  // palette (greens, yellows, browns) and the ownership outlines.
  const CLASSES = {
    main:      { color: '#8fb8ff', laneM: 4, minPx: 2 },
    secondary: { color: '#ffb366', laneM: 2, minPx: 1 },
  };
  // Main first, so the thinner secondary roads draw above them.
  const DRAW_ORDER = ['main', 'secondary'];
  // On each class's <g>, never on the strokes: overlapping lanes fuse into one
  // band of even translucency instead of brightening where they overlap.
  const GROUP_OPACITY = 0.7;

  const r2 = v => String(Math.round(v * 100) / 100);

  // Every connection of a class as one path: "M a L b" per node index pair.
  function segmentsD(nodes, pairs, toMap) {
    let d = '';
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      const a = toMap(nodes[2 * pairs[i]], nodes[2 * pairs[i] + 1]);
      const b = toMap(nodes[2 * pairs[i + 1]], nodes[2 * pairs[i + 1] + 1]);
      d += `M${r2(a.x)},${r2(a.y)}L${r2(b.x)},${r2(b.y)}`;
    }
    return d;
  }

  // The overview image covers twice the terrain (worldToMap).
  function metresToMap(m, terrainSize, mapPx) {
    return m * mapPx / (2 * terrainSize);
  }

  function roadLabelKey(hasNetwork) {
    return hasNetwork ? 'map.layer.adRoads' : 'map.layer.aiRoads';
  }

  // A thick round line under the same group opacity as on the map. The stroke
  // follows the lane width (main 4 m draws 6 px, secondary 2 m draws 3 px).
  function legendSymbol(color, laneM) {
    const w = (laneM === undefined ? CLASSES.main.laneM : laneM) * 1.5;
    return `<svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true"><g opacity="${GROUP_OPACITY}">`
      + `<line x1="3" y1="6" x2="19" y2="6" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/></g></svg>`;
  }

  const api = { CLASSES, DRAW_ORDER, GROUP_OPACITY, segmentsD, metresToMap, roadLabelKey, legendSymbol };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ADNetwork = api;
})(this);
