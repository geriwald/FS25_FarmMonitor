-- Run from the repository root: lua5.1 tests/lua/test_production_export.lua
-- Checks the production chain export against a mock production point.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p)
    local m = 10 ^ (p or 0)
    return math.floor(v * m + 0.5) / m
end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

ProductionPoint = {
    PROD_STATUS = { INACTIVE = 0, RUNNING = 1, MISSING_INPUTS = 2, NO_OUTPUT_SPACE = 3 },
    OUTPUT_MODE = { KEEP = 0, DIRECT_SELL = 1, AUTO_DELIVER = 2, STORE = 3 },
}
g_modIsLoaded = {}
local names = { [1] = "GROUNDWATER", [2] = "WATER", [3] = "GRASS_WINDROW", [4] = "SILAGE" }
g_fillTypeManager = { getFillTypeNameByIndex = function(_, i) return names[i] end }
FarmMonitor.fillTypeTitle = function(_, i) return names[i] end

local pp = {
    inputFillTypeIds = { [1] = true, [3] = true },
    outputFillTypeIdsArray = { 2, 4 },
    getFillLevel = function() return 0 end,
    getCapacity = function() return 1000 end,
    getOutputDistributionMode = function() return ProductionPoint.OUTPUT_MODE.KEEP end,
    getName = function() return "Plant" end,
    productions = {
        { id = "water", name = "Water", status = ProductionPoint.PROD_STATUS.RUNNING, cyclesPerMonth = 240,
          inputs = { { type = 1, amount = 0.0416667 } }, outputs = { { type = 2, amount = 1000 } } },
        { id = "silage", name = "Silage", status = ProductionPoint.PROD_STATUS.MISSING_INPUTS, cyclesPerMonth = 4800,
          inputs = { { type = 3, amount = 150 } }, outputs = { { type = 4, amount = 150 } } },
        { id = "full", name = "Full", status = ProductionPoint.PROD_STATUS.NO_OUTPUT_SPACE, cyclesPerMonth = 10,
          inputs = {}, outputs = { { type = 4, amount = 2.5 } } },
        { id = "off", name = "Off", status = ProductionPoint.PROD_STATUS.INACTIVE, cyclesPerMonth = 10,
          inputs = {}, outputs = {} },
    },
}
g_currentMission = {
    getFarmId = function() return 1 end,
    placeableSystem = { placeables = { {
        ownerFarmId = 1,
        getUniqueId = function() return "pp-1" end,
        spec_productionPoint = { productionPoint = pp },
    } } },
}

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

local chains = FarmMonitor:collectProductions()[1].productions
eq(chains[1].inputs[1].amountPerCycle, 0.0416667, "small amount per cycle is not rounded to 0")
eq(chains[4].outputs[1] == nil, true, "inactive chain has no outputs")
eq(chains[3].outputs[1].amountPerCycle, 2.5, "fractional output amount kept")

eq(chains[1].status, "running", "running status")
eq(chains[1].stopReason, nil, "running chain has no stop reason")
eq(chains[2].status, "stopped", "missing inputs stays stopped")
eq(chains[2].stopReason, "missingInputs", "missing inputs reason")
eq(chains[3].status, "stopped", "no output space stays stopped")
eq(chains[3].stopReason, "noOutputSpace", "no output space reason")
eq(chains[4].status, "inactive", "inactive status")
eq(chains[4].stopReason, nil, "inactive chain has no stop reason")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
