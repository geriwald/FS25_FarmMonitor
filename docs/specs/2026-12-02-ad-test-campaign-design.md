# AutoDrive test campaign (vehicle placement, spawn/delete, campaign runner)

Date: 2026-12-02. Status: design, awaiting validation. Branch: `feat/ad-test-campaign` (worktree `/home/geraud/code/fs25-farmmonitor-campaign`), forked from `integration` at 4b1f189. Debug tooling, integration branch only, not for upstream PRs.

## Summary

A test campaign drives every chosen vehicle model over every chosen test-track lane with AutoDrive (AD) and records each drive with the existing trajectory recorder. Today the vehicles are moved between lanes by AD itself and get stuck on the way. This spec removes AD from the repositioning: the mod **teleports** a vehicle (with its attached implements) to the lane start, aligned with the lane, and optionally **spawns** a store model directly there and **deletes** it afterwards. A Python runner in `tools/ad_campaign/` sequences the runs, up to 4 in parallel on separate lanes, downloads every recording before the recorder's 50-pair rotation can delete it, and writes a results index.

Key decisions in one place:

- **Teleport is the core, spawn/delete is an extension.** Teleport alone fixes the "stuck between lanes" problem. Spawn/delete only adds fleet breadth (models Géraud does not own). Lot 1 ships teleport + runner, lot 2 ships spawn/delete + store listing.
- **Teleport uses the engine's own `g_currentMission:teleportVehicle(vehicle, x, z, rotY)`**, which moves the whole implement chain (detach, remove from physics, move, re-add, re-attach).
- **"Buy" is a free spawn at the lane start through `VehicleLoadingData`**, not a shop purchase. A real purchase spawns at the shop (about 700 m from the lanes) and would need a teleport anyway; a real sale also puts the vehicle on the used-vehicle market. No money moves in either direction.
- **`vehicle.delete` only deletes vehicles spawned by `vehicle.buy` in the current session**, unless `mode="force"`. Géraud's own fleet cannot be deleted by accident.
- **The runner is a stdlib-only Python script**, not Go. The Go server only gains five pass-through command attributes and one read-only route.
- **Lane geometry comes from `AutoDrive_config.xml`** on disk: start node position, heading towards its first outgoing waypoint. The AD marker index for the end marker comes from the live `autoDriveMarkers.json` export, by name.

## Sources and verification tags

- **[V: …]** verified by reading the cited source at the cited place.
- **[U]** unverified: plausible, not read in a source. Every [U] that matters is an item of the in-game validation protocol (section 9.2).
- **[M]** from memory or the model, not checked.

Abbreviations:

- `L25:` = FS25 Lua mirror `https://github.com/MyGameSteamOfficial/fs25-lua-api` at 9478ee9 (2025-02-26). This mirror is generated from the GIANTS LUADOC and omits some files (e.g. `FSBaseMission.lua`) and some function bodies.
- `L22:` = FS22 LUADOC mirror `https://github.com/KITT3000/FS22_LUADOC` (main). Used only where the FS25 body is missing; FS25 behaviour is then [U] until the in-game check.
- `FM:n` = `FS25_FarmMonitor/FarmMonitor.lua` line n on `integration` at 4b1f189. `GO:file:n` = `Server/file` line n.
- `FOS:` = `https://github.com/AirFoxTwo/FS25_FieldsOfStories` `IAAutoDriveHelper.lua` (an FS25 mod that teleports AD vehicles).
- `REC` = `docs/specs/2026-12-02-ad-trajectory-recorder-design.md`.

## 1. Problem

Géraud wants test campaigns that run by themselves: for each vehicle model and each lane of the AD test track ("TT <lane> start/end" markers on savegame3, Flat Acres 4X), put the vehicle at the lane start aligned with the lane, record the AD drive to the lane end, then move on. Driving vehicles between lanes with AD fails: they get stuck on the connecting network, and the campaign stops. Doing it by hand costs several minutes per run, and a useful campaign has 10 to 20 vehicles times 14 lanes.

## 2. Research findings

### 2.1 Placing a vehicle with its implements

