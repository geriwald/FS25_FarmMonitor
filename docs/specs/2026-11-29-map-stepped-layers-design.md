# Map: stepped layers as exclusive solid regions — design

Date: 2026-11-29. Status: decided by the Lead on 2026-11-29, on two defects Géraud found. Applies to every stepped layer: the soil layers (weeds, stones, ploughing, fertiliser, lime, mulching, rolling), the Precision Farming layers (pH, lime need, nitrogen, nitrogen need, soil type) and the crop state.

## Problem

The steps were drawn as nested see-through bands: each threshold filled everything beyond it, and the stacked transparencies made the gradation.

- A legend swatch, alone, did not look like the stack seen on the map.
- At 100 % the bands became opaque and only the last one showed: the differences vanished.
- Some palettes had consecutive steps that could not be told apart: the game's nitrogen reds under 80 and under 40 kg N/ha, the three weed reds.

## Decisions

1. **Each step is an exclusive region**: step i minus step i + 1, drawn as both sets of Marching Squares loops in one path with `fill-rule: evenodd` (the steps are nested, so the next step's loops cut a hole). No two steps overlap.
2. **Each step has a solid colour**, the same as its legend swatch. The game's palette is kept where it gives one (PF pH and nitrogen, normal and colour-blind); a single-colour layer (the soil layers, PF lime) runs from light to full in that colour.
3. **Consecutive steps are distinct**: CIE76 ΔE ≥ 25 and a different lightness, in the normal and the colour-blind palette. Where the game's palette is closer than that, its order and hue stay and the too-close step moves away in lightness (`BandFill.distinct`).
4. **The layer's slider sets the opacity of the layer's group**, one opacity for all its steps, so they stay distinct at every opacity including 100 %. The per-path intensity (`--k`) goes. These layers still start at 50 %.
5. **A legend swatch is the step's exact colour**, without transparency.

## Amendment, 2026-11-29: weeds classed by state

Géraud sprayed field 53 and the weed layer turned from "penalizing" to "heavy" where he sprayed. The weed states are not ordered by severity (`data/maps/maps_weed.xml`): 1–2 young, 3–5 growing (yield factors 0.5, 0.75, 1.0), 6 hoed by the weeder (factor 0.5, still green in the game), 7–9 killed by the herbicide and not gone yet (brown in the game). The scan kept the highest number of a cell, and the steps were thresholds on that number.

- The mod looks for a cell's states by severity (`WEED_SCAN_ORDER`: 5; 4, 3, 6; 2, 1; then 9, 8, 7), so live weeds win over killed ones in the same cell.
- The dashboard classes weeds by state (`lib/soilstates.js`): young (1–2), penalizing (3, 4, 6), heavy (5), and "killed (herbicide)" (7–9) apart, in the game's brown, with its own legend line.
- The other soil layers are monotonic and keep their thresholds: stones 2–4 (1 is the base, picked stones 5–6 are never exported), fertiliser 0–2, lime 0–3, ploughing, mulching and rolling 0/1.

## Acceptance criteria

- No overlap: every sample point lies in at most one step, and in one exactly where the mildest step covers it.
- Group opacity: the slider sets the group's `opacity`; no path of these layers carries its own fill opacity.
- Distinct steps: a test on every palette (pH, nitrogen, lime, nitrogen need, the soil layers, the crop state), normal and colour-blind.
- Captures before and after at 50 % and 100 %.

## Out of scope

The crop state's per-pixel raster (feat/map-crop-pixels): Fond de carte moves its pixels to alpha 255 when integrating it.
