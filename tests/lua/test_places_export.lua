-- Run from the repository root: lua5.1 tests/lua/test_places_export.lua
-- places.json (spec: docs/specs/2026-11-29-place-sheets-design.md): what a
-- place buys from the player, what it sells, and whether it is for sale.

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

-- Fill types 1 WHEAT, 2 MILK, 3 FERTILIZER; flat economy factors (max = base).
local FT = {
    { name = "WHEAT", pricePerLiter = 0.4, economy = { factors = {} } },
    { name = "MILK", pricePerLiter = 1.0, economy = { factors = {} } },
    { name = "FERTILIZER", pricePerLiter = 1.6, economy = { factors = {} } },
}
g_fillTypeManager = {
    getFillTypeByIndex = function(_, i) return FT[i] end,
    getFillTypeNameByIndex = function(_, i) return FT[i] and FT[i].name end,
}
EconomyManager = { getPriceMultiplier = function() return 1 end }
SeasonPeriod = { EARLY_SPRING = 1, LATE_WINTER = 12 }
SellingStation = { PRICE_FALLING = 1, PRICE_CLIMBING = 2, PRICE_GREAT_DEMAND = 3 }
BuyingStation = {}
Utils = { isBitSet = function(v, bit) return v == bit end }
AccessHandler = { EVERYONE = 0 }

local function placeable(uid, name, owner, extra)
    local p = { uniqueId = uid, ownerFarmId = owner, getName = function() return name end }
    for k, v in pairs(extra or {}) do p[k] = v end
    return p
end
local dairy = placeable("pDairy", "Dairy", 0)
local shop = placeable("pShop", "Farm shop", 0)
local plant = placeable("pPlant", "Oil mill", 0, { getPrice = function() return 125000 end,
    spec_productionPoint = { productionPoint = { productions = {
        { id = "bread", name = "Bread (flour)", cyclesPerMonth = 120, inputs = { { type = 1, amount = 90 } }, outputs = { { type = 2, amount = 45 } } },
        { id = "cake", name = "Cake", cyclesPerMonth = 48, inputs = { { type = 1, amount = 8 }, { type = 3, amount = 8 } }, outputs = { { type = 2, amount = 21 } } },
    } } } })
local mine = placeable("pMine", "My mill", 1, { spec_productionPoint = {}, getPrice = function() return 90000 end })

local function selling(owning, accepted, prices, trends, fields)
    local s = { owningPlaceable = owning, ownerFarmId = 0, acceptedFillTypes = accepted,
        isa = function(_, c) return c == SellingStation end,
        getName = function() return owning:getName() end,
        getEffectiveFillTypePrice = function(_, i) return prices[i] end,
        getCurrentPricingTrend = function(_, i) return trends[i] or 0 end }
    for k, v in pairs(fields or {}) do s[k] = v end
    return s
end
local dairySt = selling(dairy, { [1] = true, [2] = true }, { 0.38, 1.1 }, { [2] = 1 })
local hiddenSt = selling(placeable("pHidden", "Hidden", 0), { [1] = true }, { 0.5 }, {}, { hideFromPricesMenu = true })
local shopSt = { owningPlaceable = shop, providedFillTypes = { [3] = true },
    isa = function(_, c) return c == BuyingStation end,
    getName = function() return "Farm shop" end,
    getEffectiveFillTypePrice = function(_, i) return 1.7 end }

g_currentMission = {
    getFarmId = function() return 1 end,
    storageSystem = {
        getUnloadingStations = function() return { dairySt, hiddenSt, shopSt } end,
        getLoadingStations = function() return { shopSt } end,
    },
    placeableSystem = { placeables = { dairy, shop, plant, mine } },
}

local places = FarmMonitor:collectPlaces()
local by = {}
for _, p in ipairs(places) do by[p.uniqueId] = p end

local d = by.pDairy
eq(d ~= nil, true, "a selling station's placeable is a place")
eq(d.name, "Dairy", "its name")
eq(#d.sells, 2, "every accepted fill type, not only the goods in stock")
local milk
for _, s in ipairs(d.sells) do if s.fillType == "MILK" then milk = s end end
eq(milk.price, 1.1, "current price")
eq(milk.maxPrice, 1.0, "yearly maximum, the goods formula")
eq(milk.trend, "FALLING", "trend from the station's bits")
eq(by.pHidden, nil, "a station hidden from the prices menu is skipped")

local s = by.pShop
eq(#s.buys, 1, "a buying station lists what it provides")
eq(s.buys[1].fillType, "FERTILIZER", "provided fill type")
eq(s.buys[1].price, 1.7, "its price")
eq(#s.buys, 1, "listed once although it is both a loading and an unloading station")

eq(by.pPlant.sale.status, "forSale", "a production point owned by nobody is for sale")
eq(by.pPlant.sale.price, 125000, "with its price")
eq(by.pMine.sale.status, "own", "the player's own production point")

-- What the place makes: its recipes, even when it is not the player's.
local r = by.pPlant.recipes
eq(#r, 2, "every recipe of a production point")
eq(r[1].name, "Bread (flour)", "recipe name")
eq(r[1].cyclesPerMonth, 120, "cycles per month")
eq(r[1].inputs[1].fillType, "WHEAT", "input fill type")
eq(r[1].inputs[1].amount, 90, "input amount per cycle")
eq(r[1].outputs[1].fillType, "MILK", "output fill type")
eq(#r[2].inputs, 2, "several inputs")
eq(by.pDairy.recipes, nil, "a plain selling station makes nothing")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
