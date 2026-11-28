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
g_currentMission = { terrainSize = 2048, missionInfo = { mapXMLFilename = "maps/map.xml" }, terrainDetailId = 5, fruitDensityThing = 9 }
saveBitVectorMapToFile = function(handle, path) local f = io.open(path, "wb"); f:write("GDM!"); f:close(); return true end
getDensityMapSize = function(h) return 4096, 4096 end
createFolder = function() end
local clock = 10
getTimeSec = function() clock = clock + 0.25; return clock end
MathUtil = MathUtil or { round = function(v) return math.floor(v + 0.5) end }
FarmMonitor.paths.cropLiveDir = (os.getenv("TMPDIR") or "/tmp") .. "/"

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
eq(d.saveTry.handle, 77, "the fruit data plane is tried first")
eq(d.saveTry.ok, true, "save worked")
eq(d.saveTry.ms, 250, "save timed")
eq(d.saveTry.bytes, 4, "file size read back")
eq(d.saveTry.getDensityMapSize[1], 4096, "map size")
os.remove(FarmMonitor.paths.cropLiveDir .. "probe_fruits.gdm")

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
