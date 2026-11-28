-- Run from the repository root: lua5.1 tests/lua/test_husbandry_rates.lua
-- Loads FarmMonitor.lua with minimal game stubs and checks the husbandry
-- rate and cluster exports against mock placeables.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p)
    local m = 10 ^ (p or 0)
    return math.floor(v * m + 0.5) / m
end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local fillTypeNames = { [10] = "MILK", [20] = "EGG", [30] = "WOOL", [25] = "STRAW", [31] = "SILAGE", [152] = "MINERAL_FEED" }
g_fillTypeManager = {
    getFillTypeNameByIndex = function(_, idx) return fillTypeNames[idx] end,
}
local subTypes = { [1] = { name = "COW_HOLSTEIN" }, [2] = { name = "CHICKEN" } }
g_currentMission = {
    environment = { timeAdjustment = 0.5 },
    animalSystem = { getSubTypeByIndex = function(_, idx) return subTypes[idx] end },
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

local function cluster(subTypeIndex, num, age, health)
    return {
        subTypeIndex = subTypeIndex, health = health,
        getNumAnimals = function() return num end,
        getAge = function() return age end,
    }
end

-- Cow barn with feeding robot, automatic water, straw, milk and slurry.
local barn = {
    spec_husbandry = { productionFactor = 0.9, globalProductionFactor = 0.8 },
    spec_husbandryFood = { litersPerHour = 146.0 },
    spec_husbandryWater = { litersPerHour = 300.0, automaticWaterSupply = true },
    spec_husbandryStraw = { inputLitersPerHour = 79.0, outputLitersPerHour = 166.7 },
    spec_husbandryLiquidManure = { litersPerHour = 208.3 },
    spec_husbandryMilk = { litersPerHour = { [10] = 125.0 } },
    spec_husbandryFeedingRobot = { feedingRobot = { unloadingSpots = {
        { fillLevel = 74101.4, capacity = 115000, fillTypes = { 31 } },
        { fillLevel = 46119, capacity = 49000, fillTypes = { 25 } },
        { fillLevel = 6475, capacity = 49000, fillTypes = { 152, 999 } },
        { fillLevel = 100, capacity = 49000, fillTypes = { [25] = true } },
    }, robot = { recipe = { fillType = 116, ingredients = {
        { fillTypes = { 31 }, ratio = 0.39007092198582, title = "Silage" },
        { fillTypes = { 25 }, ratio = 0.17730496453901, title = "Straw" },
        { fillTypes = { 152 }, ratio = 0.042553191489362, title = "Mineral" },
    } } } } },
    spec_husbandryAnimals = { clusterSystem = { getClusters = function()
        return { cluster(1, 20, 30, 100) }
    end } },
}

local r = FarmMonitor:getHusbandryRates(barn)
eq(r.timeAdjustment, 0.5, "barn timeAdjustment")
eq(r.productionFactor, 0.9, "barn productionFactor")
eq(r.globalProductionFactor, 0.8, "barn globalProductionFactor")
eq(r.food, 146.0, "barn food")
eq(r.water, 300.0, "barn water")
eq(r.waterAutomatic, true, "barn waterAutomatic")
eq(r.straw, 79.0, "barn straw")
eq(r.manure, 166.7, "barn manure")
eq(r.liquidManure, 208.3, "barn liquidManure")
eq(r.feedingRobot, true, "barn feedingRobot")
eq(#r.outputs, 1, "barn outputs count")
eq(r.outputs[1].fillType, "MILK", "barn output fillType")
eq(r.outputs[1].litersPerHour, 125.0, "barn output rate")

local c = FarmMonitor:getHusbandryClusters(barn)
eq(#c, 1, "barn clusters count")
eq(c[1].subType, "COW_HOLSTEIN", "cluster subType")
eq(c[1].numAnimals, 20, "cluster numAnimals")
eq(c[1].age, 30, "cluster age")
eq(c[1].health, 100, "cluster health")

local stock = FarmMonitor:getFeedingRobotStock(barn)
eq(#stock, 4, "robot stock spots")
eq(stock[4].fillTypes[1], "STRAW", "set-style fillTypes read by key")
eq(stock[1].fillTypes[1], "SILAGE", "spot fill type name")
eq(stock[1].level, 74101, "spot level rounded")
eq(stock[1].capacity, 115000, "spot capacity")
eq(#stock[3].fillTypes, 1, "unknown fill type index skipped")
eq(FarmMonitor:getFeedingRobotStock({}), nil, "no robot gives nil stock")
eq(FarmMonitor:getFeedingRobotStock({ spec_husbandryFeedingRobot = { feedingRobot = {} } }), nil, "robot without spots gives nil")

local recipe = FarmMonitor:getFeedingRobotRecipe(barn)
eq(#recipe, 3, "recipe ingredients")
eq(recipe[1].fillTypes[1], "SILAGE", "ingredient fill type name")
eq(recipe[2].ratio, 0.17730496453901, "ingredient ratio")
eq(FarmMonitor:getFeedingRobotRecipe({}), nil, "no robot gives nil recipe")
eq(FarmMonitor:getFeedingRobotRecipe({ spec_husbandryFeedingRobot = { feedingRobot = {} } }), nil, "robot without recipe gives nil")

-- Chicken coop: food and egg pallets only, no water, straw or robot spec.
local coop = {
    spec_husbandry = { productionFactor = 1, globalProductionFactor = 1 },
    spec_husbandryFood = { litersPerHour = 41.9 },
    spec_husbandryPallets = { litersPerHour = { [20] = 12.5 } },
    spec_husbandryAnimals = { clusterSystem = { getClusters = function()
        return { cluster(2, 100, 12, 90), cluster(2, 101, 0, 90) }
    end } },
}

r = FarmMonitor:getHusbandryRates(coop)
eq(r.food, 41.9, "coop food")
eq(r.water, nil, "coop water absent")
eq(r.waterAutomatic, nil, "coop waterAutomatic absent")
eq(r.straw, nil, "coop straw absent")
eq(r.feedingRobot, nil, "coop feedingRobot absent")
eq(#r.outputs, 1, "coop outputs count")
eq(r.outputs[1].fillType, "EGG", "coop output fillType")

c = FarmMonitor:getHusbandryClusters(coop)
eq(#c, 2, "coop clusters count")
eq(c[2].numAnimals, 101, "coop second cluster numAnimals")

-- A placeable without husbandry specs exports nothing.
eq(FarmMonitor:getHusbandryRates({}), nil, "no specs gives nil rates")
eq(#FarmMonitor:getHusbandryClusters({}), 0, "no specs gives empty clusters")

-- collectHusbandries carries rates and clusters in each entry.
g_currentMission.getFarmId = function() return 1 end
g_currentMission.placeableSystem = { placeables = { barn } }
g_fillTypeManager.fillTypes = {}
g_fillTypeManager.getFillTypeByName = function() return nil end
barn.ownerFarmId = 1
barn.getUniqueId = function() return "placeable-barn" end
barn.getHusbandryCapacity = function() return 0 end
FarmMonitor.placeableName = function() return "Barn" end
FarmMonitor.getAnimalType = function() return "COW" end
FarmMonitor.maxAnimals = function() return 105 end
FarmMonitor.getFoodInfo = function() return FarmMonitor.arr() end
FarmMonitor.getFoodTotal = function() return nil end

local entries = FarmMonitor:collectHusbandries()
eq(#entries, 1, "collect entries count")
eq(entries[1].rates ~= nil and entries[1].rates.food, 146.0, "collect entry rates.food")
eq(entries[1].clusters ~= nil and #entries[1].clusters, 1, "collect entry clusters")
eq(entries[1].robotStock ~= nil and #entries[1].robotStock, 4, "collect entry robotStock")
eq(entries[1].robotRecipe ~= nil and #entries[1].robotRecipe, 3, "collect entry robotRecipe")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
