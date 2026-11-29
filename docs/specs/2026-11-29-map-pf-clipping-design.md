# Map: what each Precision Farming layer is clipped to — design

Date: 2026-11-29. Status: decided by the Lead with Géraud on 2026-11-29. Replaces the rule of `2026-11-28-map-pf-layers-design.md` (feat/map-pf-layers): "clipped to the fields when the Fields layer is on, otherwise to the player's farmlands".

## Decisions

1. **Soil type**: always on every farmland of the player, whole, whatever the state of the Fields and original field boundaries layers. It is a fixed property of the land, which Precision Farming shows before buying, and it is what one looks at to decide where to grow a field.
2. **pH, lime need, nitrogen, nitrogen need**: always clipped to the player's fields (their worked ground, the one list of "my fields"), whatever the state of the Fields layer. They are measured on the fields and only mean something there.
3. Other farms' farmlands keep no Precision Farming value, as before (the server masks them).

## Implementation

`PFMap.clipFor(name)` gives `farmlands` for `pf_soil` and `fields` for the others; `_applyPFClip` sets each layer's clip path from it and no longer reads the Fields layer's state. `MapLayers.pfClipTarget` goes.

## Acceptance criteria

- A test of the four measured layers and the soil type, and that the clip does not depend on the Fields layer.
- A capture of the soil type and of pH with the Fields layer off.
