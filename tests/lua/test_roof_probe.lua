-- Run from the repository root: lua5.1 tests/lua/test_roof_probe.lua
-- The roof probe (spec: docs/specs/2026-11-28-map-building-roofs-design.md,
-- step 1) runs once per session, spread over frames within a ray and time
-- budget, and writes roofProbe/status.json and roofProbe/roofProbe.json.

addModEventListener = function() end
addConsoleCommand = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p)
    local m = 10 ^ (p or 0)
    return math.floor(v * m + 0.5) / m
end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")
dofile("FS25_FarmMonitor/RoofProbe.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

-- Scene: node handles are numbers; 1 = the barn's root, 11 = its roof
-- (child of 10, child of 1), 99 = a tree (foreign), 0 = terrain.
local parents = { [10] = 1, [11] = 10, [99] = 0 }
getParent = function(n) return parents[n] or 0 end
getName = function(n) return "node" .. n end
getCollisionFilterGroup = function() return 0x1034 end
entityExists = function(n) return type(n) == "table" end
getWorldTranslation = function(n) if type(n) == "table" then return n[1], 0, n[2] end return 0, 0, 0 end
getTerrainHeightAtWorldPos = function() return 100 end
g_terrainNode = 1
local now = 0
getTimeSec = function() return now end

-- Roof over |x| < 4 and |z| < 4 at 108 m, a tree hit first at 112 m over x < -2.
local rays = 0
raycastAll = function(x, y, z, dx, dy, dz, dist, cb, target)
    rays = rays + 1
    now = now + 0.00001                                   -- 0.01 ms per ray
    if x < -2 and target[cb](target, 99, x, 112, z, 1) == false then return end
    if math.abs(x) < 4 and math.abs(z) < 4 and target[cb](target, 11, x, 108, z, 1) == false then return end
    target[cb](target, 0, x, 100, z, 50)
end

local written = {}
FarmMonitor.writeJSON = function(_, path, data) written[path] = data end
FarmMonitor.paths.outputDir = "/out/"
createFolder = function() end
local function areaNode(x, z) return { x, z } end
g_currentMission = { placeableSystem = { placeables = {
    { rootNode = 1, uniqueId = "barn", configFileName = "barn.xml", getName = function() return "Barn" end,
      spec_indoorAreas = { areas = { { start = areaNode(-5, -5), width = areaNode(5, -5), height = areaNode(-5, 5) } } } },
    { rootNode = 50, uniqueId = "bare", getName = function() return "No areas" end },
} } }

-- Nothing before the delay.
RoofProbe:update(1000)
eq(rays, 0, "no ray before the delay")

-- Bbox -7..7 at 2 m steps: 8 x 8 = 64 rays. With 20 rays per frame the scan
-- takes 4 frames and never casts more than the cap in one frame.
RoofProbe.MAX_RAYS_PER_FRAME = 20
RoofProbe:update(RoofProbe.DELAY_MS)
eq(rays, 20, "first frame stops at the ray cap")
eq(written["/out/roofProbe/status.json"].state, "running", "status running")
for _ = 1, 10 do RoofProbe:update(16) end
eq(rays, 64, "scan resumes where it stopped and ends")
local st = written["/out/roofProbe/status.json"]
eq(st.state, "done", "status done")
eq(st.rays, 64, "status counts the rays")
eq(st.frames, 4, "status counts the frames")
eq(st.placeables, 1, "only placeables with areas are probed")
eq(st.maxFrameMs <= 1, true, "frame time measured")

-- Each cell keeps every hit, flagged own or foreign, and the terrain height.
local out = written["/out/roofProbe/roofProbe.json"]
local barn = out.placeables[1]
eq(barn.uniqueId, "barn", "placeable id")
eq(#barn.cells, 64, "one cell per ray")
local roofCell, treeCell
for _, c in ipairs(barn.cells) do
    if c.x == -1 and c.z == -1 then roofCell = c end
    if c.x == -3 and c.z == -1 then treeCell = c end
end
eq(roofCell.ty, 100, "terrain height")
eq(roofCell.hits[1].y, 108, "roof hit height")
eq(roofCell.hits[1].own, true, "roof hit belongs to the barn")
eq(roofCell.hits[1].group, "0x1034", "collision group in hex")
eq(treeCell.hits[1].own, false, "tree hit is foreign")
eq(treeCell.hits[2].own, true, "the ray goes on past the tree to the roof")

-- Once per session: further updates cast nothing.
RoofProbe:update(100000)
eq(rays, 64, "runs once per session")

-- On demand again, the time budget caps a frame too: 0.05 ms = 5 rays here.
RoofProbe.MAX_RAYS_PER_FRAME, RoofProbe.BUDGET_MS = 1000, 0.05
RoofProbe:consoleCommand()
RoofProbe:update(16)
eq(rays, 69, "time budget stops the frame")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
