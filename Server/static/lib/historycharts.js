// History charts: series from /api/history records, scales, ticks and the
// SVG markup. Pure functions, unit-tested with node (tests/js/) and loaded
// as-is by the dashboard. Spec: docs/specs/2026-11-28-history-charts-design.md
(function (root) {
  // Position of a record on the game-time axis, in days; null without a
  // monotonic day (such a record cannot be placed).
  function recordX(r) {
    const g = r && r.gameTime;
    if (!g || typeof g.monotonicDay !== 'number') return null;
    return g.monotonicDay + (g.hour || 0) / 24 + (g.minute || 0) / 1440;
  }

  // Runs fn(x, data) over the placeable records and counts the others.
  function walk(records, fn) {
    let skipped = 0;
    for (const r of records || []) {
      const x = recordX(r);
      if (x === null) { skipped++; continue; }
      fn(x, r.data);
    }
    return skipped;
  }

  // Series keyed by product: every key gets a point at every record, 0 when
  // the record does not mention it.
  function keyedSeries(records, valuesOf) {
    const rows = [];
    const titles = new Map();
    const skipped = walk(records, (x, data) => {
      const values = new Map();
      for (const [key, title, y] of valuesOf(data)) {
        values.set(key, (values.get(key) || 0) + y);
        if (!titles.has(key) || (title && !titles.get(key))) titles.set(key, title || null);
      }
      rows.push({ x, values });
    });
    const series = [...titles.keys()].map(key => ({
      key, title: titles.get(key),
      points: rows.map(r => ({ x: r.x, y: r.values.get(key) || 0 })),
    }));
    return { series, skipped };
  }

  function moneySeries(records) {
    const money = [], loan = [];
    const skipped = walk(records, (x, d) => {
      if (!d || typeof d.money !== 'number') return;
      money.push({ x, y: d.money });
      loan.push({ x, y: d.loan || 0 });
    });
    const series = [{ key: 'money', points: money }];
    if (loan.some(p => p.y !== 0)) series.push({ key: 'loan', points: loan });
    return { series, skipped };
  }

  function stockSeries(records) {
    return keyedSeries(records, data => {
      const out = [];
      for (const s of Array.isArray(data) ? data : []) {
        for (const c of Array.isArray(s.contents) ? s.contents : []) {
          if (c.fillType && typeof c.level === 'number') out.push([c.fillType, c.title, c.level]);
        }
      }
      return out;
    });
  }

  // Prices per litre, as the game exports them; the chart labels them per 1000 l.
  function priceSeries(records) {
    return keyedSeries(records, data => (Array.isArray(data) ? data : [])
      .filter(g => typeof g.bestPrice === 'number')
      .map(g => [g.fillType, null, g.bestPrice]));
  }

  // One entry per barn, with food, straw (when the barn uses it) and health
  // in percent.
  function barnSeries(records) {
    const barns = new Map();
    walk(records, (x, data) => {
      for (const b of Array.isArray(data) ? data : []) {
        const id = b.uniqueId || b.name;
        if (!barns.has(id)) barns.set(id, { id, name: b.name, animalType: b.animalType, food: [], straw: [], health: [] });
        const e = barns.get(id);
        e.name = b.name;
        e.numAnimals = b.numAnimals;
        e.maxAnimals = b.maxAnimals;
        if (b.foodTotal && typeof b.foodTotal.ratio === 'number') e.food.push({ x, y: b.foodTotal.ratio * 100 });
        if (b.straw && b.straw.capacity > 0) e.straw.push({ x, y: b.straw.value / b.straw.capacity * 100 });
        if (typeof b.health === 'number') e.health.push({ x, y: b.health });
      }
    });
    return [...barns.values()].map(e => ({
      id: e.id, name: e.name, animalType: e.animalType, numAnimals: e.numAnimals, maxAnimals: e.maxAnimals,
      series: ['food', 'straw', 'health'].filter(k => e[k].length).map(k => ({ key: k, points: e[k] })),
    }));
  }

  function defaultSelection(series, n) {
    const last = s => (s.points.length ? s.points[s.points.length - 1].y : 0);
    return [...series].sort((a, b) => last(b) - last(a)).slice(0, n).map(s => s.key);
  }

  function niceStep(raw) {
    const exp = Math.floor(Math.log10(raw));
    const f = raw / 10 ** exp;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * 10 ** exp;
  }

  // Round ticks covering [min, max].
  function niceTicks(min, max, count) {
    if (min === max) { min -= 1; max += 1; count = 2; }
    const step = niceStep((max - min) / count);
    const out = [];
    for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 2; v += step) {
      out.push(Math.round(v / step) * step);
    }
    return out;
  }

  // Ticks on whole days, or on hours when the range is under two days.
  function dayTicks(xmin, xmax, count) {
    const out = [];
    if (xmax - xmin >= 2) {
      const raw = (xmax - xmin) / count;
      const step = [1, 2, 5, 7, 10, 14, 30, 60, 90, 180, 365].find(s => s >= raw) || 365;
      for (let d = Math.ceil(xmin / step) * step; d <= xmax; d += step) out.push({ x: d, day: d, hour: null });
      return out;
    }
    const raw = (xmax - xmin) * 24 / count;
    const step = [1, 2, 3, 6, 12, 24].find(s => s >= raw) || 24;
    for (let h = Math.ceil(xmin * 24 / step) * step; h <= xmax * 24 + 1e-9; h += step) {
      const day = Math.floor(h / 24);
      out.push({ x: h / 24, day, hour: h - day * 24 });
    }
    return out;
  }

  // Geometry of a chart: margins, domains and scales. The view uses it to
  // map the pointer back to game time.
  function chartFrame(series, opts) {
    const pts = series.flatMap(s => s.points);
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const xmin = Math.min(...xs), xmax = Math.max(...xs);
    const yTicks = niceTicks(opts.yMin ?? Math.min(...ys), opts.yMax ?? Math.max(...ys), 4);
    const ymin = yTicks[0], ymax = yTicks[yTicks.length - 1];
    const f = { padL: 64, padR: 12, padT: 10, padB: 24, width: opts.width, height: opts.height, xmin, xmax, ymin, ymax, yTicks };
    const w = f.width - f.padL - f.padR, h = f.height - f.padT - f.padB;
    f.sx = x => f.padL + (xmax === xmin ? w / 2 : (x - xmin) / (xmax - xmin) * w);
    f.sy = y => f.padT + h - (ymax === ymin ? h / 2 : (y - ymin) / (ymax - ymin) * h);
    f.invX = px => xmin + (px - f.padL) / w * (xmax - xmin);
    return f;
  }

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function lineChartSVG(series, opts) {
    const { width, height } = opts;
    const head = `<svg class="hc-chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">`;
    const visible = series.filter(s => s.points.length >= 2);
    if (!visible.length) {
      return `${head}<text class="hc-empty" x="${width / 2}" y="${height / 2}" text-anchor="middle">${esc(opts.emptyText || '')}</text></svg>`;
    }
    const f = chartFrame(visible, opts);
    const yLabel = opts.yLabel || (v => String(v));
    const dayLabel = opts.dayLabel || (t => String(t.day));
    let out = head;
    for (const v of f.yTicks) {
      const y = f.sy(v).toFixed(1);
      out += `<line class="hc-grid" x1="${f.padL}" x2="${width - f.padR}" y1="${y}" y2="${y}"/>`;
      out += `<text class="hc-axis" x="${f.padL - 6}" y="${y}" text-anchor="end" dominant-baseline="middle">${esc(yLabel(v))}</text>`;
    }
    for (const t of dayTicks(f.xmin, f.xmax, Math.max(2, Math.floor(width / 110)))) {
      const px = f.sx(t.x);
      const anchor = px < f.padL + 30 ? 'start' : px > width - f.padR - 30 ? 'end' : 'middle';
      out += `<text class="hc-axis" x="${px.toFixed(1)}" y="${height - 6}" text-anchor="${anchor}">${esc(dayLabel(t))}</text>`;
    }
    for (const s of visible) {
      const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${f.sx(p.x).toFixed(1)},${f.sy(p.y).toFixed(1)}`).join('');
      out += `<path class="hc-line" data-key="${esc(s.key)}" d="${d}" fill="none" stroke="${esc(s.color || 'currentColor')}" vector-effect="non-scaling-stroke"/>`;
    }
    out += `<line class="hc-cursor" x1="0" x2="0" y1="${f.padT}" y2="${height - f.padB}" visibility="hidden"/>`;
    return out + '</svg>';
  }

  // Index of the point whose x is nearest to x (points sorted by x).
  function nearestIndex(points, x) {
    let best = -1, dist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(p.x - x);
      if (d < dist) { best = i; dist = d; }
    });
    return best;
  }

  // The points of the last `days` game days before the newest point of any
  // series; every point when days is null.
  function sinceDays(series, days) {
    if (days == null) return series;
    const last = Math.max(...series.flatMap(s => s.points.map(p => p.x)));
    return series.map(s => ({ ...s, points: s.points.filter(p => p.x >= last - days) }));
  }

  const api = { recordX, sinceDays, moneySeries, stockSeries, priceSeries, barnSeries, defaultSelection, niceTicks, dayTicks, chartFrame, lineChartSVG, nearestIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HistoryCharts = api;
})(this);
