-- Terrain paint debug commands, a debug module of the integration branch
-- (spec: docs/specs/2026-12-02-terrain-paint-debug-design.md).
-- terrain.listLayers writes the map's terrain layer names to
-- terrainLayers.json. terrain.paintRects paints axis-aligned world
-- rectangles with one terrain layer, in 64 m tiles over several frames, and
-- clears the field layers under each tile like the base game's landscaping
-- paint (Landscaping.onSculptingApplied, PAINT), so AutoDrive no longer sees
-- a field there. Progress: terrainPaint.json and the log.

FMTerrainPaint = {
    TILE = 64,
    TILES_PER_FRAME = 2,
    MAX_TILES = 5000,
    MAX_MARGIN = 50,
    DEFAULT_MARGIN = 1,
    CALLBACK_TIMEOUT_MS = 15000,
    STATUS_EVERY_TILES = 8,
    LOG_EVERY_TILES = 50,
    MAX_ERRORS = 20,
}
local T = FMTerrainPaint
T.job = nil

local function terrainNode()
    if g_terrainNode ~= nil and g_terrainNode ~= 0 then return g_terrainNode end
    local m = g_currentMission
    if m ~= nil and m.terrainRootNode ~= nil and m.terrainRootNode ~= 0 then return m.terrainRootNode end
    return nil
end

local function path(name) return FarmMonitor.paths.outputDir .. name end

