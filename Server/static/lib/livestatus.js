// Live status of the header pill: is the game writing its exports, is it
// paused, and can the dashboard reach the server? Pure, unit-tested with node (tests/js/), loaded
// as-is by the dashboard.
(function (root) {
  // The mod rewrites vehicles.json every 2 s and silos.json every 10 s while a
  // savegame runs; 30 s of silence is three missed main cycles, far beyond a
  // load hitch, so the game has stopped (or sits in a menu that halts updates).
  const STALE_AFTER_MS = 30000;

  const PILL = {
    live:        { textKey: 'header.live',              labelClass: 'c-green', dotClass: 'live-dot' },
    stopped:     { textKey: 'header.gameStopped',       labelClass: 'c-muted', dotClass: 'live-dot stopped' },
    paused:      { textKey: 'header.gamePaused',        labelClass: 'c-orange', dotClass: 'live-dot paused', tipKey: 'header.gamePausedTip' },
    unreachable: { textKey: 'header.serverUnreachable', labelClass: 'c-red',   dotClass: 'live-dot disconnected' },
  };

  // serverOk: the SSE stream and the last /api/status call both succeeded.
  // ageMs: age of the newest game export, null when there is none.
  // paused: the mod's pause marker is newer than the exports (/api/status). A
  // paused game stops exporting, so the pause wins over the export age.
  function stateOf({ serverOk, ageMs, paused }) {
    if (!serverOk) return 'unreachable';
    if (paused) return 'paused';
    if (ageMs == null || ageMs > STALE_AFTER_MS) return 'stopped';
    return 'live';
  }

  const api = { STALE_AFTER_MS, PILL, stateOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LiveStatus = api;
})(this);
