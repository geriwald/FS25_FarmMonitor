// The one autosave of every settings tab
// (spec: docs/specs/2026-11-28-settings-autosave-design.md). Each field
// declares how it saves:
//   immediate  checkboxes, selects, sliders: on change;
//   debounced  text and numbers: delayMs after the last keystroke, at once on
//              blur or Enter;
//   secret     the API key: on blur or Enter only, then cleared.
// A value is parsed and validated (type, required, min, max, then the rule
// of its group, e.g. warning below critical) and never saved when invalid.
// Saves go one after the other through `save(target, patch)`; the caller
// sees 'saved', 'invalid' (with a reason code) or 'error' (the server's
// message) through `onStatus(id, state, message)`.
// Pure, timers injectable, unit-tested with node (tests/js/); loaded as-is.
(function (root) {
  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] = o[keys[i]] || {};
    o[keys[keys.length - 1]] = value;
    return obj;
  }

  // Deep merge of plain objects; arrays and values replace.
  function merge(base, patch) {
    const out = { ...(base || {}) };
    for (const [k, v] of Object.entries(patch || {})) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])
        ? merge(out[k], v) : v;
    }
    return out;
  }

  // Raw input value -> {value} or {error: reason code}.
  function parse(spec, raw) {
    if (spec.type === 'bool') return { value: !!raw };
    const s = raw == null ? '' : String(raw).trim();
    if (spec.type === 'text') {
      if (spec.required && s === '') return { error: 'required' };
      return { value: s };
    }
    if (s === '') return spec.required === false ? { value: null } : { error: 'required' };
    const n = Number(s);
    if (!Number.isFinite(n)) return { error: 'number' };
    if (spec.min != null && n < spec.min) return { error: 'min' };
    if (spec.max != null && n > spec.max) return { error: 'max' };
    if (spec.type === 'int' && !Number.isInteger(n)) return { error: 'integer' };
    return { value: n };
  }

  function create({ save, onStatus = () => {}, delayMs = 600, timers = root }) {
    const fields = new Map(), lastSaved = new Map();
    let queue = Promise.resolve();

    function commit(id) {
      const spec = fields.get(id);
      if (!spec) return;
      clearTimer(spec);
      const members = spec.group ? [...fields.entries()].filter(([, f]) => f.group === spec.group) : [[id, spec]];
      const values = {};
      for (const [fid, f] of members) {
        const p = parse(f, f.read());
        if (p.error) { onStatus(fid, 'invalid', p.error); return; }
        values[fid] = p.value;
      }
      if (spec.group && spec.group.check) {
        const reason = spec.group.check(values);
        if (reason) { for (const [fid] of members) onStatus(fid, 'invalid', reason); return; }
      }
      if (spec.mode === 'secret' && !values[id]) return;
      const patch = {};
      // toPatch: a field whose value maps to another shape (e.g. "clear the
      // key" saves an empty key).
      for (const [fid, f] of members) {
        if (f.toPatch) Object.assign(patch, merge(patch, f.toPatch(values[fid])));
        else setPath(patch, f.key, values[fid]);
      }
      const target = spec.target || 'settings';
      const dedupKey = spec.group ? 'group:' + spec.group.name : id;
      const sig = target + JSON.stringify(patch);
      if (spec.mode !== 'secret' && lastSaved.get(dedupKey) === sig) return;
      lastSaved.set(dedupKey, sig);
      queue = queue.then(async () => {
        try {
          await save(target, patch);
          for (const [fid] of members) onStatus(fid, 'saved');
          if (spec.clear) spec.clear();
          if (spec.after) spec.after(values[id]);
        } catch (e) {
          lastSaved.delete(dedupKey);
          onStatus(id, 'error', (e && e.message) || String(e));
        }
      });
    }

    function clearTimer(spec) {
      if (spec.timer != null) { timers.clearTimeout(spec.timer); spec.timer = null; }
    }

    return {
      field(id, spec) { fields.set(id, { mode: 'debounced', ...spec, timer: null }); },
      input(id) {
        const spec = fields.get(id);
        if (!spec || spec.mode !== 'debounced') return;
        clearTimer(spec);
        spec.timer = timers.setTimeout(() => { spec.timer = null; commit(id); }, delayMs);
      },
      change(id) {
        const spec = fields.get(id);
        if (spec && spec.mode !== 'secret') commit(id);
      },
      blur(id) {
        const spec = fields.get(id);
        if (spec && spec.mode !== 'immediate') commit(id);
      },
      enter(id) { commit(id); },
      // Resolves once every queued save has finished.
      async idle() {
        let q;
        do { q = queue; await q; await new Promise(r => setTimeout(r, 0)); } while (q !== queue);
      },
    };
  }

  const api = { create, merge, parse, setPath };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Autosave = api;
})(this);
