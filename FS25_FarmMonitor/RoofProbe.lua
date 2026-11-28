-- Roof probe (spec: docs/specs/2026-11-28-map-building-roofs-design.md, step 1)
-- Diagnostic: do roofs have colliders, which collision groups do they carry,
-- and can a hit be traced back to its placeable? Once per session, DELAY_MS
-- after the map loads (or on demand with the console command fmRoofProbe),
-- it casts one vertical ray per STEP metres over the bounding box of every
-- placeable's areas and records every hit along each ray. The scan is spread
-- over frames: at most MAX_RAYS_PER_FRAME rays and BUDGET_MS per frame.
-- Writes roofProbe/status.json while running and roofProbe/roofProbe.json
-- at the end, in the mod's modSettings folder.

RoofProbe = {
    STEP = 2, MARGIN = 2, TOP = 50,
    DELAY_MS = 20000, MAX_RAYS_PER_FRAME = 300, BUDGET_MS = 4,
    job = nil, done = false,
}
RoofProbe.delay = RoofProbe.DELAY_MS

-- Points of areas given by start/width/height nodes, or by start/end nodes.
local function addSWH(areas, pts)
    for _, a in ipairs(areas or {}) do
        for _, n in ipairs({ a.start, a.width, a.height }) do
            if entityExists(n) then
                local x, _, z = getWorldTranslation(n)
                pts[#pts + 1] = { x, z }
            end
        end
    end
end

local function addSE(areas, pts)
    for _, a in ipairs(areas or {}) do
        if entityExists(a.startNode) and entityExists(a.endNode) then
            local ex, _, ez = getTranslation(a.endNode)
            for _, c in ipairs({ { 0, 0 }, { ex, 0 }, { ex, ez }, { 0, ez } }) do
                local x, _, z = localToWorld(a.startNode, c[1], 0, c[2])
                pts[#pts + 1] = { x, z }
            end
        end
    end
end

function RoofProbe.areaPoints(p)
    local pts = {}
    if p.spec_indoorAreas ~= nil then addSWH(p.spec_indoorAreas.areas, pts) end
    if p.spec_clearAreas ~= nil then addSWH(p.spec_clearAreas.areas, pts) end
    if p.spec_leveling ~= nil then addSWH(p.spec_leveling.levelAreas, pts) end
    if p.spec_placement ~= nil then addSE(p.spec_placement.testAreas, pts) end
    if p.spec_tipOcclusionAreas ~= nil then addSE(p.spec_tipOcclusionAreas.areas, pts) end
    return pts
end

-- Is `node` the placeable's root node or one of its descendants?
function RoofProbe.belongsTo(node, root)
    local n, guard = node, 0
    while n ~= nil and n ~= 0 and guard < 64 do
        if n == root then return true end
        n = getParent(n)
        guard = guard + 1
    end
    return false
end

-- raycastAll callback: keep every hit down the ray (at most 8).
local Ray = {}
Ray.__index = Ray
function Ray:raycastCallback(hitId, x, y, z)
    local ok, group = pcall(getCollisionFilterGroup, hitId)
    local okName, name = pcall(getName, hitId)
    self.hits[#self.hits + 1] = {
        y = MathUtil.round(y, 2), node = okName and name or "?",
        group = string.format("0x%x", ok and group or 0), own = RoofProbe.belongsTo(hitId, self.root),
    }
    return #self.hits < 8
end

-- One entry per placeable with areas: its grid, scanned cell by cell.
local function newJob()
    local list = {}
    for _, p in pairs(g_currentMission.placeableSystem.placeables) do
        local pts = p.rootNode ~= nil and RoofProbe.areaPoints(p) or {}
        if #pts > 0 then
            local x0, x1, z0, z1 = math.huge, -math.huge, math.huge, -math.huge
            for _, q in ipairs(pts) do
                x0 = math.min(x0, q[1]); x1 = math.max(x1, q[1])
                z0 = math.min(z0, q[2]); z1 = math.max(z1, q[2])
            end
            local m = RoofProbe.MARGIN
            local rx, _, rz = getWorldTranslation(p.rootNode)
            list[#list + 1] = {
                p = p, x0 = x0 - m, z0 = z0 - m, x1 = x1 + m, z1 = z1 + m,
                out = { name = p.getName ~= nil and p:getName() or "?", xml = p.configFileName or "",
                        uniqueId = p.uniqueId or "", x = MathUtil.round(rx, 1), z = MathUtil.round(rz, 1),
                        bbox = { x0 - m, z0 - m, x1 + m, z1 + m }, cells = {} },
            }
        end
    end
    return { list = list, i = 1, x = nil, z = nil, rays = 0, frames = 0, totalMs = 0, maxFrameMs = 0 }
end

local function status(job, state)
    return { state = state, placeables = #job.list, placeablesDone = math.min(job.i - 1, #job.list),
             rays = job.rays, frames = job.frames, totalMs = MathUtil.round(job.totalMs, 1),
             maxFrameMs = MathUtil.round(job.maxFrameMs, 2), maxRaysPerFrame = RoofProbe.MAX_RAYS_PER_FRAME,
             budgetMs = RoofProbe.BUDGET_MS }
end

-- Casts rays until the frame's budget is spent; true when the scan is over.
function RoofProbe.step(job)
    local t0, n = getTimeSec(), 0
    while job.i <= #job.list do
        local e = job.list[job.i]
        job.x = job.x or e.x0
        job.z = job.z or e.z0
        if job.x > e.x1 then
            job.i, job.x, job.z = job.i + 1, nil, nil
        else
            local x, z = job.x, job.z
            local ty = getTerrainHeightAtWorldPos(g_terrainNode, x, 0, z)
            local ray = setmetatable({ hits = {}, root = e.p.rootNode }, Ray)
            raycastAll(x, ty + RoofProbe.TOP, z, 0, -1, 0, RoofProbe.TOP + 5, "raycastCallback", ray, 0xFFFFFFFF)
            e.out.cells[#e.out.cells + 1] = { x = MathUtil.round(x, 1), z = MathUtil.round(z, 1), ty = MathUtil.round(ty, 2), hits = ray.hits }
            job.rays, n = job.rays + 1, n + 1
            job.z = z + RoofProbe.STEP
            if job.z > e.z1 then job.x, job.z = x + RoofProbe.STEP, nil end
            if n >= RoofProbe.MAX_RAYS_PER_FRAME or (getTimeSec() - t0) * 1000 >= RoofProbe.BUDGET_MS then break end
        end
    end
    local ms = (getTimeSec() - t0) * 1000
    job.frames, job.totalMs, job.maxFrameMs = job.frames + 1, job.totalMs + ms, math.max(job.maxFrameMs, ms)
    return job.i > #job.list
end

function RoofProbe:start()
    RoofProbe.job = newJob()
    createFolder(FarmMonitor.paths.outputDir .. "roofProbe/")
end

function RoofProbe:update(dt)
    if RoofProbe.done or g_currentMission == nil or g_currentMission.placeableSystem == nil then return end
    if RoofProbe.job == nil then
        RoofProbe.delay = RoofProbe.delay - dt
        if RoofProbe.delay > 0 then return end
        RoofProbe:start()
    end
    local job = RoofProbe.job
    local dir = FarmMonitor.paths.outputDir .. "roofProbe/"
    local ok, finished = pcall(RoofProbe.step, job)
    if not ok then
        RoofProbe.done, RoofProbe.job = true, nil
        local st = status(job, "error")
        st.error = tostring(finished)
        FarmMonitor:writeJSON(dir .. "status.json", st)
        return
    end
    if finished then
        local out = {}
        for _, e in ipairs(job.list) do out[#out + 1] = e.out end
        FarmMonitor:writeJSON(dir .. "roofProbe.json", { placeables = out })
        FarmMonitor:writeJSON(dir .. "status.json", status(job, "done"))
        RoofProbe.done, RoofProbe.job = true, nil
        print(string.format("[FarmMonitor] roofProbe: %d placeables, %d rays, %d frames, max %.2f ms per frame",
            #job.list, job.rays, job.frames, job.maxFrameMs))
    else
        FarmMonitor:writeJSON(dir .. "status.json", status(job, "running"))
    end
end

-- On demand (needs the developer console): run the scan again.
function RoofProbe:consoleCommand()
    RoofProbe.done = false
    RoofProbe:start()
    return "roofProbe: started"
end

addModEventListener(RoofProbe)
addConsoleCommand("fmRoofProbe", "FarmMonitor: probe building roofs with vertical rays", "consoleCommand", RoofProbe)
