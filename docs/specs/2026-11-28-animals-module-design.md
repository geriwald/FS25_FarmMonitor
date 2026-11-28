# Animals module — design

Date: 2026-11-28. Status: draft, awaiting validation. Parent: module 2 of `fs25-farm-advisor/docs/specs/2026-11-28-farm-advisor-design.md`.

## Problem

The Animals view already shows, per husbandry, a bar for each food group, water, straw, every output, occupancy, health, and threshold alerts (`renderHusbandryCard` in `Server/static/dashboard.html`). It shows levels, not time. The player cannot see how many days the chickens can eat, when the straw runs out, or what a barn earns per in-game month. This module turns the levels into autonomy, reproduction state and revenue, and it does not redraw what the card already shows.

## What the data says (read on 2026-11-28, Alps savegame of 2026-11-26)

- `husbandries.json` gives stock and capacity per food group, straw, water and outputs, plus `numAnimals`, `maxAnimals` and `health`. It gives no consumption rate, no age, and no reproduction state.
- `animalFood.json` gives the food groups per animal type, with `consumptionType` (SERIAL or PARALLEL), `eatWeight` and `productionWeight`.
- `goods.json` gives the selling stations and prices per fill type. Egg pallets are attributed to their coop through `storageLocations[].uniqueId = "pallets_<husbandry uniqueId>"`.
- The history (`fs25-farm-history/history/<savegameId>/husbandries.jsonl`) gives measured rates. Per hourly tick, 20 cows used about 79 L of straw and produced 125 L of milk, and 101 chickens ate 21 L of grain. The chicken count went from 101 to 201 at the month change, which looks like reproduction.
- Three traps exist in this data. First, the cow trough level rises by 146 L per hour because the GEA feeding robot refills it from a store that is not exported, so trough deltas do not measure food consumption there. Second, consumption is booked once per game hour, but the hour from day 7 at 23:01 to day 8 at 00:00 booked five ticks at once (395 L of straw, 625 L of milk), at the month change, for a cause not yet known. A rate taken from the endpoints of a one-day window counts those extra ticks: it gave 2,217 L of straw and 3,500 L of milk per day, 14 % more than the game's own rates (79.17 and 125 L/h, exported later). The measure is therefore the median amount per hourly tick over the window, times 24. Third, neither building on this map exports water, so water autonomy is not always computable. The history also holds out-of-order rows after a reload, so rows must be sorted by game time and deduplicated.
- The in-game calendar (`daysPerPeriod`, `monotonicDay`) is exported in `farm.json` only by the local branch `geraud`, which is not upstream.

## Decisions

1. **Nominal rates come from the game, not from history.** The game already sums the per-age curves of every cluster into one hourly rate per building (see "FS25 API findings" below). The Lua mod adds these rates to each husbandry in `husbandries.json` as a `rates` object, together with `environment.timeAdjustment` and the two production factors. The server therefore never re-implements the age curves. This keeps the module correct without the history service, which upstream users do not run.
2. **Measured rates are a cross-check and a fallback.** When the history exists, the module measures each rate over the last complete game days and reports both figures. A gap above 15 % is flagged. When the export lacks a rate, the measured rate is used and marked `"source": "measured"`.
3. **The herd composition comes from a new export.** `husbandries.json` gains a `clusters` array per husbandry with `numAnimals`, `subTypeIndex`, `age` (months) and `health`, which the reference confirms. The reproduction percent is added once its field name is confirmed in game, as explained below.
4. **The computation is Go.** It lives in `Server/animals.go` as pure functions that take the parsed exports and return a report, as the parent spec decides. The Python history recorder is not changed.

## Calculations

All figures are per husbandry. A day means one in-game day, and a month means one period, which lasts `daysPerPeriod` days.

