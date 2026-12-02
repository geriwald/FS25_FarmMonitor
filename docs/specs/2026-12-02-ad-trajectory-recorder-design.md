# AutoDrive trajectory recorder (debug module)

Date: 2026-12-02 (revised 2026-12-02, see "Revisions"). Status: design, awaiting validation. Branch: `integration` only (debug module, not for upstream PRs).

## Summary

FarmMonitor gains a recorder that captures, frame by frame, how a vehicle driven by AutoDrive (AD) actually moves: tractor pose and speed, steering, each trailer's pose, and AD's own internal driving variables. The user arms a vehicle from the dashboard. The mod buffers samples in memory and writes one CSV plus one JSON header per drive into `modSettings/FS25_FarmMonitor/recordings/`. The Go server lists and serves these files. Nothing is analysed here: the files feed (1) the diagnosis of why vehicles leave the AD trace and (2) the later calibration of the editor's offline simulator.

Key decisions in one place:

- Sampling is **every frame**, not 20 Hz, because Finding A (AD's corner speed limit reaching the motor on one frame out of four) is invisible or aliased at 20 Hz.
- Samples are kept as preformatted CSV lines in memory; the file is written after stop, spread over a few frames, and the JSON header is written last as the commit marker.
- Recorder off costs one table check per frame. Recorder on stays under 0.1 ms per recorded vehicle per frame (measured, not assumed).
- Singleplayer and MP host only. At most 4 armed vehicles, 60 000 samples per recording, 50 recordings kept on disk.

## Sources and verification tags

- **[V: …]** verified by reading the cited file. `RN §x` = research note `/home/geraud/code/AutoDrive_Course_Editor/docs/notes/2026-12-02-autodrive-speed-and-steering-research.md`, which itself cites AD 3.0.1.4 sources (`DPM` = `DrivePathModule.lua`, `SDM` = `SpecialDrivingModule.lua`, `ADU` = `AutoDriveUtilFuncs.lua`) and the base-game Lua mirror. `FM:n` = `FS25_FarmMonitor/FarmMonitor.lua` line n on `integration` at 05477e2. `GO:file:n` = `Server/file` line n.
- **[U]** unverified: plausible, not read in any source, must be checked by the first in-game run (protocol step P0).
- **[M]** reasoning or general knowledge, not from a file.

## 1. Problem

Vehicles driven by AD on traces drawn by the editor cut inside curves, enter curves too fast for their turning radius, drag trailers inside, and fail reverse-parking manoeuvres. The research note explains the likely causes from code reading (node-angle-based corner speed, 20-node braking window, 1-in-4-frame speed limit, trailer off-tracking, reverse PD with 9 m switching) [V: RN §1.2, §1.5, §2]. None of this is measured in game yet. Two needs follow:

1. **Diagnosis.** Confirm or refute each cause with real data: where the tractor and the trailer really went relative to the waypoints, at what speed, with which AD speed limit on each frame.
2. **Calibration.** The offline simulator (RN §4) needs a few constants that only the game can give: max deceleration, grip proxy, and confirmation of the steering law.

FarmMonitor's vehicle export is far too coarse for this: it samples every 2 s (`FarmMonitor.vehicleInterval = 2000`, FM:14) and rounds positions to 0.1 m (FM:2745-2747). At 50 km/h a vehicle moves 28 m between samples [V: RN §5].

## 2. Decisions

### 2.1 Placement and scope of the module

- The recorder lives in FarmMonitor, on the `integration` branch, as a debug module. It is never proposed upstream.
- It works only where the mod runs on the process that simulates the vehicle: singleplayer and MP host (`g_server ~= nil and g_client ~= nil`). On a pure MP client or a dedicated server, `recorder.start` is refused and the refusal is reported in the status file. Reason: AD's driving modules run on the server; on a client the AD fields are absent or stale and the pose is interpolated [M]. The existing `FarmMonitorADCommandEvent` forwarding (FM:139-191) is **not** used for recorder commands.
- Recording requires the vehicle to exist and to belong to the player's farm. AD is not required for manual recording (a human-driven reference run is useful), but all AD columns are then empty.

### 2.2 Sampling rate: every frame

The recorder samples on every call of `FarmMonitor:update(dt)` while at least one vehicle is recording.

Justification:

- AD runs `followWaypoints(dt)` every frame and lowers its speed limit only on frames where `(g_updateLoopIndex + vehicle.id) % 4 == 0` [V: RN §1.1, DPM 287; `PERF_FRAMES_HIGH = 4`]. A 20 Hz sampler on a 60 fps game samples every third frame, which beats against the four-frame cycle and shows a false pattern. A 20 Hz sampler on a variable frame rate is worse. Only a per-frame sample shows the cycle directly in the `ad_speed_limit` column, which is the point of Finding A.
- Steering moves by `dt × 0.004` of `rotatedTime` per frame under AD [V: RN §1.4, DPM 52-53]. Per-frame samples let the simulator replay the exact steering rate.
- The cost is acceptable (section 7). The file size is acceptable: about 280 bytes per row, so about 17 KB per second at 60 fps and about 10 MB for 10 minutes [M].
- `FarmMonitor:update(dt)` is called once per game frame while the mission runs and is not called while the game is paused [V: FM:352-360 comment on pause; the incremental soil export at FM:719-724 already relies on one call per tick]. That the call is exactly once per rendered frame is [U]; the CSV carries `dt_ms` and a frame index, so any deviation is visible.
- Ordering caveat: FarmMonitor's `update` may run before or after the vehicle's own update in the same frame [U]. Recorded AD fields are therefore "the values AD left after its last `followWaypoints`", possibly one frame behind the pose. The header records this as a known limitation; analysis must allow a one-frame shift.

### 2.3 Recording modes

- **Manual.** `recorder.start` with `mode="manual"` starts recording at once. `recorder.stop` ends it.
- **Auto.** `recorder.start` with `mode="auto"` arms the vehicle. Recording starts on the frame where `vehicle.ad.stateModule:isActive()` goes from false to true, and stops when it goes back to false, plus a 2 s tail so the final roll-out and braking are captured. Each AD drive gives one recording. The vehicle stays armed for the next drive until `recorder.stop` disarms it. `isActive()` is already read by FarmMonitor [V: FM:2601].
- In auto mode, if AD is already active at arming time, recording starts at once with `startReason = "armedWhileActive"`.
- At most **4** vehicles can be armed or recording at the same time. A fifth `recorder.start` is refused with a status error.

### 2.4 Buffering and writing

- Each sample is formatted once with `string.format` into one CSV line and appended to a Lua array. No per-sample table of numbers is kept. Reason: a line is about 280 bytes; a Lua table of 40 numbers costs more memory and more GC work [M].
- Nothing is written to disk per frame. Two small exceptions are allowed and bounded: the status file (section 5.3) is rewritten at most once per second while something is armed, and on state changes.
- **On stop**, the CSV is written in chunks of 5 000 lines per frame (`table.concat` of the chunk, one `file:write`), so a 60 000-line recording takes 12 frames instead of one long hitch. The file is opened once in `"w"` mode, kept open across these frames, and closed at the end. The JSON header is written **after** the CSV is closed; a recording is complete only when its `.json` exists. The Go server lists only complete pairs.
- Rationale for chunking: writing 10 MB in one frame may stall the game for tens of milliseconds [M]. This keeps the Lead's rule "never write per frame while recording", and adds that the post-stop write is spread over frames.
- If `io.open` fails, the buffer is dropped, the error goes to the status file and the game log, and no partial pair is left.

### 2.5 Caps and rotation

- **Per recording:** 60 000 samples (about 16 minutes at 60 fps). On reaching the cap the recording stops with `endReason = "capReached"`. In auto mode the vehicle stays armed, but no new recording starts until AD stops and restarts.
- **Total memory:** if the sum of all in-memory buffers exceeds 30 MB (estimated from line lengths), the largest recording stops with `endReason = "memoryCap"`.
- **On disk:** Lua keeps `recordings/index.json`, the list of pairs it wrote, oldest first. After each successful write, while the index holds more than **50** pairs, Lua deletes the oldest pair with `deleteFile` [V: `deleteFile` used at FM:6201] and rewrites the index. Lua never deletes a file that is not in its own index, so a recording the user renamed or copied in the folder is safe.

### 2.6 File naming

`recordings/<YYYY-MM-DD>_<HHMMSS>_<label>.csv` and `.json`, with the date from `getDate("%Y-%m-%d_%H%M%S")` [V: `getDate` used at FM:358 with another format].

- `label` is the user label from the command, or, if empty, the vehicle name. It is sanitised to `[A-Za-z0-9_-]`, other characters become `_`, and it is cut to 40 characters.
- If the name already exists (two vehicles stopping in the same second), `_2`, `_3`… is appended.
- Recordings are not split per savegame on disk; the header carries `savegameId` and `mapName`.

### 2.7 Guarded reads

Every read of a vehicle, AD or engine field goes through a guarded accessor: nil-safe navigation for fields, `pcall` for method and engine calls. A nil or failing read writes an empty CSV cell. The header lists, per column, the share of samples where the value was present, and the first 10 distinct error messages. The first in-game run (P0) decides from this list which fields are really reachable from FarmMonitor's sandbox, because cross-mod access to `drivePathModule` and `specialDrivingModule` is unverified [U; RN §5 and "Open points"]. Access to `vehicle.ad.stateModule`, `vehicle.ad.specialDrivingModule.isBlocked`, `vehicle.ad.trailerModule` and `vehicle.ad.settings` is already done by FarmMonitor and works [V: FM:2598-2735, ai/api_autodrive_states.md].

## 3. Data format

### 3.1 CSV: one row per sample

Comma-separated, `.` as decimal separator, header line first, UTF-8, `\n` line ends. An empty cell means "not available on this frame". Booleans are `0`/`1`. Positions in metres (3 decimals), angles in radians (4 decimals) unless stated, speeds in km/h (2 decimals).

The "pose node" is the vehicle's AI steering node (`vehicle:getAISteeringNode()`), because AD steers and measures from it [V: RN §1.1 step 3, DPM 349-352]. If that call fails, the root node is used and the header says so in `vehicle.poseNode`.

Heading convention: `heading = atan2(dx, dz)` of the node's forward vector `localDirectionToWorld(node, 0, 0, 1)` in world X/Z. This is the raw world yaw, **not** the map-display `rot` used in `vehicles.json` (`-getYRotationFromDirection(dx, dz) + π`, FM:2314).

| # | Column | Unit | Source | Status |
|---|---|---|---|---|
| 1 | `t_ms` | ms | sum of `dt` since start (pauses add nothing) | [V: dt passed to `update`, FM:487] |
| 2 | `dt_ms` | ms, 2 dp | `dt` of this frame | [V] |
| 3 | `frame` | int | `g_updateLoopIndex` if readable, else FarmMonitor's own frame counter; header says which | `g_updateLoopIndex` used by AD [V: DPM 287], readable from FarmMonitor [U] |
| 4-6 | `x`, `y`, `z` | m | `getWorldTranslation(poseNode)` | [V: ai/api_vehicles.md "Position & Rotation"] |
| 7 | `heading` | rad | see above | [V: `localDirectionToWorld`, ai/api_vehicles.md] |
| 8 | `speed_kmh` | km/h, signed | `vehicle:getLastSpeed()` times the sign of `vehicle.movingDirection` (negative when reversing) | `getLastSpeed` [V: FM:2451-2454]; `movingDirection` exists [V: ai/api_vehicles.md, spec_drivable]; its sign convention [U] |
| 9 | `moving_dir` | -1/0/1 | `vehicle.movingDirection` raw | [U values] |
| 10 | `rot_time` | raw, 4 dp | `vehicle.rotatedTime` (steering time, not an angle) | field exists [V: RN §1.2, Base `Wheels.lua` 1747] |
| 11 | `steer_rad` | rad | mean `steeringAngle` of steerable wheels in `vehicle.spec_wheels.wheels` | computed in Base `Wheels.lua` 1747-1749 [V: RN §1.4]; field name on the wheel object [U] |
| 12-14 | `i1_x`, `i1_z`, `i1_heading` | m, m, rad | implement slot 1 reference node (see 3.2 `rig`) | [U: reference node choice, see 3.2] |
| 15-17 | `i2_x`, `i2_z`, `i2_heading` | | implement slot 2 | [U] |
| 18-20 | `i3_x`, `i3_z`, `i3_heading` | | implement slot 3 | [U] |
| 21 | `ad_active` | 0/1 | `stateModule:isActive()` | [V: FM:2601] |
| 22 | `ad_route` | int | index into header `routes[]` (0 when no route) | derived |
| 23 | `ad_wp` | int | `drivePathModule.currentWayPoint` | name [V: RN §5]; readable [U] |
| 24-25 | `ad_target_x`, `ad_target_z` | m | `drivePathModule.targetX`, `.targetZ`, set every frame | [V: RN §5, DPM 348]; readable [U] |
| 26 | `ad_speed_limit` | km/h | `drivePathModule.speedLimit` | [V: DPM 283-336]; readable [U] |
| 27 | `ad_accel` | -1..1 | `drivePathModule.acceleration` (AD's throttle/brake command) | [V: DPM 283, 362-371]; readable [U] |
| 28 | `ad_max_angle` | raw as stored | `drivePathModule.maxAngle` | [V: DPM 594-595]; unit (deg expected) [U] |
| 29 | `ad_max_angle_speed` | km/h | `drivePathModule.maxAngleSpeed` | [V: DPM 594-595]; readable [U] |
| 30 | `ad_lookahead_dist` | m | `drivePathModule.distanceToLookAhead` | [V: DPM 453-461]; readable [U] |
| 31 | `ad_reversing` | 0/1 | `drivePathModule.isReversing` | name [V: RN §5]; readable [U] |
| 32-33 | `rev_target_x`, `rev_target_z` | m | `specialDrivingModule.reverseTarget` (x, z of the table) | name [V: RN §5]; structure [U] |
| 34 | `rev_angle_to_trailer` | raw | `specialDrivingModule.angleToTrailer` | name [V: RN §5]; unit [U] |
| 35 | `rev_angle_to_point` | raw | `specialDrivingModule.angleToPoint` | name [V: RN §5, SDM 475-566]; unit [U] |
| 36 | `ad_blocked` | 0/1 | `specialDrivingModule.isBlocked` | [V: FM:2671-2672] |
| 37 | `on_field` | 0/1 | first return value of `FSDensityMapUtil.getFieldDataAtWorldPosition(x, y, z)` at the pose node, the call `AutoDrive.checkIsOnField` makes; empty when the function is missing | call [V: paint note, "How AutoDrive decides"]; AD's own probe point may differ from the pose node [U]. Added in schema `/2`. |

Rules:

- Columns 32-35 are read only when `ad_reversing = 1`, to save cost on forward frames.
- Column order is frozen. New columns are appended at the end and the schema version goes up: `fm-ad-recording/1` has columns 1-36, `fm-ad-recording/2` adds column 37 `on_field`.
- Trailers are limited to three slots, which covers tractor + trailer + dolly/second trailer. Extra implements are listed in the header with `slot: null` and are not sampled.
- Implements: only `x`, `z` and heading are sampled because this phase is flat ground. The tractor keeps `y` so a later relief phase can check whether "flat" was really flat.

### 3.2 JSON header: one per recording

Written after the CSV is closed. Field values that could not be read are `null`; the corresponding key is listed in `unavailable`.

```json
{
  "schema": "fm-ad-recording/2",
  "csv": "2026-12-02_153012_curve-R10.csv",
  "label": "curve-R10",
  "mode": "auto",
  "startReason": "adStarted",
  "endReason": "adStopped",
  "startedAt": "2026-12-02T15:30:12",
  "endedAt": "2026-12-02T15:31:40",
  "durationMs": 88140,
  "samples": 5288,
  "meanFps": 60.0,
  "maxDtMs": 41.7,
  "framesSource": "g_updateLoopIndex",
  "knownLimitations": ["AD fields may lag the pose by one frame"],

  "game": {
    "savegameId": "…",
    "mapName": "…",
    "timeScale": 1,
    "farmMonitorVersion": "0.4.16.x",
    "autoDriveVersion": "3.0.1.4"
  },

  "vehicle": {
    "name": "…", "typeName": "…", "configFileName": "…",
    "rootNodeId": "471894", "netId": "12345",
    "adPerfKey": 17,
    "poseNode": "aiSteeringNode",
    "poseNodeOffset": {"x": 0.0, "y": 0.0, "z": -1.2},
    "massT": 7.4,
    "sizeLength": 5.2, "sizeWidth": 2.6,
    "maxRotation": 0.698, "maxRotTime": 1.1, "minRotTime": -1.1,
    "maxTurningRadius": 6.5,
    "aiSteeringSpeed": 0.004,
    "accelerationLimit": 2.0,
    "maxForwardSpeedKmh": 50,
    "wheels": [
      {"x": 0.95, "z": 2.8, "radius": 0.75, "steerable": true}
    ]
  },

  "rig": [
    {"slot": 1, "name": "…", "typeName": "…", "configFileName": "…",
     "attachedToSlot": 0, "refNode": "steeringCenterNode",
     "wheels": [{"x": 0.9, "z": -0.1, "radius": 0.6, "steerable": false}]}
  ],

  "ad": {
    "mode": 1,
    "firstMarker": {"index": 22, "name": "Garage 1"},
    "secondMarker": null,
    "speedLimitKmh": 50,
    "fieldSpeedLimitKmh": 20,
    "cornerSpeed": {"index": 4, "value": 1.0},
    "minLookAhead": 5.6,
    "minDistance": 1.9,
    "settingsRaw": {"cornerSpeed": 4}
  },

  "routes": [
    {"index": 1, "startMs": 0, "waypoints": [
      {"i": 1, "id": 1043, "x": 120.5, "y": 88.1, "z": -340.2,
       "reverseToNext": false, "flags": 0}
    ]}
  ],

  "columns": [
    {"name": "ad_speed_limit", "unit": "km/h", "available": 1.0}
  ],
  "unavailable": ["rev_angle_to_trailer"],
  "errors": ["drivePathModule: attempt to index nil"]
}
```

Field sources and status:

| Field | Source | Status |
|---|---|---|
| `vehicle.adPerfKey` | `vehicle.id`, used by AD for its 1-in-4 frame selection; lets analysis compute which frames are AD "perf frames" | [V: DPM 287]; readable [U] |
| `poseNodeOffset` | pose node position in root-node local space (`worldToLocal`) | [U] |
| `massT` | `vehicle:getTotalMass(false)` (tonnes [M]) | method [V: ai/api_vehicles.md]; argument meaning [V: RN §1.2] |
| `sizeLength`, `sizeWidth` | `vehicle.size.length/width` | [V: RN §4 table]; FarmMonitor already has `FarmMonitor.vehicleSize` (FM:4240) |
| `maxRotation`, `maxRotTime`, `minRotTime`, `maxTurningRadius` | vehicle fields, may be nil | [V: RN §4, Base `Wheels.lua` 1153-1155] |
| `aiSteeringSpeed` | `vehicle.spec_aiJobVehicle.aiSteeringSpeed` | [V: RN §4] |
| `accelerationLimit`, `maxForwardSpeedKmh` | `spec_motorized.motor.accelerationLimit`, `motor:getMaximumForwardSpeed()` | [V: RN §4]; unit of the second [U] |
| `wheels[]` | each wheel's position in pose-node local space, radius, steerable flag, from `spec_wheels.wheels[i]` | field layout [U]. This replaces a "wheelbase" number: the simulator derives the wheelbase and AD's look-ahead basis from it (ADU 112-127) |
| `rig[]` | attached implements, walked recursively with `getAttachedImplements()` | [V: ai/api_vehicles.md] |
| `rig[].refNode` | the implement's `steeringCenterNode` if present, else `components[1].node`, mirroring AD's reverse reference point | [V: RN §2, SDM 381-473]; field names [U] |
| `ad.mode`, markers | `stateModule:getMode()`, `.firstMarker`, `.secondMarker` | [V: FM:2602-2606, ai/api_autodrive.md] |
| `ad.speedLimitKmh` | `stateModule:getSpeedLimit()` | [V: RN §1.1, DPM 286]; readable [U] |
| `ad.fieldSpeedLimitKmh` | `stateModule:getFieldSpeedLimit()` | [U] (FarmMonitor already sets it by command, FM:6263) |
| `ad.cornerSpeed` | `vehicle.ad.settings.cornerSpeed.current` (index) and `.values[current]` (factor) | `.current` [V: FM:2722-2733]; `.values` [U]; setting range 50-200 % [V: RN §1.2, `Settings.lua` 896-906] |
| `ad.minLookAhead`, `ad.minDistance` | `drivePathModule.min_lookAhead`, `.min_distance` | [V: RN §4 table, DPM 55]; readable [U] |
| `routes[].waypoints` | `drivePathModule.wayPoints`, each with `x, y, z, id` | [V: RN §5]; readable [U] |
| `reverseToNext` | `true` when waypoint `i+1` does not list waypoint `i` in its `incoming` list (AD's `isReverseRoad` rule); `null` if the lists are absent | rule [V: RN §2, `GraphManager.lua` 755-760]; presence of `incoming` on waypoint objects [U] |
| `flags` | waypoint `flags` field copied as is if present | [U] |
| `game.autoDriveVersion` | `g_modManager:getModByName("FS25_AutoDrive").version` | `getModByName` used by FarmMonitor [V: FM:1250]; `.version` field [U] |
| `game.timeScale` | `g_currentMission.missionInfo.timeScale` | [U]. Whether `dt` is scaled by the time scale is [U]; protocol runs at 1× |

**Routes.** AD replaces `wayPoints` when it computes a new route (a new destination, the second leg of pickup-and-deliver, a pathfinder detour). Each frame the recorder compares the `wayPoints` table reference with the previous one (one comparison, no copy). On change it snapshots the new list into `routes[]` with the current `t_ms`, and `ad_route` in the CSV points to it. Waypoint snapshots are capped at 5 000 waypoints per route and 20 routes per recording; beyond that the route is recorded without waypoints and with `"truncated": true`.

## 4. IPC commands

Both commands use the existing `commands.xml` channel: `POST /api/command` → `commands.xml` → Lua polling every 1 s → `dispatchCommand` [V: ai/file_ipc_commands.md; FM:6194-6286; GO:server.go:591-649]. Start latency is therefore up to 1 s plus the server write; auto mode avoids that latency for the drive itself.

The Go `jsonCommand` struct has a fixed set of fields (GO:server.go:592-609). The recorder reuses them so the Go command handler needs no change:

| Command | Attributes | Effect |
|---|---|---|
| `recorder.start` | `uniqueId` (rootNode), `netId`, `mode` = `manual` \| `auto`, `value` = optional label | Resolve with `FarmMonitor:resolveVehicle(cmd)` [V: FM:6689-6695]. Refuse (status error) if not SP/host, vehicle not found, not own farm, cap of 4 reached, or the vehicle already armed/recording. Otherwise start (manual) or arm (auto). |
| `recorder.stop` | `uniqueId`, `netId` | Stop the vehicle's recording if any (`endReason = "stop"`), then disarm it. Without ids: stop and disarm all. |

Example:

```xml
<command id="1779…" cmd="recorder.start" uniqueId="471894" netId="12345" mode="auto" value="curve-R10"/>
<command id="1780…" cmd="recorder.stop"  uniqueId="471894" netId="12345"/>
```

Errors are raised inside the handler, so the existing `pcall` in `processCommands` logs them (FM:6224-6230), and the recorder also writes them to the status file so the dashboard can show them.

## 5. Go server

### 5.1 `GET /api/recordings`

Returns the complete recordings (pairs whose `.json` exists) and the live status:

```json
{
  "status": { …contents of recordings/status.json… },
  "recordings": [
    {"name": "2026-12-02_153012_curve-R10", "label": "curve-R10",
     "vehicle": "…", "startedAt": "…", "durationMs": 88140, "samples": 5288,
     "endReason": "adStopped", "csvBytes": 1480000}
  ]
}
```

The summary fields come from each header; the server re-reads a header only when its modification time changes.

### 5.2 `GET /api/recordings/{name}.csv` and `/api/recordings/{name}.json`

Serve the file with `Content-Disposition: attachment`. `name` must match `^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}_[A-Za-z0-9_-]{1,48}$`; anything else is a 404, which prevents path traversal. Both routes are read-only, so `guardWrites` (GO:origin_guard.go) is not involved. No delete endpoint in this spec.

### 5.3 Live status

Lua writes `recordings/status.json` on every state change and once per second while any vehicle is armed or recording:

```json
{"at": "…", "supported": true,
 "vehicles": [{"id": "471894", "netId": "12345", "state": "recording",
               "mode": "auto", "label": "curve-R10",
               "durationMs": 12030, "samples": 722}],
 "lastWritten": "2026-12-02_153012_curve-R10",
 "lastError": null}
```

The server watches it at 1 s and pushes it as a named event `recorder` on `/api/events`, the same pattern as `cropLive` and `soilDump` [V: GO:server.go:1723-1750]. When nothing is armed, Lua writes the file once with an empty `vehicles` list and then stops writing.

## 6. Dashboard

A "Recorder" block in the vehicle detail panel, shown for vehicles of the own farm when the status says `supported: true`. It is placed in the AD panel area (`_renderAdPanel`, `Server/static/dashboard.html` ~9478), with the same visual language as the AD controls.

- **Idle:** an optional label field, a `Record` button (manual), an `Auto` button (arm for the next AD drive).
- **Armed (auto, waiting):** "Armed, waiting for AutoDrive" and a `Stop` button.
- **Recording:** a red dot, the duration `mm:ss` and the sample count from the status event, and a `Stop` button.
- **Writing:** "Saving…" until `lastWritten` changes.
- **After a recording:** a line "Last recording: <name> (CSV · JSON)" with two download links to the 5.2 routes.
- **Error:** `lastError` shown inline under the buttons.

Buttons send `POST /api/command` with the vehicle's `id` and `netId`, like the AD buttons do (`_adStartStop`, dashboard.html:9851). The duration shown is the last status value (updated every second); the dashboard does not interpolate.

Labels are added to `en.json`; other languages fall back to English, since this is a debug module on the integration branch.

## 7. Performance budget

| State | Per-frame cost | How |
|---|---|---|
| Recorder off (nothing armed) | one table emptiness check | `if next(FarmMonitor.recorder.vehicles) == nil then return end` at the top of the recorder tick |
| Armed in auto, waiting | one guarded `isActive()` call per armed vehicle | at most 4 |
| Recording | target **≤ 0.1 ms per recorded vehicle per frame** (mean), ≤ 0.3 ms at the 99th percentile | about 4 engine calls per pose (tractor + up to 3 implements), about 30 field reads, one reference comparison for routes, one `string.format`, one array append |
| Stop | ≤ 5 000 lines written per frame, until done | chunked write, section 2.4 |

The estimate of a few tens of microseconds per sample is [M]. It is checked in game with the existing perf logging (`perfLogEnabled`, `appendPerfLine`, FM:473-477): the recorder tick is timed with `getTime()` and its mean and maximum are logged every 5 s while recording, only when perf logging is on.

Memory: about 280 bytes per sample, so about 17 MB for one full 60 000-sample recording; the 30 MB global cap (2.5) bounds the total [M].

## 8. Failure modes

| Case | Detection | Behaviour |
|---|---|---|
| Vehicle sold, deleted or reset during recording | `vehicle.isDeleted == true` or `vehicle.rootNode` no longer resolves (`entityExists`) [U: exact test] | Stop, write what was recorded with `endReason = "vehicleDeleted"`, disarm. |
| Implement detached or attached mid-recording | the implement list changes | Slots keep their meaning for the rest of the recording; a detached slot writes empty cells; a newly attached implement is listed in the header with `attachedAtMs` and gets the first free slot. |
| Savegame change or return to menu | `deleteMap` is called [V: FM:479-485]; the savegame-directory change check in `update` [V: FM:493-524] | In `deleteMap`, write every active buffer synchronously (no chunking, the map is unloading anyway) with `endReason = "mapUnload"`, then clear all armed vehicles. A savegame change detected in `update` does the same with `endReason = "savegameChanged"`. Whether `io.open` still works inside `deleteMap` is [U]; if it fails the buffers are lost and the game log says so. |
| Game paused | `update` is not called [V: FM:352-360] | No samples. `t_ms` does not advance; the gap is invisible in `t_ms` but visible in `endedAt − startedAt` versus `durationMs`. |
| AutoDrive not installed | `g_modIsLoaded["FS25_AutoDrive"]` false [V: pattern at FM:6697-6700] | Manual mode works with AD columns empty; `recorder.start mode="auto"` is refused with a status error. |
| AD present but `drivePathModule` or `specialDrivingModule` unreadable from the sandbox | guarded reads return nil | Columns empty, listed in `unavailable`; the recording is still written. P0 decides whether the module is useful as is. |
| AD stops with an error | `isActive()` goes false | Auto mode ends the recording normally with `endReason = "adStopped"`; `ad_blocked` and the AD error flag already exported by FarmMonitor (FM:2668) help explain it. |
| Disk write fails | `io.open` returns nil | Buffer dropped, `lastError` set, no partial pair. |
| MP client or dedicated server | `g_server == nil` or `g_client == nil` | `supported: false` in status; commands refused. |
| Cap reached | sample count or memory | Section 2.5. |
| Very long auto session (AD active for an hour, e.g. combine unloader waiting) | sample cap | Recording stops at the cap with `endReason = "capReached"`; this is acceptable for a debug tool. |

## 9. Acceptance criteria

### 9.1 Automated (run by `tests/run-all.sh`)

Lua (`tests/lua/test_ad_recorder.lua`, with stubbed engine and AD objects as in the existing Lua tests):

1. With nothing armed, the recorder tick returns without touching any vehicle (a stub that errors on access proves it).
2. `recorder.start` in manual mode on a stubbed vehicle, then N ticks, then `recorder.stop`, then enough ticks to finish the chunked write, produces a CSV with exactly N data rows, the frozen column header of 3.1, and a JSON header whose `samples` equals N.
3. The CSV exists before the JSON is written; a run interrupted between the two leaves no `.json`.
4. A stub with `drivePathModule = nil` produces empty AD cells, lists those columns in `unavailable`, and does not raise.
5. A stub whose `drivePathModule.speedLimit` alternates on one frame out of four is reproduced exactly in the `ad_speed_limit` column (the Finding A check works end to end).
6. Auto mode: `isActive` false → true starts a recording, true → false ends it after the 2 s tail, and a second drive gives a second pair.
7. Replacing `wayPoints` with a new table adds a route and moves `ad_route` from 1 to 2 on that frame.
8. A recording that reaches 60 000 samples ends with `capReached`; a fifth armed vehicle is refused.
9. With 50 pairs in the index, a new write deletes the oldest pair and only files listed in the index.
10. Labels are sanitised (`"Kurve R10 / test"` → `Kurve_R10___test`), and name collisions get `_2`.
11. A deleted-vehicle stub ends the recording with `vehicleDeleted`; `deleteMap` writes active buffers with `mapUnload`.

Go (`Server/recordings_test.go`):

12. `/api/recordings` lists only complete pairs and includes the status file.
13. The download routes serve existing files with `Content-Disposition: attachment` and return 404 for names outside the pattern (including `../` attempts).

JS (`tests/js`):

14. The recorder block renders the four states (idle, armed, recording, writing) from status fixtures, and the buttons post the expected command bodies.

### 9.2 First in-game validation protocol

Preconditions: game at time scale 1, perf logging on, a flat and empty test area, a tractor with a single-axle trailer, and the pickup that showed the corner overshoot. A backup of the savegame's AutoDrive config is taken before the test course is added.

- **P0, sandbox probe (gate).** Arm a tractor in manual mode, start AD on any existing route, record 30 s, stop. Check the header. Gate: `ad_wp`, `ad_target_x/z`, `ad_speed_limit` and `routes[1].waypoints` are available on at least 95 % of samples. If the gate fails, stop the protocol and report which fields are missing (no workaround in this spec).
- **P1, known curve, forward.** Course drawn with the editor: 60 m straight, 90° arc of radius 10 m, 60 m straight, road speed 50 km/h, Corner speed 100 %. Tractor + trailer, auto mode, one drive. Expected: one recording; the plotted `x, z` follow the waypoints on the straights within 0.3 m; `i1_*` are filled; the `ad_speed_limit` column lets us decide yes or no on the 1-in-4 frame pattern (the criterion is that the data decides it, not that Finding A is true); `maxDtMs` < 100 ms.
- **P2, same course, Corner speed 50 %.** Expected: a second recording, `ad.cornerSpeed.value` = 0.5 in the header, a lower `ad_max_angle_speed` in the arc.
- **P3, same course, pickup alone.** Expected: a recording with an empty rig and a speed profile usable for a deceleration estimate.
- **P4, reverse parking at Garage 1 and Garage 2.** Tractor + trailer, AD drive to each garage destination that includes a reverse leg. Expected: `ad_reversing = 1` on the reverse leg, `rev_target_x/z` and the two reverse angles filled on those rows (or listed in `unavailable`, which is then a P0-type finding), and at least one waypoint with `reverseToNext = true` in the route (or `null`, which is reported).
- **P5, failure modes.** Sell or reset the vehicle during a recording, then load another savegame during a second recording. Expected: two pairs written with `vehicleDeleted` and `mapUnload`/`savegameChanged`.
- **P6, performance.** Compare the perf log with recorder off and recorder on during P1. Expected: recorder tick mean ≤ 0.1 ms, max ≤ 0.3 ms outside the stop frames; no visible hitch at stop.
- **P7, download.** From the dashboard, download the P1 CSV and JSON; both open, and the CSV loads in a spreadsheet with the 36 columns.

The protocol takes about 45 minutes of game time once the test course exists [M].

## 10. Scope

In scope:

- Lua recorder module in `FarmMonitor.lua` (or a sibling file loaded by `modDesc.xml`, at the implementer's choice), the two IPC commands, the status file, rotation.
- Go endpoints `/api/recordings` and the two download routes, and the `recorder` named SSE event.
- Dashboard recorder block in the vehicle detail panel, `en.json` labels.
- Automated tests of 9.1 and the in-game protocol of 9.2.

Out of scope:

- The offline simulator and any comparison of recordings with simulated runs.
- Any analysis, plotting or report in FarmMonitor (the data is analysed in the editor project).
- Relief: terrain sampling, grade, side slope (flat ground first). The tractor's `y` is recorded only as a sanity check.
- MP client and dedicated server support.
- Recording CoursePlay or base-game helpers specifically (manual mode works on any vehicle, but no CP fields are added).
- Fixing AD's Finding A or any upstream report.
- Deleting recordings from the dashboard, renaming, or protecting recordings from rotation.
- Upstream PRs to the FarmMonitor maintainer.

## 11. Open points carried to implementation

- Exact field names on wheel objects (`steeringAngle`, position node) and on implements (`steeringCenterNode`), and whether `wayPoints` entries carry `incoming`: all [U], all resolved by P0/P4 with the `unavailable` list.
- Whether FarmMonitor's `update` runs before or after the vehicle update within a frame: [U]; analysis tolerates a one-frame shift.
- Whether `dt` is scaled by the game time scale: [U]; the protocol runs at 1×.

## Revisions

- **2026-12-02, schema `fm-ad-recording/2`.** Column 37 `on_field` (0/1) is appended after `ad_blocked`. It is computed every sampled frame with `FSDensityMapUtil.getFieldDataAtWorldPosition` at the pose node, the same engine call as `AutoDrive.checkIsOnField` (research note `/home/geraud/code/AutoDrive_Course_Editor/docs/notes/2026-12-02-paint-field-asphalt-research.md`, "How AutoDrive decides on field"). It lets the field 14 asphalt test (spec `2026-12-02-terrain-paint-debug-design.md`) check that AutoDrive no longer sees a field there. Like every column it has `available`/`attempted` in the header and appears in `unavailable` when the call is missing. Columns 1-36 are unchanged, so a reader of `/1` reads `/2` by ignoring the extra column. Test: `tests/lua/test_ad_recorder.lua` section 12.