| Finding | Tag |
|---|---|
| `Vehicle:setAbsolutePosition(x, y, z, xRot, yRot, zRot, componentPositions)` moves every component relative to a temporary root, then resets the network interpolator. It does not touch physics and does not move attached implements. | [V: L25 `vehicles/Vehicle.lua:2184-2201`] |
| `Vehicle:setRelativePosition(x, offsetY, z, yRot)` = `setAbsolutePosition(x, terrainHeight + offsetY, z, 0, yRot, 0)`. | [V: L25 `Vehicle.lua:2175-2180`] |
| `Vehicle:removeFromPhysics()` / `addToPhysics()` remove and re-add every component, and on the server re-create the component joints and the wake-up report. | [V: L25 `Vehicle.lua:2103-2157`] |
| FS25 has `VehicleTeleportEvent`, whose server side calls `g_currentMission:teleportVehicle(self.vehicle, self.x, self.z, self.rotY)`. So `teleportVehicle` exists on the FS25 mission object with this signature. | [V: L25 `vehicles/VehicleTeleportEvent.lua:53-58`] |
| The body of `teleportVehicle` is not in the FS25 mirror. In FS22 it: collects the root vehicle and every non-additional attached implement recursively with their pose relative to the root; detaches the implements; removes all from physics; places the root at `(x, terrain + 0.5, z, 0, rotY, 0)` and each implement at its old relative pose; re-adds all to physics; re-attaches each implement on its old joints. | [V: L22 `FSBaseMission.lua:3167-3245`]; FS25 body identical [U] |
| `attachImplement(object, inputJointDescIndex, jointDescIndex, noEventSend, index, startLowered, noSmoothAttach, loadFromSavegame)`, `detachImplementByObject`, `getAttachedImplements`, `getAttacherVehicle`, `getActiveInputAttacherJointDescIndex`, `getIsAdditionalAttachment` all exist in FS25 with the names the FS22 algorithm uses. | [V: L25 `AttacherJoints.lua:319, 782, 1143, 2610`; `Attachable.lua:1207, 1243, 1901`] |
| FS25 mod practice: `FOS` teleports with `removeFromPhysics` → `setRelativePosition(x, 0.5, z, yRot)` → `addToPhysics`, refuses when `getIsAIActive()`, and moves the root only (its doc comment claims otherwise). | [V: FOS `IAAutoDriveHelper.lua:410-462`] |
| Heading convention: `MathUtil.getYRotationFromDirection(dx, dz) = math.atan2(dx, dz)`, and a Y rotation `ry` maps local +Z to world `(sin ry, cos ry)`. So the yaw that points a vehicle from waypoint A to waypoint B is `atan2(xB - xA, zB - zA)`. | [V: L22 `utils/MathUtil.lua:249-251`]; FS25 same [U]; rotation algebra [M] |
| FarmMonitor exports `rot = -getYRotationFromDirection(dx, dz) + π` from `localDirectionToWorld(rootNode, 0, 0, 1)`, so `yaw = π - rot`. | [V: FM:2327, FM:2870] |
| `vehicle:getLastSpeed()` is read as km/h by FarmMonitor. | [V: FM:2465-2470] |
| Speed after teleport: removing and re-adding the physics bodies should leave zero velocity. | [U] |

Conclusion: call `g_currentMission:teleportVehicle` on the root vehicle. It is the engine path, it keeps implements attached, and it costs one line. The FS22 body is the fallback reference if the FS25 one turns out different (section 10).

The engine keeps each implement's pose relative to the root. A trailer standing at an angle stays at that angle after the teleport. The runner therefore checks the implement yaw error after placing (section 4.1) and flags the run instead of trying to straighten the trailer itself (multi-component trailers make a generic straightening unsafe [M]).

### 2.2 Buying, spawning, selling, deleting

