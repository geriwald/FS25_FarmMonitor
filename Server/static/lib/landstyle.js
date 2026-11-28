// The one style of fields and farmlands, shared by the Map view and the
// field mini-maps so they cannot drift apart. Sizes are screen pixels: the
// mini-map draws them as is, the zoomable map divides them by its zoom.
// Farmland colours come from the ownership palette (lib/ownership.js).
(function (root) {
  const LAND_STYLE = {
    field: { stroke: 'rgba(134,239,172,0.95)', fill: 'rgba(134,239,172,0.10)', widthPx: 1.2 },
    farmland: { fill: 'none', widthPx: 1, dash: [3, 2] },
  };

  // stroke-width and stroke-dasharray for the Map view. They must be set as
  // CSS (path.style), not as SVG attributes, which do not accept calc().
  const mapWidth = px => `calc(${px}px / var(--map-zoom, 1))`;
  const mapDash = dash => dash.map(d => `calc(${d}px / var(--map-zoom, 1))`).join(' ');
  // stroke-dasharray attribute for a fixed-scale SVG such as a mini-map.
  const svgDash = dash => dash.join(',');

  const api = { LAND_STYLE, mapWidth, mapDash, svgDash };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LandStyle = api;
})(this);
