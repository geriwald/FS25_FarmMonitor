-- Run from the repository root: lua5.1 tests/lua/test_pause_marker.lua
-- The engine stops calling update() while the game is paused (BaseMission
-- returns before the mod listeners when not isRunning), so every export goes
-- quiet. The mod registers a pause listener and writes status.json at each
-- pause change, so the dashboard can tell a paused game from a stopped one.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v) return math.floor(v + 0.5) end }
getDate = function() return "2026-11-30T01:00:00" end

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        io.write(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)) .. "\n")
    end
end

local writes = {}
FarmMonitor.writeJSON = function(_, path, data) writes[#writes + 1] = { path = path, data = data } end
FarmMonitor.paths.status = "OUT/status.json"
print = function() end

local listeners = {}
local function newMission(paused)
    return {
        paused = paused,
        addPauseListeners = function(_, target, fn) listeners[target] = fn end,
        removePauseListeners = function(_, target) listeners[target] = nil end,
    }
end

-- Registering writes the current state and hooks the listener.
g_currentMission = newMission(false)
FarmMonitor:registerPauseListener()
eq(type(listeners[FarmMonitor]), "function", "pause listener registered with FarmMonitor as target")
eq(#writes, 1, "current pause state written at registration")
eq(writes[1].path, "OUT/status.json", "marker goes to status.json")
eq(writes[1].data.paused, false, "a running game starts unpaused")
eq(writes[1].data.at, "2026-11-30T01:00:00", "marker carries the local time")

-- The engine calls callbackFunc(target, isPaused).
listeners[FarmMonitor](FarmMonitor, true)
eq(#writes, 2, "a pause writes the marker")
eq(writes[2].data.paused, true, "pause marker says paused")
listeners[FarmMonitor](FarmMonitor, false)
eq(#writes, 3, "a resume writes the marker")
eq(writes[3].data.paused, false, "resume marker says running")

-- A mission loaded in a paused state says so from the start.
writes = {}
g_currentMission = newMission(true)
FarmMonitor:registerPauseListener()
eq(writes[1] and writes[1].data.paused, true, "a mission already paused writes paused")

-- Leaving the savegame clears the marker and unhooks the listener.
writes = {}
FarmMonitor:deleteMap()
eq(writes[1] and writes[1].data.paused, false, "deleteMap clears the pause marker")
eq(listeners[FarmMonitor], nil, "deleteMap removes the pause listener")

-- An engine without pause listeners does not break the mod.
writes = {}
g_currentMission = {}
local ok = pcall(function() FarmMonitor:registerPauseListener() end)
eq(ok, true, "missing addPauseListeners is tolerated")

-- A dedicated server has no local player and writes no file.
writes = {}
g_dedicatedServer = {}
g_currentMission = newMission(false)
FarmMonitor:registerPauseListener()
FarmMonitor:onGamePaused(true)
eq(#writes, 0, "dedicated server writes no pause marker")
g_dedicatedServer = nil

io.write(string.format("%d passed, %d failed\n", passes, failures))
os.exit(failures == 0 and 0 or 1)
