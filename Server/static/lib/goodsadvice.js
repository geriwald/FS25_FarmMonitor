// The selling advice of the Goods view, in one place: the cards, the quick
// navigation and the "sell now" alerts all read it. Pure functions, unit-tested
// with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const stationsOf = g => (g && Array.isArray(g.sellingStations) ? g.sellingStations : []);

  // Trend of the best station: no-station | great-demand | climbing | falling | stable.
  function trendClass(g) {
    const s = stationsOf(g);
    if (s.length === 0) return 'no-station';
    const t = s[0].trend;
    if (t === 'GREAT_DEMAND') return 'great-demand';
    if (t === 'CLIMBING') return 'climbing';
    if (t === 'FALLING') return 'falling';
    return 'stable';
  }

  // Best station price as a percentage of the yearly maximum price.
  function pricePct(g) {
    const best = stationsOf(g)[0];
    return (g && g.maxPrice && best && best.price) ? Math.round(best.price / g.maxPrice * 100) : 0;
  }

  // Card stripe and quick navigation dot: trend and price level together.
  function visualClass(tCls, pct) {
    if (tCls === 'great-demand') return 'great-demand';
    if (tCls === 'no-station') return 'no-station';
    if (pct >= 95 && tCls === 'falling') return 'sell-now';
    if (pct >= 95) return 'climbing';
    if (tCls === 'falling') return 'falling';
    return 'stable';
  }

  // The recommendation: noStation | greatDemand | sellNow | canWait | checkSell | monitor | wait.
  function recommendation(tCls, pct) {
    if (tCls === 'no-station') return 'noStation';
    if (tCls === 'great-demand') return 'greatDemand';
    if (pct >= 95) return tCls === 'falling' ? 'sellNow' : 'canWait';
    if (pct >= 70) return tCls === 'falling' ? 'checkSell' : 'monitor';
    return 'wait';
  }

  // Why sell now, in a fixed order, only the reasons that hold, from the
  // recommendation's own inputs: the best price's share of the yearly maximum
  // (the 95 % of recommendation()), the best station's trend, the current
  // period against the good's best one, and a full silo holding it.
  // ctx: {period: current game period 1–12, fullSilo: boolean}.
  function sellReasons(g, ctx = {}) {
    const out = [];
    const pct = pricePct(g);
    if (pct >= 95) out.push({ key: 'price', pct });
    const tCls = trendClass(g);
    if (tCls === 'falling') out.push({ key: 'falling' });
    else if (tCls === 'great-demand') out.push({ key: 'greatDemand' });
    if (g && g.bestPeriod && ctx.period) {
      if (ctx.period === g.bestPeriod) out.push({ key: 'bestMonth' });
      else if (ctx.period > g.bestPeriod) out.push({ key: 'bestMonthPassed' });
    }
    if (ctx.fullSilo) out.push({ key: 'nearCapacity' });
    return out;
  }

  // Every good to sell now (recommendation sellNow or greatDemand, and some
  // stock: a good kept at 0 because the farm produces it has nothing to sell)
  // and its best station; why is told by sellReasons, in the Goods card.
  function sellAlerts(goods) {
    return (Array.isArray(goods) ? goods : [])
      .filter(g => (g.totalLiters ?? 1) > 0 && ['sellNow', 'greatDemand'].includes(recommendation(trendClass(g), pricePct(g))))
      .map(g => ({ fillType: g.fillType, title: g.title || g.fillType, station: stationsOf(g)[0].name }));
  }

  const api = { trendClass, pricePct, visualClass, recommendation, sellReasons, sellAlerts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoodsAdvice = api;
})(this);
