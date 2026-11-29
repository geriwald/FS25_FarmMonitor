// Display helpers for the industry report (/api/industry). Pure functions, so
// they are unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  function pointsById(report) {
    const byId = {};
    for (const p of (report && report.productionPoints) || []) byId[p.uniqueId] = p;
    return byId;
  }

  function chainFor(point, chain) {
    if (!point || !chain) return null;
    return point.chains.find(c => c.id === chain.id) || null;
  }

  function inputDays(point, fillType) {
    const i = point && point.inputs.find(x => x.fillType === fillType);
    return i && i.days != null ? i.days : null;
  }

  // Value added per input litre first: it says whether a chain is worth
  // running. The monthly figure assumes full supply and comes second.
  function economics(chain) {
    if (!chain) return null;
    const lead = chain.valueAddedPerInputLiter != null ? chain.valueAddedPerInputLiter : chain.marginPerMonthFullRate;
    return {
      valuePerLiter: chain.valueAddedPerInputLiter != null ? chain.valueAddedPerInputLiter : null,
      cls: lead >= 0 ? 'gain' : 'loss',
      fullRate: chain.marginPerMonthFullRate,
      ifSupplied: !!chain.ifSupplied,
      costsKnown: !!chain.costsKnown,
      unpricedInputs: chain.unpricedInputs || [],
      unpricedOutputs: chain.unpricedOutputs || [],
    };
  }

  const BOTTLENECK_KEYS = {
    missingInputs: 'productions.bnMissingInputs',
    noOutputSpace: 'productions.bnNoOutputSpace',
    stopped: 'productions.bnStopped',
    input: 'productions.bnInput',
    outputSpace: 'productions.bnOutputSpace',
  };

  function bottleneckLabel(b) {
    if (!b || !BOTTLENECK_KEYS[b.kind]) return null;
    return { key: BOTTLENECK_KEYS[b.kind], fillType: b.fillType, days: b.days };
  }

  // Same rules as the animals badges.
  function daysLevel(days, th) {
    if (days == null) return null;
    if (days < th.daysCrit) return 'crit';
    if (days < th.daysWarn) return 'warn';
    return 'ok';
  }

  // Days left as a number: one decimal under ten days, whole days above.
  // The dashboard formats it in the page's language (6,7 in French).
  function roundDays(days) {
    return days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  }

  const api = { pointsById, chainFor, inputDays, economics, bottleneckLabel, daysLevel, roundDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmIndustry = api;
})(this);
