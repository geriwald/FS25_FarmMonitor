-- Roof scan (spec: docs/specs/2026-11-28-map-building-roofs-design.md)
-- Once per session, DELAY_MS after the map loads (or on demand with the
-- console command fmRoofProbe), casts one vertical ray per grid cell over
-- the bounding box of every placeable's areas (a 2 m grid, finer for small
-- buildings: RoofProbe.cellStep), marks the cells whose first
-- hit that is the building's own (RoofProbe.roofHeight: its subtree, never a
-- neighbour placeable's) is a roof, then refines each roof / no-roof
-- boundary, and each jump of roof height (a tank beside a lower box), by
-- bisection to a quarter step. The scan is spread over frames
-- (MAX_RAYS_PER_FRAME rays and BUDGET_MS per frame, a frame stopping before
-- the ray that would overrun it).
-- Output, in the mod's modSettings folder: roofs/<uniqueId>.json, one small
-- file per building, every write checked, and roofs/status.json, "done"
-- only when every file was written in full. The dashboard fits rectangles
-- and circles on these grids (lib/roofshapes.js).

RoofProbe = {
    STEP = 2, MARGIN = 2, TOP = 50, MIN_ROOF_M = 2, EDGE_ITERATIONS = 2,
    FINE_STEPS = { 0.5, 1 }, FINE_MAX_CELLS = 1600, -- small buildings: finer grid
    HEIGHT_JUMP = 1.5,         -- metres between neighbour roof cells that make two parts
    DELAY_MS = 20000, MAX_RAYS_PER_FRAME = 300, BUDGET_MS = 4,
    MAX_CELLS = 150000,        -- size guard: the grid coarsens beyond this
    MAX_EDGE_TASKS = 4000,     -- per building; a bigger boundary is not refined
    job = nil, done = false, lastStatus = nil,
}
RoofProbe.delay = RoofProbe.DELAY_MS

-- Collision groups, as read in game on 2026-11-28 (roofProbe v1 dump):
-- 0x1034 placeable buildings (LOD1, coli, collision), 0x3e map buildings and
-- props, both with bit 0x20; triggers 0x20000000 (infoTrigger, palletTrigger,
-- up to 4.5 m high) and fill roots 0x40000000 are skipped; tip collisions
-- (0x8, 0x80000) and floors (0x17) lack bit 0x20.
RoofProbe.SOLID_BIT = 0x20
RoofProbe.TRIGGER_MASK = 0x60000000

local function band(a, b)
    if bit32 ~= nil then return bit32.band(a, b) end
    local r, bitv = 0, 1
    while a > 0 and b > 0 do
        if a % 2 == 1 and b % 2 == 1 then r = r + bitv end
        a, b, bitv = math.floor(a / 2), math.floor(b / 2), bitv * 2
    end
    return r
end

