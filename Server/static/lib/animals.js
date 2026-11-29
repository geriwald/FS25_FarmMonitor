// Display helpers for the animals report (/api/animals). Pure functions, so
// they are unit-tested with node (tests/js/) and loaded as-is by the dashboard.
(function (root) {
  const ORDER = ['ok', 'warn', 'crit'];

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

  // What the barn makes that its storage does not hold (eggs leave on pallets):
  // the report's outputs whose fill type is not among the storage outputs.
  function palletOutputs(rep, storageOutputs) {
    const held = new Set((storageOutputs || []).map(o => o.fillType));
    return ((rep && rep.outputs) || []).filter(o => !held.has(o.fillType));
  }

  // How to show water: its row, "automatic", nothing when the animals drink
  // none (no water in the report's sources), or "no data" when unknown.
  function waterKind(water, rep) {
    if (water) return 'row';
    if (!rep) return 'unknown';
    if (rep.waterAutomatic) return 'automatic';
    if (rep.waterDays == null && !(rep.sources && 'water' in rep.sources)) return 'none';
    return 'unknown';
  }

  // Index of the food row the building's foodDays belongs to: the limiting
  // group (PARALLEL) or the group eaten next (SERIAL). Row titles carry a
  // "(NN%)" suffix, so they are matched by prefix.
  function foodRowIndex(rep, rows) {
    if (!rep || rep.foodDays == null || !rep.limitingGroup) return -1;
    return rows.findIndex(r => (r.title || '').startsWith(rep.limitingGroup));
  }

  function worstAutonomy(rep, th) {
    if (!rep) return null;
    let worst = null;
    for (const d of [rep.foodDays, rep.waterDays, rep.strawDays]) {
      const l = daysLevel(d, th);
      if (l && (worst === null || ORDER.indexOf(l) > ORDER.indexOf(worst))) worst = l;
    }
    return worst;
  }

  // How a stored output shows in Productions. A product that leaves as fast as
  // it is made (milk collected from a 60 000 l tank holding 250 l) shows its
  // daily rate: under 1 % of its storage, a bar says nothing. A storage that
  // fills (a manure heap) keeps its bar. A product the barn does not make
  // (buffalo milk in a cow barn: none stored, no rate) is not shown.
  function outputDisplay(o, rep) {
    const rate = ((rep && rep.outputs) || []).find(r => r.fillType === o.fillType && r.perDay > 0) || null;
    const ratio = o.capacity > 0 ? o.level / o.capacity : null;
    if (rate && (ratio === null || ratio < 0.01)) return { kind: 'rate', rate };
    if (rep && !rate && !(o.level > 0)) return { kind: 'hide', rate: null };
    return { kind: 'bar', rate };
  }

  // Feeding-robot barns replace the trough rows with a robot section: the
  // robot's stock per product, or a warning when it cannot be read.
  function robotSection(rep) {
    if (!rep || !rep.feedingRobot) return null;
    if (rep.robotStore === 'unknown') return { readable: false };
    return { readable: true, stock: rep.robotStock || [] };
  }

  function reportsById(report) {
    const byId = {};
    for (const h of (report && report.husbandries) || []) byId[h.uniqueId] = h;
    return byId;
  }

  // ── Health ──────────────────────────────────────────────────────────────
  // New animals come in at low health and recover once fed, so a low health
  // alone is no alert: what matters is whether it rises.
  const minuteOf = g => ((g.monotonicDay * 24) + (g.hour || 0)) * 60 + (g.minute || 0);

  // The barn's samples from husbandries history records, in game time order.
  function barnSamples(records, uniqueId) {
    const out = [];
    for (const r of records || []) {
      const g = r && r.gameTime;
      if (!g || typeof g.monotonicDay !== 'number') continue;
      const h = (Array.isArray(r.data) ? r.data : []).find(x => x && x.uniqueId === uniqueId);
      if (h) out.push({ t: minuteOf(g), g, h });
    }
    out.sort((a, b) => a.t - b.t);
    return out.filter((s, i) => i === 0 || s.t !== out[i - 1].t);
  }

  const age0 = h => (Array.isArray(h.clusters) ? h.clusters : []).reduce((n, c) => n + (c.age === 0 ? c.numAnimals || 0 : 0), 0);

  // The last arrival of animals in the barn within the last game day of its
  // history: the herd grows between two records. Births come at a month
  // change, or all the newcomers are aged 0; anything else was bought, and
  // "paid" says the farm's money dropped at the same time.
  function recentArrivals(husRecords, farmRecords, uniqueId) {
    const pts = barnSamples(husRecords, uniqueId);
    if (pts.length < 2) return null;
    const last = pts[pts.length - 1].t;
    for (let i = pts.length - 1; i > 0; i--) {
      const a = pts[i - 1], b = pts[i];
      if (b.t < last - 24 * 60) break;
      const count = (b.h.numAnimals || 0) - (a.h.numAnimals || 0);
      if (count <= 0) continue;
      const monthChange = a.g.period != null && b.g.period != null && a.g.period !== b.g.period;
      const born = monthChange || age0(b.h) - age0(a.h) >= count;
      const money = t => {
        let v = null;
        for (const r of farmRecords || []) {
          const g = r && r.gameTime;
          if (g && typeof g.monotonicDay === 'number' && minuteOf(g) <= t && r.data && typeof r.data.money === 'number') v = r.data.money;
        }
        return v;
      };
      const before = money(a.t), after = money(b.t);
      return { count, gameDay: b.g.monotonicDay, hour: b.g.hour || 0, kind: born ? 'born' : 'bought',
        paid: !born && before != null && after != null && after < before };
    }
    return null;
  }

  // Health change per game day: the median hourly step since the herd last
  // changed (newcomers drag the average down at once), over the last game
  // day; null until two records follow that change.
  function healthTrend(husRecords, uniqueId) {
    const pts = barnSamples(husRecords, uniqueId).filter(p => typeof p.h.health === 'number');
    if (pts.length < 2) return null;
    const last = pts[pts.length - 1];
    let start = pts.length - 1;
    while (start > 0 && pts[start - 1].h.numAnimals === last.h.numAnimals && pts[start - 1].t >= last.t - 24 * 60) start--;
    const steps = [];
    for (let i = start + 1; i < pts.length; i++) {
      const ticks = Math.floor(pts[i].t / 60) - Math.floor(pts[i - 1].t / 60);
      if (ticks > 0) steps.push((pts[i].h.health - pts[i - 1].h.health) / ticks);
    }
    if (!steps.length) return null;
    steps.sort((x, y) => x - y);
    const m = steps.length % 2 ? steps[(steps.length - 1) / 2] : (steps[steps.length / 2 - 1] + steps[steps.length / 2]) / 2;
    return m * 24;
  }

  // What the animals lack: food, water and bedding at zero. SERIAL animals
  // eat the next group, so only an empty total counts; PARALLEL ones need
  // every group. Automatic water never runs out.
  function emptySupplies(h, rep, parallel) {
    const out = [];
    h = h || {};
    const robot = rep && rep.feedingRobot;
    const food = robot
      ? (rep.robotStock || []).some(s => s.days === 0)
      : (h.foodTotal ? !(h.foodTotal.value > 0) : false)
        || (parallel && (h.food || []).some(f => f.capacity > 0 && !(f.value > 0)));
    if (food) out.push('food');
    if (!(rep && rep.waterAutomatic) && h.water && h.water.capacity > 0 && !(h.water.value > 0)) out.push('water');
    if (h.straw && h.straw.capacity > 0 && !(h.straw.value > 0)) out.push('bedding');
    return out;
  }

  const TREND_EPS = 0.5; // health points per game day

  // Health below the warning threshold: an info line while it recovers (or
  // newcomers are fed, watered and bedded), an alert naming the likely cause
  // when it falls or stays flat, "trend unknown" without history.
  function healthStatus({ health, th, trend, arrival, empty }) {
    if (health == null || !(health < th.healthWarn)) return null;
    if (trend == null) return { kind: 'info', key: 'unknown' };
    const recovering = () => (arrival
      ? { kind: 'info', key: arrival.kind === 'born' ? 'recoveringBorn' : 'recoveringBought', count: arrival.count, day: arrival.gameDay }
      : { kind: 'info', key: 'recovering' });
    if (trend > TREND_EPS) return recovering();
    if (trend >= -TREND_EPS && arrival && !(empty || []).length) return recovering();
    return { kind: 'alert', level: health < th.healthCrit ? 'crit' : 'warn', key: trend < -TREND_EPS ? 'falling' : 'flat', cause: (empty || [])[0] || null };
  }

  const api = { daysLevel, roundDays, foodRowIndex, worstAutonomy, outputDisplay, robotSection, reportsById, palletOutputs, waterKind,
    recentArrivals, healthTrend, emptySupplies, healthStatus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmAnimals = api;
})(this);
