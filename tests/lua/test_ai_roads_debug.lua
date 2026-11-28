-- Run from the repository root: lua5.1 tests/lua/test_ai_roads_debug.lua
-- Checks the one-shot AI roads diagnostic dump (aiRoadsDebug.json): every
-- road spline of the AI system with its scene path, length and ends.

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

-- A tiny scene: map/splines/ai/{a1,a2} and map/splines/traffic/t1.
local nodes = {
    [1] = { name = "map" },
    [2] = { name = "splines", parent = 1 },
    [3] = { name = "ai", parent = 2 },
    [4] = { name = "traffic", parent = 2 },
    [10] = { name = "a1", parent = 3, len = 120, p0 = { 0, 5, 0 }, p1 = { 100, 6, 60 } },
    [11] = { name = "a2", parent = 3, len = 40, p0 = { 100, 6, 60 }, p1 = { 130, 6, 80 } },
    [20] = { name = "t1", parent = 4, len = 300, p0 = { -5, 1, -5 }, p1 = { 200, 1, 0 }, isAISpline = false },
}
getName = function(n) return nodes[n].name end
getParent = function(n) return nodes[n].parent or 0 end
getSplineLength = function(n) return nodes[n].len end
getSplineNumOfCV = function(n) return 4 end
getUserAttribute = function(n, k) return nodes[n][k] end
getSplinePosition = function(n, t)
    local p = t == 0 and nodes[n].p0 or nodes[n].p1
    return p[1], p[2], p[3]
end

g_currentMission = {
    aiSystem = { roadSplines = { 10, 11, 20 }, isServer = true },
    trafficSystem = { rootNodeId = 2 },
}

local d = FarmMonitor:collectAIRoadsDebug()
eq(d.hasAISystem, true, "AI system found")
eq(d.roadSplineCount, 3, "every road spline counted")
eq(d.trafficRootPath, "map/splines", "traffic root path")
eq(d.countsByParent["map/splines/ai"], 2, "AI splines grouped by parent")
eq(d.countsByParent["map/splines/traffic"], 1, "traffic splines grouped by parent")
eq(d.splines[1].path, "map/splines/ai/a1", "spline path")
eq(d.splines[1].length, 120, "spline length")
eq(d.splines[1].numCV, 4, "control point count")
eq(d.splines[2].startPos[1], 100, "start x")
eq(d.splines[2].endPos[3], 80, "end z")
eq(d.splines[3].isAISpline, false, "isAISpline attribute")
eq(d.aiSystemKeys.isServer, true, "AI system dump")

-- A failing engine call leaves the field out instead of breaking the dump.
getSplineLength = function() error("not a spline") end
eq(FarmMonitor:collectAIRoadsDebug().splines[1].length, nil, "failing call left out")

local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.aiRoadsDebug = "/out/aiRoadsDebug.json"
FarmMonitor.aiRoadsDebugExported = false
g_currentMission.aiSystem.roadSplines = {}
FarmMonitor:exportAIRoadsDebug()
eq(#written, 0, "no dump before the AI system has splines")
eq(FarmMonitor.aiRoadsDebugExported, false, "retried later")
g_currentMission.aiSystem.roadSplines = { 10 }
FarmMonitor:exportAIRoadsDebug()
eq(#written, 1, "dump written once splines exist")
eq(written[1].path, "/out/aiRoadsDebug.json", "dump path")
eq(FarmMonitor.aiRoadsDebugExported, true, "one-shot flag set")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
