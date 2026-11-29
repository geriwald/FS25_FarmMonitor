-- Run from the repository root: lua5.1 tests/lua/test_worker_stop.lua
-- A game worker's stop and name (spec 2026-11-29-worker-done-signal): the
-- AI_JOB_STOPPED handler records reason, worker, job and an increasing seq per
-- vehicle; the active job gives the worker's name while it drives.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p) local m = 10 ^ (p or 0) return math.floor(v * m + 0.5) / m end }

-- Game classes with isa(), as the game's Class() gives them.
local function class(name)
    local c = { name = name }
    c.__index = c
    function c.new() return setmetatable({}, c) end
    function c:isa(k) local m = getmetatable(self) while m do if m == k then return true end m = m.super end return false end
    _G[name] = c
    return c
end
for _, n in ipairs({ "AIMessageSuccessFinishedJob", "AIMessageSuccessSiloEmpty", "AIMessageSuccessStoppedByUser",
    "AIMessageErrorOutOfFuel", "AIMessageErrorOutOfFill", "AIMessageErrorGraintankIsFull", "AIMessageErrorBlockedByObject",
    "AIMessageErrorVehicleBroken", "AIJobFieldWork", "AIJobGoTo", "AIJobBaleFinder" }) do class(n) end
local Strange = class("AIMessageErrorSomethingNew")

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1
    else failures = failures + 1 print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected))) end
end

eq(FarmMonitor.aiStopReason(AIMessageSuccessFinishedJob.new()), "finished", "finished job")
eq(FarmMonitor.aiStopReason(AIMessageSuccessSiloEmpty.new()), "siloEmpty", "silo empty")
eq(FarmMonitor.aiStopReason(AIMessageSuccessStoppedByUser.new()), "stoppedByUser", "stopped by the player")
eq(FarmMonitor.aiStopReason(AIMessageErrorOutOfFuel.new()), "outOfFuel", "out of fuel")
eq(FarmMonitor.aiStopReason(AIMessageErrorGraintankIsFull.new()), "grainTankFull", "grain tank full")
eq(FarmMonitor.aiStopReason(Strange.new()), "unknown", "an error the mod does not know")
eq(FarmMonitor.aiStopReason(nil), "unknown", "no message")

local function job(kind, vehicle, helper)
    local j = _G[kind].new()
    j.vehicleParameter = { getVehicle = function() return vehicle end }
    j.getHelperName = function() return helper end
    return j
end
eq(FarmMonitor.aiJobKind(job("AIJobFieldWork")), "fieldWork", "field work")
eq(FarmMonitor.aiJobKind(job("AIJobGoTo")), "goTo", "go to")
eq(FarmMonitor.aiJobKind({}), "other", "a job the mod does not know")

local tractor, combine = {}, {}
FarmMonitor:onAIJobStopped(job("AIJobFieldWork", tractor, "Alex"), AIMessageSuccessFinishedJob.new())
local s = FarmMonitor.aiStops[tractor]
eq(s and s.reason, "finished", "stop reason recorded")
eq(s and s.worker, "Alex", "worker recorded")
eq(s and s.job, "fieldWork", "job recorded")
local first = s and s.seq
FarmMonitor:onAIJobStopped(job("AIJobFieldWork", combine, "Sam"), AIMessageErrorOutOfFuel.new())
FarmMonitor:onAIJobStopped(job("AIJobFieldWork", tractor, "Alex"), AIMessageErrorOutOfFill.new())
eq(FarmMonitor.aiStops[tractor].reason, "outOfFill", "a later stop replaces the earlier one")
eq(FarmMonitor.aiStops[tractor].seq > first, true, "seq increases")
eq(FarmMonitor.aiStops[combine].reason, "outOfFuel", "each vehicle has its own stop")

-- A broken job (no vehicle parameter) is ignored without an error.
local ok = pcall(function() FarmMonitor:onAIJobStopped({}, AIMessageSuccessFinishedJob.new()) end)
eq(ok, true, "a job without vehicle does not raise")

-- The worker driving a vehicle, from the active jobs.
g_currentMission = { aiSystem = { activeJobs = { job("AIJobGoTo", combine, "Sam") } } }
local name, kind = FarmMonitor.workerOf(combine)
eq(name, "Sam", "worker name of the active job")
eq(kind, "goTo", "job kind of the active job")
eq(FarmMonitor.workerOf(tractor), nil, "no active job: no worker")
g_currentMission = {}
eq(FarmMonitor.workerOf(combine), nil, "no AI system: no worker, no error")

-- The export of a stop.
local o = FarmMonitor.aiStopObj(FarmMonitor.aiStops[tractor])
eq(o ~= nil, true, "aiStop exported")
eq(FarmMonitor.aiStopObj(nil), nil, "no stop: nothing exported")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
