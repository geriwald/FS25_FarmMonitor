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
    DIRECT_SELL_PRICE_FACTOR = 0.9,
    PROD_STATUS = { INACTIVE = 0, RUNNING = 1, MISSING_INPUTS = 2, NO_OUTPUT_SPACE = 3 },
    OUTPUT_MODE = { KEEP = 0, DIRECT_SELL = 1, AUTO_DELIVER = 2, STORE = 3 },
}
g_modIsLoaded = {}
local names = { [1] = "GROUNDWATER", [2] = "WATER", [3] = "GRASS_WINDROW", [4] = "SILAGE" }
g_fillTypeManager = { getFillTypeNameByIndex = function(_, i) return names[i] end }
FarmMonitor.fillTypeTitle = function(_, i) return names[i] end

local pp = {
    sharedThroughputCapacity = false,
    inputFillTypeIds = { [1] = true, [3] = true },
    outputFillTypeIdsArray = { 2, 4 },
    getFillLevel = function() return 0 end,
    getCapacity = function() return 1000 end,
    getOutputDistributionMode = function() return ProductionPoint.OUTPUT_MODE.KEEP end,
    getName = function() return "Plant" end,
    productions = {
        { id = "water", name = "Water", status = ProductionPoint.PROD_STATUS.RUNNING, cyclesPerMonth = 240,
          cyclesPerMinute = 0.16666666666667, costsPerActiveMinute = 0.041666666666667,
          inputs = { { type = 1, amount = 0.0416667 } }, outputs = { { type = 2, amount = 1000, sellDirectly = true } } },
        { id = "silage", name = "Silage", status = ProductionPoint.PROD_STATUS.MISSING_INPUTS, cyclesPerMonth = 4800,
          inputs = { { type = 3, amount = 150 } }, outputs = { { type = 4, amount = 150 } } },
        { id = "full", name = "Full", status = ProductionPoint.PROD_STATUS.NO_OUTPUT_SPACE, cyclesPerMonth = 10,
          inputs = {}, outputs = { { type = 4, amount = 2.5 } } },
        { id = "off", name = "Off", status = ProductionPoint.PROD_STATUS.INACTIVE, cyclesPerMonth = 10,
          inputs = {}, outputs = {} },
    },
}
local shop = {
    getName = function() return "Shop" end,
    isa = function(_, c) return c == BuyingStation end,
    providedFillTypes = { [3] = true, [4] = true },
    getEffectiveFillTypePrice = function(_, ft) return ({ [3] = 0.12, [4] = 0.2 })[ft] end,
}
local silo = { getName = function() return "Silo" end, isa = function() return false end }
BuyingStation = {}
g_currentMission = {
    environment = { timeAdjustment = 0.5 },
    storageSystem = {
        getLoadingStations = function() return { shop, silo } end,
        getUnloadingStations = function() return { silo, shop } end,
    },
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

-- Rates as the game stores them, and per point whether chains share throughput.
local point = FarmMonitor:collectProductions()[1]
eq(point.sharedThroughputCapacity, false, "shared throughput flag")
eq(chains[1].cyclesPerMinute, 0.16666666666667, "cycles per minute")
eq(chains[1].costsPerActiveMinute, 0.041666666666667, "costs per active minute")
eq(chains[1].outputs[1].sellDirectly, true, "sell directly flag")
eq(chains[2].outputs[1].sellDirectly, nil, "no sell directly flag when false")

-- Top-level fields and buying stations, with effective prices by name.
local meta = FarmMonitor:collectProductionsMeta()
eq(meta.timeAdjustment, 0.5, "time adjustment")
eq(meta.directSellFactor, 0.9, "direct sell factor")
eq(#meta.buyingStations, 1, "only buying stations, each once")
eq(meta.buyingStations[1].name, "Shop", "buying station name")
eq(#meta.buyingStations[1].fillTypes, 2, "provided fill types")
eq(meta.buyingStations[1].fillTypes[1].fillType, "GRASS_WINDROW", "fill type name, sorted")
eq(meta.buyingStations[1].fillTypes[1].pricePerLiter, 0.12, "effective buy price")

-- Without the production classes (no production mod loaded, or a stubbed
-- test), the meta still answers instead of aborting collectAndSave.
local savedPP, savedBS, savedStorage = ProductionPoint, BuyingStation, g_currentMission.storageSystem
ProductionPoint, BuyingStation, g_currentMission.storageSystem = nil, nil, nil
local ok, bare = pcall(function() return FarmMonitor:collectProductionsMeta() end)
eq(ok, true, "meta without ProductionPoint does not error")
eq(ok and bare.directSellFactor, nil, "no direct sell factor without the class")
ProductionPoint, BuyingStation, g_currentMission.storageSystem = savedPP, savedBS, savedStorage

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
