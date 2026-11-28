# Map: Precision Farming nitrogen need layer — design

Date: 2026-11-29. Status: decided by the Lead on 2026-11-29, at Géraud's request. Amends `2026-11-28-map-pf-layers-design.md` (feat/map-pf-layers), whose rules this layer follows.

## Problem

The Nitrogen layer shows how much nitrogen the soil holds. What the player needs to know before spreading is how much is missing, and that depends on the crop: oat on clay wants more than oat on sandy loam, and canola wants more than oat. The Lime need layer answers the same question for lime; nitrogen has no equivalent.

## What the game gives

- `PrecisionFarming.xml` `fruitRequirements`: per crop and soil type (1 to 4), `targetLevel` (kg N/ha the crop wants), `reduction` (kg N/ha a harvest takes away) and `yieldPotential`. The Strategy already reads it (`parsePFStrategy`).
- The nitrogen map gives a state per pixel; state s holds `max(0, s − 1) × 5` kg N/ha (`nitrogenValues amountPerState="5"`, `pfNitrogenKg`).
- The crop in place is the majority crop of the field as the mod samples it (fields.json, the one list of the player's fields: `ownFields`).

## Decisions

1. **Need per pixel:** `need = max(0, target(crop, soil type) − nitrogen(pixel))`, in kg N/ha. `reduction` is what the next harvest will take away, not what is missing now, so it does not enter the need.
2. **Crop:** the crop in place on the field (fields.json, majority sampling). A field with no crop, cut (harvested) or withered, or whose crop has no PF requirement (grass, for instance), has no need: its cells read "no crop" and are hatched with a hatch of their own.
3. **Planned crop:** per field, see the amendment below (the layer's single selector is withdrawn).
4. **Same rules as the other PF layers:** the player's farmlands only, unsampled soil hidden (hatched), live or as saved, stacked bands of one colour (no PF palette exists for a need, so the colour-blind setting does not change it: one colour in three strengths reads without hue). The legend gives the bands in kg N/ha.
5. **Field card and tooltip:** the field's mean need in kg N/ha and its total in kg N, over the sampled field ground, for the crop in place or the planned one.
6. **Computed on request:** the crop changes without the maps changing, so the layer and the field totals are computed when asked (`/api/map/layer/pf_n_need`, `/api/pf/fields`), from the maps kept in the snapshot.

## Amendment, 2026-11-29: a planned crop per field

Géraud did not want one planned crop for the whole map in the layer panel. Decided by the Lead:

1. **Each field has its own planned crop**, stored by the server in `settings.json` under `plannedCrops[savegameId][farmlandId]` (crop name, empty when cleared), written through the settings autosave. It is shared by every browser and survives restarts.
2. **Where it is set:** on the field card (Fields view, the map's field sheet), a list to choose or clear it; and in the Strategy's "Best crops" of that card, a "Plan" button on each crop sets it in one click.
3. **The crop every crop-dependent computation uses:** the crop SOWN on the field when it carries one (not cut, not withered); otherwise the field's planned crop; otherwise no crop (hatched).
4. **On the map:** an empty field with a planned crop shows its crop diamond in outline, faded, under the field label, so it does not read as a sown crop.

## Acceptance criteria

- Go: a synthetic pixel worked out by hand (oat on soil type 3, target 140 kg; nitrogen state 21 = 100 kg; need 40 kg), no-crop and unsampled cells, the planned crop on an empty field only, a crop without requirement.
- Go, local fixture: field 53 with its real crop gives a need consistent with its real nitrogen map (test skipped without the local fixtures).
- Go: the planned crop of `settings.json` applies to an empty, cut or withered field only, never over a sown crop.
- Dashboard: the layer in the PF group, its legend, the need on the field card and in the tooltip; the planned crop on the field card (list and Strategy "Plan" button), saved to `settings.json`; the outlined diamond of a planned crop; every new key in the 14 languages.

## Out of scope

Litres of fertiliser (a lead for later: kg N ÷ (N share × mass per litre)), organic fertilisers' slow release, the need of the next crop after harvest.
