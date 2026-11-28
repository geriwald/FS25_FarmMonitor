-- Run from the repository root: lua5.1 tests/lua/test_production_debug.lua
-- Checks the one-shot production diagnostic dump against mock objects.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

ProductionPoint = {
    DIRECT_SELL_PRICE_FACTOR = 0.8,
    PROD_STATUS = { INACTIVE = 0, RUNNING = 1 },
    update = function() end,
}
EconomyManager = { DIRECT_SELL_FACTORS = { 0.9, 0.8, 0.7 } }
BuyingStation = {}

local pp = {
    sharedThroughputCapacity = true,
    getName = function() return "Plant" end,
    productions = {
        { id = "water", cyclesPerMinute = 0.1667, costsPerActiveMinute = 0.5,
          inputs = { { type = 1, amount = 0.0417 } }, outputs = { { type = 2, amount = 1000, sellDirectly = false } } },
    },
    activeProductions = { {} },
}
local shop = { getName = function() return "Shop" end, isa = function(_, c) return c == BuyingStation end, fillTypePrices = { [5] = 1.2 } }
local silo = { getName = function() return "Silo" end, isa = function() return false end }
g_currentMission = {
    getFarmId = function() return 1 end,
    missionInfo = { economicDifficulty = 2 },
    environment = { timeAdjustment = 1, daysPerPeriod = 1 },
    economyManager = { startPrice = 1 },
    storageSystem = {
        getLoadingStations = function() return { shop, silo } end,
        getUnloadingStations = function() return { silo } end,
    },
    placeableSystem = { placeables = {
        { ownerFarmId = 1, getUniqueId = function() return "pp-1" end, spec_productionPoint = { productionPoint = pp } },
        { ownerFarmId = 2, getUniqueId = function() return "pp-2" end, spec_productionPoint = { productionPoint = pp } },
    } },
}
FarmMonitor.placeableName = function(_, p) return p.getUniqueId() end

local d = FarmMonitor:collectProductionDebug()
eq(d.economicDifficulty, 2, "economic difficulty")
eq(d.timeAdjustment, 1, "time adjustment")
eq(d.productionPointClass.DIRECT_SELL_PRICE_FACTOR, 0.8, "direct sell factor constant")
eq(d.productionPointClass.PROD_STATUS.RUNNING, 1, "status constants")
eq(d.economyManagerClass.DIRECT_SELL_FACTORS["2"], 0.8, "economy constants")
eq(#d.productionPoints, 1, "only own production points")
eq(d.productionPoints[1].point.sharedThroughputCapacity, true, "point fields")
eq(d.productionPoints[1].productions[1].cyclesPerMinute, 0.1667, "chain fields")
eq(d.productionPoints[1].productions[1].inputs["1"].amount, 0.0417, "chain inputs")
eq(#d.buyingStations, 1, "only buying stations")
eq(d.buyingStations[1].name, "Shop", "buying station name")
eq(d.buyingStations[1].station.fillTypePrices["5"], 1.2, "buying station fields")

-- One write per session, once placeables exist.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.productionDebug = "/out/productionDebug.json"
FarmMonitor.productionDebugExported = false
FarmMonitor:exportProductionDebug()
eq(#written, 1, "written once")
eq(written[1].path, "/out/productionDebug.json", "debug path")
eq(FarmMonitor.productionDebugExported, true, "flag set")
g_currentMission.placeableSystem.placeables = {}
FarmMonitor.productionDebugExported = false
FarmMonitor:exportProductionDebug()
eq(#written, 1, "nothing written before placeables load")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
