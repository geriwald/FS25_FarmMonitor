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

  // ── Destinations (addendum 2026-12-02) ──
  // AutoDrive's destination style: a dark body, a white outline, a white dot.
  const MARKER = { color: '#1d2530', edge: '#ffffff', scale: 0.6 };
  const PIN_W = 12, PIN_H = 16;   // viewBox; the head is a circle of radius 5 at (6, 6)
  const PIN_D = 'M6 15.2C4.2 12.4 1 9.6 1 6a5 5 0 0 1 10 0c0 3.6-3.2 6.4-5 9.2z';
  // Names: the map's label size; shown from 2 m of terrain per screen pixel.
  const LABEL_FONT_PX = 11;
  const LABEL_MIN_PX_PER_M = 0.5;

  // The pin, smaller than a point of interest's.
  function markerPx(poiPx) { return Math.round(poiPx * MARKER.scale); }
  const pinH = size => Math.round(size * PIN_H / PIN_W);

  function markerPinSvg(size) {
    return `<svg width="${size}" height="${pinH(size)}" viewBox="0 0 ${PIN_W} ${PIN_H}" overflow="visible" aria-hidden="true">`
      + `<path d="${PIN_D}" fill="${MARKER.color}" stroke="${MARKER.edge}" stroke-width="1.4" stroke-linejoin="round"/>`
      + `<circle cx="6" cy="6" r="1.9" fill="${MARKER.edge}"/></svg>`;
  }

  // Where to put the pin's top-left corner so its tip lands on the node.
  function markerTipOffset(size) { return { x: -size / 2, y: -pinH(size) }; }

  // Screen boxes (x0, y0, x1, y1) around a pin whose tip is at (sx, sy).
  function pinBox(sx, sy, size) { return { x0: sx - size / 2, y0: sy - pinH(size), x1: sx + size / 2, y1: sy }; }
  // The name: right of the pin, centred on its head, an estimated text width.
  function labelBox(sx, sy, name, size) {
    const cy = sy - pinH(size) + size / 2;
    const x0 = sx + size / 2 + 3;
    return { x0, y0: cy - 7, x1: x0 + Math.ceil(String(name).length * LABEL_FONT_PX * 0.6), y1: cy + 7 };
  }
  const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

  // Which names show, in the markers' order. markers: [{ name, x, y }] in map
  // units; pxPerMetre at zoom 1. Pins alone below the threshold; above it the
  // names are placed in alphabetical order, and one that would overlap an
  // earlier name or another pin stays hidden.
  function namesShown(markers, pxPerMetre, zoom, size) {
    const shown = markers.map(() => false);
    if (pxPerMetre * zoom < LABEL_MIN_PX_PER_M) return shown;
    const pins = markers.map(m => pinBox(m.x * zoom, m.y * zoom, size));
    const order = markers.map((m, i) => i).sort((a, b) => String(markers[a].name).localeCompare(String(markers[b].name)) || a - b);
    const placed = [];
    for (const i of order) {
      const m = markers[i];
      const box = labelBox(m.x * zoom, m.y * zoom, m.name, size);
      if (placed.some(b => overlaps(b, box)) || pins.some((p, j) => j !== i && overlaps(p, box))) continue;
      placed.push(box);
      shown[i] = true;
    }
    return shown;
  }

  const api = { CLASSES, DRAW_ORDER, GROUP_OPACITY, segmentsD, metresToMap, roadLabelKey, legendSymbol,
    MARKER, LABEL_FONT_PX, LABEL_MIN_PX_PER_M, markerPx, markerPinSvg, markerTipOffset, labelBox, namesShown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ADNetwork = api;
})(this);
