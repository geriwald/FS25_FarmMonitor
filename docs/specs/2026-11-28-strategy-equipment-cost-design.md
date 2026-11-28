# Strategy: cost of the equipment to buy — design

Date: 2026-11-28. Status: decided by the Lead (design delegated by Géraud) on 2026-11-28. Extends `2026-11-28-strategy-module-design.md` (decision 10, required equipment).

## Problem

The strategy ranks crops by margin per hectare and can hide the crops the farm cannot sow or harvest. It does not say what it would cost to grow one of them anyway. Géraud wants that cost in the ranking: for each crop, the cheapest equipment the farm lacks, and how fast it pays back on the field.

## What the game gives

- The shop catalogue is `g_storeManager` (FS25 Lua). Each store item has a price, a shop category and specs. Which fields hold the crops a seeder sows or a header harvests, the working width, the speed, the item's origin (base game, DLC or mod) and the vehicle a tool needs (a header needs a combine) is not readable from outside the game: the game's scripts are packed. A one-shot diagnostic (`storeCatalogDebug.json`, next zip) dumps a sample of items of the sowing and harvesting categories with their fields, and the export is written from it.
- The farm's own tools already come with what they sow and harvest (`vehicleMeta.json` `sowFruits`, `harvestFruits`), and the crops' sowing and harvesting categories come from the game's `maps_fruitTypes.xml` (decision 10).

## Decisions

1. **Source: `storeCatalog.json`**, written once per session by the mod from `g_storeManager`. It lists every item of the base game and of the DLCs, not of mods (filtered on the item's origin, the exact field confirmed by the diagnostic), with its name, price, shop category, the crops it sows, the crops it harvests, its working width and speed, and the vehicle category it needs to work (a header needs a combine, a forage header a forage harvester).
2. **Need per crop.** A crop needs a sowing role and a harvesting role, plus a carrier for a tool that needs one. A role the fleet covers (decision 10, harvesting unknown counting as covered) costs nothing. For a role the fleet does not cover, the cheapest catalogue item that covers it is taken; a tool that needs a carrier the farm lacks adds the cheapest compatible carrier. The costs add up per crop, each item counted once.
3. **Tractors are assumed.** A trailed or mounted tool needs a tractor; the farm's tractors are assumed strong enough in v1, so tractors are never added.
4. **Presentation, the gross margin kept visible:**
   - "Equipment to buy: X €" with the list of items;
   - "Paid back in N harvests on this field": N = ⌈X / (gross margin per hectare × the field's area)⌉;
   - a net margin per hectare amortised over a horizon of H harvests (default 5, a setting): gross margin per hectare − X / (H × area). The ranking uses it; the "With my equipment" filter stays.
5. **Not counted in v1:** leasing (a lead for later), used equipment, fuel, wear, labour and the time to work the field.

## Acceptance criteria

- Lua: the diagnostic dumps the store item fields; then the export writes `storeCatalog.json`, tested with stubbed store items (base, DLC and mod items, the mod one left out).
- Go: the cheapest-equipment function and the payback and amortised margin, tested on a synthetic catalogue worked out by hand (a crop needing a header and a combine the farm lacks, a crop needing only a planter, a crop the farm can already grow).
- Oracle from the game: the price of one real header or seeder read in the shop, confirmed by Géraud. Verified in game on 2026-11-29: the MF 8570 header costs 30,000 € and the MF 8570 combine 104,500 €, as `TestCatalogFromTheModExport` expects.
- View: the Fields card's "Best crops" shows the equipment to buy, the payback and the amortised margin, ranked by the latter; the horizon is a setting in 14 languages.

## Out of scope

Leasing, used equipment, mods' items, tractor power, machine operating costs.
