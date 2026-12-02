// Run from the repository root: node --test tests/js/adpick.test.js
// AutoDrive panel dropdowns and optimistic selection
// (spec: docs/specs/2026-12-02-ad-panel-ux-design.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../Server/static/lib/adpick.js');

// ── Pending machine ────────────────────────────────────────────────

test('a choice is shown at once, sent once, and pending', () => {
  let s = P.idle(10);
  assert.equal(P.shown(s), 10);
  assert.equal(P.isPending(s), false);
  const r = P.choose(s, 22, 1000);
  s = r.state;
  assert.equal(r.send, 22);
  assert.equal(P.shown(s), 22);
  assert.equal(P.isPending(s), true);
});

test('choosing the confirmed value while idle sends nothing', () => {
  const r = P.choose(P.idle(10), 10, 0);
  assert.equal(r.send, undefined);
  assert.equal(P.isPending(r.state), false);
});

test('the server reporting the pending value confirms it', () => {
  let s = P.choose(P.idle(10), 22, 0).state;
  let r = P.observe(s, 10, 500);           // not yet
  assert.equal(P.isPending(r.state), true);
  assert.equal(P.shown(r.state), 22);
  r = P.observe(r.state, 22, 2000);
  assert.equal(P.isPending(r.state), false);
  assert.equal(P.shown(r.state), 22);
  assert.equal(r.send, undefined);
});

test('no confirmation within the timeout reverts and flags an error', () => {
  let s = P.choose(P.idle(10), 22, 1000).state;
  let r = P.expire(s, 6999, 6000);
  assert.equal(r.failed, false, 'not yet');
  r = P.expire(r.state, 7000, 6000);
  assert.equal(r.failed, true);
  assert.equal(P.isPending(r.state), false);
  assert.equal(P.shown(r.state), 10);
  assert.equal(r.state.error, true);
});

test('the error clears on the next choice or when the server value changes', () => {
  let s = P.expire(P.choose(P.idle(10), 22, 0).state, 6000, 6000).state;
  assert.equal(P.choose(s, 30, 7000).state.error, false);
  assert.equal(P.observe(s, 10, 7000).state.error, true, 'same server value keeps it');
  const late = P.observe(s, 22, 8000).state;
  assert.equal(late.error, false, 'a late confirmation clears it');
  assert.equal(P.shown(late), 22);
});

test('choices during a pending one queue only the latest, sent after confirmation', () => {
  let s = P.choose(P.idle(10), 22, 0).state;
  let r = P.choose(s, 30, 100);
  assert.equal(r.send, undefined, 'queued, not sent');
  assert.equal(P.shown(r.state), 30, 'the latest choice is shown');
  r = P.choose(r.state, 40, 200);
  assert.equal(r.send, undefined);
  assert.equal(P.shown(r.state), 40);
  r = P.observe(r.state, 22, 2000);
  assert.equal(r.send, 40, 'only the latest is sent');
  assert.equal(P.isPending(r.state), true);
  assert.equal(r.state.pending.since, 2000, 'the timeout restarts');
  r = P.observe(r.state, 40, 4000);
  assert.equal(P.isPending(r.state), false);
});

test('a queued choice equal to the newly confirmed value is not sent', () => {
  let s = P.choose(P.idle(10), 22, 0).state;
  s = P.choose(s, 22, 100).state;
  const r = P.observe(s, 22, 2000);
  assert.equal(r.send, undefined);
  assert.equal(P.isPending(r.state), false);
});

test('a timeout drops the queue', () => {
  let s = P.choose(P.idle(10), 22, 0).state;
  s = P.choose(s, 30, 100).state;
  const r = P.expire(s, 6000, 6000);
  assert.equal(r.failed, true);
  assert.equal(P.shown(r.state), 10);
  assert.equal(r.state.queued, null);
});

test('a server change while idle updates the confirmed value', () => {
  const r = P.observe(P.idle(10), 12, 0);
  assert.equal(P.shown(r.state), 12);
});

test('boolean values work for fill type toggles', () => {
  let r = P.choose(P.idle(false), true, 0);
  assert.equal(r.send, true);
  r = P.choose(r.state, false, 10);           // queued un-toggle
  assert.equal(P.shown(r.state), false);
  r = P.observe(r.state, true, 2000);
  assert.equal(r.send, false);
});

