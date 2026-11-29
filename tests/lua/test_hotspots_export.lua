-- Run from the repository root: lua5.1 tests/lua/test_hotspots_export.lua
-- hotspots.json carries the game's own hotspot type (PlaceableHotspot.TYPE)
-- and map category, so the dashboard draws the families of the in-game map,
-- and also the in-game map's hotspots that no placeable holds.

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

PlaceableHotspot = { TYPE = { UNLOADING = 1, LOADING = 2, PRODUCTION_POINT = 3, SHOP = 4, FUEL = 5, TRAIN = 6, FARM = 7 } }
MapHotspot = { CATEGORY_UNLOADING = 10, CATEGORY_LOADING = 11, CATEGORY_PRODUCTION = 12, CATEGORY_SHOP = 13,
    CATEGORY_OTHER = 14, CATEGORY_ANIMAL = 15, CATEGORY_STEERABLE = 16, CATEGORY_PLAYER = 17 }

local function hotspot(typ, cat, x, z, name)
    return { placeableType = typ, worldX = x, worldZ = z,
        getCategory = function() return cat end,
        getName = function() return name end }
end
local function placeable(uid, name, hotspots, extra)
    local p = { uniqueId = uid, getName = function() return name end, spec_hotspots = { mapHotspots = hotspots } }
    for k, v in pairs(extra or {}) do p[k] = v end
    return p
end

local gas = hotspot(5, 14, 10, 20)
local trainA, trainB = hotspot(6, 14, 1, 2, "Station A"), hotspot(6, 14, 3, 4, "Station B")
local mill = hotspot(3, 12, 5, 6)
local loose = hotspot(nil, 13, 7, 8, "Map shop")
local tractor = hotspot(nil, 16, 9, 9, "Tractor")
local playerSpot = hotspot(nil, 17, 9, 9, "Player")

g_currentMission = {
    placeableSystem = { placeables = {
        placeable("pGas", "Gas station", { gas }),
        placeable("pTrain", "TrainSystem", { trainA, trainB }),
        placeable("pMill", "Mill", { mill }, { spec_productionPoint = {} }),
    } },
    hud = { getIngameMap = function(self) return self.ingameMap end,
        ingameMap = { hotspots = { gas, mill, loose, tractor, playerSpot } } },
}

local list = FarmMonitor:collectHotspots()
local by = {}
for _, h in ipairs(list) do by[h.name] = h end

eq(by["Gas station"].hotspotType, "FUEL", "the game's hotspot type, by name")
eq(by["Gas station"].category, "OTHER", "the game's map category, by name")
eq(by["Gas station"].type, "MISC", "our own placeable type stays")
eq(by["Mill"].type, "PRODUCTION_POINT", "production point")
eq(by["Mill"].hotspotType, "PRODUCTION_POINT", "and its hotspot type")
eq(by["TrainSystem"].hotspotType, "TRAIN", "train hotspot")
eq(by["Map shop"] ~= nil, true, "an in-game map hotspot that no placeable holds is exported")
eq(by["Map shop"].category, "SHOP", "with its category")
eq(by["Map shop"].type, "MISC", "and no placeable type")
eq(by["Tractor"], nil, "vehicles are not places")
eq(by["Player"], nil, "players are not places")
local n = 0
for _ in ipairs(list) do n = n + 1 end
eq(n, 5, "gas, two train hotspots, mill, map shop: each once")

-- Older game data: no type table, no category getter.
PlaceableHotspot, MapHotspot = nil, nil
g_currentMission.hud = nil
local old = FarmMonitor:collectHotspots()
eq(#old, 4, "the placeables' hotspots without the game's tables")
eq(old[1].hotspotType, nil, "no type name without PlaceableHotspot.TYPE")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
