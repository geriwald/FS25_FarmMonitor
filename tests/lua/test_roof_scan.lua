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
local function hit(group, y, own, foreign) return { group = group, y = y, own = own, foreign = foreign } end
eq(R.roofHeight({ hit(BUILDING, 108, true) }, 100, false), 8, "own building hit above 2 m is a roof")
eq(R.roofHeight({ hit(BUILDING, 101, true) }, 100, false), nil, "own hit under 2 m is not a roof")
eq(R.roofHeight({ hit(TRIGGER, 104.5, true), hit(BUILDING, 107, true) }, 100, false), 7, "triggers are skipped")
eq(R.roofHeight({ hit(FILLROOT, 103, true) }, 100, false), nil, "fill roots are skipped")
eq(R.roofHeight({ hit(TIP, 100, true), hit(TIP2, 100.5, true) }, 100, false), nil, "tip collisions are not roofs")
eq(R.roofHeight({ hit(FLOOR, 100, true) }, 100, false), nil, "groups without bit 0x20 are skipped")
eq(R.roofHeight({ hit(MAPBLD, 109, false) }, 100, true, true), 9, "preplaced: map geometry inside the areas counts")
eq(R.roofHeight({ hit(MAPBLD, 109, false) }, 100, false, true), nil, "preplaced: map geometry outside the areas does not")
eq(R.roofHeight({ hit(MAPBLD, 109, false) }, 100, true, false), nil, "placed by the player: only its own subtree counts")
eq(R.roofHeight({ hit(MAPBLD, 112, false), hit(BUILDING, 106, true) }, 100, false), 6, "past a foreign object to the own roof")
-- A neighbour placeable's roof over the areas: rejected, counted, and the
-- ray goes on to the building's own hits below it.
local h, rejected = R.roofHeight({ hit(BUILDING, 110, false, true), hit(BUILDING, 101, true) }, 100, true, false)
eq(h, nil, "a neighbour's roof inside the areas is not the building's")
eq(rejected, 1, "the neighbour's hit is counted as rejected")
h, rejected = R.roofHeight({ hit(BUILDING, 110, false, true), hit(MAPBLD, 108, false) }, 100, true, true)
eq(h, 8, "preplaced: past another placeable to the map's own roof")
eq(rejected, 1, "preplaced: the other placeable's hit is counted")
h, rejected = R.roofHeight({ hit(TRIGGER, 110, false, true), hit(BUILDING, 107, true) }, 100, true, false)
eq(rejected, 0, "a foreign trigger is skipped, not counted")

-- Ownership: the nearest ancestor that is a placeable's root, bounded.
do
    local par = { [12] = 11, [11] = 10, [10] = 5, [21] = 20, [20] = 5 }
    local saved = getParent
    getParent = function(n) return par[n] or 0 end
    local A, B = {}, {}
    local roots = { [10] = A, [20] = B }
    eq(R.ownerOf(12, roots), A, "a deep mesh belongs to its placeable")
    eq(R.ownerOf(21, roots), B, "the neighbour's mesh belongs to the neighbour")
    eq(R.ownerOf(10, roots), A, "the root node itself")
    eq(R.ownerOf(5, roots), nil, "map geometry belongs to no placeable")
    par = {}
    for i = 1000, 1100 do par[i] = i + 1 end
    roots[1101] = A
    eq(R.ownerOf(1000, roots), nil, "the parent walk is bounded (no endless loop)")
    getParent = saved
end
eq(R.roofHeight({}, 100, true), nil, "no hit, no roof")

-- 2. Confinement to the areas: convex quads, point inside test.
local quad = { 0, 0, 10, 0, 10, 4, 0, 4 }
eq(R.insideQuads({ quad }, 5, 2), true, "inside a quad")
eq(R.insideQuads({ quad }, 11, 2), false, "outside every quad")
eq(R.insideQuads({ { 0, 0, 0, 4, 10, 4, 10, 0 } }, 5, 2), true, "either winding")

