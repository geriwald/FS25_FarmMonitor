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

  // Every good whose recommendation is sellNow, with its best station, price,
  // and what it earns over the next station (null when there is no next one).
  function sellAlerts(goods) {
    return (Array.isArray(goods) ? goods : [])
      .filter(g => recommendation(trendClass(g), pricePct(g)) === 'sellNow')
      .map(g => {
        const [best, next] = stationsOf(g);
        return {
          fillType: g.fillType, title: g.title || g.fillType, station: best.name, price: best.price,
          gainPerLiter: next ? best.price - next.price : null,
          gainValue: next ? (best.value || 0) - (next.value || 0) : null,
        };
      });
  }

  const api = { trendClass, pricePct, visualClass, recommendation, sellAlerts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GoodsAdvice = api;
})(this);
