# Animals module — design

Date: 2026-11-28. Status: draft, awaiting validation. Parent: module 2 of `fs25-farm-advisor/docs/specs/2026-11-28-farm-advisor-design.md`.

## Problem

The Animals view already shows, per husbandry, a bar for each food group, water, straw, every output, occupancy, health, and threshold alerts (`renderHusbandryCard` in `Server/static/dashboard.html`). It shows levels, not time. The player cannot see how many days the chickens can eat, when the straw runs out, or what a barn earns per in-game month. This module turns the levels into autonomy, reproduction state and revenue, and it does not redraw what the card already shows.

## What the data says (read on 2026-11-28, Alps savegame of 2026-11-26)

- `husbandries.json` gives stock and capacity per food group, straw, water and outputs, plus `numAnimals`, `maxAnimals` and `health`. It gives no consumption rate, no age, and no reproduction state.
- `animalFood.json` gives the food groups per animal type, with `consumptionType` (SERIAL or PARALLEL), `eatWeight` and `productionWeight`.
- `goods.json` gives the selling stations and prices per fill type. Egg pallets are attributed to their coop through `storageLocations[].uniqueId = "pallets_<husbandry uniqueId>"`.
- The history (`fs25-farm-history/history/<savegameId>/husbandries.jsonl`) gives measured rates. Over one game day, 20 cows used 2,217 L of straw and produced 3,500 L of milk. 101 chickens ate 505 L of grain over one game day. The chicken count went from 101 to 201 at the month change, which looks like reproduction.
- Three traps exist in this data. First, the cow trough level rises by 146 L per hour because the GEA feeding robot refills it from a store that is not exported, so trough deltas do not measure food consumption there. Second, consumption is booked every game hour, but the hour that opens day 8 shows a step four to five times larger than the others, for a cause not yet known, so rates must be measured over whole days and not extrapolated from one hour. Third, neither building on this map exports water, so water autonomy is not always computable. The history also holds out-of-order rows after a reload, so rows must be sorted by game time and deduplicated.
- The in-game calendar (`daysPerPeriod`, `monotonicDay`) is exported in `farm.json` only by the local branch `geraud`, which is not upstream.

## Decisions

1. **Nominal rates come from the game, not from history.** The Lua mod adds one export, `animalRates.json`, written once per session. It holds, per animal subtype and per age in months, the food, water and straw intake and every output per day, read from the game's animal definitions. The exact API (subtype input and output curves) must be confirmed in the FS25 Lua reference before implementation. This keeps the module correct without the history service, which upstream users do not run.
2. **Measured rates are a cross-check and a fallback.** When the history exists, the module measures each rate over the last complete game days and reports both figures. A gap above 15 % is flagged. When `animalRates.json` lacks a figure, the measured rate is used and marked `"source": "measured"`.
3. **The herd composition comes from a new export.** `husbandries.json` gains a `clusters` array per husbandry with `numAnimals`, `subType`, `age`, `health` and `reproduction` (percent), plus `isParent` where the game provides it. Without it, neither intake by age nor reproduction can be computed.
4. **The computation is Go.** It lives in `Server/animals.go` as pure functions that take the parsed exports and return a report, as the parent spec decides. The Python history recorder is not changed.

## Calculations

All figures are per husbandry. A day means one in-game day, and a month means one period, which lasts `daysPerPeriod` days.

- **Intake per day** is the sum, over clusters, of `numAnimals × rate(subType, age)`. Health and food quality do not change intake in this version.
- **Food autonomy, SERIAL types (cow, sheep, chicken).** The animals eat the groups in order. The days of food left equal the total food stock divided by the daily food intake. The report also names the group that will be eaten next.
- **Food autonomy, PARALLEL types (pig, horse).** Each group is eaten at `intake × eatWeight`, so each group has its own days left, equal to its stock divided by its share. The building's food autonomy is the smallest of them, and the report names that limiting group.
- **Water and straw autonomy** equal the stock divided by the daily intake, and are `null` when the export has no `water` or `straw` object.
- **Occupancy** is `numAnimals / maxAnimals` with the free places. With reproduction, the report gives the number of months until the building is full at the current birth rate.
- **Reproduction** lists, per cluster able to breed, the current percent, the months to the next birth, and the expected number of newborns.
- **Revenue per month** is, for each output, the monthly volume multiplied by the best current price from `goods.json`, summed per building. Milk, eggs and wool are counted. Manure and slurry are reported as volumes only, because their value is fertiliser and not sales. Animal sales are out of scope.

## Output and endpoint

`GET /api/animals` returns `{ "savegameId", "gameDay", "husbandries": [ … ] }`. Each husbandry carries `uniqueId`, `foodDays`, `limitingGroup`, `waterDays`, `strawDays`, `occupancy`, `monthsToFull`, `reproduction[]`, `outputs[] { fillType, perMonth, pricePerLiter, station, revenuePerMonth }`, `revenuePerMonth`, and a `sources` map that says for each figure whether it is `"nominal"` or `"measured"`. The same report is pushed over SSE when an input file changes. A command-line flag, `farmmonitor -animals <dataDir>`, prints it once, as the parent spec requires.

## Dashboard

The existing card gains, without layout changes, a "days left" label at the end of each food, water and straw bar. The label turns orange below 3 days and red below 1 day. These thresholds are configurable with the other alert settings. The card also gains one revenue line ("≈ 9,700 € / month, milk at Fromagerie Erlengrat", with one day per month on this savegame) and a reproduction line when the herd breeds. The existing percentage alerts stay. An autonomy alert is added next to them.

## Test oracles

Frozen real files go to `Server/testdata/animals/`. They are `husbandries.json`, `animalFood.json` and `goods.json` from the Alps savegame of 2026-11-26, plus a trimmed `husbandries.jsonl` covering game days 7 and 8. The tests check the following figures.

- 101 chickens use 505 L of grain from day 6 at 23:00 to day 7 at 23:01, and the measured rate matches the nominal rate within 15 %.
- 20 cows use 2,217 L of straw from day 7 at 07:02 to day 8 at 07:01. With 17,530 L in stock, the barn has 7.9 days of straw.
- 20 cows produce 3,500 L of milk per day. At 2.7719 €/L at the Fromagerie Erlengrat, that is 9,702 € per day.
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

1. Does the FS25 Lua API expose per-age intake and output curves for each subtype, and in which unit (per day, or per month split over days)? This must be confirmed before decision 1 is final.
2. Did the chickens' jump from 101 to 201 come from reproduction or from a purchase? The `clusters` export will show it.
3. Should `farm.json` (calendar and money, local branch `geraud`) go upstream first, since month-based figures depend on `daysPerPeriod`?
4. What causes the large consumption step in the hour that opens day 8 (month change, a time skip, or catch-up after a pause)?
5. Can the feeding robot's store be read through the placeable's specs, so that robot barns get a real food autonomy?