-- 3. Size guard: the step grows until the cells fit the budget.
eq(R.chooseStep(17000, 2, 150000), 2, "a small scan keeps 2 m")
eq(R.chooseStep(1000000, 2, 150000), 6, "a huge scan coarsens the grid (cells fall with the step squared)")
-- Finer grid for small buildings (verification 2026-11-29: tanks of 3 m
-- lost on the 2 m grid): the finest of 0.5 m and 1 m within FINE_MAX_CELLS.
eq(R.cellStep(12, 10, 2), 0.5, "a small pump house: 0.5 m")
eq(R.cellStep(22, 16, 2), 0.5, "the hay silage kit: 0.5 m")
eq(R.cellStep(30, 34, 2), 1, "a pair of farm silos on their pad: 1 m")
eq(R.cellStep(72, 54, 2), 2, "a big barn keeps the 2 m grid")
eq(R.cellStep(12, 10, 4), 0.5, "small stays fine even when the size guard coarsened the base grid")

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
eq(st.step, 2, "2 m base grid")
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
local fstep = tonumber(out:match('"step":([%d.]+)'))
eq(fstep, 1, "a 34 x 24 m scan box takes the 1 m grid")
local function at(x, z) local r = rows[(z - z0) / fstep + 1]; return r:sub((x - x0) / fstep + 1, (x - x0) / fstep + 1) end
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
eq(worst <= 0.25, true, "edges refined to a quarter step (worst " .. worst .. ")")
local nh = 0
for _ in out:match('"heights":%[(.-)%]'):gmatch('[%d.]+') do nh = nh + 1 end
local roofCells = 0
for _, r in ipairs(rows) do for _ in r:gmatch("1") do roofCells = roofCells + 1 end end
eq(nh, roofCells, "one roof height per roof cell")
eq(out:match('"heights":%[([%d.]+)'), "8", "heights in metres above the terrain")

-- 6. A failed write makes the whole scan an error, with the building named.
g_currentMission.placeableSystem.placeables[1].uniqueId = "full"
R.done, R.job = false, nil
R:consoleCommand()
for _ = 1, 50 do R:update(16) end
eq(R.lastStatus.state, "error", "a failed write is never 'done'")
eq(R.lastStatus.buildings[1].error, "No space left on device", "the building carries its error")

