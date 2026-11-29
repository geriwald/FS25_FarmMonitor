// Worker done (spec docs/specs/2026-11-29-worker-done-signal-design.md): the
// alert of a game worker's stop in one of the player's fields. Pure, unit-tested
// with node (tests/js/), loaded as-is by the dashboard.
(function (root) {
  // Problem reasons the mod reports (FarmMonitor.aiStopReason); others read as unknown.
  const REASONS = ['outOfFuel', 'outOfFill', 'outOfMoney', 'grainTankFull', 'blocked', 'vehicleBroken',
    'notReachable', 'fieldNotReady', 'unloadingFull', 'palletsFull', 'unknown'];

  function alertOf(entry) {
    const finished = entry.kind === 'finished';
    return {
      level: finished ? 'done' : 'warn',
      textKey: finished ? 'alerts.workerFinished' : 'alerts.workerProblem',
      reasonKey: finished ? null : 'alerts.workerReason.' + (REASONS.includes(entry.reason) ? entry.reason : 'unknown'),
      field: entry.field,
      vehicleId: entry.vehicleId,
    };
  }

  const api = { REASONS, alertOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkerDone = api;
})(this);
