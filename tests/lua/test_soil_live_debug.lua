-- Run from the repository root: lua5.1 tests/lua/test_soil_live_debug.lua
-- One-shot diagnostic of the two live options for the soil rasters
-- (soilLiveDebug.json, Lead 2026-11-29): (a) saving the weed and stone
-- density maps whole, timed; (b) reading 2 m cells of the player's fields,
-- timed per executeGet, with the number of such cells to scan.
addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(a, b, label)
    if a == b then passes = passes + 1 else failures = failures + 1; print(("FAIL %s: got %s, want %s"):format(label, tostring(a), tostring(b))) end
end

local clock = 10
getTimeSec = function() clock = clock + 0.002; return clock end
MathUtil = MathUtil or { round = function(v) return math.floor(v + 0.5) end }
g_terrainNode = 1
DensityCoordType = { POINT_POINT_POINT = 1 }
DensityValueCompareType = { EQUAL = 1 }
local saved = {}
saveBitVectorMapToFile = function(id, path)
    if id == 42 then error("not a bit vector map") end
    saved[#saved + 1] = path
end
getBitVectorMapSize = function(id) return 4096, 4096 end
local gets = 0
DensityMapModifier = { new = function() return {
    setParallelogramWorldCoords = function() end,
    executeGet = function() gets = gets + 1; return 0, 0, 1 end,
} end }
DensityMapFilter = { new = function() return { setValueCompareParams = function() end } end }
g_currentMission = {
    terrainSize = 2048, getFarmId = function() return 1 end,
    weedSystem = { getDensityMapData = function() return 41, 0, 4 end },
    stoneSystem = { getDensityMapData = function() return 42, 0, 3 end },
}
local field = { getCenterOfFieldWorldPosition = function() return 100, -800 end, areaHa = 1.5 }
g_farmlandManager = { farmlands = {
    { farmId = 1, field = field, areaInHa = 1.6 },
    { farmId = 2, field = { areaHa = 9 } },
    { farmId = 1, areaInHa = 2.9 },   -- made by the player: no Field
} }
FarmMonitor.paths = { soilLiveDir = "OUT/soilLive/" }

local d = FarmMonitor:collectSoilLiveDebug()
eq(d.save.weed.ok, true, "the weed map saved")
eq(d.save.weed.path, "OUT/soilLive/weed.grle", "its path")
eq(d.save.weed.ms, 2, "timed")
eq(d.save.weed.size, 4096, "its size")
eq(d.save.stone.ok, false, "the stone map refused")
eq(d.save.stone.error ~= nil, true, "with the error")
eq(d.cells.probes, 100, "100 cells read")
eq(d.cells.getsPerCell, 9, "nine states looked for per empty cell (the weed order)")
eq(d.cells.usPerGet, 2.22, "time of one executeGet, in µs")
eq(d.cells.scanFrames, math.ceil(11000 * 9 * 2.22 / 1000 / 4), "frames for one full scan at 4 ms each")
-- Own field area 1.5 ha (map field) + 2.9 ha (player-made farmland): 4.4 ha
-- of 4 m² cells.
eq(d.cells.ownCells, 11000, "2 m cells of the player's fields")
eq(d.cells.budgetMsPerFrame, 4, "the frame budget")
print(("%d passed, %d failed"):format(passes, failures))
if failures > 0 then os.exit(1) end
