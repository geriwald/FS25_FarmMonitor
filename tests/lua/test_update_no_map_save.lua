-- Run from the repository root: lua5.1 tests/lua/test_update_no_map_save.lua
-- update() must not save any density map while no browser asks for the
-- live PF maps. The one-off soil diagnostic (soilLiveDebug.json) did, on
-- the weed and stone maps, and the engine logged "Entity 'stone' for
-- 'object' has invalid type in method 'saveBitVectorMapToFile'" each session.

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

local saves = 0
saveBitVectorMapToFile = function() saves = saves + 1; return true end
createFolder = function() end
getTimeSec = function() return 0 end
getDate = function() return "2026-11-30T00:00:00" end
g_terrainNode = 1
DensityCoordType = { POINT_POINT_POINT = 1 }
DensityValueCompareType = { EQUAL = 1 }
DensityMapModifier = { new = function() return {
    setParallelogramWorldCoords = function() end,
    executeGet = function() return 0, 0, 1 end,
} end }
DensityMapFilter = { new = function() return { setValueCompareParams = function() end } end }
g_server = {}
g_fruitTypeManager = { fruitTypes = { { name = "WHEAT", index = 1, terrainDataPlaneIndex = 1, numGrowthStates = 8 } } }
g_farmlandManager = { farmlands = {} }
g_currentMission = {
    isMissionStarted = true, terrainSize = 2048,
    missionInfo = { savegameDirectory = "SAVE/" },
    getFarmId = function() return 1 end,
    weedSystem = { getDensityMapData = function() return 41, 0, 4 end },
    stoneSystem = { getDensityMapData = function() return 42, 0, 3 end },
}

-- Keep the files and the savegame out of the test. Every other step runs its
-- real code under pcall: a step that needs more of the engine than this stub
-- gives fails quietly, and update() goes on to the next one.
FarmMonitor.writeJSON = function() end
FarmMonitor.readSavegameInfo = function() return "Save", "save1" end
FarmMonitor.paths = setmetatable({}, { __index = function(_, k) return "OUT/" .. k end })
for name, fn in pairs(FarmMonitor) do
    if type(fn) == "function" and name ~= "update" and name ~= "writeJSON" and name ~= "readSavegameInfo" then
        FarmMonitor[name] = function(...)
            local ok, a, b, c = pcall(fn, ...)
            if ok then return a, b, c end
        end
    end
end
print = function() end

for _ = 1, 3 do FarmMonitor:update(16) end

eq(saves, 0, "no density map saved by update without a PF browser")

io.write(string.format("%d passed, %d failed\n", passes, failures))
os.exit(failures == 0 and 0 or 1)
