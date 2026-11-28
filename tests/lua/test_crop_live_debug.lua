-- Run from the repository root: lua5.1 tests/lua/test_crop_live_debug.lua
-- Checks the one-shot crop density map diagnostic (cropLiveDebug.json).

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1
    else failures = failures + 1; print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected))) end
end

-- A wheat with 3 state channels: 1-4 growing, 5 ready, 6 withered, 7 cut.
local wheat = { name = "WHEAT", index = 2, numGrowthStates = 4, numStateChannels = 3, startStateChannel = 0,
    terrainDataPlaneId = 77, defaultMapColor = { 1, 0.5, 0 } }
function wheat:getIsGrowing(s) return s >= 1 and s <= 4 end
function wheat:getIsHarvestReady(s) return s == 5 end
function wheat:getIsWithered(s) return s == 6 end
function wheat:getIsCut(s) return s == 7 end
function wheat:getIsPreparable() return false end
g_fruitTypeManager = { fruitTypes = { wheat } }
g_currentMission = { getFarmId = function() return 1 end, terrainSize = 2048, missionInfo = { mapXMLFilename = "maps/map.xml" }, terrainDetailId = 5, fruitDensityThing = 9 }
saveBitVectorMapToFile = function() error("must not be called on a data plane") end
getName = function(id) return id == 77 and "wheat" or "?" end
getDensityMapFilename = function(id) return "maps/data/densityMap_fruits.gdm" end
g_terrainNode = 1
DensityCoordType = { POINT_POINT_POINT = 1 }
local modifierArgs
DensityMapModifier = { new = function(id, first, num, node)
    modifierArgs = { id, first, num }
    return { setParallelogramWorldCoords = function() end, executeGet = function() return 1234, 500, 4096 end }
end }
local clock = 10
getTimeSec = function() clock = clock + 0.25; return clock end
MathUtil = MathUtil or { round = function(v) return math.floor(v + 0.5) end }
local field55 = { getCenterOfFieldWorldPosition = function() return 120, -800 end }
g_farmlandManager = { farmlands = { { farmId = 2, field = {} }, { farmId = 1, field = field55 } } }

local d = FarmMonitor:collectCropLiveDebug()
eq(d.globals.saveBitVectorMapToFile, "function", "save function seen")
eq(d.missionKeys.fruitDensityThing, 9, "mission key mentioning fruit or density")
eq(d.missionKeys.terrainDetailId, 5, "terrain detail handle")
local w = d.fruitTypes[1]
eq(w.name, "WHEAT", "fruit type listed")
eq(w.fields.terrainDataPlaneId, 77, "data plane recorded")
eq(w.fields.numStateChannels, 3, "state channels recorded")
eq(w.fields.defaultMapColor["1"], 1, "map colour dumped")
eq(w.classes["0"], "empty", "state 0")
eq(w.classes["3"], "growing", "growing")
eq(w.classes["5"], "harvestReady", "ready")
eq(w.classes["6"], "withered", "withered")
eq(w.classes["7"], "cut", "cut")
eq(d.read.plane, 77, "the fruit data plane is read")
eq(d.read.planeName, "wheat", "plane entity name")
eq(d.read.filename, "maps/data/densityMap_fruits.gdm", "density map file name")
eq(modifierArgs[1], 77, "modifier on the plane")
eq(modifierArgs[3], 3, "with the fruit's state channels")
eq(d.read.sum, 1234, "read sum")
eq(d.read.total, 4096, "read total")
eq(d.read.ms, 250, "read timed")
eq(d.read.cellProbes, 100, "100 cell reads")
eq(d.read.cellMsTotal, 250, "cell reads timed together")
eq(d.read.cellUs, 2500, "cost per cell in microseconds")
eq(d.read.cellAt[1], 120, "probed at the player's field")
eq(next(d.errors), nil, "no step failed")

-- A failing step is recorded and the dump still comes back.
getName = function() error("boom") end
local d2 = FarmMonitor:collectCropLiveDebug()
eq(d2.errors.planeName ~= nil, true, "failing step recorded")
eq(d2.read.sum, 1234, "later steps still run")

local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, path) end
FarmMonitor.paths.cropLiveDebug = "/out/cropLiveDebug.json"
FarmMonitor.cropLiveDebugExported = false
g_fruitTypeManager = { fruitTypes = {} }
FarmMonitor:exportCropLiveDebug()
eq(#written, 0, "nothing before the fruit types load")
g_fruitTypeManager = { fruitTypes = { wheat } }
FarmMonitor:exportCropLiveDebug()
eq(written[1], "/out/cropLiveDebug.json", "written once fruit types exist")
eq(FarmMonitor.cropLiveDebugExported, true, "one-shot flag")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
