# Family tooltips on every icon

Date: 2026-11-29. Requested by Géraud through the Lead.

## Problem

Our icons (vehicle badges, product tags, crop diamonds, place pins) carry their meaning in a shape and a colour that a new player has not learned yet. The webapp gives no hint on hover, and screen readers skip them (`aria-hidden`).

## Decisions

1. **Every icon says its family and its function on hover**, as `Family · Domain · Function`: "Tool · Crop care · Sprayers", "Trailer · Harvest · Tippers", "Crop · Wheat", "Product · Processed · Cheese", "Place · Livestock · Chickens".
2. **One place does it: the components.** `VehicleIcons.vehicleBadge`, `ProductIcons.productBadge` and `PoiIcons.pinSvg` take an optional `title`; given one, the SVG gets a `<title>` and `role="img" aria-label` instead of `aria-hidden`. The dashboard's icon helpers (`vehicleBadgeHtml`, `fillTypeIcon`, `cropIconHtml`, `placeIconHtml`, `poiPin`) build the text and pass it; no view builds a tooltip, and no view calls the library components directly.
3. **The text comes from the taxonomy names**: vehicle family and work domain (`map.vehicles.family*`, `map.vehicles.domain.*`) and the shop category label; product family (`icons.productFamily.*`) and the fill type title; the crop's title; the place kind (`icons.placeKind.*`) and the place type (`map.poi.*`). The words Product, Crop and Place are `icons.product`, `icons.crop`, `icons.place`. 14 languages.
4. **On the map**, a marker that already has a tooltip (a vehicle's name, a field) gets the family line added to it on a second line, not a second tooltip.

## Acceptance criteria

- Each component, given a title, renders `<title>` and `aria-label` with it and no `aria-hidden`; without one, it is unchanged.
- The helpers build the texts above; a test checks one per kind.
- No view calls `VehicleIcons.vehicleBadge`, `ProductIcons.productBadge` or `PoiIcons.pinSvg` outside the helpers.
- The map vehicle tooltip reads its name, then its family line.
- The new keys exist in the 14 languages.

## Out of scope

The legend card's symbols (their name is written beside them), the fleet filter pills (labelled), the S / M / L markers' sizes.
