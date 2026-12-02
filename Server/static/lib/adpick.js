// AutoDrive panel dropdowns: optimistic selection with a pending state, list
// geometry, grouped filtering, keyboard stepping and the initial sheet tab
// (spec docs/specs/2026-12-02-ad-panel-ux-design.md). Pure, unit-tested with
// node (tests/js/adpick.test.js), loaded as-is by the dashboard.
(function (root) {
  // ── Pending machine ──
  // state = { confirmed, pending: null | { value, since }, queued: null | { value }, error }
  // Values are primitives (marker id, mode number, boolean for a fill type).
  function idle(confirmed) {
    return { confirmed, pending: null, queued: null, error: false };
  }

  function shown(s) {
    if (s.queued) return s.queued.value;
    if (s.pending) return s.pending.value;
    return s.confirmed;
  }

  function isPending(s) { return s.pending != null; }

  // The user picks a value. Returns { state, send } where send is the value to
  // send now, or undefined.
  function choose(s, value, now) {
    if (s.pending) return { state: { ...s, queued: { value }, error: false } };
    if (value === s.confirmed) return { state: { ...s, error: false } };
    return { state: { ...s, pending: { value, since: now }, error: false }, send: value };
  }

  // The server reports its current value.
  function observe(s, serverValue, now) {
    const error = s.error && serverValue === s.confirmed;
    const next = { ...s, confirmed: serverValue, error };
    if (!s.pending || serverValue !== s.pending.value) return { state: next };
    next.pending = null;
    const q = s.queued;
    next.queued = null;
    if (!q || q.value === serverValue) return { state: next };
    next.pending = { value: q.value, since: now };
    return { state: next, send: q.value };
  }

  // Called by a timer. Returns { state, failed }.
  function expire(s, now, timeoutMs) {
    if (!s.pending || now - s.pending.since < timeoutMs) return { state: s, failed: false };
    return { state: { ...s, pending: null, queued: null, error: true }, failed: true };
  }

  // ── List geometry ──
  // The open list holds a filter header and rows of equal height. It shows
  // min(minRows rows, available room), below the anchor unless there is not
  // enough room below and more room above.
  function listGeometry({ anchorTop, anchorBottom, viewportHeight, rowHeight, headerHeight, rowCount, minRows = 20, margin = 8 }) {
    const wanted = headerHeight + Math.min(rowCount, minRows) * rowHeight;
    const below = viewportHeight - anchorBottom - margin;
    const above = anchorTop - margin;
    const placement = below >= wanted || below >= above ? 'below' : 'above';
    return { placement, maxHeight: Math.max(0, Math.min(wanted, placement === 'below' ? below : above)) };
  }

  // ── Filtering ──
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // items: [{ id, name, group }]. Returns rows: { type: 'group', name, count }
  // headers (not selectable) followed by { type: 'item', id, name, group }.
  function filterRows(items, query) {
    const q = fold(query).trim();
    const groups = new Map();
    const ungrouped = [];
    for (const it of items) {
      if (it.group) {
        if (!groups.has(it.group)) groups.set(it.group, []);
        groups.get(it.group).push(it);
      } else {
        ungrouped.push(it);
      }
    }
    const rows = [];
    const item = it => ({ type: 'item', id: it.id, name: it.name, group: it.group || null });
    const names = [...groups.keys()].sort((a, b) => a.localeCompare(b));
    for (const g of names) {
      const all = groups.get(g);
      const keep = !q || fold(g).includes(q) ? all : all.filter(it => fold(it.name).includes(q));
      if (!keep.length) continue;
      rows.push({ type: 'group', name: g, count: keep.length });
      for (const it of keep) rows.push(item(it));
    }
    for (const it of ungrouped) if (!q || fold(it.name).includes(q)) rows.push(item(it));
    return rows;
  }

  // Next selectable row from index `from` in direction dir (+1/-1); stays put
  // at the ends, -1 when there is none.
  function step(rows, from, dir) {
    for (let i = from + dir; i >= 0 && i < rows.length; i += dir) {
      if (rows[i].type === 'item') return i;
    }
    return from >= 0 && rows[from]?.type === 'item' ? from : -1;
  }

  // ── Initial tab ──
  function initialTab(hasAD, lastChosen) {
    if (!hasAD) return 'vehicle';
    return lastChosen === 'vehicle' ? 'vehicle' : 'ad';
  }

  const api = { idle, shown, isPending, choose, observe, expire, listGeometry, filterRows, step, initialTab, fold };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AdPick = api;
})(typeof window !== 'undefined' ? window : globalThis);