-- "x0,z0,x1,z1;..." → { {minX, minZ, maxX, maxZ}, ... } or nil, error.
function T.parseRects(s)
    local rects = {}
    for part in string.gmatch(tostring(s or ""), "[^;]+") do
        if part:find("%S") then
            local n = {}
            for v in string.gmatch(part, "[^,]+") do n[#n + 1] = tonumber((v:gsub("%s", ""))) end
            if #n ~= 4 then return nil, "rect '" .. part .. "' needs 4 numbers" end
            for i = 1, 4 do
                if n[i] == nil or n[i] ~= n[i] then return nil, "rect '" .. part .. "' has a non-number" end
            end
            local r = { math.min(n[1], n[3]), math.min(n[2], n[4]), math.max(n[1], n[3]), math.max(n[2], n[4]) }
            if r[3] - r[1] <= 0 or r[4] - r[2] <= 0 then return nil, "rect '" .. part .. "' has zero size" end
            rects[#rects + 1] = r
        end
    end
    if #rects == 0 then return nil, "no rects given (rects=\"x0,z0,x1,z1;...\")" end
    return rects
end

-- Grows each rect by margin and splits it into tiles of at most size × size,
-- row by row; the tiles of one rect cover it exactly.
function T.tileRects(rects, margin, size)
    local tiles = {}
    for _, r in ipairs(rects) do
        local x0, z0, x1, z1 = r[1] - margin, r[2] - margin, r[3] + margin, r[4] + margin
        local z = z0
        while z < z1 do
            local zn = math.min(z + size, z1)
            local x = x0
            while x < x1 do
                local xn = math.min(x + size, x1)
                tiles[#tiles + 1] = { x, z, xn, zn }
                x = xn
            end
            z = zn
        end
    end
    return tiles
end

-- { {index, name, subLayers}, ... } or nil, error.
function T.listLayers(node)
    if node == nil then return nil, "terrain node not found" end
    if type(getTerrainNumOfLayers) ~= "function" then return nil, "engine function getTerrainNumOfLayers missing" end
    if type(getTerrainLayerName) ~= "function" then return nil, "engine function getTerrainLayerName missing" end
    local ok, n = pcall(getTerrainNumOfLayers, node)
    if not ok or type(n) ~= "number" then return nil, "getTerrainNumOfLayers failed: " .. tostring(n) end
    local layers = {}
    for i = 0, n - 1 do
        local okName, name = pcall(getTerrainLayerName, node, i)
        local sub
        if type(getTerrainLayerNumOfSubLayers) == "function" then
            local okSub, s = pcall(getTerrainLayerNumOfSubLayers, node, i)
            if okSub then sub = s end
        end
        layers[#layers + 1] = { index = i, name = okName and name or nil, subLayers = sub }
    end
    return layers
end

-- ── Status file ────────────────────────────────────────────────────────

local function rectsJson(rects)
    local list = FarmMonitor.arr()
    for i, r in ipairs(rects or {}) do list[i] = FarmMonitor.arr({ r[1], r[2], r[3], r[4] }) end
    return list
end

function T.writeStatus(j)
    local errors = FarmMonitor.arr()
    for i, e in ipairs(j.errors or {}) do errors[i] = e end
    j.updatedAt = getDate("%Y-%m-%dT%H:%M:%S")
    FarmMonitor:writeJSON(path("terrainPaint.json"), FarmMonitor.obj(
        "state", j.state,
        "layer", j.layer,
        "layerIndex", j.layerIndex,
        "margin", j.margin,
        "tileSize", T.TILE,
        "rects", rectsJson(j.grownRects),
        "tilesTotal", j.tiles and #j.tiles or 0,
        "tilesDone", j.done or 0,
        "errors", errors,
        "startedAt", j.startedAt,
        "updatedAt", j.updatedAt,
        "finishedAt", j.finishedAt))
end

local function noteError(j, msg)
    j.errorSet = j.errorSet or {}
    if j.errorSet[msg] or #j.errors >= T.MAX_ERRORS then return end
    j.errorSet[msg] = true
    j.errors[#j.errors + 1] = msg
end

local function finish(j, state, msg)
    if msg ~= nil then noteError(j, msg) end
    j.state = state
    j.finishedAt = getDate("%Y-%m-%dT%H:%M:%S")
    if T.job == j then T.job = nil end
    T.writeStatus(j)
    print(string.format("[FarmMonitor] terrain.paintRects %s: %d/%d tiles, layer %s%s", state,
        j.done or 0, j.tiles and #j.tiles or 0, tostring(j.layer), msg and (" (" .. msg .. ")") or ""))
end

local function refuse(j, msg)
    j.state, j.errors = "error", j.errors or {}
    noteError(j, msg)
    j.finishedAt = getDate("%Y-%m-%dT%H:%M:%S")
    T.writeStatus(j)
    error("terrain.paintRects: " .. msg, 0)
end

-- ── Per tile ───────────────────────────────────────────────────────────

-- The base game's PAINT clears (Landscaping.onSculptingApplied), each guarded.
local function clearFieldLayers(j, t)
    local x0, z0, x1, z1 = t[1], t[2], t[3], t[4]
    local fdu = FSDensityMapUtil or {}
    local hu = DensityMapHeightUtil or {}
    local list = {
        { "FSDensityMapUtil.removeFieldArea", fdu.removeFieldArea, false },
        { "FSDensityMapUtil.removeWeedArea", fdu.removeWeedArea },
        { "FSDensityMapUtil.removeStoneArea", fdu.removeStoneArea },
        { "FSDensityMapUtil.eraseTireTrack", fdu.eraseTireTrack },
        { "DensityMapHeightUtil.clearArea", hu.clearArea },
        { "FSDensityMapUtil.clearDecoArea", fdu.clearDecoArea },
    }
    for _, c in ipairs(list) do
        local fn = c[2]
        if type(fn) ~= "function" then
            noteError(j, c[1] .. " missing")
        else
            local ok, err
            if c[3] == false then
                ok, err = pcall(fn, x0, z0, x1, z0, x0, z1, false)
            else
                ok, err = pcall(fn, x0, z0, x1, z0, x0, z1)
            end
            if not ok then noteError(j, c[1] .. ": " .. tostring(err)) end
        end
    end
    local ai = g_currentMission ~= nil and g_currentMission.aiSystem or nil
    if ai ~= nil and type(ai.setAreaDirty) == "function" then
        local ok, err = pcall(ai.setAreaDirty, ai, x0, x1, z0, z1)
        if not ok then noteError(j, "aiSystem:setAreaDirty: " .. tostring(err)) end
    else
        noteError(j, "aiSystem:setAreaDirty missing")
    end
end

local Job = {}
Job.__index = Job

-- Engine callback of TerrainDeformation:apply (errorCode first).
function Job:onPaintApplied(errorCode)
    if T.job ~= self or self.inFlight == nil then return end
    local i, d = self.inFlight, self.deform
    self.inFlight, self.deform, self.waitMs = nil, nil, 0
    if d ~= nil then pcall(d.delete, d) end
    local success = TerrainDeformation ~= nil and TerrainDeformation.STATE_SUCCESS or 0
    if errorCode ~= success then
        finish(self, "error", string.format("tile %d: deformation state %s", i, tostring(errorCode)))
        return
    end
    clearFieldLayers(self, self.tiles[i])
    self.done = self.done + 1
    if self.done >= #self.tiles then
        finish(self, "done")
        return
    end
    if self.done % T.LOG_EVERY_TILES == 0 then
        print(string.format("[FarmMonitor] terrain.paintRects: %d/%d tiles", self.done, #self.tiles))
    end
    if self.done % T.STATUS_EVERY_TILES == 0 then T.writeStatus(self) end
end

local function startTile(j)
    local i = j.next
    local t = j.tiles[i]
    j.next = i + 1
    local ok, err = pcall(function()
        local d = TerrainDeformation.new(j.node)
        j.inFlight, j.deform, j.waitMs = i, d, 0
        d:enablePaintingMode()
        d:addArea(t[1], 0, t[2], t[3] - t[1], 0, 0, 0, 0, t[4] - t[2], j.layerIndex, false)
        d:apply(false, "onPaintApplied", j)
    end)
    if not ok and T.job == j then
        if j.deform ~= nil then pcall(j.deform.delete, j.deform) end
        finish(j, "error", string.format("tile %d: %s", i, tostring(err)))
    end
end

function FarmMonitor:terrainPaintTick(dt)
    local j = T.job
    if j == nil then return end
    if j.inFlight ~= nil then
        j.waitMs = j.waitMs + dt
        if j.waitMs > T.CALLBACK_TIMEOUT_MS then
            if j.deform ~= nil then pcall(j.deform.delete, j.deform) end
            finish(j, "error", string.format("tile %d: no callback after %d s", j.inFlight, T.CALLBACK_TIMEOUT_MS / 1000))
        end
        return
    end
    local started = 0
    while T.job == j and j.inFlight == nil and j.next <= #j.tiles and started < T.TILES_PER_FRAME do
        startTile(j)
        started = started + 1
    end
end

function FarmMonitor:terrainPaintAbort(reason)
    if T.job ~= nil then finish(T.job, "error", "aborted: " .. tostring(reason)) end
end

-- ── IPC commands ───────────────────────────────────────────────────────

local function truthy(s)
    s = tostring(s or ""):lower()
    return s == "1" or s == "true" or s == "yes"
end

-- terrain.paintRects: layer, rects, margin (default 1 m), dryRun.
function FarmMonitor:cmdTerrainPaintRects(cmd)
    local j = setmetatable({ state = "error", errors = {}, done = 0, next = 1,
        layer = cmd.layer, startedAt = getDate("%Y-%m-%dT%H:%M:%S") }, Job)
    if g_server == nil then refuse(j, "only the server (singleplayer or MP host) can paint") end
    if T.job ~= nil then
        -- The running job keeps its status file; only the log gets the refusal.
        error("terrain.paintRects: a paint job is already running", 0)
    end
    local margin = T.DEFAULT_MARGIN
    if cmd.margin ~= nil and cmd.margin ~= "" then
        margin = tonumber(cmd.margin)
        if margin == nil or margin ~= margin or margin < 0 or margin > T.MAX_MARGIN then
            refuse(j, "margin must be a number from 0 to " .. T.MAX_MARGIN .. " (got '" .. tostring(cmd.margin) .. "')")
        end
    end
    j.margin = margin
    local rects, rerr = T.parseRects(cmd.rects)
    if rects == nil then refuse(j, rerr) end
    j.grownRects = {}
    for i, r in ipairs(rects) do j.grownRects[i] = { r[1] - margin, r[2] - margin, r[3] + margin, r[4] + margin } end
    j.tiles = T.tileRects(rects, margin, T.TILE)
    if #j.tiles > T.MAX_TILES then refuse(j, #j.tiles .. " tiles, more than " .. T.MAX_TILES) end
    j.node = terrainNode()
    local layers, lerr = T.listLayers(j.node)
    if layers == nil then refuse(j, lerr) end
    local valid = {}
    for _, l in ipairs(layers) do
        if l.name == cmd.layer and cmd.layer ~= nil and cmd.layer ~= "" then j.layerIndex = l.index end
        valid[#valid + 1] = tostring(l.name)
    end
    if j.layerIndex == nil then
        refuse(j, "layer '" .. tostring(cmd.layer) .. "' not found; valid layers: " .. table.concat(valid, ", "))
    end
    if truthy(cmd.dryRun) then
        j.state, j.finishedAt = "dryRun", getDate("%Y-%m-%dT%H:%M:%S")
        T.writeStatus(j)
        print(string.format("[FarmMonitor] terrain.paintRects dry run: %d tiles, layer %s (index %d), margin %s m",
            #j.tiles, j.layer, j.layerIndex, tostring(margin)))
        return
    end
    if TerrainDeformation == nil or type(TerrainDeformation.new) ~= "function" then
        refuse(j, "TerrainDeformation not available")
    end
    j.state = "running"
    T.job = j
    T.writeStatus(j)
    print(string.format("[FarmMonitor] terrain.paintRects start: %d tiles, layer %s (index %d), margin %s m",
        #j.tiles, j.layer, j.layerIndex, tostring(margin)))
end

-- terrain.listLayers: terrainLayers.json + one log line per layer.
function FarmMonitor:cmdTerrainListLayers()
    local layers, err = T.listLayers(terrainNode())
    local list = FarmMonitor.arr()
    for i, l in ipairs(layers or {}) do
        list[i] = FarmMonitor.obj("index", l.index, "name", l.name, "subLayers", l.subLayers)
        print(string.format("[FarmMonitor] terrain layer %d: %s (sub-layers: %s)", l.index, tostring(l.name), tostring(l.subLayers)))
    end
    FarmMonitor:writeJSON(path("terrainLayers.json"), FarmMonitor.obj(
        "at", getDate("%Y-%m-%dT%H:%M:%S"), "error", err, "layers", list))
    if layers == nil then error("terrain.listLayers: " .. err, 0) end
end