-- 7. Neighbours that touch or overlap each other's areas (screenshots of
-- 2026-11-29): three round silos side by side, each its own placeable; a
-- barn with a hut against its wall; a preplaced bakery (map geometry, not
-- in its subtree) with another placeable's hut inside its areas.
do
    local par = { [101] = 100, [201] = 200, [301] = 300, [601] = 600, [701] = 700, [501] = 500 }
    getParent = function(n) return par[n] or 0 end
    groups = { [101] = BUILDING, [201] = BUILDING, [301] = BUILDING, [601] = BUILDING, [701] = BUILDING,
               [501] = BUILDING, [999] = MAPBLD, [0] = 0x100 }
    local silos = { { node = 101, cx = -6 }, { node = 201, cx = 0 }, { node = 301, cx = 6 } }
    raycastAll = function(x, y, z, dx, dy, dz, dist, cb, t)
        for _, s in ipairs(silos) do
            if (x - s.cx) ^ 2 + (z - 40) ^ 2 <= 9 and t[cb](t, s.node, x, 106, z, 1) == false then return end
        end
        if x >= 50 and x <= 70 and z >= -6 and z <= 6 and t[cb](t, 601, x, 109, z, 1) == false then return end  -- barn
        if x > 70 and x <= 74 and z >= -2 and z <= 2 and t[cb](t, 701, x, 104, z, 1) == false then return end  -- hut
        if x > 120 and x <= 124 and z >= -2 and z <= 2 and t[cb](t, 501, x, 104, z, 1) == false then return end -- hut in the bakery
        if x >= 100 and x <= 120 and z >= -5 and z <= 5 and t[cb](t, 999, x, 108, z, 1) == false then return end -- bakery (map)
        t[cb](t, 0, x, 100, z, 50)
    end
    local function place(root, id, x0, z0, x1, z1, preplaced)
        return { rootNode = root, uniqueId = id, configFileName = id .. ".xml", isPreplaced = preplaced,
                 getName = function() return id end,
                 spec_clearAreas = { areas = { { start = n2(x0, z0), width = n2(x1, z0), height = n2(x0, z1) } } } }
    end
    g_currentMission.placeableSystem.placeables = {
        place(100, "siloA", -11, 35, -1, 45), place(200, "siloB", -5, 35, 5, 45), place(300, "siloC", 1, 35, 11, 45),
        place(600, "barn", 48, -8, 76, 8), place(700, "hut", 69, -3, 75, 3),
        place(400, "bakery", 98, -7, 126, 7, true), place(500, "bakeryHut", 119, -3, 125, 3),
    }
    files = {}
    R.done, R.job = false, nil
    R:consoleCommand()
    for _ = 1, 400 do R:update(16) end
    eq(R.lastStatus.state, "done", "neighbours: scan done")
    local function grid(id)
        local out = files["/out/roofs/" .. id .. ".json"]
        local g = { rows = {}, out = out }
        for r in out:match('"rows":%[(.-)%]'):gmatch('"([01]+)"') do g.rows[#g.rows + 1] = r end
        g.x0 = tonumber(out:match('"x0":(%-?[%d.]+)'))
        g.z0 = tonumber(out:match('"z0":(%-?[%d.]+)'))
        g.foreign = tonumber(out:match('"foreignHits":(%d+)'))
        g.step = tonumber(out:match('"step":([%d.]+)'))
        g.cells = function(f)
            for iz, r in ipairs(g.rows) do
                for ix = 1, #r do f(g.x0 + (ix - 1) * g.step, g.z0 + (iz - 1) * g.step, r:sub(ix, ix) == "1") end
            end
        end
        return g
    end
    for _, s in ipairs({ { "siloA", -6 }, { "siloB", 0 }, { "siloC", 6 } }) do
        local g, wrong, n = grid(s[1]), 0, 0
        g.cells(function(x, z, roof)
            local want = (x - s[2]) ^ 2 + (z - 40) ^ 2 <= 9
            if roof ~= want then wrong = wrong + 1 end
            if roof then n = n + 1 end
        end)
        eq(wrong, 0, s[1] .. ": its grid holds its own tank and none of its neighbours'")
        eq(n > 0, true, s[1] .. ": its own tank is found")
    end
    eq(grid("siloB").foreign > 0, true, "the middle silo counts its neighbours' rejected hits")
    local barn, hutCells, barnCells = grid("barn"), 0, 0
    barn.cells(function(x, z, roof)
        if roof and x > 70 then hutCells = hutCells + 1 end
        if roof and x >= 50 and x <= 70 then barnCells = barnCells + 1 end
    end)
    eq(hutCells, 0, "the barn's grid leaves out the hut against its wall")
    eq(barnCells > 0, true, "the barn's grid keeps the barn")
    eq(barn.foreign > 0, true, "the barn counts the hut's rejected hits")
    local hut, hutOwn = grid("hut"), 0
    hut.cells(function(x, z, roof) if roof and x > 70 then hutOwn = hutOwn + 1 end
        if roof and x <= 70 then hutOwn = -99 end end)
    eq(hutOwn > 0, true, "the hut's grid holds the hut only")
    local bakery, mapRoof, other = grid("bakery"), 0, 0
    bakery.cells(function(x, z, roof)
        if roof and x <= 120 then mapRoof = mapRoof + 1 end
        if roof and x > 120 then other = other + 1 end
    end)
    eq(mapRoof > 0, true, "preplaced: the map's own geometry inside the areas is the roof")
    eq(other, 0, "preplaced: another placeable inside the areas is left out")
    eq(bakery.foreign > 0, true, "preplaced: the other placeable's hits are counted")
    local inStatus = false
    for _, b in ipairs(R.lastStatus.buildings) do if b.uniqueId == "siloB" and (b.foreignHits or 0) > 0 then inStatus = true end end
    eq(inStatus, true, "the status carries each building's rejected foreign hits")
end

-- 8. A box with small round tanks, taller than it (« Hay Silage
-- Production », 2026-11-29): a 0.5 m grid, each roof cell's height, and the
-- boundary between box and tank refined like a roof edge.
do
    getParent = function(n) return n == 801 and 800 or 0 end
    groups = { [801] = BUILDING, [0] = 0x100 }
    local tanks = { { 4.4, -1.8 }, { 4.4, 1.8 } }
    local function tank(x, z)
        for _, t in ipairs(tanks) do if (x - t[1]) ^ 2 + (z - t[2]) ^ 2 <= 1.6 ^ 2 then return true end end
        return false
    end
    raycastAll = function(x, y, z, dx, dy, dz, dist, cb, t)
        if tank(x, z) and t[cb](t, 801, x, 107.5, z, 1) == false then return end
        if x >= -4.5 and x <= 2.5 and z >= -3.5 and z <= 3.5 and t[cb](t, 801, x, 103.5, z, 1) == false then return end
        t[cb](t, 0, x, 100, z, 50)
    end
    g_currentMission.placeableSystem.placeables = { {
        rootNode = 800, uniqueId = "kit", configFileName = "kit.xml", getName = function() return "kit" end,
        spec_clearAreas = { areas = { { start = n2(-6, -5), width = n2(7, -5), height = n2(-6, 5) } } } } }
    files = {}
    R.done, R.job = false, nil
    R:consoleCommand()
    for _ = 1, 400 do R:update(16) end
    local out = files["/out/roofs/kit.json"]
    eq(out:match('"step":([%d.]+)'), "0.5", "kit: 0.5 m grid")
    local hs = {}
    for v in out:match('"heights":%[(.-)%]'):gmatch('[%d.]+') do hs[v] = true end
    eq(hs["7.5"] and hs["3.5"] or false, true, "kit: the tanks' and the box's heights")
    -- Boundary points between box (x <= 2.5) and tank, on the tank's circle.
    local onTank = 0
    for ex, ez in out:match('"edges":%[(.-)%]'):gmatch('(%-?[%d.]+),(%-?[%d.]+)') do
        ex, ez = tonumber(ex), tonumber(ez)
        if ex > 2.6 and ex < 3.2 and math.abs(ez) > 0.6 then
            for _, t in ipairs(tanks) do
                if math.abs(math.sqrt((ex - t[1]) ^ 2 + (ez - t[2]) ^ 2) - 1.6) <= 0.2 then onTank = onTank + 1 end
            end
        end
    end
    eq(onTank >= 2, true, "kit: the box-to-tank boundary is refined (" .. onTank .. " points)")
end

-- 9. The frame budget holds: a frame stops before the ray that would
-- overrun it (status of 2026-11-29: 4.34 ms for a 4 ms budget).
do
    getParent = function() return 0 end
    raycastAll = function(x, y, z, dx, dy, dz, dist, cb, t)
        now = now + 0.0009                       -- 0.9 ms per ray
        t[cb](t, 0, x, 100, z, 50)
    end
    g_currentMission.placeableSystem.placeables = { {
        rootNode = 900, uniqueId = "field", configFileName = "f.xml", getName = function() return "f" end,
        spec_clearAreas = { areas = { { start = n2(0, 0), width = n2(60, 0), height = n2(0, 60) } } } } }
    R.done, R.job = false, nil
    R:consoleCommand()
    for _ = 1, 2000 do if R.done then break end R:update(16) end
    eq(R.lastStatus.state, "done", "budget: scan done")
    eq(R.lastStatus.maxFrameMs <= R.BUDGET_MS, true, "budget: no frame over " .. R.BUDGET_MS .. " ms (max " .. R.lastStatus.maxFrameMs .. ")")
end

-- 10. A file write is not priced as a ray: in game (status of 2026-11-29,
-- 49,439 rays, 49 files) a frame reached 4.8 ms for a 4 ms budget. The
-- write and the edge-task build, far slower than the ray before them, open
-- a frame of their own.
do
    getParent = function() return 0 end
    raycastAll = function(x, y, z, dx, dy, dz, dist, cb, t)
        now = now + 0.00005                      -- 0.05 ms per ray
        t[cb](t, 0, x, 100, z, 50)
    end
    local open = io.open
    io.open = function(path, mode)
        files[path] = ""
        return { write = function(self, s) now = now + 0.002; files[path] = files[path] .. s; return self end,
                 close = function() return true end }                      -- 2 ms per file
    end
    local list = {}
    for i = 1, 6 do
        list[i] = { rootNode = 910 + i, uniqueId = "small" .. i, configFileName = "s.xml", getName = function() return "s" end,
            spec_clearAreas = { areas = { { start = n2(i * 40, 0), width = n2(i * 40 + 7, 0), height = n2(i * 40, 5) } } } }
    end
    g_currentMission.placeableSystem.placeables = list
    R.done, R.job = false, nil
    R:consoleCommand()
    for _ = 1, 2000 do if R.done then break end R:update(16) end
    io.open = open
    eq(R.lastStatus.state, "done", "slow writes: scan done")
    eq(R.lastStatus.maxFrameMs <= R.BUDGET_MS, true, "slow writes: no frame over " .. R.BUDGET_MS .. " ms (max " .. R.lastStatus.maxFrameMs .. ")")
end

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
