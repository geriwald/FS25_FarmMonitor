// The one ownership palette of the dashboard: farmlands, buildings and pens
// read their owner colour here, so the layers cannot drift apart. Green is
// kept for fields (crop state); ownership only marks out land and things.
(function (root) {
  const OWNERSHIP_COLORS = {
    own: '#e2e8f0',     // the player's: off-white
    other: '#f59e0b',   // another farm: amber
    map: '#94a3b8',     // the map's own (farm 0): slate
    forSale: '#9ca3af', // nobody's, for sale: grey
  };
  const api = { OWNERSHIP_COLORS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ownership = api;
})(this);
