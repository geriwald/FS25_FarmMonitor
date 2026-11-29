// Helpers for the AI worker roads layer of the Map view
// (spec: docs/specs/2026-11-28-map-ai-roads-design.md). Pure functions,
// unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const TRAFFIC_COLOR = '#9aa4b1';
  // Every worker road in one discreet colour: AutoDrive's course on the game
  // map, linear (0.3, 0.5, 0.56) in FS25_AutoDrive's AutoDrive.drawRouteOnMap, in sRGB.
  const ROAD_COLOR = '#95bcc5';

  function pathD(points, toMap) {
    return (points || []).map(([x, z], i) => {
      const p = toMap(x, z);
      return `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join('');
  }

  const api = { TRAFFIC_COLOR, ROAD_COLOR, pathD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AIRoads = api;
})(this);
