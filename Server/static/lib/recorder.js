// AD trajectory recorder block of the vehicle detail panel
// (spec docs/specs/2026-12-02-ad-trajectory-recorder-design.md, section 6).
// The state comes from the mod's recordings/status.json, served inside
// /api/recordings. Pure, unit-tested with node (tests/js/), loaded as-is by
// the dashboard.
(function (root) {
  // English labels: en.json carries them; other languages fall back to these
  // (a debug module of the integration branch, not translated).
  const EN = {
    title: 'Trajectory recorder',
    labelPlaceholder: 'Label (optional)',
    record: 'Record',
    auto: 'Auto',
    stop: 'Stop',
    armedWaiting: 'Armed, waiting for AutoDrive',
    samples: 'samples',
    saving: 'Saving…',
    last: 'Last recording',
  };
  const KEYS = Object.keys(EN);

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const js = s => String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '');

  function stateOf(status, vehicleId) {
    if (!status || status.supported !== true) return 'unsupported';
    const id = String(vehicleId);
    const v = (status.vehicles || []).find(x => String(x.id) === id);
    if (v && (v.state === 'recording' || v.state === 'armed')) return v.state;
    if ((status.writing || []).some(w => String(w.id) === id)) return 'writing';
    return 'idle';
  }

  function fmtDuration(ms) {
    const s = Math.floor((ms || 0) / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function startBody(id, netId, mode, label) {
    return { cmd: 'recorder.start', uniqueId: String(id), netId: netId || '', mode, value: label || '' };
  }
  function stopBody(id, netId) {
    return { cmd: 'recorder.stop', uniqueId: String(id), netId: netId || '' };
  }

  // opts: { status, vehicleId, netId, label, t } with t(key) for recorder.* labels.
  function blockHtml(opts) {
    const { status, t } = opts;
    const state = stateOf(status, opts.vehicleId);
    if (state === 'unsupported') return '';
    const id = js(opts.vehicleId), nid = js(opts.netId);
    const stopBtn = `<button class="vd-rec-btn vd-rec-btn-stop" onclick="_recStop('${id}', '${nid}')">${esc(t('stop'))}</button>`;
    let body;
    if (state === 'idle') {
      body = `<input class="vd-rec-label" type="text" maxlength="40" value="${esc(opts.label || '')}"
          placeholder="${esc(t('labelPlaceholder'))}" aria-label="${esc(t('labelPlaceholder'))}" onfocus="_adUserEditing = true" oninput="_recLabel = this.value">
        <div class="vd-rec-row">
          <button class="vd-rec-btn vd-rec-btn-rec" onclick="_recStart('${id}', '${nid}', 'manual')">${esc(t('record'))}</button>
          <button class="vd-rec-btn" onclick="_recStart('${id}', '${nid}', 'auto')">${esc(t('auto'))}</button>
        </div>`;
    } else if (state === 'armed') {
      body = `<div class="vd-rec-row"><span class="vd-rec-text">${esc(t('armedWaiting'))}</span>${stopBtn}</div>`;
    } else if (state === 'recording') {
      const v = status.vehicles.find(x => String(x.id) === String(opts.vehicleId));
      body = `<div class="vd-rec-row"><span class="vd-rec-dot"></span><span class="vd-rec-time">${fmtDuration(v.durationMs)}</span>
        <span class="vd-rec-text">${Number(v.samples) || 0} ${esc(t('samples'))}</span>${stopBtn}</div>`;
    } else {
      body = `<div class="vd-rec-row"><span class="vd-rec-text">${esc(t('saving'))}</span></div>`;
    }
    const last = status.lastWritten ? (() => {
      const n = encodeURIComponent(status.lastWritten);
      return `<div class="vd-rec-last">${esc(t('last'))}: ${esc(status.lastWritten)}
        (<a href="/api/recordings/${n}.csv" download>CSV</a> · <a href="/api/recordings/${n}.json" download>JSON</a>)</div>`;
    })() : '';
    const error = status.lastError ? `<div class="vd-rec-error">${esc(status.lastError)}</div>` : '';
    return `<div class="vd-rec"><div class="vd-ad-title">${esc(t('title'))}</div>${body}${error}${last}</div>`;
  }

  const api = { EN, KEYS, stateOf, fmtDuration, startBody, stopBody, blockHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Recorder = api;
})(this);
