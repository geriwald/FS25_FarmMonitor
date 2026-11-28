// Where the dashboard was: the current view (URL hash, then localStorage) and,
// per map, the map's centre and zoom. Pure functions, unit-tested with node
// (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const MAP_PX = 1024;
  const ZOOM_MIN = 0.15, ZOOM_MAX = 40;

  function viewFromHash(hash, known) {
    const name = String(hash || '').replace(/^#/, '').split(/[?/&]/)[0];
    return known.includes(name) ? name : null;
  }

  function startView(hash, stored, known) {
    return viewFromHash(hash, known) || (known.includes(stored) ? stored : 'home');
  }

  // One key per map, so another map does not open where this one was left.
  function mapViewKey(mapId) {
    return 'fm_mapView:' + (mapId || 'default');
  }

  // The view is kept as the map pixel at the container's centre and the zoom,
  // so it survives another window size.
  function viewOf(panX, panY, zoom, width, height) {
    return { cx: (width / 2 - panX) / zoom, cy: (height / 2 - panY) / zoom, zoom };
  }

  function panFor(view, width, height) {
    return { panX: width / 2 - view.cx * view.zoom, panY: height / 2 - view.cy * view.zoom };
  }

  function encodeMapView(view) {
    return JSON.stringify({ cx: view.cx, cy: view.cy, zoom: view.zoom });
  }

  function decodeMapView(raw) {
    let v;
    try { v = JSON.parse(raw); } catch (_) { return null; }
    if (!v || typeof v !== 'object') return null;
    const ok = n => typeof n === 'number' && Number.isFinite(n);
    if (!ok(v.cx) || !ok(v.cy) || !ok(v.zoom)) return null;
    if (v.cx < 0 || v.cx > MAP_PX || v.cy < 0 || v.cy > MAP_PX || v.zoom < ZOOM_MIN || v.zoom > ZOOM_MAX) return null;
    return { cx: v.cx, cy: v.cy, zoom: v.zoom };
  }

  // A field opened from a card wins over the kept position.
  function mapStart(focusPending, saved) {
    if (focusPending) return 'focus';
    return saved ? 'saved' : 'default';
  }

  function shouldSave(now, lastSave, minMs) {
    return now - lastSave >= minMs;
  }

  const api = { viewFromHash, startView, mapViewKey, viewOf, panFor, encodeMapView, decodeMapView, mapStart, shouldSave };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ViewState = api;
})(this);