| Finding | Tag |
|---|---|
| `VehicleLoadingData` is the FS25 loader for new vehicles: `setStoreItem` (expands bundles into several vehicles plus `attacherInfo`), `setFilename`, `setPosition(x, y, z, terrainOffset)` (y nil = terrain height), `setRotation(rx, ry, rz)`, `setPropertyState`, `setOwnerFarmId`, `setConfigurations`, `setIgnoreShopOffset`, `load(callback, target, args)`. | [V: L25 `vehicles/VehicleLoadingData.lua:71-338, 558`] |
| `setStoreItem` overwrites `rotation[2]` with the store item's rotation, so `setRotation` must be called after it. | [V: L25 `VehicleLoadingData.lua:84-100`, line 88] |
| By default the spawn centres the vehicle on the given position (`centerVehicle = true`). | [V: L25 `VehicleLoadingData.lua:61`] |
| Missing configurations are filled with the store defaults (`ConfigurationUtil.getDefaultConfigIdFromItems`). | [V: L25 `VehicleLoadingData.lua:207-262`] |
| The callback is `callback(target, loadedVehicles, loadingState, args)`; `loadingState == VehicleLoadingState.OK` on success. | [V: L25 `VehicleLoadingData.lua:575`; `VehicleSystem.lua:850-866`] |
| The game's own `gsPalletAdd` spawns exactly this way: `VehicleLoadingData.new()`, `setFilename`, `setPosition`, `setPropertyState(OWNED)`, `setOwnerFarmId(farmId)`, `load(cb)`. | [V: L25 `vehicles/VehicleSystem.lua:785-884`, lines 877-882] |
| A shop purchase (`BuyVehicleData:buy`) uses the same loader with `setLoadingPlace(storePlaces, usedStorePlaces)`, i.e. the shop spawn places. FS22's `BuyVehicleEvent:run` checks permission and money, then loads at `g_currentMission.storeSpawnPlaces`. | [V: L25 `shop/BuyVehicleData.lua:201-211`; L22 `shop/BuyVehicleEvent.lua` `run`] |
| A sale (`SellVehicleEvent:run`, FS22) computes the price, calls `vehicleSaleSystem:onVehicleWillSell(vehicle)` (adds it to the used-vehicle sales), removes the vehicle and adds money. FS25 mods still call `SellVehicleEvent.new(vehicle, 1, true)`. | [V: L22 `shop/SellVehicleEvent.lua:75-104`; FS25 usage via GitHub code search, e.g. `id577/FS25_AdvancedDamageSystem` `gui/pages/ADS_InGameMenuFrame.lua`] |
| `Vehicle:delete()` removes the vehicle from the farm's owned (or leased) items and stops a running base-game AI job. | [V: L25 `Vehicle.lua:1326-1342`] |
| Store items: `g_storeManager:getItems()`, `getItemByXMLFilename(xml)` (lower-cases the key); fields `name`, `xmlFilename`, `species`, `categoryName`, `brandIndex`, `price`, `showInStore`, `isMod`, `rotation`, `bundleInfo`; `StoreItemUtil.getIsVehicle(item)`. | [V: L25 `shop/StoreManager.lua:626, 645, 882-977, 1123`; `shop/StoreItemUtil.lua:18`] |
| Whether a store item is drivable: `g_vehicleTypeManager:getObjectTypeFromXML(xml)` returns the type entry, whose `specializationsByName` holds the specialisations. It parses the vehicle XML each call. | [V: L25 `specialization/TypeManager.lua:102, 355-380`; `VehicleLoadingData.lua:570`]; `specializationsByName.drivable/motorized` filled at that point [U] |
| AutoDrive adds `vehicle.ad` to every drivable vehicle type at type registration, so a freshly spawned drivable vehicle has AD. | [U] |
| Refuel: `getConsumerFillUnitIndex(FillType.DIESEL / ELECTRICCHARGE / METHANE)` then `addFillUnitFillLevel(farmId, idx, delta, getFillUnitFirstSupportedFillType(idx), ToolType.UNDEFINED, nil)`. | [V: L25 `VehicleSystem.lua:889-911`] |

Conclusion: "buy" = `VehicleLoadingData` spawn at the lane start, owned by the player's farm, no money. "Sell" = `vehicle:delete()` on the spawned chain, no money, no used-vehicle listing. A real purchase and sale are rejected: they add a shop-to-lane transfer (the exact problem we are removing), pollute the used-vehicle market, and bring nothing to a test.

### 2.3 Constraints

- **Sandbox.** All APIs above are engine globals (`g_currentMission`, `g_storeManager`, `g_vehicleTypeManager`, `VehicleLoadingData`, vehicle methods) and are reachable from FarmMonitor. AD internals (`ADGraphManager`) are not reachable by name [V: `ai/api_autodrive.md` "Mod-Sandboxing"]. `FOS` reads them through a `FS25_AutoDrive` namespace global [V: FOS `IAAutoDriveHelper.lua:540-592`]; whether that works is [U] and not needed here, because lane geometry is read from the config file on disk.
- **Singleplayer / host only.** Every new command refuses unless `g_server ~= nil and g_client ~= nil` (same rule as REC §2.1). No MP events are added.
- **Performance.** Place: one call per command, then a per-frame settle check on at most 4 vehicles (a few table reads). Spawn: asynchronous i3d load handled by the engine [V: `addPendingVehicleLoad`, `VehicleLoadingData.lua:559`]; a visible hitch of a fraction of a second per new model is expected [M]. Store listing parses one XML per vehicle store item; it is done on demand only and spread over frames (20 items per frame).
- **Recorder limits.** At most 4 armed vehicles, 50 recording pairs kept on disk [V: `ADRecorder.lua:17-20`]. A campaign of 280 runs would lose its first recordings, so the runner downloads each pair as soon as it is written.

## 3. Lane geometry

The runner reads the savegame's `AutoDrive_config.xml` (path from the campaign file, default `~/FS25/savegame3/AutoDrive_config.xml`).