-- Height of the roof above the terrain at a cell, or nil, and the number of
-- solid hits rejected because they are not the building's. hits: top-down
-- list of {group, y, own, foreign}: own when the hit node descends from the
-- building's root node, foreign when it descends from another placeable's.
-- The first solid hit (bit 0x20, not a trigger) that is the building's
-- decides: an own hit always; for a building preplaced by the map, whose
-- walls and roofs are map geometry outside its subtree, also a hit inside
-- its areas that belongs to no other placeable. Any other solid hit is
-- skipped (a neighbour's roof over the areas) and counted. It is a roof
-- when it stands MIN_ROOF_M or more above ty.
function RoofProbe.roofHeight(hits, ty, insideAreas, preplaced)
    local rejected = 0
    for _, h in ipairs(hits) do
        local g = h.group or 0
        if band(g, RoofProbe.TRIGGER_MASK) == 0 and band(g, RoofProbe.SOLID_BIT) ~= 0 then
            if h.own or (preplaced and insideAreas and not h.foreign) then
                local above = h.y - ty
                if above >= RoofProbe.MIN_ROOF_M then return MathUtil.round(above, 1), rejected end
                return nil, rejected
            end
            rejected = rejected + 1
        end
    end
    return nil, rejected
end

-- Point in any convex quad {x1,z1,…,x4,z4}, either winding.
function RoofProbe.insideQuads(quads, x, z)
    for _, q in ipairs(quads) do
        local pos, neg = false, false
        for i = 1, 8, 2 do
            local j = i + 2 > 8 and 1 or i + 2
            local c = (q[j] - q[i]) * (z - q[i + 1]) - (q[j + 1] - q[i + 1]) * (x - q[i])
            if c > 0 then pos = true elseif c < 0 then neg = true end
        end
        if not (pos and neg) then return true end
    end
    return false
end

-- Grid step that keeps the scan under maxCells (cells fall with step²).
function RoofProbe.chooseStep(cellsAtBase, baseStep, maxCells)
    local step = baseStep
    while cellsAtBase * (baseStep / step) ^ 2 > maxCells do step = step + 1 end
    return step
end

-- Grid step for a scan box of w x d metres: the finest of FINE_STEPS that
-- keeps it within FINE_MAX_CELLS cells, else the base step. A 3 m tank is
-- one or two cells on the 2 m grid, a disc of cells on the 0.5 m one.
function RoofProbe.cellStep(w, d, baseStep)
    for _, s in ipairs(RoofProbe.FINE_STEPS) do
        if s < baseStep and (math.floor(w / s) + 1) * (math.floor(d / s) + 1) <= RoofProbe.FINE_MAX_CELLS then return s end
    end
    return baseStep
end

-- Write a whole file and check it: bytes written, or nil and the error.
-- The FS25 file API returns nothing from write() and close() on success,
-- unlike stock Lua, so only a raise, an explicit false or an error message
-- counts as a failure; a bare nil is success.
local function failed(ok, a, b)
    if not ok then return tostring(a) end
    if a == false or (a == nil and b ~= nil) then return tostring(b or "failed") end
    return nil
end

function RoofProbe.writeChecked(path, text)
    local f, err = io.open(path, "w")
    if f == nil then return nil, tostring(err or "cannot open") end
    local werr = failed(pcall(f.write, f, text))
    local cerr = failed(pcall(f.close, f))
    if werr ~= nil then return nil, werr end
    if cerr ~= nil then return nil, cerr end
    return #text, nil
end

-- Areas as quads: start/width/height areas, and start/end areas.
local function quadsOf(p)
    local quads = {}
    local function swh(areas)
        for _, a in ipairs(areas or {}) do
            if entityExists(a.start) and entityExists(a.width) and entityExists(a.height) then
                local sx, _, sz = getWorldTranslation(a.start)
                local wx, _, wz = getWorldTranslation(a.width)
                local hx, _, hz = getWorldTranslation(a.height)
                quads[#quads + 1] = { sx, sz, wx, wz, wx + hx - sx, wz + hz - sz, hx, hz }
            end
        end
    end
    local function se(areas)
        for _, a in ipairs(areas or {}) do
            if entityExists(a.startNode) and entityExists(a.endNode) then
                local ex, _, ez = getTranslation(a.endNode)
                local q = {}
                for _, c in ipairs({ { 0, 0 }, { ex, 0 }, { ex, ez }, { 0, ez } }) do
                    local x, _, z = localToWorld(a.startNode, c[1], 0, c[2])
                    q[#q + 1] = x; q[#q + 1] = z
                end
                quads[#quads + 1] = q
            end
        end
    end
    if p.spec_indoorAreas ~= nil then swh(p.spec_indoorAreas.areas) end
    if p.spec_clearAreas ~= nil then swh(p.spec_clearAreas.areas) end
    if p.spec_leveling ~= nil then swh(p.spec_leveling.levelAreas) end
    if p.spec_placement ~= nil then se(p.spec_placement.testAreas) end
    if p.spec_tipOcclusionAreas ~= nil then se(p.spec_tipOcclusionAreas.areas) end
    return quads
end

-- The placeable a node belongs to: the nearest ancestor (or the node itself)
-- that is a placeable's root node, through at most 64 parents; nil for map
-- geometry. roots: rootNode -> placeable, built once per scan.
function RoofProbe.ownerOf(node, roots)
    local n, guard = node, 0
    while n ~= nil and n ~= 0 and guard < 64 do
        local p = roots[n]
        if p ~= nil then return p end
        n = getParent(n)
        guard = guard + 1
    end
    return nil
end

local Ray = {}
Ray.__index = Ray
function Ray:raycastCallback(hitId, x, y)
    local ok, group = pcall(getCollisionFilterGroup, hitId)
    local owner = RoofProbe.ownerOf(hitId, self.roots)
    self.hits[#self.hits + 1] = { y = y, group = ok and group or 0, own = owner == self.p, foreign = owner ~= nil and owner ~= self.p }
    return #self.hits < 8
end

-- Roof height at (x, z) for building e, or nil. One ray.
local function sample(job, e, x, z)
    local ty = getTerrainHeightAtWorldPos(g_terrainNode, x, 0, z)
    local ray = setmetatable({ hits = {}, p = e.p, roots = job.roots }, Ray)
    raycastAll(x, ty + RoofProbe.TOP, z, 0, -1, 0, RoofProbe.TOP + 5, "raycastCallback", ray, 0xFFFFFFFF)
    local h, rejected = RoofProbe.roofHeight(ray.hits, ty, RoofProbe.insideQuads(e.quads, x, z), e.p.isPreplaced == true)
    e.foreignHits = e.foreignHits + rejected
    return h
end

local function newJob()
    local list, cells, roots = {}, 0, {}
    for _, p in pairs(g_currentMission.placeableSystem.placeables) do
        if p.rootNode ~= nil then roots[p.rootNode] = p end
    end
    for _, p in pairs(g_currentMission.placeableSystem.placeables) do
        local quads = p.rootNode ~= nil and quadsOf(p) or {}
        if #quads > 0 then
            local x0, x1, z0, z1 = math.huge, -math.huge, math.huge, -math.huge
            for _, q in ipairs(quads) do
                for i = 1, 8, 2 do
                    x0 = math.min(x0, q[i]); x1 = math.max(x1, q[i])
                    z0 = math.min(z0, q[i + 1]); z1 = math.max(z1, q[i + 1])
                end
            end
            local m = RoofProbe.MARGIN
            list[#list + 1] = { p = p, quads = quads, bx0 = x0 - m, bz0 = z0 - m, bx1 = x1 + m, bz1 = z1 + m }
            cells = cells + ((x1 - x0 + 2 * m) / RoofProbe.STEP + 1) * ((z1 - z0 + 2 * m) / RoofProbe.STEP + 1)
        end
    end
    local step = RoofProbe.chooseStep(cells, RoofProbe.STEP, RoofProbe.MAX_CELLS)
    for _, e in ipairs(list) do
        e.step = RoofProbe.cellStep(e.bx1 - e.bx0, e.bz1 - e.bz0, step)
        e.nx = math.floor((e.bx1 - e.bx0) / e.step) + 1
        e.nz = math.floor((e.bz1 - e.bz0) / e.step) + 1
        e.grid, e.h, e.ci, e.edges, e.tasks, e.ti, e.foreignHits = {}, {}, 0, {}, nil, 1, 0
    end
    return { list = list, roots = roots, i = 1, step = step, rays = 0, frames = 0, totalMs = 0, maxFrameMs = 0, opMs = 0, results = {} }
end

-- Boundaries between roof and no-roof neighbours, and between roof
-- neighbours whose heights differ by more than HEIGHT_JUMP (or one step, a
-- 45° pitch): one bisection task each.
local function edgeTasks(e)
    local tasks, step = {}, e.step
    local jump = math.max(RoofProbe.HEIGHT_JUMP, step)
    local function cell(ix, iz) return e.grid[iz * e.nx + ix + 1] end
    for iz = 0, e.nz - 1 do
        for ix = 0, e.nx - 1 do
            local a = cell(ix, iz)
            local ha = e.h[iz * e.nx + ix + 1]
            for _, d in ipairs({ { 1, 0 }, { 0, 1 } }) do
                local jx, jz = ix + d[1], iz + d[2]
                if jx < e.nx and jz < e.nz then
                    local hb = e.h[jz * e.nx + jx + 1]
                    if cell(jx, jz) ~= a or (a and math.abs(ha - hb) > jump) then
                        tasks[#tasks + 1] = { ax = e.bx0 + ix * step, az = e.bz0 + iz * step,
                                              bx = e.bx0 + jx * step, bz = e.bz0 + jz * step, sa = a,
                                              ha = a and cell(jx, jz) and ha or nil, hb = hb, it = 0 }
                    end
                end
            end
        end
    end
    if #tasks > RoofProbe.MAX_EDGE_TASKS then return {} end
    return tasks
end

-- A number with at most `d` decimals, trailing zeros dropped.
local function num(v, d)
    local t = string.format("%." .. (d or 1) .. "f", v)
    if t:find("%.") then t = t:gsub("0+$", ""):gsub("%.$", "") end
    if t == "-0" then t = "0" end
    return t
end

-- Bisection side of a sample of height h (nil: no roof): a's when it is
-- roof as a is and, across a height jump, nearer a's height than b's.
function RoofProbe.sideA(t, h)
    if (h ~= nil) ~= t.sa then return false end
    if t.ha ~= nil and h ~= nil then return math.abs(h - t.ha) <= math.abs(h - t.hb) end
    return true
end

local function encode(e)
    local step = e.step
    local rows, heights = {}, {}
    for iz = 0, e.nz - 1 do
        local r = {}
        for ix = 0, e.nx - 1 do
            local k = iz * e.nx + ix + 1
            r[#r + 1] = e.grid[k] and "1" or "0"
            if e.grid[k] then heights[#heights + 1] = num(e.h[k]) end
        end
        rows[#rows + 1] = '"' .. table.concat(r) .. '"'
    end
    local hs, n = 0, 0
    for _, h in pairs(e.h) do hs, n = hs + h, n + 1 end
    local p = e.p
    local rx, _, rz = getWorldTranslation(p.rootNode)
    local _, ry = getWorldRotation(p.rootNode)
    local esc = function(s) return (tostring(s or ""):gsub('[%c"\\]', "")) end
    return string.format('{"uniqueId":"%s","name":"%s","xml":"%s","x":%s,"z":%s,"rot":%s,"step":%s,"x0":%s,"z0":%s,"nx":%d,"nz":%d,"roofH":%s,"foreignHits":%d,"rows":[%s],"heights":[%s],"edges":[%s]}\n',
        esc(p.uniqueId), esc(p.getName ~= nil and p:getName() or "?"), esc(p.configFileName),
        num(rx), num(rz), num(ry or 0, 3), num(step), num(e.bx0, 2), num(e.bz0, 2), e.nx, e.nz,
        n > 0 and num(hs / n) or "null", e.foreignHits, table.concat(rows, ","), table.concat(heights, ","), table.concat(e.edges, ","))
end

local function safeName(id)
    return (tostring(id or "unknown"):gsub("[^%w_%-]", "_"))
end

-- Casts rays until the frame's budget is spent; true when all is scanned.
-- A frame stops before a ray when the last operation's duration would take
-- it past BUDGET_MS. The building's edge-task build and its file write, far
-- slower than the ray before them, open a frame of their own (in game,
-- 2026-11-29: a 4.8 ms frame for a 4 ms budget).
function RoofProbe.step(job, dir)
    local t0, n, ops = getTimeSec(), 0, 0
    while job.i <= #job.list do
        local tOp = getTimeSec()
        local e = job.list[job.i]
        local heavy = e.ci >= e.nx * e.nz and (e.tasks == nil or e.tasks[e.ti] == nil)
        if ops > 0 and (heavy or (tOp - t0) * 1000 + job.opMs > RoofProbe.BUDGET_MS) then break end
        ops = ops + 1
        local step = e.step
        local cast = true
        if e.ci < e.nx * e.nz then
            local ix, iz = e.ci % e.nx, math.floor(e.ci / e.nx)
            local h = sample(job, e, e.bx0 + ix * step, e.bz0 + iz * step)
            e.ci = e.ci + 1
            e.grid[e.ci] = h ~= nil
            if h ~= nil then e.h[e.ci] = h end
        else
            e.tasks = e.tasks or edgeTasks(e)
            local t = e.tasks[e.ti]
            if t ~= nil then
                local mx, mz = (t.ax + t.bx) / 2, (t.az + t.bz) / 2
                if RoofProbe.sideA(t, sample(job, e, mx, mz)) then t.ax, t.az = mx, mz else t.bx, t.bz = mx, mz end
                t.it = t.it + 1
                if t.it >= RoofProbe.EDGE_ITERATIONS then
                    e.edges[#e.edges + 1] = num((t.ax + t.bx) / 2, 2) .. "," .. num((t.az + t.bz) / 2, 2)
                    e.ti = e.ti + 1
                end
            else
                cast = false
                local file = safeName(e.p.uniqueId) .. ".json"
                local bytes, err = RoofProbe.writeChecked(dir .. file, encode(e))
                job.results[#job.results + 1] = { uniqueId = e.p.uniqueId or "", file = file, bytes = bytes, error = err, foreignHits = e.foreignHits }
                job.i = job.i + 1
            end
        end
        job.opMs = (getTimeSec() - tOp) * 1000
        if cast then
            job.rays, n = job.rays + 1, n + 1
            if n >= RoofProbe.MAX_RAYS_PER_FRAME then break end
        end
    end
    local ms = (getTimeSec() - t0) * 1000
    job.frames, job.totalMs, job.maxFrameMs = job.frames + 1, job.totalMs + ms, math.max(job.maxFrameMs, ms)
    return job.i > #job.list
end

local function status(job, state)
    local failed = 0
    for _, r in ipairs(job.results) do if r.error ~= nil then failed = failed + 1 end end
    return { state = state, step = job.step, placeables = #job.list, written = #job.results, failed = failed,
             rays = job.rays, frames = job.frames, totalMs = MathUtil.round(job.totalMs, 1),
             maxFrameMs = MathUtil.round(job.maxFrameMs, 2), maxRaysPerFrame = RoofProbe.MAX_RAYS_PER_FRAME,
             budgetMs = RoofProbe.BUDGET_MS, buildings = job.results }
end

local function writeStatus(dir, st)
    RoofProbe.lastStatus = st
    local bytes, err = RoofProbe.writeChecked(dir .. "status.json", FarmMonitor:encodeJSON(st))
    if bytes == nil then print("[FarmMonitor] roofs: cannot write status.json: " .. tostring(err)) end
end

function RoofProbe:start()
    RoofProbe.job = newJob()
    createFolder(FarmMonitor.paths.outputDir .. "roofs/")
end

function RoofProbe:update(dt)
    if RoofProbe.done or g_currentMission == nil or g_currentMission.placeableSystem == nil then return end
    if RoofProbe.job == nil then
        RoofProbe.delay = RoofProbe.delay - dt
        if RoofProbe.delay > 0 then return end
        RoofProbe:start()
    end
    local job = RoofProbe.job
    local dir = FarmMonitor.paths.outputDir .. "roofs/"
    local ok, finished = pcall(RoofProbe.step, job, dir)
    if not ok then
        RoofProbe.done, RoofProbe.job = true, nil
        local st = status(job, "error")
        st.error = tostring(finished)
        writeStatus(dir, st)
        return
    end
    if finished then
        local st = status(job, "done")
        if st.failed > 0 then st.state = "error" end
        writeStatus(dir, st)
        RoofProbe.done, RoofProbe.job = true, nil
        print(string.format("[FarmMonitor] roofs: %s, %d buildings, %d failed, %d rays, %d frames, max %.2f ms per frame",
            st.state, st.placeables, st.failed, job.rays, job.frames, job.maxFrameMs))
    elseif job.frames % 20 == 1 then
        writeStatus(dir, status(job, "running"))
    end
end

-- On demand (needs the developer console): scan again.
function RoofProbe:consoleCommand()
    RoofProbe.done = false
    RoofProbe:start()
    return "roofs: scan started"
end

addModEventListener(RoofProbe)
addConsoleCommand("fmRoofProbe", "FarmMonitor: scan building roofs with vertical rays", "consoleCommand", RoofProbe)
