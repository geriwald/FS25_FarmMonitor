-- Run from the repository root: lua5.1 tests/lua/test_terrain_paint.lua
-- Terrain paint debug commands (spec: docs/specs/2026-12-02-terrain-paint-debug-design.md),
-- with stubbed engine functions.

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
dofile("FS25_FarmMonitor/TerrainPaint.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end
local function ok(cond, label) eq(cond and true or false, true, label) end
local function near(a, b) return type(a) == "number" and math.abs(a - b) < 1e-6 end

-- ── In-memory files ────────────────────────────────────────────────────
local fs = {}
io.open = function(path, mode)
    if mode == "r" then return nil, "not found" end
    fs[path] = ""
    return { write = function(_, s) fs[path] = fs[path] .. s end, close = function() end }
end
getDate = function() return "2026-12-02T18:00:00" end
local printed = {}
local realPrint = print
print = function(s) printed[#printed + 1] = tostring(s) end

FarmMonitor.paths.outputDir = "MEM/"
local STATUS, LAYERS = "MEM/terrainPaint.json", "MEM/terrainLayers.json"

-- ── Engine stubs ───────────────────────────────────────────────────────
local layerNames = { "grass", "asphalt", "gravel" }
g_terrainNode = 4242
getTerrainNumOfLayers = function(t) assert(t == 4242) return #layerNames end
getTerrainLayerName = function(_, i) return layerNames[i + 1] end
getTerrainLayerNumOfSubLayers = function(_, i) return i + 1 end

local deforms, calls, asyncMode, failState = {}, {}, false, nil
local pending = {}
TerrainDeformation = { STATE_SUCCESS = 0 }
TerrainDeformation.new = function(node)
    local d = { node = node, areas = {}, deleted = false }
    function d:enablePaintingMode() self.painting = true end
    function d:addArea(...) self.areas[#self.areas + 1] = { ... } end
    function d:apply(_, cbName, target)
        self.applied = true
        local fire = function() target[cbName](target, failState or 0, 0) end
        if asyncMode then pending[#pending + 1] = fire else fire() end
    end
    function d:delete() self.deleted = true end
    deforms[#deforms + 1] = d
    return d
end
local function rec(name) return function(...) calls[#calls + 1] = { name, ... } end end
FSDensityMapUtil = {
    removeFieldArea = rec("removeFieldArea"), removeWeedArea = rec("removeWeedArea"),
    removeStoneArea = rec("removeStoneArea"), eraseTireTrack = rec("eraseTireTrack"),
    clearDecoArea = rec("clearDecoArea"),
}
DensityMapHeightUtil = { clearArea = rec("clearArea") }
g_currentMission = { aiSystem = { setAreaDirty = function(_, ...) calls[#calls + 1] = { "setAreaDirty", ... } end } }
g_server, g_client = {}, {}

local T = FMTerrainPaint
local function reset()
    deforms, calls, pending, fs, printed = {}, {}, {}, {}, {}
    asyncMode, failState = false, nil
    T.job = nil
end
local function cmd(t)
    t.cmd = t.cmd or "terrain.paintRects"
    for _, k in ipairs({ "layer", "rects", "margin", "dryRun", "points", "width", "noFieldClear" }) do t[k] = t[k] or "" end
    return pcall(FarmMonitor.dispatchCommand, FarmMonitor, t)
end
local function tick(n) for _ = 1, n or 1 do FarmMonitor:terrainPaintTick(16) end end

-- 1. Tiling covers the grown rectangle exactly.
do
    local tiles = T.tileRects({ { 0, 0, 100, 130 } }, 1, 64)
    eq(#tiles, 6, "1: 102 x 132 m gives 2 x 3 tiles")
    local area, minX, minZ, maxX, maxZ = 0, 1e9, 1e9, -1e9, -1e9
    for _, t in ipairs(tiles) do
        ok(t[3] - t[1] <= 64 and t[4] - t[2] <= 64, "1: tile at most 64 m")
        area = area + (t[3] - t[1]) * (t[4] - t[2])
        minX, minZ = math.min(minX, t[1]), math.min(minZ, t[2])
        maxX, maxZ = math.max(maxX, t[3]), math.max(maxZ, t[4])
    end
    ok(near(area, 102 * 132), "1: tile areas sum to the grown rectangle (no overlap, no gap)")
    ok(near(minX, -1) and near(minZ, -1) and near(maxX, 101) and near(maxZ, 131), "1: bounds include the margin")
    local f14 = T.parseRects("786.2,-1059.3,1911.7,90;1028.7,-1251.1,1911.7,-1059.8")
    eq(#T.tileRects(f14, 1, 64), 18 * 18 + 14 * 4, "1: field 14 with margin 1 gives 380 tiles")
end

-- 2. Parsing.
do
    local r = T.parseRects(" 10, 20 , 0,5 ; 1,2,3,4 ")
    eq(#r, 2, "2: two rects")
    ok(r[1][1] == 0 and r[1][2] == 5 and r[1][3] == 10 and r[1][4] == 20, "2: corners normalised")
    local bad, err = T.parseRects("1,2,3")
    ok(bad == nil and err ~= nil, "2: three numbers refused")
    ok(T.parseRects("1,2,1,5") == nil, "2: zero width refused")
    ok(T.parseRects("") == nil, "2: empty refused")
    ok(T.parseRects("a,b,c,d") == nil, "2: non numbers refused")
end

local F14 = "786.2,-1059.3,1911.7,90;1028.7,-1251.1,1911.7,-1059.8"

-- 3. Refusals write an error status and paint nothing.
do
    reset()
    local good = cmd({ layer = "lava", rects = "0,0,10,10" })
    ok(not good, "3: unknown layer refused")
    ok(fs[STATUS] and fs[STATUS]:find('"state": *"error"'), "3: status error")
    ok(fs[STATUS]:find("grass", 1, true) and fs[STATUS]:find("asphalt", 1, true) and fs[STATUS]:find("gravel", 1, true),
        "3: error lists the valid layer names")
    eq(#deforms, 0, "3: nothing painted")

    reset()
    ok(not cmd({ layer = "asphalt", rects = "1,2,3" }), "3: malformed rects refused")
    ok(fs[STATUS]:find('"state": *"error"'), "3: malformed rects status")
    ok(not cmd({ layer = "asphalt", rects = "0,0,10,10", margin = "-2" }), "3: negative margin refused")
    ok(not cmd({ layer = "asphalt", rects = "0,0,10,10", margin = "abc" }), "3: bad margin refused")
    ok(not cmd({ layer = "", rects = "0,0,10,10" }), "3: missing layer refused")
    ok(not cmd({ layer = "asphalt", rects = "0,0,100000,100000" }), "3: too many tiles refused")

    reset()
    g_server = nil
    ok(not cmd({ layer = "asphalt", rects = "0,0,10,10" }), "3: not the server refused")
    g_server = {}
    eq(#deforms, 0, "3: still nothing painted")
end

-- 4. Dry run.
do
    reset()
    ok(cmd({ layer = "asphalt", rects = F14, dryRun = "1" }), "4: dry run accepted")
    ok(fs[STATUS]:find('"state": *"dryRun"'), "4: status dryRun")
    ok(fs[STATUS]:find('"tilesTotal": *380'), "4: tile count")
    ok(fs[STATUS]:find('"layerIndex": *1'), "4: layer index (0-based)")
    tick(5)
    eq(#deforms, 0, "4: no deformation created")
    eq(T.job, nil, "4: no job left")
end

-- 5. A run paints every tile and clears the field layers per tile.
do
    reset()
    ok(cmd({ layer = "asphalt", rects = "0,0,100,130", margin = "1" }), "5: run accepted")
    ok(fs[STATUS]:find('"state": *"running"'), "5: status running")
    eq(#deforms, 0, "5: painting starts in the tick, not in the command")
    tick(1)
    eq(#deforms, 2, "5: at most 2 tiles per frame")
    ok(not cmd({ layer = "asphalt", rects = "0,0,10,10" }), "5: second job refused while running")
    tick(5)
    eq(#deforms, 6, "5: six tiles painted")
    local d1 = deforms[1]
    ok(d1.painting and d1.applied and d1.deleted, "5: painting mode, applied, deleted")
    local a = d1.areas[1]
    ok(#d1.areas == 1 and a[1] == -1 and a[2] == 0 and a[3] == -1, "5: addArea start point")
    ok(a[4] == 64 and a[5] == 0 and a[6] == 0 and a[7] == 0 and a[8] == 0 and a[9] == 64, "5: addArea side vectors")
    ok(a[10] == 1 and a[11] == false, "5: addArea layer index")
    local counts = {}
    for _, c in ipairs(calls) do counts[c[1]] = (counts[c[1]] or 0) + 1 end
    for _, n in ipairs({ "removeFieldArea", "removeWeedArea", "removeStoneArea", "eraseTireTrack",
        "clearArea", "clearDecoArea", "setAreaDirty" }) do
        eq(counts[n], 6, "5: " .. n .. " once per tile")
    end
    local rf = calls[1]
    eq(rf[1], "removeFieldArea", "5: removeFieldArea first")
    ok(rf[2] == -1 and rf[3] == -1 and rf[4] == 63 and rf[5] == -1 and rf[6] == -1 and rf[7] == 63 and rf[8] == false,
        "5: removeFieldArea gets absolute corners")
    local sd
    for _, c in ipairs(calls) do if c[1] == "setAreaDirty" then sd = c break end end
    ok(sd[2] == -1 and sd[3] == 63 and sd[4] == -1 and sd[5] == 63, "5: setAreaDirty minX, maxX, minZ, maxZ")
    ok(fs[STATUS]:find('"state": *"done"') and fs[STATUS]:find('"tilesDone": *6'), "5: status done, 6 tiles")
    eq(T.job, nil, "5: job cleared")
end

-- 6. Asynchronous callbacks: one tile in flight at a time.
do
    reset()
    asyncMode = true
    cmd({ layer = "asphalt", rects = "0,0,100,130" })
    tick(3)
    eq(#deforms, 1, "6: waits for the callback")
    pending[1]()
    tick(1)
    eq(#deforms, 2, "6: next tile after the callback")
    for _ = 1, 10 do
        local p = table.remove(pending, 1)
        if p then p() end
        tick(1)
    end
    ok(fs[STATUS]:find('"state": *"done"'), "6: done")
end

-- 7. Failures.
do
    reset()
    failState = 3
    cmd({ layer = "asphalt", rects = "0,0,100,130" })
    tick(3)
    ok(fs[STATUS]:find('"state": *"error"') and fs[STATUS]:find("tile 1", 1, true), "7: failed tile stops the job")
    eq(#deforms, 1, "7: no tile after the failure")
    eq(T.job, nil, "7: job cleared")

    reset()
    local saved = FSDensityMapUtil.eraseTireTrack
    FSDensityMapUtil.eraseTireTrack = nil
    cmd({ layer = "asphalt", rects = "0,0,100,130" })
    tick(5)
    ok(fs[STATUS]:find('"state": *"done"'), "7: missing clear does not stop the job")
    ok(fs[STATUS]:find("eraseTireTrack", 1, true), "7: missing clear noted in errors")
    FSDensityMapUtil.eraseTireTrack = saved

    reset()
    asyncMode = true
    cmd({ layer = "asphalt", rects = "0,0,100,130" })
    for _ = 1, 1000 do tick(1) end   -- 16 s without a callback
    ok(fs[STATUS]:find('"state": *"error"') and fs[STATUS]:find("no callback", 1, true), "7: callback timeout")

    reset()
    asyncMode = true
    cmd({ layer = "asphalt", rects = "0,0,100,130" })
    tick(1)
    FarmMonitor:terrainPaintAbort("mapUnload")
    ok(fs[STATUS]:find("aborted: mapUnload", 1, true), "7: abort on map unload")
    eq(T.job, nil, "7: aborted job cleared")
end

-- 8. terrain.listLayers.
do
    reset()
    ok(cmd({ cmd = "terrain.listLayers" }), "8: listLayers accepted")
    local s = fs[LAYERS] or ""
    ok(s:find('"index": *0,%s*"name": *"grass"'), "8: grass at index 0")
    ok(s:find('"index": *1,%s*"name": *"asphalt",%s*"subLayers": *2'), "8: asphalt at index 1 with sub-layers")
    local logged = false
    for _, l in ipairs(printed) do if l:find("asphalt", 1, true) then logged = true end end
    ok(logged, "8: layer names logged")
    local saved = getTerrainNumOfLayers
    getTerrainNumOfLayers = nil
    ok(not cmd({ cmd = "terrain.listLayers" }), "8: missing engine function refused")
    ok((fs[LAYERS] or ""):find("getTerrainNumOfLayers", 1, true), "8: error names the missing function")
    getTerrainNumOfLayers = saved
end

-- 9. terrain.paintPath geometry: oriented parallelograms centred on each segment.
local function corners(a)   -- the four corners of an area {sx,sz,ux,uz,vx,vz}
    return { { a.sx, a.sz }, { a.sx + a.ux, a.sz + a.uz }, { a.sx + a.vx, a.sz + a.vz },
        { a.sx + a.ux + a.vx, a.sz + a.uz + a.vz } }
end
do
    local pts, err = T.parsePoints(" 0,0 ; 40, 0;40,0; 40,30 ")
    eq(#pts, 3, "9: points parsed, the repeated point dropped (" .. tostring(err) .. ")")
    ok(pts[3][1] == 40 and pts[3][2] == 30, "9: last point")
    ok(T.parsePoints("1,2") == nil, "9: one point refused")
    ok(T.parsePoints("1,2;1,2") == nil, "9: two equal points refused")
    ok(T.parsePoints("1,2,3;4,5") == nil, "9: three numbers refused")
    ok(T.parsePoints("a,b;1,2") == nil, "9: non numbers refused")

    -- One 40 m segment along +X, width 0.6: three pieces (16 + 16 + 8 m), no cap.
    local areas = T.pathAreas({ { 0, 0 }, { 40, 0 } }, 0.6, 16)
    eq(#areas, 3, "9: 40 m segment split into 3 pieces of at most 16 m")
    local a = areas[1]
    ok(near(a.sx, 0) and near(a.sz, -0.3), "9: piece start is the segment start shifted by half the width")
    ok(near(a.ux, 16) and near(a.uz, 0), "9: first side vector along the segment, 16 m")
    ok(near(a.vx, 0) and near(a.vz, 0.6), "9: second side vector across the segment, the width")
    ok(near(areas[3].sx, 32) and near(areas[3].ux, 8), "9: last piece is the 8 m remainder")
    local len = 0
    for _, p in ipairs(areas) do len = len + p.ux; ok(not p.cap, "9: no cap on a straight segment") end
    ok(near(len, 40), "9: pieces cover the segment exactly")

    -- Diagonal segment: centred on the line, width perpendicular, same handedness as paintRects.
    local d = T.pathAreas({ { 10, 10 }, { 13, 14 } }, 1, 16)
    eq(#d, 1, "9: 5 m segment is one piece")
    local q = d[1]
    ok(near(q.ux, 3) and near(q.uz, 4), "9: diagonal side vector")
    ok(near(q.ux * q.vx + q.uz * q.vz, 0) and near(math.sqrt(q.vx ^ 2 + q.vz ^ 2), 1), "9: width vector perpendicular, 1 m long")
    ok(q.ux * q.vz - q.uz * q.vx > 0, "9: same winding as an axis-aligned rect")
    ok(near(q.sx + q.vx / 2, 10) and near(q.sz + q.vz / 2, 10), "9: piece centred on the segment")

    -- A right-angle joint gets one square cap of side width centred on it.
    local c = T.pathAreas({ { 0, 0 }, { 10, 0 }, { 10, 10 } }, 0.6, 16)
    local caps = {}
    for _, p in ipairs(c) do if p.cap then caps[#caps + 1] = p end end
    eq(#c, 3, "9: two pieces and one cap")
    eq(#caps, 1, "9: one cap at the joint")
    local k = caps[1]
    ok(near(k.sx + (k.ux + k.vx) / 2, 10) and near(k.sz + (k.uz + k.vz) / 2, 0), "9: cap centred on the joint")
    ok(near(math.abs(k.ux * k.vz - k.uz * k.vx), 0.36), "9: cap is width x width")
    -- The outer corner of the joint, (10.3, -0.3), lies in neither piece but in the cap.
    local function inside(p, x, z)
        local det = p.ux * p.vz - p.uz * p.vx
        local rx, rz = x - p.sx, z - p.sz
        local s = (rx * p.vz - rz * p.vx) / det
        local t = (p.ux * rz - p.uz * rx) / det
        return s >= -1e-9 and s <= 1 + 1e-9 and t >= -1e-9 and t <= 1 + 1e-9
    end
    ok(not inside(c[1], 10.25, -0.25) and not inside(c[3], 10.25, -0.25), "9: the joint wedge is outside both pieces")
    ok(inside(k, 10.25, -0.25), "9: the cap fills the joint wedge")
    for _, p in ipairs(c) do eq(#corners(p), 4, "9: four corners") end
end

-- 10. terrain.paintPath run: oriented addArea, no field clear by default.
do
    reset()
    ok(cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;40,0;40,30", width = "0.6" }), "10: run accepted")
    ok(fs[STATUS]:find('"state": *"running"') and fs[STATUS]:find('"cmd": *"terrain.paintPath"'), "10: status running, cmd named")
    ok(fs[STATUS]:find('"width": *0.6') and fs[STATUS]:find('"fieldClear": *false'), "10: width and fieldClear in status")
    tick(20)
    -- 40 m → 3 pieces, cap, 30 m → 2 pieces.
    eq(#deforms, 6, "10: 5 pieces and 1 cap painted")
    local a = deforms[1].areas[1]
    ok(near(a[1], 0) and a[2] == 0 and near(a[3], -0.3), "10: addArea start point")
    ok(near(a[4], 16) and a[5] == 0 and near(a[6], 0) and near(a[7], 0) and a[8] == 0 and near(a[9], 0.6), "10: addArea side vectors")
    ok(a[10] == 2 and a[11] == false, "10: addArea layer index")
    eq(#calls, 0, "10: field layers untouched by default")
    ok(fs[STATUS]:find('"state": *"done"') and fs[STATUS]:find('"tilesDone": *6'), "10: status done")

    reset()
    ok(cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;10,0", noFieldClear = "0" }), "10: field clear on request")
    tick(5)
    local counts = {}
    for _, c in ipairs(calls) do counts[c[1]] = (counts[c[1]] or 0) + 1 end
    eq(counts.removeFieldArea, 1, "10: removeFieldArea once")
    eq(counts.setAreaDirty, 1, "10: setAreaDirty once")
    local rf = calls[1]
    ok(near(rf[2], 0) and near(rf[3], -0.3) and near(rf[4], 10) and near(rf[5], -0.3) and near(rf[6], 0) and near(rf[7], 0.3),
        "10: removeFieldArea gets the piece's corners (default width 0.6)")

    reset()
    ok(cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;100,0", dryRun = "1" }), "10: dry run accepted")
    ok(fs[STATUS]:find('"state": *"dryRun"') and fs[STATUS]:find('"tilesTotal": *7'), "10: dry run counts 7 pieces")
    tick(3)
    eq(#deforms, 0, "10: dry run paints nothing")

    reset()
    ok(not cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0" }), "10: one point refused")
    ok(fs[STATUS]:find('"state": *"error"'), "10: refusal status")
    ok(not cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;1,0", width = "0" }), "10: zero width refused")
    ok(not cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;1,0", width = "x" }), "10: bad width refused")
    ok(not cmd({ cmd = "terrain.paintPath", layer = "lava", points = "0,0;1,0" }), "10: unknown layer refused")
    eq(#deforms, 0, "10: nothing painted after refusals")

    reset()
    asyncMode = true
    cmd({ cmd = "terrain.paintRects", layer = "asphalt", rects = "0,0,100,130" })
    tick(1)
    ok(not cmd({ cmd = "terrain.paintPath", layer = "gravel", points = "0,0;10,0" }), "10: refused while a rects job runs")
end

print = realPrint
print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
