// Tells a click from a drag on the map. A gesture (mouse or touch) that moved
// beyond the threshold since it started, or that used a second finger, is a
// drag: the map container then swallows the click it ends with, so panning
// never opens the object under the pointer. Pure, unit-tested with node.
(function (root) {
  function isClick(start, end, threshold) {
    const dx = end.x - start.x, dy = end.y - start.y;
    return dx * dx + dy * dy <= threshold * threshold;
  }

  function tracker(threshold) {
    let start = { x: 0, y: 0 }, dragged = false;
    return {
      start(x, y) { start = { x, y }; dragged = false; },
      move(x, y) { if (!isClick(start, { x, y }, threshold)) dragged = true; },
      multiTouch() { dragged = true; },
      dragged() { return dragged; },
    };
  }

  const api = { isClick, tracker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MapGesture = api;
})(this);