- `waypoints/id`, `x`, `z` are comma lists; `out` is a `;`-separated list of comma lists [V: file read 2026-12-02].
- `mapmarker/mmN/id` is the waypoint id of marker N, `name` its name [V: same].
- A lane `<L>` is the pair of markers `TT <L> start` and `TT <L> end`. Start position = waypoint of the start marker. Heading = `atan2(dx, dz)` towards the **first** outgoing waypoint of the start node. End waypoint id = waypoint of the end marker.
- On savegame3 this yields 14 lanes, all starting with heading 0° (towards +Z): R5, R10, R20, R50, S-curve, Hairpin (each dense and safe), Brake sparse, Brake dense [V: extraction run on 2026-12-02]. Other `TT` markers (`TT Shop`, `TT Park *`, `TT Hub`) are not lanes.
- The AD marker **index** for `autodrive.configure marker1` is taken from `autoDriveMarkers.json` (`markers[].id` = `markerIndex`) by exact name [V: `ai/api_autodrive.md` "JSON-Export"]. The runner refuses a lane whose names are missing from that live export, because the file on disk is only written when the game saves [M].
- `leadInM` (campaign option, default 0) moves the placement point backwards along the heading, for vehicles whose origin is far behind their front axle.

## 4. IPC commands (Lua)

All commands use the existing `commands.xml` channel [V: FM:6207-6263]. New attributes, added to the Lua parser (FM:6219-6240) and the Go structs (GO:server.go:528-548, 596-656): `heading` (degrees), `xmlFilename`, `configs`, `refill`. The label reuses `value`, as the recorder does (REC §4).

All four commands refuse on a pure client or a dedicated server. Results go to `campaign/ops.json` (section 4.5), keyed by the command `id`, because the existing ack file only says "processed" [V: FM:6253-6262].

### 4.1 `vehicle.place`

Attributes: `uniqueId`, `netId`, `x`, `z`, `heading`, optional `refill="1"`.

1. Resolve with `FarmMonitor:resolveVehicle(cmd)` [V: FM:6710-6716], take `vehicle.rootVehicle`.
2. Refuse if not own farm, if the local player is inside any vehicle of the chain (`g_localPlayer:getCurrentVehicle()`, [V: `player:getCurrentVehicle()` used at FM:2864; L25 `VehicleSystem.lua:682`]), or if a non-AD AI job is active (`getIsAIActive()` while AD is not active).
3. If AD is active, `vehicle:stopAutoDrive()` [V: FM:6812] and defer the teleport to the next frame.
4. If `type(g_currentMission.teleportVehicle) ~= "function"`: refuse with `teleportVehicle missing` (see section 10 for the fallback decision).
5. Call `g_currentMission:teleportVehicle(root, x, z, math.rad(heading))`.
6. If `refill`, top up the consumer fill units (diesel, DEF, electric, methane) with the `gsVehicleFuelSet` pattern [V: L25 `VehicleSystem.lua:889-911`]. This prevents AD from diverting to a fuel station mid-run (`onRouteToRefuel`, [V: `ai/api_autodrive_states.md`]).
7. Settle watch, per frame: `state = "placed"`, then `"settled"` once `root:getLastSpeed() < 0.5` km/h for 1.0 s continuously; `"error"` with `not settled` after 10 s.
8. On `settled`, record the pose: root position error (m) against the target, root yaw error (deg, from `localDirectionToWorld(root.rootNode, 0, 0, 1)`), and each attached implement's yaw error against the root heading.

### 4.2 `vehicle.buy` (free spawn)

Attributes: `xmlFilename`, optional `configs` (`"motor=2;wheel=1"`), `x`, `z`, `heading`, `value` (label).

1. `storeItem = g_storeManager:getItemByXMLFilename(xmlFilename)`; refuse if nil or not `StoreItemUtil.getIsVehicle`.
2. `data = VehicleLoadingData.new()`; `setStoreItem(storeItem)`; `setConfigurations(parsed configs)` if any; **then** `setPosition(x, nil, z, 0.5)` and `setRotation(0, math.rad(heading), 0)`; `setPropertyState(VehiclePropertyState.OWNED)`; `setOwnerFarmId(g_currentMission:getFarmId())`; `load(cb)`.
3. Entry state `"pending"` until the callback. On `VehicleLoadingState.OK`: state `"spawned"`, list every loaded vehicle (`id` = rootNode, `netId`, `name`, `xml`), mark the root (the one with no attacher vehicle) and remember all of them in `FarmMonitor.campaignSpawned` (session-only set). Then run the settle watch of 4.1 step 7. Otherwise state `"error"`.
4. Bundles are allowed: the loader attaches bundle items itself [V: `attacherInfo` at `VehicleLoadingData.lua:92`; the attach itself U].

### 4.3 `vehicle.delete`

Attributes: `uniqueId`, `netId`, optional `mode="force"`.

