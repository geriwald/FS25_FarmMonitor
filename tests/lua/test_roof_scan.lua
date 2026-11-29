-- Run from the repository root: lua5.1 tests/lua/test_roof_scan.lua
-- Roof scan v2 (spec: docs/specs/2026-11-28-map-building-roofs-design.md):
-- the hit rule, the confinement to the areas, the grid and edge refinement,
-- the size guard and the checked, file-by-file writing.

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
local R = RoofProbe

-- 1. The hit rule (pure). Groups as seen in game on 2026-11-28.
local BUILDING, MAPBLD, TRIGGER, FILLROOT, TIP, TIP2, FLOOR = 0x1034, 0x3e, 0x20000000, 0x40000000, 0x8, 0x80000, 0x17
local function hit(group, y, own) return { group = group, y = y, own = own } end
eq(R.roofHeight({ hit(BUILDING, 108, true) }, 100, false), 8, "own building hit above 2 m is a roof")
eq(R.roofHeight({ hit(BUILDING, 101, true) }, 100, false), nil, "own hit under 2 m is not a roof")
eq(R.roofHeight({ hit(TRIGGER, 104.5, true), hit(BUILDING, 107, true) }, 100, false), 7, "triggers are skipped")
eq(R.roofHeight({ hit(FILLROOT, 103, true) }, 100, false), nil, "fill roots are skipped")
eq(R.roofHeight({ hit(TIP, 100, true), hit(TIP2, 100.5, true) }, 100, false), nil, "tip collisions are not roofs")
eq(R.roofHeight({ hit(FLOOR, 100, true) }, 100, false), nil, "groups without bit 0x20 are skipped")
eq(R.roofHeight({ hit(MAPBLD, 109, false) }, 100, true), 9, "a map building inside the areas counts")
eq(R.roofHeight({ hit(MAPBLD, 109, false) }, 100, false), nil, "a map building outside the areas does not")
eq(R.roofHeight({ hit(MAPBLD, 112, false), hit(BUILDING, 106, true) }, 100, false), 6, "past a foreign object to the own roof")
eq(R.roofHeight({}, 100, true), nil, "no hit, no roof")

-- 2. Confinement to the areas: convex quads, point inside test.
local quad = { 0, 0, 10, 0, 10, 4, 0, 4 }
eq(R.insideQuads({ quad }, 5, 2), true, "inside a quad")
eq(R.insideQuads({ quad }, 11, 2), false, "outside every quad")
eq(R.insideQuads({ { 0, 0, 0, 4, 10, 4, 10, 0 } }, 5, 2), true, "either winding")

-- 3. Size guard: the step grows until the cells fit the budget.
eq(R.chooseStep(17000, 2, 150000), 2, "a small scan keeps 2 m")
eq(R.chooseStep(1000000, 2, 150000), 6, "a huge scan coarsens the grid (cells fall with the step squared)")

-- 4. Checked writing: a partial write is an error, never a silent success.
local files = {}
io.open = function(path, mode)
    if path:find("full") then
        return { write = function() return nil, "No space left on device" end, close = function() return true end }
    end
    files[path] = ""
    return { write = function(self, s) files[path] = files[path] .. s; return self end, close = function() return true end }
end
local bytes, err = R.writeChecked("/out/a.json", "abc")
eq(bytes, 3, "bytes written")
eq(err, nil, "no error")
bytes, err = R.writeChecked("/out/full.json", "abc")
eq(bytes, nil, "a failed write gives no byte count")
eq(err, "No space left on device", "the write error is reported")
-- The FS25 file API returns nothing from write() and close() on success, as
-- seen in game: a bare nil is not a failure, only an error message or a raise.
io.open = function(path, mode)
    if path:find("raise") then
        return { write = function() error("disk gone") end, close = function() end }
    end
    files[path] = ""
    return { write = function(self, s) files[path] = files[path] .. s end, close = function() end }
end
bytes, err = R.writeChecked("/out/fs25.json", "abcd")
eq(bytes, 4, "an FS25 write that returns nil is a success")
eq(err, nil, "an FS25 write that returns nil carries no error")
eq(files["/out/fs25.json"], "abcd", "the FS25 write landed")
bytes, err = R.writeChecked("/out/raise.json", "abc")
eq(bytes, nil, "a write that raises gives no byte count")
eq(err ~= nil and err:find("disk gone") ~= nil, true, "the raised error is reported")
io.open = function(path, mode)
    if path:find("full") then
        return { write = function() return nil, "No space left on device" end, close = function() return true end }
    end
    files[path] = ""
    return { write = function(self, s) files[path] = files[path] .. s; return self end, close = function() return true end }
end

