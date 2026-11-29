-- Run from the repository root: lua5.1 tests/lua/test_goods_vehicles.lua
-- Goods count what the player's vehicles carry (a milk tanker) and keep a
-- good the farm produces even at 0, so its card and its sale advice stay.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p)
    local m = 10 ^ (p or 0)
    return math.floor(v * m + 0.5) / m
end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1 else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

-- Fill types: 1 MILK, 2 DIESEL, 3 MANURE, 4 WHEAT, 5 DEF, 6 EGG
local NAMES = { "MILK", "DIESEL", "MANURE", "WHEAT", "DEF", "EGG" }
local FT = {}
for i, n in ipairs(NAMES) do FT[i] = { name = n, title = n, pricePerLiter = 1, economy = { factors = {} } } end
g_fillTypeManager = {
    getFillTypeByIndex = function(_, i) return FT[i] end,
    getFillTypeNameByIndex = function(_, i) return NAMES[i] end,
}
EconomyManager = { getPriceMultiplier = function() return 1 end }
SeasonPeriod = { EARLY_SPRING = 1, LATE_WINTER = 12 }
SellingStation = { PRICE_FALLING = 1, PRICE_CLIMBING = 2, PRICE_GREAT_DEMAND = 3 }
Utils = { isBitSet = function(v, bit) return v == bit end }
g_modIsLoaded = {}
getWorldTranslation = function() return 0, 0, 0 end

local dairy = { ownerFarmId = 0, isa = function(_, c) return c == SellingStation end, acceptedFillTypes = { [1] = true, [6] = true },
    getName = function() return "Dairy" end, getEffectiveFillTypePrice = function() return 1.2 end,
    getCurrentPricingTrend = function() return 1 end }

-- A husbandry that produces milk (none in store now) and eggs (none either).
local barn = { ownerFarmId = 1, getUniqueId = function() return "barn" end, getName = function() return "Barn" end,
    spec_husbandry = { storage = { fillLevels = { [1] = 0, [6] = 0 } },
        loadingStation = { supportedFillTypes = { [1] = true, [6] = true } } } }

local function fu(ft, level) return { fillType = ft, fillLevel = level } end
local tanker = { ownerFarmId = 1, rootNode = 101, getFullName = function() return "Milk tanker" end,
    spec_fillUnit = { fillUnits = { fu(1, 8000) } } }
local tractor = { ownerFarmId = 1, rootNode = 102, getFullName = function() return "Tractor" end,
    spec_fillUnit = { fillUnits = { fu(2, 300), fu(5, 40) } },
    spec_motorized = { consumersByFillType = { [2] = {}, [5] = {} } } }
local combine = { ownerFarmId = 1, rootNode = 103, getFullName = function() return "Combine" end,
    spec_fillUnit = { fillUnits = { fu(4, 5000), fu(2, 600) } },
    spec_motorized = { consumersByFillType = { [2] = {} } } }
local neighbour = { ownerFarmId = 2, rootNode = 104, getFullName = function() return "Their tanker" end,
    spec_fillUnit = { fillUnits = { fu(1, 9000) } } }

g_currentMission = {
    getFarmId = function() return 1 end,
    storageSystem = { getUnloadingStations = function() return { dairy } end },
    placeableSystem = { placeables = { barn } },
    vehicleSystem = { vehicles = { tanker, tractor, combine, neighbour } },
}
FarmMonitor.buildPlaceableAnchors = function() return {} end

local goods = {}
for _, g in ipairs(FarmMonitor:collectGoods()) do goods[g.fillType] = g end

eq(goods.MILK ~= nil, true, "milk in a tanker is still a good")
eq(goods.MILK.totalLiters, 8000, "the tanker's milk is counted")
eq(goods.MILK.storageLocations[1].sourceType, "vehicle", "its source is a vehicle")
eq(goods.MILK.storageLocations[1].name, "Milk tanker", "named after the vehicle")
eq(goods.MILK.storageLocations[1].vehicleId, "101", "with the vehicle id the dashboard knows")
eq(#goods.MILK.sellingStations, 1, "and its prices")
eq(goods.WHEAT.totalLiters, 5000, "a combine's tank counts")
eq(goods.DIESEL, nil, "fuel is the vehicle's own, not a good")
eq(goods.DEF, nil, "AdBlue neither")
eq(goods.EGG ~= nil, true, "a good the farm produces keeps its card at 0")
eq(goods.EGG.totalLiters, 0, "at 0")
eq(#goods.EGG.sellingStations, 1, "with its prices")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
