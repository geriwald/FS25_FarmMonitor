// "Follow the player" on the Map view: the pan that keeps a map point at the
// centre of the view, and the glide between two such points. Points are in
// map px (worldToMap), so a zoom only changes the pan, never the point.
// Pure, unit-tested with node (tests/js/mapfollow.test.js).
(function (root) {
  function panFor(pt, zoom, w, h) {
    return { panX: w / 2 - pt.x * zoom, panY: h / 2 - pt.y * zoom };
  }

  function centreOf(panX, panY, zoom, w, h) {
    return { x: (w / 2 - panX) / zoom, y: (h / 2 - panY) / zoom };
  }

  // Linear, like the 2 s linear glide of the vehicle pins.
  function glide(from, to, elapsed, duration) {
    const k = duration > 0 ? Math.min(1, Math.max(0, elapsed / duration)) : 1;
    if (k === 1) return { x: to.x, y: to.y };
    return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k };
  }

  // vehicles.json lists every player; the mod flags the local one (isLocal).
  // An export without the flag (older mod) still has a single player in
  // singleplayer; several unflagged players leave nobody to follow.
  function localPlayer(vehicles) {
    const players = (vehicles || []).filter(v => v && v.type === 'PLAYER');
    return players.find(p => p.isLocal === true) || (players.length === 1 ? players[0] : null);
  }

  const api = { panFor, centreOf, glide, localPlayer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MapFollow = api;
})(this);
