-- Run from the repository root: lua5.1 tests/lua/test_ai_roads_export.lua
-- Checks the AI roads export (aiRoads.json, spec
-- docs/specs/2026-11-28-map-ai-roads-design.md): every spline of
-- aiSystem.roadSplines, labelled map / placeable / traffic, sampled every
-- 2 m and rounded to 0.1 m, written once per session.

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

-- Scene: map.i3d/gameplay/splines/{ai/a1, trafficSystem/t1}, and a placeable
-- (root node 50) with its own spline p1. a1 runs straight 5 m along x.
local nodes = {
    [1] = { name = "map.i3d" },
    [2] = { name = "splines", parent = 1 },
    [3] = { name = "ai", parent = 2 },
    [4] = { name = "trafficSystem", parent = 2 },
    [10] = { name = "a1", parent = 3, len = 5, from = { 10.04, 20.06 }, to = { 15.04, 20.06 } },
    [20] = { name = "t1", parent = 4, len = 1, from = { 0, 0 }, to = { 1, 0 } },
    [50] = { name = "silo", parent = 1 },
    [51] = { name = "p1", parent = 50, len = 2, from = { 3, 3 }, to = { 3, 5 } },
}
getName = function(n) return nodes[n].name end
getParent = function(n) return nodes[n].parent or 0 end
getSplineLength = function(n) return nodes[n].len end
getSplinePosition = function(n, t)
    local a, b = nodes[n].from, nodes[n].to
    return a[1] + (b[1] - a[1]) * t, 7, a[2] + (b[2] - a[2]) * t
end

g_currentMission = {
    missionInfo = { mapId = "MapAlpine" },
    aiSystem = { roadSplines = { 10, 20, 51 } },
    trafficSystem = { rootNodeId = 4 },
    placeableSystem = { placeables = { { rootNode = 50 } } },
}
FarmMonitor.savegameId = "sg1"

local d = FarmMonitor:collectAIRoads()
eq(d.savegameId, "sg1", "savegame id")
eq(d.mapId, "MapAlpine", "map id")
eq(#d.splines, 3, "every road spline exported")
local a1, t1, p1 = d.splines[1], d.splines[2], d.splines[3]
eq(a1.id, 1, "sequential id")
eq(a1.name, "a1", "name")
eq(a1.kind, "map", "map spline")
eq(t1.kind, "traffic", "spline under the traffic root")
eq(p1.kind, "placeable", "spline of a placeable")
eq(a1.path, "map.i3d/splines/ai/a1", "scene path")
eq(a1.length, 5, "length")
-- 5 m every 2 m: 3 steps, 4 points, ends included, rounded to 0.1 m.
eq(a1.points, "10,20.1 11.7,20.1 13.4,20.1 15,20.1", "points every 2 m, rounded")
eq(t1.points, "0,0 1,0", "a short spline keeps both ends")

-- A spline the engine cannot read is left out, not the whole export.
getSplineLength = function(n) if n == 20 then error("gone") end return nodes[n].len end
eq(#FarmMonitor:collectAIRoads().splines, 2, "unreadable spline skipped")
getSplineLength = function(n) return nodes[n].len end

local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.aiRoads = "/out/aiRoads.json"
FarmMonitor.aiRoadsExported = false
g_currentMission.aiSystem.roadSplines = {}
FarmMonitor:exportAIRoads()
eq(#written, 0, "nothing written before the AI system has splines")
eq(FarmMonitor.aiRoadsExported, false, "retried later")
g_currentMission.aiSystem.roadSplines = { 10 }
FarmMonitor:exportAIRoads()
eq(#written, 1, "written once splines exist")
eq(written[1].path, "/out/aiRoads.json", "export path")
eq(FarmMonitor.aiRoadsExported, true, "once per session")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