Resolve the root, refuse if the player is inside, stop AD if active, then `delete()` every vehicle of the chain. Without `force`, refuse any vehicle that is not in `FarmMonitor.campaignSpawned`. State `"deleted"`.

### 4.4 `vehicle.listStore`

No attributes. Writes `campaign/storeVehicles.json`: every store item with `StoreItemUtil.getIsVehicle`, `showInStore`, and a type entry having both `drivable` and `motorized`, with `name`, `xml`, `category`, `brand`, `price`, `isMod`, `bundle` (bool). Spread over frames, 20 items per frame. State in `ops.json`: `"listing"` then `"listed"` with a count.

### 4.5 `campaign/ops.json`

```json
{"at": "2026-12-02 18:04:11",
 "ops": [{"id": "1779…", "cmd": "vehicle.place", "state": "settled", "error": null,
          "root": {"id": "471894", "netId": "131", "name": "VNX 300"},
          "vehicles": [{"id": "471894", "netId": "131", "name": "VNX 300", "xml": "data/vehicles/…xml", "isRoot": true}],
          "pose": {"x": 1548.5, "z": -1179.0, "headingDeg": 0.0,
                   "errM": 0.04, "yawErrDeg": 0.3, "implYawErrDeg": [1.2]},
          "settleMs": 1450}]}
```

The last 50 entries are kept. Written on every state change, with `FarmMonitor:writeJSON` [V: used by `ADRecorder.lua:166`].

## 5. Go server

- The five attributes of section 4 are passed through `jsonCommand` → `xmlCommand` (GO:server.go:596-656, 528-548), `omitempty`.
- `GET /api/campaign/ops` returns `campaign/ops.json` as is (404 if absent), and `GET /api/campaign/store` returns `campaign/storeVehicles.json`. Read-only, so `guardWrites` is not involved; a local script without an `Origin` header is accepted by the write guard anyway [V: GO:origin_guard.go `sameOrigin`].
- No campaign logic in Go.

## 6. Campaign runner (Python)

### 6.1 Why Python and not Go

The runner is test tooling that Géraud and the agents iterate on, next to `~/autodrive-archive/analysis/analyse.py`, which is Python too. It needs no UI and no long-lived state in the dashboard server. In Go it would need a state machine in the server, an API and a dashboard panel to be usable, for no gain. Python stdlib only (`urllib`, `json`, `xml.etree`, `argparse`), so it runs anywhere without a venv.

Location: `tools/ad_campaign/run_campaign.py`, tests in `tools/ad_campaign/tests/` (`unittest`), wired into `tests/run-all.sh` as `python3 -m unittest discover tools/ad_campaign/tests`.

### 6.2 Campaign file (JSON)

```json
{
  "name": "curves-v1",
  "server": "http://localhost:8080",
  "adConfig": "~/FS25/savegame3/AutoDrive_config.xml",
  "lanes": ["R5 dense", "R10 dense", "R10 safe", "Hairpin dense"],
  "vehicles": [
    {"label": "VNX300", "owned": {"name": "VNX 300", "nth": 1}},
    {"label": "VNX300+trailer", "owned": {"name": "VNX 300", "nth": 2}},
    {"label": "Fendt942", "store": "data/vehicles/fendt/vario900/vario900.xml", "configs": {"motor": 3}}
  ],
  "parallel": 4,
  "leadInM": 0,
  "refill": true,
  "settleTimeoutS": 20,
  "runTimeoutS": 300,
  "parking": {"origin": [1700, -1300], "headingDeg": 0, "spacingM": 15, "slots": 8},
  "out": "~/autodrive-archive/campaigns"
}
```

- `lanes` lists lane names without the `TT ` prefix, or `"*"` for all lanes found.
- `owned` matches a vehicle of `vehicles.json` (root vehicles only) by exact `name`; `nth` (1-based, ordered by `id`) disambiguates duplicates. A missing match makes the runner stop before the first run.
- `store` vehicles are spawned by `vehicle.buy` at their first lane, kept for all their lanes, then deleted.
- `parking` is a row of slots where a vehicle waits between runs, so that it never sits on a lane end while another vehicle drives that lane.

### 6.3 Scheduling

- The run list is every (vehicle, lane) pair, vehicle-major.
- At most `parallel` (≤ 4, the recorder cap) runs at a time, never two on the same lane, never one vehicle in two runs. A free slot takes the first pending run whose vehicle and lane are both free.
- At most 4 spawned vehicles exist at once; a store vehicle is deleted after its last run.

### 6.4 One run

