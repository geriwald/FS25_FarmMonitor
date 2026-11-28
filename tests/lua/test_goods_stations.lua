-- Run from the repository root: lua5.1 tests/lua/test_goods_stations.lua
-- The goods view must not list the player's own selling stations (for
-- instance a production point's own sell trigger) as a place to sell.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}

dofile("FS25_FarmMonitor/FarmMonitor.lua")

SellingStation = {}
local function station(name, fields)
    fields.name = name
    fields.isa = function(_, class) return class == SellingStation and not fields.notSelling end
    return fields
end
local public    = station("Co-op",    { ownerFarmId = 0 })
local own       = station("My plant", { ownerFarmId = 1 })
local ownByPlac = station("My barn",  { owningPlaceable = { ownerFarmId = 1 } })
local otherFarm = station("Neighbour", { ownerFarmId = 2 })
local hidden    = station("Hidden",   { ownerFarmId = 0, hideFromPricesMenu = true })
local notSell   = station("Silo",     { ownerFarmId = 0, notSelling = true })

g_currentMission = {
    getFarmId = function() return 1 end,
    storageSystem = { getUnloadingStations = function()
        return { public, own, ownByPlac, otherFarm, hidden, notSell }
    end },
}

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1 else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

local names = {}
for _, s in ipairs(FarmMonitor:collectSellingStations()) do names[s.name] = true end
eq(names["Co-op"], true, "public station kept")
eq(names["Neighbour"], true, "another farm's station kept")
eq(names["My plant"], nil, "own station excluded")
eq(names["My barn"], nil, "station of an own placeable excluded")
eq(names["Hidden"], nil, "hidden station excluded")
eq(names["Silo"], nil, "non-selling station excluded")

g_currentMission.storageSystem = nil
eq(#FarmMonitor:collectSellingStations(), 0, "no storage system gives no stations")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
