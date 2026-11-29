// Side panels: every sheet or drawer that opens from the right of the page
// (the map's sheets, the vehicle detail, the assistant), and how much of the
// map they hide, so the legend and the zoom buttons move clear of them.
// Pure, unit-tested with node (tests/js/), loaded as-is by the dashboard.
(function (root) {
  // Settings › Display › Side panels: over the content (the default), or
  // pushing it aside, the content shrinking by the panel's width.
  const MODES = ['overlay', 'push'];
  function mode(v) {
    return MODES.includes(v) ? v : 'overlay';
  }

  // panels: the open ones, { scope, width } in px. scope 'map': inside the map
  // view, flush with its right side; scope 'page': fixed to the window's right edge.
  // viewportW: the window's width; mapRight: the map's right edge in the window;
  // narrow: a phone-sized window, where panels always lie over the content.
  // pageW / mapW: the room the page / the map makes in push mode;
  // cover: how far the legend and the zoom buttons move left.
  function layout(panels, m, { viewportW = 0, mapRight = 0, narrow = false } = {}) {
    const widest = scope => Math.max(0, ...panels.filter(p => p.scope === scope).map(p => p.width));
    const mapW = widest('map');
    const pageW = widest('page');
    // A map sheet stays beside the legend in both modes (they share the map view).
    if (mode(m) === 'push' && !narrow) return { push: true, pageW, mapW, cover: mapW };
    // A page panel hides the map minus the gutter between the map and the window's edge.
    const gutter = Math.max(0, viewportW - mapRight);
    const cover = Math.max(mapW, pageW - gutter, 0);
    return { push: false, pageW: 0, mapW: 0, cover };
  }

  const api = { MODES, mode, layout };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SidePanels = api;
})(this);