- **Intake per day** is `litersPerHour × timeAdjustment × 24` for food, water and straw. This mirrors the game, which removes `litersPerHour × timeAdjustment` on every hour change.
- **Output per day** is `litersPerHour × timeAdjustment × 24`, multiplied by `productionFactor × globalProductionFactor` for milk and pallets (eggs, wool), by the food factor for liquid manure, and by the share of straw actually available for manure. These are the factors the game applies in `updateOutput`.
- **Food autonomy, SERIAL types (cow, sheep, chicken).** The animals eat the groups in order. The days of food left equal the total food stock divided by the daily food intake. The report also names the group that will be eaten next.
- **Food autonomy, PARALLEL types (pig, horse).** Each group is eaten at `intake × eatWeight`, so each group has its own days left, equal to its stock divided by its share. The building's food autonomy is the smallest of them, and the report names that limiting group.
- **Water and straw autonomy** equal the stock divided by the daily intake. Water is reported as `"automatic"` when the building has `automaticWaterSupply`, which is why neither building on the Alps map exports a water level. Straw is `null` when the export has no `straw` object.
- **Occupancy** is `numAnimals / maxAnimals` with the free places. With reproduction, the report gives the number of months until the building is full at the current birth rate.
- **Reproduction** lists, per cluster able to breed, the current percent, the months to the next birth, and the expected number of newborns.
- **Revenue per month** is, for each output, the monthly volume multiplied by the best current price from `goods.json`, summed per building. Milk, eggs and wool are counted. Manure and slurry are reported as volumes only, because their value is fertiliser and not sales. Animal sales are out of scope.

## FS25 API findings (read on 2026-11-28)

Source: `Dukefarming/FS25-lua-scripting`, commit `a8c512f`, files under `animals/husbandry/placeables/`.

- **Per-age curves exist and are per animal per day.** Each subtype carries `subType.input.food`, `subType.input.water`, `subType.input.straw`, `subType.output.milk`, `subType.output.manure`, `subType.output.liquidManure` and `subType.output.pallets`. Each one is a curve read with `:get(age)`, where the age in months comes from `cluster:getAge()`. The code names the result `litersPerAnimal` and multiplies it by `cluster:getNumAnimals()` into `litersPerDay`. It reaches the subtype through `g_currentMission.animalSystem:getSubTypeByIndex(cluster.subTypeIndex)`. Source: `onHusbandryAnimalsUpdate` in `PlaceableHusbandryFood.lua`, `PlaceableHusbandryWater.lua`, `PlaceableHusbandryStraw.lua`, `PlaceableHusbandryLiquidManure.lua` and `PlaceableHusbandryPallets.lua`.
- **The game keeps one hourly rate per building.** The sum over clusters divided by 24 is stored as `spec_husbandryFood.litersPerHour` (also `getFoodLitersPerHour()`), `spec_husbandryWater.litersPerHour`, `spec_husbandryStraw.inputLitersPerHour` and `.outputLitersPerHour` (manure), `spec_husbandryLiquidManure.litersPerHour`, `spec_husbandryMilk.litersPerHour[fillTypeIndex]` and `spec_husbandryPallets.litersPerHour[fillTypeIndex]`.
- **The amount moved each game hour is `litersPerHour × g_currentMission.environment.timeAdjustment`.** `PlaceableHusbandry:onHourChanged` calls `updateFeeding`, then `updateProduction`, then `updateOutput`. Outputs are scaled by `spec_husbandry.productionFactor` and `.globalProductionFactor`. The definition of `timeAdjustment` lives in the environment code, which the reference does not include, so the mod exports its runtime value instead of guessing it.
- **Clusters.** `placeable:getClusters()` (spec `PlaceableHusbandryAnimals`, backed by `AnimalClusterSystem`) returns clusters with `getNumAnimals()`, `getAge()`, `getSubTypeIndex()` and the field `health`. Reproduction runs in `PlaceableHusbandryAnimals:onPeriodChanged`: `cluster:updateReproduction()` returns the number of newborns, capped by the building's free slots. The class `AnimalCluster` itself is not in the reference, so the name of its reproduction-percent field is not confirmed. `cluster:addInfos(infos)` fills the rows of the in-game animal info box, which shows that percent, and the implementer reads it from there or from a one-off field dump in game.
- **Water.** `spec_husbandryWater.automaticWaterSupply` is set from the building XML, or forced to true when the storage has no water fill type. An automatic building has no water level to export.
- **Feeding robot.** `PlaceableHusbandryFeedingRobot.lua` holds the robot in `spec_husbandryFeedingRobot.feedingRobot`, an object of a class named in the building XML (`placeable.husbandry.feedingRobot#class`). Each hour it calls `feedingRobot:createFoodMixture(getFoodLitersPerHour() × timeAdjustment)`, and `feedingRobot:updateInfo(infoTable)` adds the robot's rows to the building info box. The robot class is not in the reference, so its storage fields are unknown.

