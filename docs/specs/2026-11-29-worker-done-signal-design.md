# Worker done: a signal when a game worker leaves equipment in a field

Date: 2026-11-29. Requested by Géraud through the Lead.

## Problem

When a game worker (the base game's AI helper) finishes its work, or stops on a problem, the tractor stays where it stopped, often in the middle of a field. Nothing on the map or in the alerts says so, and the player only notices much later. The worker's name is not exported either: the fleet shows "Worker active" without a name.

## Decisions

1. **The mod reports the stop and its reason.** `FarmMonitor.lua` subscribes to `MessageType.AI_JOB_STOPPED` (published by `AISystem:stopJobInternal` with the job and its `AIMessage`). For the job's vehicle (`job.vehicleParameter:getVehicle()`), it keeps the last stop: the reason (the message class: `finished` for `AIMessageSuccessFinishedJob` and `AIMessageSuccessSiloEmpty`, `stoppedByUser`, or an error key such as `outOfFuel`, `outOfFill`, `grainTankFull`, `blocked`, `vehicleBroken`, `unknown`), the worker's name (`job:getHelperName()`), the job type (`fieldWork`, `goTo`, `baleFinder`, `conveyor`, `deliver`, `other`, from the job class) and a sequence number. `vehicles.json` exports it as `aiStop = { reason, worker, job, seq }`, and while a worker drives, `workerName` and `workerJob` from the active job in `g_currentMission.aiSystem.activeJobs`. Every game call is under `pcall`.
2. **The server decides that a worker is done, and remembers it.** A tracker reads `vehicles.json` and `fields.json` as they change. A new stop (a new `seq`) that is not `stoppedByUser`, for a vehicle at rest (speed under 0.5 km/h) whose position lies inside a field polygon, becomes a *done* entry: vehicle id, field number, reason, worker, kind (`finished` or `problem`), time. The entry clears when the vehicle moves more than 5 m, when a worker drives it again, or when the player acknowledges it (`POST /api/worker-done/ack?id=`). `GET /api/worker-done` lists the entries. The state lives in the server, so a second device sees the same signal and a page reload keeps it.
3. **The map pulses the vehicle's badge** with a soft halo, green for *finished*, orange for *problem*, slow and without flashing, until the entry clears. A click on the badge opens the vehicle and acknowledges the entry.
4. **An alert row** in Alerts and on Home: "Worker: work finished on Field 53" (or the problem: "Worker: out of fuel on Field 53"), with the vehicle's badge; a click opens the map centred on the vehicle. A setting in the alert settings turns it off; it is on by default.
5. **The worker's name** replaces "Worker active": "Worker: <name>" on the fleet card, in the vehicle detail and in the map tooltip.

## Acceptance criteria

- Tracker (Go, unit-tested): a finished stop in a field at rest gives a *finished* entry; an error gives *problem*; `stoppedByUser`, a stop outside every field, or a moving vehicle gives none; the same `seq` twice gives one entry; moving 5 m, a worker driving again, or an acknowledgement clears it.
- Lua (stubs): the stop handler records reason, worker, job and an increasing `seq` per vehicle; the export carries `aiStop`, `workerName` and `workerJob`; a failing game call leaves the export intact.
- Dashboard: the pulse class on the badge, the alert row and its setting, the worker's name on the three surfaces; texts in 14 languages.

## Out of scope

AutoDrive and Courseplay stops (they keep their own "done" pulse in the fleet), notifications outside the webapp, history of past stops.
