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

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
