-- Run from the repository root: lua5.1 tests/lua/test_buildings_export.lua
-- Loads FarmMonitor.lua with minimal game stubs and checks the buildings.json
-- export (spec: docs/specs/2026-11-28-map-buildings-design.md).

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
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end
local function quadStr(q)
    local parts = {}
    for i = 1, #q do parts[i] = tostring(q[i]) end
    return table.concat(parts, ",")
end

-- Scene stub: a node is a table {x, y, z} in world space. Test-area start
-- nodes carry no rotation, so localToWorld is a plain offset.
entityExists = function(n) return type(n) == "table" end
getWorldTranslation = function(n) return n[1], n[2], n[3] end
getTranslation = function(n) return n.lx, n.ly, n.lz end
localToWorld = function(n, lx, ly, lz) return n[1] + lx, n[2] + ly, n[3] + lz end
local function node(x, z) return { x, 0, z } end

-- quadFromStartWidthHeight: start, start+width, start+width+height, start+height.
local q = FarmMonitor.quadFromStartWidthHeight(10, 20, 30, 20, 10, 25)
eq(quadStr(q), "10,20,30,20,30,25,10,25", "quad from start/width/height")
q = FarmMonitor.quadFromStartWidthHeight(0.04, 0, 3.26, 0, 0, 1.15)
eq(quadStr(q), "0,0,3.3,0,3.2,1.2,0,1.2", "quad corners rounded to 0.1 m")

