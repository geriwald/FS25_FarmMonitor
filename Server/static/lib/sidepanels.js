// Side panels: every sheet or drawer that opens from the right of the page
// (the map's sheets, the vehicle detail, the assistant), and how much of the
// map they hide, so the legend and the zoom buttons move clear of them.
// Pure, unit-tested with node (tests/js/), loaded as-is by the dashboard.
(function (root) {
  // panels: the open ones, { scope, width } in px. scope 'map': inside the map
  // view, flush with its right side; scope 'page': fixed to the window's right edge.
  // viewportW: the window's width; mapRight: the map's right edge in the window.
  function layout(panels, mode, { viewportW = 0, mapRight = 0 } = {}) {
    const widest = scope => Math.max(0, ...panels.filter(p => p.scope === scope).map(p => p.width));
    const mapW = widest('map');
    const pageW = widest('page');
    // A page panel hides the map minus the gutter between the map and the window's edge.
    const gutter = Math.max(0, viewportW - mapRight);
    const cover = Math.max(mapW, pageW - gutter, 0);
    return { push: false, pageW: 0, mapW: 0, cover };
  }

  const api = { layout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SidePanels = api;
})(this);
