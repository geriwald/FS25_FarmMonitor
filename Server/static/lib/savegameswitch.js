// Detects a savegame switch while the dashboard is open. The page loads
// per-savegame data once (map image, points of interest, AutoDrive network,
// road layers), so a switch means starting over. Pure functions, unit-tested
// with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  function idOf(data) {
    return data?.mapMeta?.savegameId || null;
  }

  // A missing id (files being rewritten) is never a switch; neither is the
  // first id the page sees.
  function hasSwitched(previousId, currentId) {
    return !!previousId && !!currentId && previousId !== currentId;
  }

  const api = { idOf, hasSwitched };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SavegameSwitch = api;
})(this);