-- A clear area and a level area on the same nodes give one quadrilateral.
local s, w, h = node(0, 0), node(10, 0), node(0, 5)
local yard = {
    spec_clearAreas = { areas = { { start = s, width = w, height = h } } },
    spec_leveling = { levelAreas = {
        { start = s, width = w, height = h },
        { start = node(20, 0), width = node(24, 0), height = node(20, 3) },
    } },
    spec_placement = { testAreas = { { startNode = node(-50, -50), endNode = { lx = 1, ly = 0, lz = 1 } } } },
}
local areas, source = FarmMonitor:placeableAreas(yard)
eq(source, "clearLevel", "clear+level source")
eq(#areas, 2, "clear and level merged without duplicates")
eq(quadStr(areas[1]), "0,0,10,0,10,5,0,5", "first clear/level quad")
eq(quadStr(areas[2]), "20,0,24,0,24,3,20,3", "second level quad")

-- Indoor (covered) areas describe the building itself: they win, and the
-- clear and level areas become its yards (material stores, levelled ground).
local barn = {
    spec_indoorAreas = { areas = {
        { start = node(0, 0), width = node(30, 0), height = node(0, 12) },
        { start = node(40, 0), width = node(60, 0), height = node(40, 12) },
    } },
    spec_clearAreas = { areas = { { start = node(-5, -5), width = node(65, -5), height = node(-5, 30) } } },
    spec_leveling = { levelAreas = { { start = node(-5, -5), width = node(65, -5), height = node(-5, 30) } } },
}
local yards
areas, source, yards = FarmMonitor:placeableAreas(barn)
eq(source, "indoor", "indoor source")
eq(#areas, 2, "both covered bodies")
eq(quadStr(areas[2]), "40,0,60,0,60,12,40,12", "second covered body")
eq(#yards, 1, "clear and level yard, without duplicate")
eq(quadStr(yards[1]), "-5,-5,65,-5,65,30,-5,30", "yard quad")
areas, source, yards = FarmMonitor:placeableAreas(yard)
eq(source, "clearLevel", "without indoor, clear+level is the footprint")
eq(#yards, 0, "no yards when clear+level is the footprint")

-- Without clear or level areas, the test areas are used.
local shed = { spec_placement = { testAreas = {
    { startNode = node(100, 200), endNode = { lx = 8, ly = 0, lz = 6 } },
} } }
areas, source = FarmMonitor:placeableAreas(shed)
eq(source, "test", "test-area source")
eq(quadStr(areas[1]), "100,200,108,200,108,206,100,206", "test-area quad")

-- Then the tip-occlusion areas.
local heap = { spec_tipOcclusionAreas = { areas = {
    { startNode = node(5, 5), endNode = { lx = 2, ly = 0, lz = 2 } },
} } }
areas, source = FarmMonitor:placeableAreas(heap)
eq(source, "tipOcclusion", "tip-occlusion source")
eq(quadStr(areas[1]), "5,5,7,5,7,7,5,7", "tip-occlusion quad")

-- Nothing usable: no areas. Nodes that no longer exist are ignored.
areas, source = FarmMonitor:placeableAreas({ spec_clearAreas = { areas = { { start = 0, width = 0, height = 0 } } } })
eq(source, "none", "no area source")
eq(#areas, 0, "no area list")

-- collectBuildings: one entry per placeable except fences, sorted by uniqueId.
local function placeable(id, fields)
    local p = fields or {}
    p.uniqueId = id
    p.rootNode = p.rootNode or node(1, 2)
    p.getName = function() return "Name " .. id end
    p.getOwnerFarmId = function() return p.farmId or 0 end
    return p
end
yard = placeable("b_yard", yard); yard.farmId = 1
shed = placeable("a_shed", shed); shed.farmId = 3; shed.isPreplaced = true
local station = placeable("c_station", {
    spec_sellingStation = {},
    spec_hotspots = { mapHotspots = { { worldX = 640.04, worldZ = -12.36 } } },
})
local fence = placeable("d_fence", { spec_fence = {} })
-- FS25 also has PlaceableNewFence (spec_newFence): the Alps savegame's fences
-- use it and slipped through a spec_fence-only filter.
local newFence = placeable("e_newfence", { spec_newFence = {} })
g_currentMission = {
    placeableSystem = { placeables = { yard, station, fence, newFence, shed } },
    getFarmId = function() return 1 end,
}

local list = FarmMonitor:collectBuildings()
eq(#list, 3, "fences are skipped")
eq(list[1].uniqueId, "a_shed", "sorted by uniqueId")
eq(list[1].farmId, 3, "farmId exported")
eq(list[1].preplaced, true, "preplaced flag")
eq(list[1].source, "test", "source exported")
eq(list[2].name, "Name b_yard", "name exported")
eq(list[2].preplaced, false, "player-placed flag")
eq(#list[2].areas, 2, "areas exported")
eq(#list[2].yards, 0, "yards exported (empty)")
eq(list[2].x, 1, "position from root node x")
eq(list[2].z, 2, "position from root node z")
eq(list[3].type, "SELLING_STATION", "type like hotspots.json")
eq(list[3].source, "none", "fallback source")
eq(#list[3].areas, 0, "fallback has no areas")
eq(list[3].x, 640, "fallback position from the map hotspot x")
eq(list[3].z, -12.4, "fallback position from the map hotspot z")

-- A placeable whose areas raise an error is still listed, without areas.
local broken = placeable("e_broken", { spec_clearAreas = setmetatable({}, { __index = function() error("boom") end }) })
g_currentMission.placeableSystem.placeables = { broken }
list = FarmMonitor:collectBuildings()
eq(#list, 1, "broken placeable kept")
eq(list[1].source, "none", "broken placeable has no areas")

-- exportBuildings writes once, then only when the set of placeables changes.
g_currentMission.placeableSystem.placeables = { yard, station }
FarmMonitor.savegameId = "MAP_savegame2"
FarmMonitor.paths = { buildings = "buildings.json" }
local writes = {}
FarmMonitor.writeJSON = function(_, path, data) writes[#writes + 1] = { path = path, data = data } end

FarmMonitor.buildingsSignature = nil
FarmMonitor:exportBuildingsIfChanged()
eq(#writes, 1, "first export writes")
eq(writes[1].path, "buildings.json", "written path")
eq(writes[1].data.savegameId, "MAP_savegame2", "savegameId")
eq(writes[1].data.playerFarmId, 1, "playerFarmId")
eq(#writes[1].data.buildings, 2, "buildings in file")

FarmMonitor:exportBuildingsIfChanged()
eq(#writes, 1, "unchanged set does not rewrite")

g_currentMission.placeableSystem.placeables = { yard, station, shed }
FarmMonitor:exportBuildingsIfChanged()
eq(#writes, 2, "a placed building rewrites")

g_currentMission.placeableSystem.placeables = { yard, shed }
FarmMonitor:exportBuildingsIfChanged()
eq(#writes, 3, "a sold building rewrites")

-- A fallback position never lands at the origin: a placeable without areas
-- or hotspot whose root sits at (0,0) takes its first non-zero child, and is
-- left out when it has none.
getNumOfChildren = function(n) return n.children and #n.children or 0 end
getChildAt = function(n, i) return n.children[i + 1] end
local origin = node(0, 0)
origin.children = { node(0, 0), node(812.34, -45.67) }
local weigh = placeable("f_weigh", { rootNode = origin })
local lost = placeable("g_lost", { rootNode = node(0, 0) })
g_currentMission.placeableSystem.placeables = { weigh, lost }
local fallbacks = FarmMonitor:collectBuildings()
eq(#fallbacks, 1, "placeable stuck at the origin is left out")
eq(fallbacks[1].uniqueId, "f_weigh", "placeable with a placed child kept")
eq(fallbacks[1].x, 812.3, "position from the first non-zero child x")
eq(fallbacks[1].z, -45.7, "position from the first non-zero child z")

-- Real fence segments of savegame2/placeables.xml (Alps, 2026-11-28).
local cowBarnSegments = {
    { startPosX = 148.143, startPosY = 29.786, startPosZ = -593.213, endPosX = 147.782, endPosY = 29.909, endPosZ = -590.376 },
    { startPosX = 147.782, startPosY = 29.909, startPosZ = -590.376, endPosX = 178.152, endPosY = 34.303, endPosZ = -587.531 },
    { startPosX = 178.152, startPosY = 34.303, startPosZ = -587.531, endPosX = 166.249, endPosY = 32.502, endPosZ = -569.164 },
    { startPosX = 166.249, startPosY = 32.502, startPosZ = -569.164, endPosX = 148.728, endPosY = 30.277, endPosZ = -556.778 },
    { startPosX = 148.728, startPosY = 30.277, startPosZ = -556.778, endPosX = 129.371, endPosY = 29.786, endPosZ = -555.822 },
    { startPosX = 129.371, startPosY = 29.786, startPosZ = -555.822, endPosX = 108.556, endPosY = 29.786, endPosZ = -564.836 },
    { startPosX = 108.556, startPosY = 29.786, startPosZ = -564.836, endPosX = 99.014, endPosY = 29.786, endPosZ = -572.863 },
    { startPosX = 99.014, startPosY = 29.786, startPosZ = -572.863, endPosX = 102.169, endPosY = 29.786, endPosZ = -594.772 },
}
local chickenBarnSegments = {
    { startPosX = 139.608, startPosY = 29.786, startPosZ = -659.236, endPosX = 169.608, endPosY = 30.99, endPosZ = -659.395 },
    { startPosX = 169.608, startPosY = 30.99, startPosZ = -659.395, endPosX = 180.819, endPosY = 33.308, endPosZ = -640.05 },
    { startPosX = 180.819, startPosY = 33.308, startPosZ = -640.05, endPosX = 185.257, endPosY = 34.947, endPosZ = -628.909 },
    { startPosX = 185.257, startPosY = 34.947, startPosZ = -628.909, endPosX = 160.659, endPosY = 29.786, endPosZ = -629.235 },
    { startPosX = 160.659, startPosY = 29.786, startPosZ = -629.235, endPosX = 159.987, endPosY = 29.786, endPosZ = -645.821 },
    { startPosX = 159.987, startPosY = 29.786, startPosZ = -645.821, endPosX = 139.436, endPosY = 29.786, endPosZ = -647.237 },
}

-- Animal pens are the husbandry's own fence (spec_husbandryFence.fence),
-- exported as the building's "fence"; decorative fences go to a separate
-- "fences" list with their segments only.
local cowBarn = placeable("h_cowbarn", { spec_husbandryFence = { fence = { segments = cowBarnSegments } } })
cowBarn.farmId = 1
local chickenBarn = placeable("i_chickenbarn", { spec_husbandryFence = { fence = { segments = chickenBarnSegments } } })
chickenBarn.farmId = 1
local deco = placeable("j_deco", { spec_newFence = { fence = { segments = {
    { startPosX = -475.032, startPosY = 56.9, startPosZ = 668.067, endPosX = -468.423, endPosY = 56.8, endPosZ = 662.882 },
    { startPosX = -468.409, startPosY = 56.8, startPosZ = 662.871, endPosX = -463.409, endPosY = 56.8, endPosZ = 658.877 },
    { odd = true },
} } } })
g_currentMission.placeableSystem.placeables = { cowBarn, chickenBarn, deco }
local withFences = FarmMonitor:collectBuildings()
eq(#withFences, 2, "decorative fence is not a building")
eq(#withFences[1].fence, 8, "cow barn pen: 8 segments as in placeables.xml")
eq(table.concat(withFences[1].fence[1], ","), "148.1,-593.2,147.8,-590.4", "first pen segment, rounded to 0.1 m")
eq(#withFences[2].fence, 6, "chicken barn pen: 6 segments as in placeables.xml")
local fences = FarmMonitor:collectFences()
eq(#fences, 1, "one decorative fence")
eq(fences[1].uniqueId, "j_deco", "decorative fence id")
eq(#fences[1].segments, 2, "segment without positions is skipped")
eq(table.concat(fences[1].segments[2], ","), "-468.4,662.9,-463.4,658.9", "decorative segment")

local written
FarmMonitor.writeJSON = function(_, path, data) written = data end
FarmMonitor.buildingsSignature = nil
FarmMonitor:exportBuildingsIfChanged()
eq(written ~= nil and #written.fences, 1, "buildings.json carries the fences list")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
