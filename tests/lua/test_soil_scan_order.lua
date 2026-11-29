-- Run from the repository root: lua5.1 tests/lua/test_soil_scan_order.lua
-- A soil cell exports its most severe state; for weeds that is the live
-- weeds first (5, then 4/3/6, then 2/1), killed weeds (7-9, higher numbers)
-- only when nothing lives (Lead, 2026-11-29: sprayed field 53 read "heavy").
addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v) return math.floor(v + 0.5) end }
DensityCoordType = { POINT_POINT_POINT = 1 }
DensityValueCompareType = { EQUAL = 1 }
getTime = function() return 0 end
dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(a, b, label)
    if a == b then passes = passes + 1 else failures = failures + 1; print(("FAIL %s: got %s, want %s"):format(label, tostring(a), tostring(b))) end
end

-- One cell holding the given weed states.
local function scan(present)
    local wanted
    local flt = { setValueCompareParams = function(_, _, v) wanted = v end }
    local mod = {
        setParallelogramWorldCoords = function() end,
        executeGet = function() return 0, present[wanted] and 1 or 0, 1 end,
    }
    FarmMonitor.soilFieldMask = nil
    FarmMonitor.soilState = {
        layers = { { name = "weed", mod = mod, flt = flt, maxVal = 9, order = FarmMonitor.WEED_SCAN_ORDER, minVal = 1, noDataVal = 0 } },
        res = 1, cellSize = 8, half = 4, rowsPerTick = 1, layerIdx = 1, currentRow = 0, values = {},
        layerStartTime = 0, lastLayerData = {}, outputDir = "MEM/",
    }
    -- The layer file is caught in memory: no file is written.
    local text, realOpen = "", io.open
    io.open = function(path, mode)
        if path ~= "MEM/layer_weed.json" then return realOpen(path, mode) end
        return { write = function(_, ...) text = text .. table.concat({ ... }) end, close = function() end }
    end
    local ok, err = pcall(FarmMonitor.stepSoilExport, FarmMonitor)
    io.open = realOpen
    if not ok then print("stepSoilExport: " .. tostring(err)) end
    return tonumber(text:match('"data":%[(%d+)%]'))
end

local function v(s) return math.floor(s / 9 * 255) end
eq(scan({ [3] = true, [8] = true }), v(3), "live state 3 next to killed 8: the live one")
eq(scan({ [5] = true, [4] = true }), v(5), "the heaviest live state")
eq(scan({ [6] = true, [2] = true }), v(6), "hoed (6) above young (2)")
eq(scan({ [7] = true, [9] = true }), v(9), "only killed weeds: killed")
eq(scan({}), 0, "no weeds")
print(("%d passed, %d failed"):format(passes, failures))
if failures > 0 then os.exit(1) end
