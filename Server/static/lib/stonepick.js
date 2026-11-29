// Can the stones of a field be picked in its current state? A stone picker
// takes stone levels 2-4 only on stubble tillage, cultivated, seedbed or
// ploughed ground (FS22 FSDensityMapUtil.updateStonePickerArea, called the
// same way by FS25's StonePicker.lua). Pure, unit-tested with node
// (tests/js/stonepick.test.js), loaded as-is by the dashboard.
(function (root) {
  // Fruit types whose ground is grass (ground type GRASS / GRASS_CUT).
  const GRASS_FRUITS = new Set(['GRASS', 'MEADOW']);

  const KEYS = {
    grass: 'fields.stoneNoPickGrass',
    crop: 'fields.stoneNoPickCrop',
    stubble: 'fields.stoneNoPickStubble',
    soil: 'fields.stoneNoPickSoil',
  };

  // null when the field has no stones (under opts.minPct %) or when the
  // picker can pick them; otherwise { reason, key, source }. The ground type
  // shares of fields.json (stonePickablePct, stoneGrassPct) decide when
  // present (source 'ground'); without them, the crop at the field centre
  // (source 'crop'), which cannot tell worked soil from untouched soil.
  function advice(f, opts) {
    const stones = f?.stonePct ?? 0;
    if (stones <= 0 || stones < (opts?.minPct ?? 0)) return null;
    const hasCrop = !!f.fruitType && (f.growthStage ?? 0) > 0;
    const ground = typeof f.stonePickablePct === 'number';
    const fromCrop = () => GRASS_FRUITS.has(f.fruitType) ? 'grass' : f.cut ? 'stubble' : 'crop';
    let reason;
    if (ground) {
      if (f.stonePickablePct >= stones / 2) return null;
      const blocked = stones - f.stonePickablePct;
      if ((f.stoneGrassPct ?? 0) >= blocked / 2) reason = 'grass';
      else reason = hasCrop ? fromCrop() : 'soil';
    } else {
      if (!hasCrop) return null;
      reason = fromCrop();
    }
    return { reason, key: KEYS[reason], source: ground ? 'ground' : 'crop' };
  }

  const api = { advice, KEYS, GRASS_FRUITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StonePick = api;
})(this);