1. **Place.** `vehicle.place` (or `vehicle.buy` for the first run of a store vehicle) at the lane start minus `leadInM`, heading of the lane, `refill`. Wait for `ops.json` state `settled` (timeout `settleTimeoutS`). On error: outcome `place_failed`, park, next.
2. **Arm.** `recorder.start` `mode="auto"`, `value` = label `<vehicleLabel>-<lane>` sanitised to `[A-Za-z0-9_-]`, 40 characters max (REC §2.6).
3. **Configure.** `autodrive.configure` `mode="1"` (DriveTo) `marker1=<end marker index>`. Wait until `vehicles.json` shows `adDestination` equal to the end marker name (timeout 10 s).
4. **Start.** `autodrive.startStop mode="start"`. Wait until the recorder status shows the vehicle `recording` (timeout 15 s, else outcome `start_failed`).
5. **Drive.** Wait until `/api/recordings` lists a new pair with this label and `startedAt` after step 1, or `runTimeoutS`. On timeout: `autodrive.startStop stop`, then wait for the pair (endReason `stop`), outcome `timeout`.
6. **Collect.** `recorder.stop` (disarm), download `.csv` and `.json` into the run folder, compute the outcome (6.5).
7. **Park.** `vehicle.place` to the vehicle's parking slot, unless it moves to its next lane at once or is deleted.

Commands are at-most-once (the Lua side deletes `commands.xml` before processing it [V: FM:6213-6214]). The runner never trusts delivery: each step waits for its observable effect, and re-sends an idempotent command (`place`, `configure`, `recorder.stop`) once if nothing is seen within 5 s. `vehicle.buy` is re-sent only if `ops.json` has no entry for its id after 10 s.

### 6.5 Outcome and results index

Output folder: `<out>/<name>/<YYYY-MM-DD_HHMMSS>/` with `campaign.json` (copy), `lanes.json` (resolved geometry), `runner.log`, `recordings/` (downloaded pairs), `results.jsonl` and `results.csv`, one row per run:

| Field | Meaning |
|---|---|
| `run`, `vehicle`, `vehicleName`, `xml`, `lane`, `label` | identity |
| `recording` | recording name, or empty |
| `outcome` | `reached` (last AD-active sample within 5 m of the end waypoint) \| `stopped_short` \| `timeout` \| `ad_error` (header `errors` or `adError` seen) \| `place_failed` \| `start_failed` \| `aborted` |
| `routeMatchesLane` | the first waypoint of `routes[0]` is the lane's start waypoint |
| `placeErrM`, `placeYawErrDeg`, `implYawErrMaxDeg` | from `ops.json` |
| `settleS`, `durationS`, `endDistM`, `endReason` | timings and end |

The runner writes each row as soon as the run ends, so an interrupted campaign keeps its results. `--resume <folder>` skips the runs already in `results.jsonl`.

## 7. Performance budget

- Lua: the settle watch costs at most 4 speed reads per frame while a placement is pending, nothing otherwise. The teleport itself and a spawn are one-off. Listing the store is on demand.
- Runner: polls `/api/campaign/ops`, `/api/recordings` and `/api/data` once per second. `/api/data` is the largest; if it proves heavy, the runner reads only `vehicles` through the existing SSE stream instead (open point).

## 8. Failure modes

| Failure | Detection | Handling |
|---|---|---|
| `teleportVehicle` absent or different in FS25 | refusal `teleportVehicle missing`, or pose errors in `ops.json` | section 10 fallback decision |
| Vehicle lands in the air or sinks (lane on a placeable, not terrain) | `errM` or settle failure | `place_failed`; the test-track lanes are on terrain [M] |
| Trailer kept at an angle | `implYawErrMaxDeg` > 5° | run proceeds, flagged in results |
| Vehicle still rolling | settle timeout | `place_failed` |
| AD picks another route (not along the lane) | `routeMatchesLane = false` | run kept, flagged |
| AD diverts to refuel or repair | recorder `ad` flags | `refill` prevents fuel; damage is not repaired (out of scope) |
| AD never starts (no helper available, marker wrong) | step 3/4 timeouts | `start_failed` |
| Vehicle stuck on the lane | `runTimeoutS` | stop AD, `timeout` |
| Game paused or minimised (no `update`) | no change in `ops.json`/recorder status for 30 s | runner pauses its timers and logs; aborts after 10 min |
| Recording rotated away before download | pair missing | runner downloads right after each run; never more than 4 pending pairs |
| Player inside a vehicle | refusal | runner logs and stops; Géraud must stay on foot |
| Spawned vehicle has no `vehicle.ad` | `autodrive.configure` error | `start_failed`, the model is skipped for the remaining lanes |
| Game saved during the campaign | spawned vehicles are saved too | runner deletes them at the end; `--cleanup` deletes leftovers by `ops.json` history |

## 9. Acceptance criteria

