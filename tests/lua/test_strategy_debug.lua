-- Run from the repository root: lua5.1 tests/lua/test_strategy_debug.lua
-- Checks the one-shot strategy diagnostic dump (strategyDebug.json): the
-- harvest scale ratios and multiplier, the economy multipliers, and the live
-- prices and period factors of crops and inputs.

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

FieldState = { HARVEST_SCALE_RATIO_SPRAY = 0.5, getHarvestScaleMultiplier = function() end }
EconomyManager = { PRICE_MULTIPLIER = { 3, 1.8, 1 }, getPriceMultiplier = function() return 1.8 end, getCostMultiplier = function() return 0.6 end }
local fillTypes = {
    WHEAT = { name = "WHEAT", index = 2, pricePerLiter = 0.337, economy = { factors = { 1.0, 1.07 } } },
    SEEDS = { name = "SEEDS", index = 9, pricePerLiter = 0.9, economy = { factors = {} } },
}
g_fillTypeManager = { getFillTypeByName = function(_, n) return fillTypes[n] end }
g_fruitTypeManager = { getFruitTypeByName = function(_, n) return n == "WHEAT" and { index = 1, name = "WHEAT" } or nil end }
g_currentMission = {
    missionInfo = { economicDifficulty = 1 },
    harvestSprayScaleRatio = 0.4, harvestPlowScaleRatio = 0.15, somethingElse = 7,
    getHarvestScaleMultiplier = function(_, fruit, spray, plow, lime, weed, stubble, roller, bee)
        return 1 + 0.4 * spray + 0.15 * plow + 0.15 * lime + 0.15 * weed + 0.025 * stubble + 0.025 * roller + (bee or 0)
    end,
    placeableSystem = { placeables = { {} } },
}

local d = FarmMonitor:collectStrategyDebug()
eq(d.economicDifficulty, 1, "economic difficulty")
eq(d.missionHarvestFields.harvestSprayScaleRatio, 0.4, "mission harvest ratio fields")
eq(d.missionHarvestFields.somethingElse, nil, "only harvest fields")
eq(d.fieldStateClass.HARVEST_SCALE_RATIO_SPRAY, 0.5, "FieldState class dump")
eq(math.abs((d.harvestMultiplierAll1 or 0) - 1.9) < 1e-9, true, "multiplier with every factor at 1")
eq(d.harvestMultiplierAll0, 1, "multiplier with every factor at 0")
eq(d.harvestMultiplierSprayOnly, 1.4, "multiplier with spray only")
eq(d.priceMultiplier, 1.8, "price multiplier")
eq(d.costMultiplier, 0.6, "cost multiplier")
eq(d.economyManagerClass.PRICE_MULTIPLIER["2"], 1.8, "economy constants")
eq(d.fillTypes.WHEAT.pricePerLiter, 0.337, "wheat price")
eq(d.fillTypes.WHEAT.factors["2"], 1.07, "wheat period factor")
eq(d.fillTypes.SEEDS.pricePerLiter, 0.9, "seed price")
eq(d.fillTypes.FERTILIZER, nil, "missing fill type left out")

local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.strategyDebug = "/out/strategyDebug.json"
FarmMonitor.strategyDebugExported = false
FarmMonitor:exportStrategyDebug()
eq(#written, 1, "written once")
eq(FarmMonitor.strategyDebugExported, true, "flag set")
g_currentMission.placeableSystem.placeables = {}
FarmMonitor.strategyDebugExported = false
FarmMonitor:exportStrategyDebug()
eq(#written, 1, "nothing written before placeables load")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
