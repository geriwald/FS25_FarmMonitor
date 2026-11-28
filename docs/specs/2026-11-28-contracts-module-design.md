# Contracts module — design

Date: 2026-11-28. Status: validated by Géraud on 2026-11-28. Parent: module 4 of `fs25-farm-advisor/docs/specs/2026-11-28-farm-advisor-design.md`.

## Problem

The game's contract list shows each contract's reward, but not how long the work takes with the farm's own machines. A 9,000 € harvest that needs a leased combine and four hours can pay less per hour than a 3,000 € fertilising job done in forty minutes with the farm's 30 m spreader. The player cannot compare contracts by what matters: euros per hour of work. This module ranks the available contracts by that figure, using the farm's equipment and the size of each field.

## What the data says (read on 2026-11-28, Alps savegame `savegame2`)

- **The savegame does not hold field contract rewards.** `missions.xml` lists 17 contracts. The 3 forestry and rock contracts carry their reward (`treeTransportMission` 2,295 €, `deadwoodMission` 900 €, `destructibleRockMission` 2,200 €). The 14 field contracts (plough, cultivate, fertilise, herbicide, harvest, mow, stone picking) all carry `<info reward="0">`. The game computes those rewards when it shows them, so `missions.xml` cannot be the source the parent spec assumed.
- **The game's reward formula.** In the FS25 script reference (`MyGameSteamOfficial/fs25-lua-api`), `AbstractFieldMission:getReward()` (`missions/field/AbstractFieldMission.lua:538-549`) returns `base + rewardPerHa × field:getAreaHa() × (1.3 − 0.1 × economicDifficulty)`, which gives × 1.2, × 1.1 and × 1.0 from easy to hard. `rewardPerHa` comes from the map's `<missions>` block, with a default in each mission class, for instance 2,800 €/ha for ploughing (`missions/field/PlowMission.lua:92`). The Alps map's `maps/map.xml` sets no field rate (lines 35-46), so the defaults apply there. The reference copy holds only `PlowMission` and `StonePickMission` among the field missions, so most defaults cannot be read from it.
- **The game's cost of leased machines.** `AbstractMission:getVehicleCosts()` (`missions/AbstractMission.lua:606-617`) charges `#vehiclesToLoad × VEHICLE_USE_COST × (0.7 + 0.3 × economicDifficulty)` when the player takes the offered machines, and `getTotalReward()` (`:664-670`) subtracts it from the reward. The value of `VEHICLE_USE_COST` is not in the reference copy.
- **The game's own rule for which machine fits a contract.** Each field mission declares the work area types it accepts, for instance `self.workAreaTypes = { [WorkAreaType.PLOW] = true }` in `PlowMission.new` (`PlowMission.lua:18-20`), and `AbstractFieldMission:getIsWorkAllowed()` checks the type of the working tool against that set (`AbstractFieldMission.lua:596-597`). The matching of contracts to the farm's machines can therefore use the game's rule instead of a category table of our own.
- **The live list exists.** `MissionManager:getMissions()` (`missions/MissionManager.lua:514`) returns every mission, and each one gives `getReward()`, `getVehicleCosts()`, `getMissionTypeName()`, `getFarmlandId()` (`AbstractFieldMission.lua:553`) and its field, whose `getAreaHa()` is the area the reward is computed on.
- **What FarmMonitor already exports for the work rate.** `vehicleMeta.json` gives, for all 28 machines of the farm, `name`, `brand`, `category`, `motorKw` and `workWidth` (the widest `spec_workArea` width, or the sprayer's working width, `FarmMonitor.lua:3255-3269`). It does not give the working speed of a tool, nor the work area types of its working areas. `fields.json` gives each field's `fieldArea` in hectares.

## Decisions

1. **The mod exports the contracts live; the savegame is not read.** A new `missions.json`, written every 10 s with the other slow exports, lists every mission from `g_missionManager:getMissions()` that the player can still accept (status `CREATED`, not taken by a farm). Per mission it gives: `uniqueId`, `type` (`getMissionTypeName()`), `farmlandId`, `areaHa` (`field:getAreaHa()`), `reward` (`getReward()`, so the game's own figure, difficulty included), `leaseCost` (`getVehicleCosts()`), `endDay` and `endDayTime`, `workAreaTypes` (the names of the mission's accepted types), and `leaseVehicles`, the offered machines with `name`, `workWidth`, `workSpeed` and `workAreaTypes`. Non-field missions (transport, deadwood, rocks) are exported with `reward` and `type`, but without a work time (decision 5).
2. **`vehicleMeta.json` gains two fields per machine.** `workSpeed` is the tool's working speed limit in km/h (`vehicle.speedLimit`, which an implement sets to its maximum working speed), and `workAreaTypes` is the list of the type names of its working areas (`spec_workArea.workAreas[i].type`). Both are optional, so older dashboards ignore them.
3. **A machine fits a contract by the game's rule.** A farm machine can do a contract when one of its `workAreaTypes` is in the contract's `workAreaTypes`. When several fit, the module keeps the one with the highest work rate. When none fits, the module uses the leased machines and charges `leaseCost`.
4. **Work time comes from width, speed and area.** The theoretical work rate in hectares per hour is `workWidth (m) × workSpeed (km/h) / 10`. The work time is `areaHa / (rate × fieldEfficiency)`. `fieldEfficiency` covers headland turns, overlaps and refills. The game gives no such factor, so it is a single named constant, 0.75. It is an assumption, and the interface says so next to every work time ("assumed field efficiency 75 %"). It will be replaced by a figure measured from the history recorder. Contracts are ranked by `(reward − leaseCost) / workTime`, in euros per hour.
5. **What this version does not time.** Harvest contracts need a cutter and a combine together, plus trailers and unloading trips, and the transport, deadwood and rock contracts depend on distances. This version ranks them by reward only, flags them `"timed": false`, and lists them after the timed ones. Travel time from the yard to the field is not counted either.
6. **The server is stateless and the computation is Go.** `Server/contracts.go` holds pure functions that take the parsed `missions.json`, `vehicleMeta.json` and `fields.json` and return the report. `GET /api/contracts` and `farmmonitor -contracts <dataDir>` give the same JSON, which is recomputed on each request.

## Output

`GET /api/contracts` returns `{ "savegameId", "fieldEfficiency", "contracts": [ … ] }`, ranked best first. Each contract carries `uniqueId`, `type`, `farmlandId`, `areaHa`, `reward`, `leaseCost`, `net`, `timed`, `machine` (`{ "source": "own" | "lease", "name", "workWidth", "workSpeed" }`), `workHours`, `eurPerHour` and `endsIn` (game days and hours until `endDay`). A contract whose matching machine lacks `workSpeed` or `workWidth` gets `"timed": false` and a `reason`.

## Dashboard

A dedicated "Contracts" view, next to Fields in the sidebar, holds one table: rank, contract type, field ("Field 58", per the PF spec's decision 7), reward, machine (own or leased), work time and €/h. Untimed contracts follow, greyed, with their reason. The browser does no arithmetic beyond formatting.

## Test oracles

Frozen exports go to `Server/testdata/contracts/`, captured from savegame2 once the mod exports `missions.json`.

- **Reward oracle (game-displayed).** For one plough contract, the `reward` in `missions.json` equals the reward the game shows in its contract list, read by Géraud from the screen, and equals `2800 × areaHa × 1.2` on the easy economic difficulty of savegame2.
- **Machine fit.** The farm's `Finer 6 SL` cultivator (`workWidth` 6 m) is chosen for a cultivate contract. For a fertilise contract, of the two fitting tools the one with the higher width × speed is chosen (on the fixture's synthetic speeds, the `R732i` sprayer, 24 m × 25 km/h, over the `K105` spreader, 30 m × 18 km/h).
- **Hand oracle.** The plough contract of field 58 is computed by hand in the test: area, reward, lease cost, width, speed, time and €/h. A plough contract, for which the farm owns no plough, uses the leased machines and subtracts `leaseCost`.
- **Arithmetic.** A synthetic 6 m tool at 12 km/h on 3.6 ha with efficiency 0.75 gives 7.2 ha/h, 0.667 h, and €/h equal to `net / 0.667`.
- **Ranking.** A short high-paying contract ranks above a long higher-paying one when its €/h is higher, and untimed contracts come last.
- **Robustness.** Missing `workSpeed` gives `timed: false` with a reason, and a `missions.json` with Lua's `{}` for an empty list parses as an empty list.

## Acceptance criteria

- `go test ./...` passes in `Server/`, and every oracle above is a test.
- `/api/contracts` and `-contracts` return the same JSON for the same files.
- With the current mod (no `missions.json`), the endpoint answers 404 and the dashboard hides the table.
- No number on the dashboard is computed in the browser.

## Out of scope

Harvest, transport, deadwood and rock timing; travel time; fuel, wear and seed or fertiliser costs (the game supplies inputs for contracts); accepting a contract from the dashboard; multiplayer.

## What the in-game dump showed (contractDebug.json, 2026-11-28 20:24)

- **Rewards and lease costs match the game's formulas exactly.** The plough of field 58 pays 3,468.51 €, which is 2,800 × 1.0323 ha × 1.2. The lease costs 200 € per machine (`VEHICLE_USE_COST` = 200, × 1.0 on easy), so 400 € for 2 machines and 600 € for 3. The per-hectare rates of all 13 field mission types are in `missionTypes`, for instance cultivate 2,300, harvest 2,500 and mow 2,500.
- **Rewards use the field area, not the farmland area.** Field 58 is 1.03 ha of field on a 2.17 ha farmland. `missions.json` exports `field:getAreaHa()`.
- **`getWorkAreaTypeNameByIndex` exists** and names all 25 types. Tools also carry `AUXILIARY` areas (mower conditioners, windrower arms), which the export leaves out.
- **`speedLimit` is the tool's working speed.** `getSpeedLimit()` returns the same value on all 14 tools, and no other specialisation reports a separate working speed. Three synthetic guesses were wrong: the R732i sprayer works at 12 km/h (not 25), the Disco mowers at 22 (not 15), and the Rexius roller at 12 (not 15).
- **The work area type is not enough for spraying.** The K105 fertiliser spreader, the R732i crop sprayer and the slurry tank all have `SPRAYER` areas, and the herbicide and fertilise contracts both accept `SPRAYER`. Without a product check, the K105 was picked for herbicide. Sprayers list their products in `spec_sprayer.supportedSprayTypes` (fill type indices).
- **Leased machines come as file names only.** The dump gave no store specs for the farm's tools, because the shop loads them on demand. The export therefore loads each leased machine's store specs itself (`StoreItemUtil.loadSpecsFromXML` when `specs` is missing) and exports `workWidth` (`specs.workingWidth`, a number or a table with `width`) and `workSpeed` (`specs.speedLimit`). The game picked those machines for the contract, so the one with a width and a speed is the working tool even without work area types; the tractor, which has no width, is left out. Whether `loadSpecsFromXML` exists under that name is confirmed by the next game run: until then a contract with leased machines stays untimed if the specs are missing.

## Product rule (decided 2026-11-28)

A herbicide contract needs a tool whose `sprayFillTypes` include `HERBICIDE`. A fertilise contract needs `FERTILIZER` or `LIQUIDFERTILIZER`. Slurry and digestate are left out of fertilising, because it is not confirmed that the game counts them. `vehicleMeta.json` gains `sprayFillTypes`, the fill type names of `supportedSprayTypes`.

## Version 2: travel time (decided 2026-11-28, validated by Géraud)

Travel is what separates two fields of the same contract type, since reward and work time are both proportional to the area.

1. **Distance.** From the chosen machine's current position (`vehicles.json` `x`, `z`, matched to `vehicleMeta.json` by `id`) to the field centre (`fields.json` `cx`, `cz`), in a straight line multiplied by a detour factor of 1.3. The factor is an assumption, shown as such next to the 75 % field efficiency, because the game gives no road distance.
2. **Road speed.** The dump holds no road speed for tools: they are towed, and `speedLimit` is their working speed. This version assumes 30 km/h for every trip, shown as an assumption. A later version can read the towing vehicle's `spec_drivable` maximum speed once the mod exports it.
3. **One way.** Only the trip to the field counts. The next job starts from where this one ends, so counting the return would count every trip twice over a sequence of contracts.
4. **Leased machines start at the shop.** The game spawns them at `mission.storeSpawnPlaces` (`AbstractMission.lua:539`). The mod exports the first spawn place as `leaseOrigin` in `missions.json`. On the Alps map the shop is not a `SHOP` hotspot (it is a `MISC` hotspot with a translated name), so hotspots cannot replace this export.
5. **In the ranking.** Total time is travel plus work, and €/h is `net / total`. Each contract shows `travelKm` and `travelHours`. When a position is unknown (no machine position, no `leaseOrigin`, or no field centre), travel counts as 0 and the contract carries `"travelKnown": false`, which the view shows as "—".

## Version 3: road distances (decided 2026-11-28 by the Lead)

Straight lines miss rivers and mountain roads. The AI workers' road network, exported by the mod (`aiRoads.json`) and served as a graph by `/api/map/ai-roads` (spec `2026-11-28-map-ai-roads-design.md`), gives real distances.

1. **Route.** From the machine, the trip leaves for the nearest point of the road network, follows the shortest path on the graph (Dijkstra) to the network point nearest the field centre, and ends at the field centre. The network holds every road spline: the map's AI splines, the placeables', and the traffic splines, which are the map's public roads; the AI splines alone are farm and field driveways that do not reach each other (on the Alps map, 40 separate parts, and none of the 8 test contracts routable; with the traffic splines, 5 parts and all 8 routable). Splines link with the AI roads rule (an end within 4 m of another spline). The graph is undirected: a one-way traffic spline is driven both ways, an approximation of this version. The two legs off the network count as a straight line × the detour factor. A trip along a single spline between two points of it counts the length between them.
2. **When the road does not apply.** If the two network points lie in parts that are not connected, or if the machine or the field centre is more than 750 m from the network, or if the map has no `aiRoads.json`, the distance falls back to a straight line × the detour factor. The 750 m limit is an assumption, shown with the others.
3. **A measured detour factor** (Lead's decision). The factor is no longer fixed: it is the median, over the fields the road reaches from the farm (the mean position of the farm's machines), of the path on the network over the straight line between its two ends. Below 3 measurable trips, the 1.3 assumption stays. On the Alps map it gives × 1.49 over 36 trips. The report carries `detourFactor`, `detourMeasured` and `detourTrips`, and the assumptions note shows "measured detour × 1.49 on this map".
4. **What the view shows.** Each contract carries `travelSource`: `"road"` for a road distance, `"estimated"` for the fallback, with `travelNote: "off network"` when the road network exists but did not apply. The view marks the source next to the distance, and the assumptions note names the road network, the detour factor (measured or assumed) and the 750 m limit. The road speed stays the version 2 assumption, 30 km/h.

### Version 3 test oracles

- Synthetic, by hand: a machine at (0, 10), a road from (0, 0) to (100, 0) and on to (100, 100), a field centre at (110, 100). Off the road 10 m × 1.3 at each end, on the road 100 m + 100 m: 226 m.
- Two disconnected roads, or a machine 800 m from the network: version 2 distance, `travelSource: "estimated"`, `travelNote: "off network"`.
- No `aiRoads.json`: version 2 distance, `travelSource: "estimated"`, no note.
- Field 8 on the Alps fixture with the real `aiRoads.json`: 1,255.157 m with the 1.3 factor on the legs off the road, the value an independent Python Dijkstra on the same rules gives.
- Measured detour, by hand: three fields at ratios 1.414, 1 and 1.4 give the median 1.4; two fields keep 1.3.
- Traffic: a map spline, a traffic spline and a map spline end to end give a 700 m road trip.

## Decisions taken during implementation

- **2026-11-28, version 3, measured detour.** The detour factor for legs off the road and for the fallback is measured on the current map: the median, over the fields the road reaches from the farm (mean position of the farm's machines), of the network path over the straight line between its two ends. Below 3 measurable trips the 1.3 assumption stays. On the Alps fixture: × 1.492868 over 36 trips, confirmed by an independent Python oracle; field 8's cultivation contract goes from 16,583.35 €/h (version 2, 1.074 km) to 16,264.49 €/h (1.266 km by road).
- **2026-11-28, version 3, traffic splines in the routing graph.** Without them the AI splines form 40 separate parts and no test contract is routable; with them, 5 parts and 8 of 8. The graph is undirected.
- **2026-11-28, version 3, cost.** Measuring the detour (36 trips) and building the network cost about 1.4 s. Both are cached: the network until `aiRoads.json` changes (size or modification time), the measured detour until the field list changes or the farm (mean position of its machines) moves more than 100 m. A report then takes about 18 ms on the Alps fixture.