-- 5. A full scan over a stub scene: a 10 x 6 m own roof at 8 m, an L of two
-- clear areas, a map building in the bbox but outside the L, a tree on top.
local parents = { [10] = 1, [11] = 10 }
getParent = function(n) return parents[n] or 0 end
getName = function(n) return "node" .. n end
local groups = { [11] = BUILDING, [99] = 0x3e, [77] = 0x2, [0] = 0x100 }
getCollisionFilterGroup = function(n) return groups[n] or 0 end
entityExists = function(n) return type(n) == "table" end
getWorldTranslation = function(n) if type(n) == "table" then return n[1], 0, n[2] end return 0, 0, 0 end
getWorldRotation = function() return 0, 0.5, 0 end
getTerrainHeightAtWorldPos = function() return 100 end
g_terrainNode = 1
local now = 0
getTimeSec = function() return now end
local rays = 0
raycastAll = function(x, y, z, dx, dy, dz, dist, cb, t)
    rays = rays + 1
    now = now + 0.00001
    if x > 8 and z > 4 and t[cb](t, 99, x, 109, z, 1) == false then return end -- map building, outside the L
    if x > -3 and x < 0 and t[cb](t, 77, x, 115, z, 1) == false then return end -- a tree
    if x >= -5 and x <= 5 and z >= -3 and z <= 3 and t[cb](t, 11, x, 108, z, 1) == false then return end
    t[cb](t, 0, x, 100, z, 50)
end
FarmMonitor.paths.outputDir = "/out/"
createFolder = function() end
local function n2(x, z) return { x, z } end
g_currentMission = { placeableSystem = { placeables = {
    { rootNode = 1, uniqueId = "barn/1", configFileName = "barn.xml", getName = function() return "Barn" end,
      spec_clearAreas = { areas = {
          { start = n2(-15, -10), width = n2(15, -10), height = n2(-15, 0) },
          { start = n2(-15, 0), width = n2(0, 0), height = n2(-15, 10) } } } },
} } }
files = {}
R.MAX_RAYS_PER_FRAME = 500
R:update(R.DELAY_MS)
for _ = 1, 50 do R:update(16) end
local st = R.lastStatus
eq(st.state, "done", "scan done")
eq(st.step, 2, "2 m grid")
eq(#st.buildings, 1, "one building in the status")
eq(st.buildings[1].error, nil, "no write error")
local path = "/out/roofs/barn_1.json"
eq(files[path] ~= nil, true, "one file per building, id made safe")
eq(st.buildings[1].bytes, #files[path], "status carries the bytes written")
local out = files[path]
eq(out:find('"rows":%[') ~= nil, true, "grid rows")
eq(out:find('"edges":%[') ~= nil, true, "refined edge points")
eq(out:find('"rot":0.5') ~= nil, true, "building yaw")
-- Grid x = -17, -15, ... and z = -12, -10, ...: roof between x -5..5, z -3..3.
local rowsTxt = out:match('"rows":%[(.-)%]')
local rows = {}
for r in rowsTxt:gmatch('"([01]+)"') do rows[#rows + 1] = r end
local x0 = tonumber(out:match('"x0":(%-?[%d.]+)'))
local z0 = tonumber(out:match('"z0":(%-?[%d.]+)'))
local function at(x, z) local r = rows[(z - z0) / 2 + 1]; return r:sub((x - x0) / 2 + 1, (x - x0) / 2 + 1) end
eq(at(-1, 0), "1", "roof under the tree")
eq(at(3, 2), "1", "roof")
eq(at(9, 0), "0", "ground beside the barn")
eq(at(11, 6), "0", "map building outside the areas ignored")
-- Edge points lie within 0.5 m of the true walls (x = +-5, z = +-3).
local worst = 0
for ex, ez in out:match('"edges":%[(.-)%]'):gmatch('(%-?[%d.]+),(%-?[%d.]+)') do
    ex, ez = tonumber(ex), tonumber(ez)
    local dx = math.min(math.abs(math.abs(ex) - 5), 99)
    local dz = math.min(math.abs(math.abs(ez) - 3), 99)
    worst = math.max(worst, math.min(dx, dz))
end
eq(worst <= 0.5, true, "edges refined to 0.5 m (worst " .. worst .. ")")

-- 6. A failed write makes the whole scan an error, with the building named.
g_currentMission.placeableSystem.placeables[1].uniqueId = "full"
R.done, R.job = false, nil
R:consoleCommand()
for _ = 1, 50 do R:update(16) end
eq(R.lastStatus.state, "error", "a failed write is never 'done'")
eq(R.lastStatus.buildings[1].error, "No space left on device", "the building carries its error")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
