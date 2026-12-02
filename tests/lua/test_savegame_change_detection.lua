-- Run from the repository root: lua5.1 tests/lua/test_savegame_change_detection.lua
-- A game save must not count as a savegame change. FS25 writes the save to
-- ".../tempsavegame" and missionInfo.savegameDirectory points there for a few
-- frames (log 2026-12-02 18:14:13: "Failed to open ... tempsavegame/careerSavegame.xml"),
-- which ended the AD recording with endReason "savegameChanged". A real switch
-- to another savegame folder must still reset.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v) return math.floor(v + 0.5) end }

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

local base = "C:/users/steamuser/Documents/My Games/FarmingSimulator2025/"
g_server = {}
g_currentMission = {
    isMissionStarted = true,
    missionInfo = { savegameDirectory = base .. "savegame3" },
    getFarmId = function() return 1 end,
}

local flushes = {}
FarmMonitor.recorderFlushAll = function(_, reason) flushes[#flushes + 1] = reason end
FarmMonitor.readSavegameInfo = function() return "Save", "save3" end
for name, fn in pairs(FarmMonitor) do
    if type(fn) == "function" and name ~= "update" and name ~= "recorderFlushAll" and name ~= "readSavegameInfo" then
        FarmMonitor[name] = function(...)
            local ok, a, b, c = pcall(fn, ...)
            if ok then return a, b, c end
        end
    end
end
print = function() end

local function frames(n) for _ = 1, n do FarmMonitor:update(16) end end
local function dir(d) g_currentMission.missionInfo.savegameDirectory = d end

-- first load: adopts the directory, no flush of a running recording needed to be asserted
frames(3)
eq(FarmMonitor.savegameDirectory, base .. "savegame3", "initial directory adopted")
local initialFlushes = #flushes

-- a save: directory is tempsavegame for a few frames, then back
dir(base .. "tempsavegame"); frames(5)
dir(base .. "savegame3"); frames(5)
eq(#flushes, initialFlushes, "save sequence (temp dir) does not flush recordings")
eq(FarmMonitor.savegameDirectory, base .. "savegame3", "directory unchanged after save")

-- a long temp phase must not trigger either
dir(base .. "tempsavegame"); frames(200)
dir(base .. "savegame3"); frames(3)
eq(#flushes, initialFlushes, "long temp phase does not flush")

-- nil for a few frames during the save
dir(nil); frames(5)
dir(base .. "savegame3"); frames(5)
eq(#flushes, initialFlushes, "short nil phase does not flush")

-- a real switch to another savegame persists and must reset
dir(base .. "savegame5"); frames(100)
eq(flushes[#flushes], "savegameChanged", "real switch flushes")
eq(FarmMonitor.savegameDirectory, base .. "savegame5", "real switch adopted")

io.write(string.format("%d passed, %d failed\n", passes, failures))
os.exit(failures == 0 and 0 or 1)