### 9.1 Automated

Lua (`tests/lua/test_campaign_commands.lua`, stubbed mission and vehicles):

1. `vehicle.place` with `heading="90"` calls `teleportVehicle(root, x, z, π/2)` on the **root** vehicle when given an implement's id.
2. `vehicle.place` refuses (and writes `error` in `ops.json`) on a pure client, when the player is inside, when another AI job is active, and when `teleportVehicle` is missing.
3. `vehicle.place` with AD active calls `stopAutoDrive` and teleports on the next frame.
4. The settle watch moves `placed` → `settled` after 1.0 s below 0.5 km/h, and → `error` after 10 s above it.
5. `vehicle.buy` calls `setStoreItem` before `setRotation`, passes `math.rad(heading)`, parses `configs`, and reports every loaded vehicle with the root marked.
6. `vehicle.delete` refuses a non-spawned vehicle without `force`, and deletes the whole chain otherwise.
7. `vehicle.listStore` keeps only vehicle items with `drivable` and `motorized`, at most 20 per frame.
8. `ops.json` keeps the last 50 entries.

Go: the five attributes reach `commands.xml`; `/api/campaign/ops` and `/api/campaign/store` serve the files and 404 when absent.

Python (`tools/ad_campaign/tests/`, fixture = a trimmed copy of savegame3's `AutoDrive_config.xml`, which holds AD route data only):

9. Lane extraction returns the 14 lanes with the positions and headings of section 3.
10. The scheduler never runs two runs on one lane or one vehicle at once, and never more than `parallel`.
11. Against a fake server, a run sends place → recorder.start → configure → start → recorder.stop → place(parking) in that order, and classifies `reached`, `timeout`, `place_failed`, `start_failed`.
12. Labels are sanitised and cut to 40 characters; results rows are appended as runs end; `--resume` skips finished runs.

### 9.2 In-game validation protocol (savegame3, Géraud on foot)

Each step is done once, from the dashboard machine with `curl` or the runner's `--step` mode, and its result is noted in this spec.

- **V1 teleport exists.** `vehicle.place` an owned tractor to `TT R5 dense start`, heading 0. Expected: `settled`, `errM < 0.5`, `yawErrDeg < 2`. Verifies `teleportVehicle` [U → V].
- **V2 implements.** Same with a tractor + trailer combination standing straight. Expected: still coupled, `implYawErrMaxDeg < 5`, trailer behind the tractor on the lane.
- **V3 one manual run.** Runner `--step` on that combination and `R10 dense`. Expected: one recording, outcome `reached`, `routeMatchesLane = true`.
- **V4 spawn.** `vehicle.buy` of one store tractor at `TT R20 dense start`. Expected: `spawned`, then `settled`; the tractor has AD (the AD panel shows in the dashboard). Verifies the `vehicle.ad` assumption [U → V].
- **V5 delete.** `vehicle.delete` of the spawned tractor; then `vehicle.delete` without `force` on an owned vehicle. Expected: first deleted, second refused; money unchanged.
- **V6 store listing.** `vehicle.listStore`. Expected: the file lists tractors, trucks and harvesters, no trailers; note the hitch duration.
- **V7 parallel.** A 4-vehicle × 4-lane campaign. Expected: 16 rows, 16 recordings downloaded, no lane shared at the same time.
- **V8 unattended.** The same campaign with the game window in the background. Expected: it completes; if the game pauses on focus loss, the runner logs the pause.

## 10. Scope

In scope:

- Lua: `vehicle.place`, `vehicle.buy`, `vehicle.delete`, `vehicle.listStore`, `campaign/ops.json`, `campaign/storeVehicles.json`, parser attributes.
- Go: five pass-through attributes, two read-only routes.
- Python runner, campaign file, results index, unit tests, `run-all.sh` wiring.

Out of scope:

- Real purchase and sale with money (`BuyVehicleEvent`, `SellVehicleEvent`).
- Coupling implements by command (spawning a tractor and a trailer separately and attaching them). Combinations are tested as owned, pre-coupled vehicles, or as store bundles.
- Straightening a trailer that stands at an angle.
- Setting AD options per run (speed limits, corner speed). The header records them (REC §3.2); a later spec can add them.
- Repairing damaged vehicles, multiplayer, dashboard UI for campaigns, automatic analysis (the results index feeds `analyse.py` by hand).

Lots:

1. `vehicle.place` + `ops.json` + Go attributes and route + runner on owned vehicles. Validated by V1-V3, V7, V8.
2. `vehicle.buy`, `vehicle.delete`, `vehicle.listStore` + runner store vehicles. Validated by V4-V6.

## 11. Open points

- **Fallback if `teleportVehicle` differs in FS25.** Decision now: no fallback code in lot 1. If V1 or V2 fails, port the FS22 algorithm (L22 `FSBaseMission.lua:3167-3245`) into `vehicle.place`, using only the FS25 functions verified in 2.1, and test it the same way.
- **Placement reference point.** Teleport puts the vehicle's origin on the target, spawn centres the vehicle on it (`centerVehicle`). Both are close enough for AD to take the lane start as first waypoint; `leadInM` exists if V3 shows otherwise.
- **Same-tick configure and start.** The runner waits one observation between `autodrive.configure` and `autodrive.startStop` because it is not verified that AD accepts both in the same frame [U].
- **`/api/data` weight** for 1 Hz polling (section 7).

## 12. Implementation notes (lot 1, 2026-12-02)

Lot 1 is implemented on `feat/ad-test-campaign`: `FS25_FarmMonitor/CampaignOps.lua`, `Server/campaign.go`, `tools/ad_campaign/`. Where it differs from or adds to the sections above:

- **Go.** Lot 1 passes `heading` and `refill` only, and serves `GET /api/campaign/ops`. `xmlFilename`, `configs` and `GET /api/campaign/store` come with lot 2, with the commands that use them.
- **ops.json entries.** States are `received`, `stopping` (AD stopped, teleport next frame), `placed`, `settled`, `error`. Entries also carry `target` and `refilled` (number of fuel units topped up). A re-sent command id replaces its entry; a new placement of a vehicle that is still settling ends the older entry with `superseded by <id>`. AD being active is not "another AI job" even though `getIsAIActive()` is true then.
- **Campaign vehicles.** Besides `owned {name, nth}`, a vehicle can be given by `id` and/or `netId` from `vehicles.json`. Both are session handles: a stale pair (id and netId disagree) is refused. `store` vehicles are refused until lot 2.
- **Server.** Default `http://localhost:8091`. The runner polls `/api/vehicles` (vehicles.json only), `/api/campaign/ops` and `/api/recordings` once per second, and reads `/api/data` once for the AD markers. This settles the `/api/data` weight open point.
- **Output folder.** `<out>/<YYYY-MM-DD_HHMMSS>_<name>/`, plus `vehicles_start.json` (each vehicle's pose before the campaign) used by `--cleanup`.
- **Pause.** The game counts as paused when `vehicles.json`'s `timestamp` has not changed for 30 s. Run timers only advance while the game runs; the campaign aborts after 10 min of pause.
- **Parking.** When a run ends, the vehicle goes straight to its next lane if that lane is free; otherwise it parks in its slot (`parking`, slot = vehicle order). `--cleanup FOLDER` stops AD, disarms the recorder and places every vehicle back at its pre-campaign pose. The default parking row (1700, -1300) is not checked against the terrain [U].
- **Outcome.** `routeMatchesLane` is true when every waypoint of AD's first route lies on the lane path (start node, then first outgoing waypoints up to the end node), in path order, ends at the lane end, and starts within 30 m of the lane start. AD drops the waypoints next to the vehicle [V: recording `2026-12-02_180030_Vario1050solo-R5_dense`, route 3..28 on lane 1..28]. `ad_error` comes from `adError` seen in `vehicles.json` during the drive; the recorder header's `errors` (guarded reads) go to a separate `recorderErrors` count, because they are not AD errors.
- **Straight implements.** V2 showed that `teleportVehicle` keeps each implement's angle to the root (trailer bent 35°, `implYawErrDeg` 34.7). A vehicle with implements is therefore placed with FS22 `teleportVehicle`'s steps (detach, remove from physics, place, add to physics, re-attach) [V: L22 `FSBaseMission.lua:3167-3249`], every implement put on the target heading with its input attacher joint on its parent's attacher joint (`jointTransform`), recursively, and re-attached like a savegame load: `attachImplement(obj, input, joint, true, nil, moveDown, true, true)` [V: call pattern at L25 `AttacherJoints.lua:667, 2931`; the body of `attachImplement` is not in the mirror, U]. The base game's own "place on a joint" code is the additional-attachment loader (L25 `AttacherJoints.lua:2905-2933`), which places from the joint transform and attaches without smooth attach; it was not reused as is because its heading comes from the joint's local X axis, a convention of additional attachments only. Lone vehicles keep `teleportVehicle`. `implYawErrDeg` lists the straightened implements (additional attachments excluded).
- **Recorder cap.** Vehicles armed by someone else count against the recorder's 4-vehicle cap: the runner lowers `parallel` accordingly, and refuses to start when none is left. A campaign vehicle armed with another label is disarmed and re-armed with the run label.
- **`--step`** runs the first (vehicle, lane) pair of the plan only, with `parallel` 1.
