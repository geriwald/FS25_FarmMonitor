# Place sheets: what you can sell, buy, and buy the place itself

Géraud's request through the Lead, 2026-11-29.

## Problem

The map sheet of a place (a hotspot, or a building that is the same place)
says little: a selling station shows its name only, and the prices the
dashboard knows come from `goods.json`, which lists only the goods the farm
holds. Nothing says what a buying station sells, nor whether the place can be
bought and for how much.

## Decisions

1. **Export, Lua**: `places.json`, written with the main export cycle, one
   entry per placeable that has a selling station, a buying station or a
   purchase price, keyed by its `uniqueId`:
   `{uniqueId, name, sells: [{fillType, price, maxPrice, trend}],
   buys: [{fillType, price}], sale: {price, status}}`.
   - `sells`: every fill type the selling station accepts
     (`acceptedFillTypes`), with `getEffectiveFillTypePrice`, the yearly
     maximum (same formula as `goods.json`) and the trend (same bits).
     Stations hidden from the prices menu are skipped, as in Goods.
   - `buys`: a buying station's `providedFillTypes` and their price.
   - `recipes`: for a production point, whoever owns it, each recipe:
     `{name, cyclesPerMonth, inputs: [{fillType, amount}], outputs: [...]}`.
   - `sale`: `own`, `other`, or `forSale` for a production point owned by
     nobody, with `placeable:getPrice()` (not confirmed at runtime: checked
     in game with the next zip).
2. **Hotspot → place**: `hotspots.json` gains the placeable's `uniqueId`, so a
   hotspot sheet finds its place without matching names.
3. **Resolution, JS** (`lib/places.js`, pure, tested under node):
   `Places.find(places, {uniqueId, name})` (by uniqueId, else by name), and
   `Places.sheet(place)`: `sells` sorted by price share of the yearly
   maximum, as in Goods; `buys` sorted by name; `sale`.
4. **Sheets**: the hotspot and building sheets add three sections under
   their card, each shown only when it has content, named from the player's
   side, in the first person: « Vend » (en « Sell », de « Verkaufen »: what
   the player can sell there: icon, name wrapping onto
   two lines with the full name as tooltip, price €/l, trend, and the price
   level in words from the share of the yearly maximum, ≥ 100 % « Meilleur
   prix de l’année », ≥ 95 % « Très bon prix », ≥ 90 % « Bon prix », else
   « Prix bas », the exact share in its tooltip), « Achète » (en « Buy »,
   de « Kaufen »: what the player can buy there: icon, price), « Production » (each recipe, inputs to outputs
   with icon, name and amount per cycle, and its cycles per month; not under the
   player's own production card, which shows its chains), « Propriété » (status: à vous, autre ferme, à vendre; and price). Icons through
   `fillTypeIcon`, sizes from `ICON_PX`.
5. **Server**: `places.json` served in `/api/data` like the other files.

## Acceptance criteria

- Lua test with stub stations: a selling station lists every accepted fill
  type with price, maximum and trend; a hidden one is skipped; a buying
  station lists what it provides; a production point owned by nobody is
  `forSale` with its price, the player's is `own`.
- JS tests: find by uniqueId then by name; sort by share of the maximum;
  empty sections are absent.
- Go test: `/api/data` carries `places`.
- Captures of a selling station sheet and a production sheet.

## Out of scope

- Buying a farmland from its sheet (the field sheets keep their own data).
- Acting from the sheet (buying or selling).