## Output and endpoint

`GET /api/animals` returns `{ "savegameId", "gameDay", "husbandries": [ … ] }`. Each husbandry carries `uniqueId`, `foodDays`, `limitingGroup`, `waterDays`, `strawDays`, `occupancy`, `monthsToFull`, `reproduction[]`, `outputs[] { fillType, perMonth, pricePerLiter, station, revenuePerMonth }`, `revenuePerMonth`, and a `sources` map that says for each figure whether it is `"nominal"` or `"measured"`. The same report is pushed over SSE when an input file changes. A command-line flag, `farmmonitor -animals <dataDir>`, prints it once, as the parent spec requires.

## Dashboard

The existing card gains, without layout changes, a "days left" label at the end of each food, water and straw bar. The label turns orange below 3 days and red below 1 day. These thresholds are configurable with the other alert settings. The card also gains one revenue line ("≈ 9,700 € / month, milk at Fromagerie Erlengrat", with one day per month on this savegame) and a reproduction line when the herd breeds. The existing percentage alerts stay. An autonomy alert is added next to them.

## Test oracles

Frozen real files go to `Server/testdata/animals/`. They are `husbandries.json`, `animalFood.json` and `goods.json` from the Alps savegame of 2026-11-26, plus a trimmed `husbandries.jsonl` covering game days 7 and 8. The tests check the following figures.

- 101 chickens use 21 L of grain per hourly tick from day 6 at 23:00 to day 7 at 23:01, i.e. 504 L per day.
- 20 cows use about 79 L of straw per hourly tick from day 7 at 07:02 to day 8 at 07:01, i.e. about 1,900 L per day, although the window's endpoints say 2,217 L. With 17,530 L in stock, the barn has about 9.2 days of straw.
- A synthetic history of 10 L per tick with one hour booking five ticks gives 240 L per day, not the 280 L the endpoints would give.
- 20 cows produce 125 L of milk per hourly tick, i.e. 3,000 L per day. At 2.7719 €/L at the Fromagerie Erlengrat, that is about 8,316 € per day.
- The cow trough rises under the feeding robot, so the measured food rate is rejected and the barn's `foodDays` comes from the nominal rate only.
- A synthetic pig building with one empty PARALLEL group reports that group as limiting with 0 days.
- Out-of-order and duplicate history rows give the same rates as the cleaned rows.

## Acceptance criteria

- `go test ./...` passes in `Server/`, and every oracle above is a test.
- `/api/animals` and `-animals` return the same JSON for the same files.
- Every number on the card comes from the endpoint, and the browser does no arithmetic beyond formatting.
- The module still works without history and without `farm.json`. In that case it assumes `daysPerPeriod = 1` and says so in the report.
- No change breaks the existing Animals view for users of the current mod version, because the new export fields are optional.

## Out of scope

Animal purchase and sale advice, health and productivity optimisation, the feeding robot's internal store, manure valuation, the bee and horse-riding mechanics, multiplayer, and any change to `fs25-farm-history`.

## Open questions

1. **Resolved.** The curves exist, the unit is litres per animal per day, and the game already sums them per building. See the API findings. Only the runtime value of `timeAdjustment` remains to be read in game, and the export does that.
2. **Partly resolved.** Reproduction happens at the period change through `cluster:updateReproduction()`, which matches the chickens' jump at the month change. The `clusters` export will confirm it. The name of the reproduction-percent field must be read in game.
3. Should `farm.json` (calendar and money, local branch `geraud`) go upstream first, since month-based figures depend on `daysPerPeriod`?
4. What causes the large consumption step in the hour that opens day 8 (month change, a time skip, or catch-up after a pause)?
5. **Resolved, with a limit.** The robot's own store is not readable from documented fields. Its hourly draw is known, because it equals the barn's food rate, and its levels are reachable only as text through `feedingRobot:updateInfo(infoTable)`. This version reports the barn's food rate and marks robot barns `"robotStore": "unknown"`. Parsing the info rows is left for later because their text is localised.