// ── List geometry ─────────────────────────────────────────────────

const geo = o => P.listGeometry({ rowHeight: 26, headerHeight: 40, margin: 8, minRows: 20, ...o });

test('the list shows 20 rows below when there is room', () => {
  const g = geo({ anchorTop: 100, anchorBottom: 130, viewportHeight: 1000, rowCount: 80 });
  assert.equal(g.placement, 'below');
  assert.equal(g.maxHeight, 40 + 20 * 26);
});

test('the list is never taller than its rows', () => {
  const g = geo({ anchorTop: 100, anchorBottom: 130, viewportHeight: 1000, rowCount: 5 });
  assert.equal(g.maxHeight, 40 + 5 * 26);
});

test('the list flips above when there is more room above', () => {
  const g = geo({ anchorTop: 800, anchorBottom: 830, viewportHeight: 1000, rowCount: 80 });
  assert.equal(g.placement, 'above');
  assert.equal(g.maxHeight, 40 + 20 * 26);
});

test('the list shrinks to the larger side when neither fits', () => {
  const below = geo({ anchorTop: 300, anchorBottom: 330, viewportHeight: 700, rowCount: 80 });
  assert.equal(below.placement, 'below');
  assert.equal(below.maxHeight, 700 - 330 - 8);
  const above = geo({ anchorTop: 400, anchorBottom: 430, viewportHeight: 700, rowCount: 80 });
  assert.equal(above.placement, 'above');
  assert.equal(above.maxHeight, 400 - 8);
});

// ── Filtering ─────────────────────────────────────────────────────

const markers = [
  { id: 1, name: 'Hof', group: null },
  { id: 2, name: 'Wald 107', group: 'Wälder' },
  { id: 3, name: 'Wald 3', group: 'Wälder' },
  { id: 4, name: 'Silo Hof', group: 'Höfe' },
  { id: 5, name: 'Biogas', group: 'Anlagen' },
];
const shape = rows => rows.map(r => r.type === 'group' ? `[${r.name}:${r.count}]` : r.id);

test('without a query: groups sorted, their markers, then ungrouped', () => {
  assert.deepEqual(shape(P.filterRows(markers, '')), ['[Anlagen:1]', 5, '[Höfe:1]', 4, '[Wälder:2]', 2, 3, 1]);
});

test('a group name keeps the whole group, case and accents ignored', () => {
  assert.deepEqual(shape(P.filterRows(markers, 'walder')), ['[Wälder:2]', 2, 3]);
});

test('a marker name match stays under its group header', () => {
  assert.deepEqual(shape(P.filterRows(markers, 'hof')), ['[Höfe:1]', 4, 1]);
  assert.deepEqual(shape(P.filterRows(markers, '107')), ['[Wälder:1]', 2]);
});

test('no match gives no rows', () => {
  assert.deepEqual(P.filterRows(markers, 'zzz'), []);
});

// ── Keyboard stepping ─────────────────────────────────────────────

test('arrow keys skip group headers and stop at the ends', () => {
  const rows = P.filterRows(markers, '');   // 0 header, 1 item, 2 header, 3 item, 4 header, 5, 6, 7
  assert.equal(P.step(rows, -1, 1), 1);
  assert.equal(P.step(rows, 1, 1), 3);
  assert.equal(P.step(rows, 3, -1), 1);
  assert.equal(P.step(rows, 1, -1), 1, 'stays on the first item');
  assert.equal(P.step(rows, 7, 1), 7, 'stays on the last item');
  assert.equal(P.step([], -1, 1), -1);
});

// ── Initial tab ───────────────────────────────────────────────────

test('the initial tab is Vehicle unless AutoDrive was the last tab chosen', () => {
  assert.equal(P.initialTab(true, null), 'vehicle', 'first visit');
  assert.equal(P.initialTab(true, 'vehicle'), 'vehicle');
  assert.equal(P.initialTab(true, 'ad'), 'ad');
  assert.equal(P.initialTab(true, 'junk'), 'vehicle');
  assert.equal(P.initialTab(false, 'ad'), 'vehicle', 'no AutoDrive, no AutoDrive tab');
  assert.equal(P.initialTab(false, null), 'vehicle');
});
