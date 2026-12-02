-- AutoDrive trajectory recorder, a debug module of the integration branch
-- (spec: docs/specs/2026-12-02-ad-trajectory-recorder-design.md).
-- The dashboard arms a vehicle (recorder.start / recorder.stop, file IPC).
-- While a vehicle records, every frame becomes one preformatted CSV line in
-- memory: tractor pose and speed, steering, up to three implements, and
-- AutoDrive's own driving variables. After the stop the CSV is written in
-- chunks over a few frames, then the JSON header, which marks the pair as
-- complete. Files: modSettings/FS25_FarmMonitor/recordings/.
-- Every vehicle, AutoDrive or engine read is guarded: a missing field or a
-- failing call writes an empty cell, and the header says, per column, how
-- often the value was there (the in-game gate P0 reads it).

local modName = g_currentModName

FMRecorder = {
    SCHEMA = "fm-ad-recording/2",
    MAX_VEHICLES = 4,
    MAX_SAMPLES = 60000,
    MAX_MEMORY_BYTES = 30 * 1024 * 1024,
    MAX_PAIRS = 50,
    CHUNK_LINES = 5000,
    TAIL_MS = 2000,
    STATUS_EVERY_MS = 1000,
    RIG_EVERY_MS = 250,
    PERF_EVERY_MS = 5000,
    MAX_ROUTES = 20,
    MAX_ROUTE_WAYPOINTS = 5000,
    MAX_ERRORS = 10,
    MAX_SLOTS = 3,
}
local R = FMRecorder

FarmMonitor.recorder = { vehicles = {}, writes = {} }
local rec = FarmMonitor.recorder

-- Frozen column order: {name, unit, format}. New columns go at the end,
-- with a new schema version (/2 added on_field).
R.COLUMNS = {
    { "t_ms", "ms", "%.2f" }, { "dt_ms", "ms", "%.2f" }, { "frame", "int", "%.0f" },
    { "x", "m", "%.3f" }, { "y", "m", "%.3f" }, { "z", "m", "%.3f" },
    { "heading", "rad", "%.4f" }, { "speed_kmh", "km/h", "%.2f" }, { "moving_dir", "-1/0/1", "%.0f" },
    { "rot_time", "raw", "%.4f" }, { "steer_rad", "rad", "%.4f" },
    { "i1_x", "m", "%.3f" }, { "i1_z", "m", "%.3f" }, { "i1_heading", "rad", "%.4f" },
    { "i2_x", "m", "%.3f" }, { "i2_z", "m", "%.3f" }, { "i2_heading", "rad", "%.4f" },
    { "i3_x", "m", "%.3f" }, { "i3_z", "m", "%.3f" }, { "i3_heading", "rad", "%.4f" },
    { "ad_active", "0/1" }, { "ad_route", "int", "%.0f" }, { "ad_wp", "int", "%.0f" },
    { "ad_target_x", "m", "%.3f" }, { "ad_target_z", "m", "%.3f" },
    { "ad_speed_limit", "km/h", "%.2f" }, { "ad_accel", "-1..1", "%.3f" },
    { "ad_max_angle", "raw", "%.4f" }, { "ad_max_angle_speed", "km/h", "%.2f" },
    { "ad_lookahead_dist", "m", "%.3f" }, { "ad_reversing", "0/1" },
    { "rev_target_x", "m", "%.3f" }, { "rev_target_z", "m", "%.3f" },
    { "rev_angle_to_trailer", "raw", "%.4f" }, { "rev_angle_to_point", "raw", "%.4f" },
    { "ad_blocked", "0/1" },
    { "on_field", "0/1" },
}
local NCOL = #R.COLUMNS
local names = {}
for i, c in ipairs(R.COLUMNS) do names[i] = c[1] end
R.HEADER_LINE = table.concat(names, ",")
local FMT = {}
for i, c in ipairs(R.COLUMNS) do FMT[i] = c[3] end

-- ── Small helpers ──────────────────────────────────────────────────────

local function cell(i, v)
    if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then return "" end
    return string.format(FMT[i], v)
end
local function flag(v)
    if v == true then return "1" elseif v == false then return "0" end
    return ""
end
local function round(v, p)
    if type(v) ~= "number" then return nil end
    return MathUtil.round(v, p)
end

function R.err(r, msg)
    msg = tostring(msg)
    if r.errorSet[msg] or #r.errors >= R.MAX_ERRORS then return end
    r.errorSet[msg] = true
    r.errors[#r.errors + 1] = msg
end

-- A guarded call: nil (and the error noted) when fn is missing or raises.
local function call(r, label, fn, ...)
    if type(fn) ~= "function" then return nil end
    local ok, a, b, c = pcall(fn, ...)
    if not ok then
        R.err(r, label .. ": " .. tostring(a))
        return nil
    end
    return a, b, c
end

-- A header value, noted as unavailable when nil.
local function hv(r, key, v)
    if v == nil then r.nullKeys[#r.nullKeys + 1] = key end
    return v
end

function R.supported()
    return g_server ~= nil and g_client ~= nil
end

function R.adLoaded()
    return g_modIsLoaded ~= nil and g_modIsLoaded["FS25_AutoDrive"] == true
end

function R.sanitizeLabel(s)
    s = tostring(s or ""):gsub("[^A-Za-z0-9_%-]", "_")
    return s:sub(1, 40)
end

function R.dir()
    return FarmMonitor.paths.recordingsDir
end

function R.reset()
    for k in pairs(rec.vehicles) do rec.vehicles[k] = nil end
    for k in pairs(rec.writes) do rec.writes[k] = nil end
    rec.index, rec.lastWritten, rec.lastError = nil, nil, nil
    rec.statusInit, rec.statusTimer, rec.frame = false, 0, 0
    rec.perfSum, rec.perfMax, rec.perfN, rec.perfTimer = 0, 0, 0, 0
end
R.reset()

-- Compact JSON (the header can hold thousands of waypoints): ordered
-- objects (FarmMonitor.obj), arrays (FarmMonitor.arr), scalars as
-- FarmMonitor's encoder writes them.
function R.encode(v)
    if type(v) == "table" then
        local parts = {}
        if v.__order ~= nil then
            for _, k in ipairs(v.__order) do parts[#parts + 1] = '"' .. tostring(k) .. '":' .. R.encode(v[k]) end
            return "{" .. table.concat(parts, ",") .. "}"
        end
        if v.__isArray or #v > 0 then
            for _, x in ipairs(v) do parts[#parts + 1] = R.encode(x) end
            return "[" .. table.concat(parts, ",") .. "]"
        end
        local keys = {}
        for k in pairs(v) do if k ~= "__order" and k ~= "__isArray" then keys[#keys + 1] = tostring(k) end end
        table.sort(keys)
        for _, k in ipairs(keys) do parts[#parts + 1] = '"' .. k .. '":' .. R.encode(v[k]) end
        return "{" .. table.concat(parts, ",") .. "}"
    end
    return FarmMonitor:encodeJSON(v)
end

-- ── Status file (recordings/status.json) ───────────────────────────────

function R.writeStatus()
    local dir = R.dir()
    if dir == nil then return end
    local list = FarmMonitor.arr()
    for _, e in pairs(rec.vehicles) do
        local r = e.rec
        list[#list + 1] = FarmMonitor.obj(
            "id", e.id, "netId", e.netId, "state", e.state, "mode", e.mode, "label", e.label,
            "durationMs", r and MathUtil.round(r.tMs) or 0, "samples", r and r.n or 0)
    end
    table.sort(list, function(a, b) return tostring(a.id) < tostring(b.id) end)
    local writing = FarmMonitor.arr()
    for _, w in ipairs(rec.writes) do writing[#writing + 1] = FarmMonitor.obj("name", w.name, "id", w.vehicleId) end
    FarmMonitor:writeJSON(dir .. "status.json", FarmMonitor.obj(
        "at", getDate("%Y-%m-%dT%H:%M:%S"),
        "supported", R.supported(),
        "vehicles", list,
        "writing", writing,
        "lastWritten", rec.lastWritten,
        "lastError", rec.lastError))
    rec.statusTimer = 0
end

-- ── Index and rotation (recordings/index.json) ─────────────────────────

function R.loadIndex()
    if rec.index ~= nil then return rec.index end
    rec.index = {}
    -- Reading through io is not used elsewhere in the mod [U in game]: a
    -- failed read starts an empty index, which only delays the rotation.
    local ok, s = pcall(function()
        local f = io.open(R.dir() .. "index.json", "r")
        if f == nil then return "" end
        local content = f:read("*a") or ""
        f:close()
        return content
    end)
    if not ok then
        print("[FarmMonitor] Recorder: could not read index.json: " .. tostring(s))
        s = ""
    end
    for n in s:gmatch('"([^"]+)"') do
        if n ~= "pairs" then rec.index[#rec.index + 1] = n end
    end
    return rec.index
end

function R.saveIndex()
    local list = FarmMonitor.arr()
    for i, n in ipairs(rec.index) do list[i] = n end
    local f = io.open(R.dir() .. "index.json", "w")
    if f ~= nil then
        f:write(R.encode(FarmMonitor.obj("pairs", list)))
        f:close()
    end
end

-- Adds a written pair, then deletes the oldest pairs of the index (and only
-- those: a file the index does not list is never touched) beyond MAX_PAIRS.
function R.addToIndex(name)
    local index = R.loadIndex()
    index[#index + 1] = name
    while #index > R.MAX_PAIRS do
        local old = table.remove(index, 1)
        deleteFile(R.dir() .. old .. ".csv")
        deleteFile(R.dir() .. old .. ".json")
    end
    R.saveIndex()
end

local function nameTaken(name)
    local dir = R.dir()
    if fileExists(dir .. name .. ".csv") or fileExists(dir .. name .. ".json") then return true end
    for _, w in ipairs(rec.writes) do if w.name == name then return true end end
    for _, n in ipairs(R.loadIndex()) do if n == name then return true end end
    return false
end

function R.uniqueName(base)
    if not nameTaken(base) then return base end
    local i = 2
    while nameTaken(base .. "_" .. i) do i = i + 1 end
    return base .. "_" .. i
end

-- ── Vehicle reads ──────────────────────────────────────────────────────

local function nodePose(r, label, n)
    local x, y, z = call(r, label .. " getWorldTranslation", getWorldTranslation, n)
    local dx, _, dz = call(r, label .. " localDirectionToWorld", localDirectionToWorld, n, 0, 0, 1)
    local heading
    if type(dx) == "number" and type(dz) == "number" then heading = math.atan2(dx, dz) end
    return x, y, z, heading
end

local function wheelAngle(w)
    local a = w.steeringAngle
    if a == nil and type(w.physics) == "table" then a = w.physics.steeringAngle end
    return a
end

local function wheelRotSpeed(w)
    local s = w.rotSpeed
    if s == nil and type(w.physics) == "table" then s = w.physics.rotSpeed end
    return s
end

-- Wheels with a non-zero rotSpeed steer (Base Wheels.lua: steeringAngle =
-- rotatedTime × rotSpeed).
function R.steerableWheels(v)
    local out = {}
    local ws = type(v.spec_wheels) == "table" and v.spec_wheels.wheels or nil
    if type(ws) ~= "table" then return out end
    for _, w in ipairs(ws) do
        local s = type(w) == "table" and wheelRotSpeed(w) or nil
        if type(s) == "number" and s ~= 0 then out[#out + 1] = w end
    end
    return out
end

-- Each wheel's position in `ref` local space, radius, steerable flag.
local function wheelsInfo(r, obj, ref)
    local list = FarmMonitor.arr()
    local ws = type(obj.spec_wheels) == "table" and obj.spec_wheels.wheels or nil
    if type(ws) ~= "table" then return nil end
    for _, w in ipairs(ws) do
        if type(w) == "table" then
            local p = type(w.physics) == "table" and w.physics or {}
            local n = w.repr or w.driveNode or w.node or p.repr or p.node
            local lx, lz
            if n ~= nil and ref ~= nil then
                local wx, wy, wz = call(r, "wheel getWorldTranslation", getWorldTranslation, n)
                if wx ~= nil then
                    local ax, _, az = call(r, "wheel worldToLocal", worldToLocal, ref, wx, wy, wz)
                    lx, lz = round(ax, 3), round(az, 3)
                end
            end
            local s = wheelRotSpeed(w)
            list[#list + 1] = FarmMonitor.obj("x", lx, "z", lz, "radius", round(w.radius or p.radius, 3),
                "steerable", type(s) == "number" and s ~= 0 or nil)
        end
    end
    return list
end

local function vehicleName(r, v)
    return call(r, "getName", v.getName, v) or call(r, "getFullName", v.getFullName, v)
end

-- The implement's reference node, mirroring AD's reverse reference point.
local function refNodeOf(obj)
    if obj.steeringCenterNode ~= nil then return obj.steeringCenterNode, "steeringCenterNode" end
    local sw = obj.spec_wheels
    if type(sw) == "table" and sw.steeringCenterNode ~= nil then return sw.steeringCenterNode, "steeringCenterNode" end
    local c = type(obj.components) == "table" and obj.components[1] or nil
    if type(c) == "table" and c.node ~= nil then return c.node, "components[1].node" end
    return obj.rootNode, "rootNode"
end

-- Every implement under the vehicle, depth first, with its parent.
local function walkImplements(r, obj, parent, out, depth)
    local list = call(r, "getAttachedImplements", obj.getAttachedImplements, obj)
    if type(list) ~= "table" then return end
    for _, impl in pairs(list) do
        local o = type(impl) == "table" and impl.object or nil
        if type(o) == "table" and o.isDeleted ~= true then
            out[#out + 1] = { object = o, parent = obj }
            if depth < 5 then walkImplements(r, o, o, out, depth + 1) end
        end
    end
end

-- Implements keep their slot for the whole recording; a detached one writes
-- empty cells, a newly attached one takes the first free slot and is listed
-- with attachedAtMs.
function R.refreshRig(r, v)
    local found = {}
    walkImplements(r, v, v, found, 1)
    local attached = {}
    for _, f in ipairs(found) do
        attached[f.object] = true
        if r.known[f.object] == nil then
            local slot = #r.slots < R.MAX_SLOTS and #r.slots + 1 or nil
            local ref, refName = refNodeOf(f.object)
            local parentSlot = 0
            if f.parent ~= v then parentSlot = r.known[f.parent] and r.known[f.parent].slot or nil end
            local entry = { slot = slot, object = f.object, ref = ref }
            r.known[f.object] = entry
            if slot ~= nil then r.slots[slot] = entry end
            r.rig[#r.rig + 1] = FarmMonitor.obj(
                "slot", slot, "name", vehicleName(r, f.object), "typeName", f.object.typeName,
                "configFileName", f.object.configFileName, "attachedToSlot", parentSlot,
                "refNode", refName, "attachedAtMs", r.n > 0 and MathUtil.round(r.tMs) or nil,
                "wheels", wheelsInfo(r, f.object, ref))
        end
    end
    for o, entry in pairs(r.known) do entry.attached = attached[o] == true end
end

function R.adActive(v)
    local ad = v.ad
    local sm = type(ad) == "table" and ad.stateModule or nil
    if type(sm) ~= "table" or type(sm.isActive) ~= "function" then return false end
    local ok, a = pcall(sm.isActive, sm)
    return ok and a == true
end

local function snapshotRoute(r, wps)
    local idx = #r.routes + 1
    local route = FarmMonitor.obj("index", idx, "startMs", MathUtil.round(r.tMs, 2), "waypoints", nil)
    if idx > R.MAX_ROUTES or #wps > R.MAX_ROUTE_WAYPOINTS then
        route.__order[#route.__order + 1] = "truncated"
        route.truncated = true
    else
        local list = FarmMonitor.arr()
        for i, p in ipairs(wps) do
            if type(p) == "table" then
                -- AD's isReverseRoad rule: the link i → i+1 is reverse when
                -- i+1 does not list i as incoming.
                local nxt, rev = wps[i + 1], nil
                if type(nxt) == "table" and type(nxt.incoming) == "table" then
                    rev = true
                    for _, inId in pairs(nxt.incoming) do if inId == p.id then rev = false break end end
                end
                local w = FarmMonitor.obj("i", i, "id", p.id, "x", round(p.x, 3), "y", round(p.y, 3),
                    "z", round(p.z, 3), "reverseToNext", rev)
                if p.flags ~= nil then
                    w.__order[#w.__order + 1] = "flags"
                    w.flags = p.flags
                end
                list[#list + 1] = w
            end
        end
        route.waypoints = list
    end
    r.routes[idx] = route
    return idx
end

-- AutoDrive's per-frame variables into cells 21-36 (spec 3.1).
local function readAD(r, c, v)
    local ad = v.ad
    if type(ad) ~= "table" then return end
    local sm = ad.stateModule
    if type(sm) == "table" and type(sm.isActive) == "function" then
        c[21] = flag(call(r, "stateModule:isActive", sm.isActive, sm))
    end
    local dpm = ad.drivePathModule
    if type(dpm) ~= "table" then dpm = nil end
    local wps = dpm and dpm.wayPoints or nil
    if wps ~= r.lastWps then
        r.lastWps = wps
        r.routeIdx = type(wps) == "table" and snapshotRoute(r, wps) or 0
    end
    c[22] = cell(22, r.routeIdx)
    local sdm = ad.specialDrivingModule
    if type(sdm) ~= "table" then sdm = nil end
    if dpm ~= nil then
        c[23] = cell(23, dpm.currentWayPoint)
        c[24] = cell(24, dpm.targetX)
        c[25] = cell(25, dpm.targetZ)
        c[26] = cell(26, dpm.speedLimit)
        c[27] = cell(27, dpm.acceleration)
        c[28] = cell(28, dpm.maxAngle)
        c[29] = cell(29, dpm.maxAngleSpeed)
        c[30] = cell(30, dpm.distanceToLookAhead)
        c[31] = flag(dpm.isReversing)
        if dpm.isReversing == true then
            for i = 32, 35 do r.attempted[i] = r.attempted[i] + 1 end
            if sdm ~= nil then
                local t = sdm.reverseTarget
                if type(t) == "table" then
                    c[32] = cell(32, t.x or t[1])
                    c[33] = cell(33, t.z or t[3])
                end
                c[34] = cell(34, sdm.angleToTrailer)
                c[35] = cell(35, sdm.angleToPoint)
            end
        end
    end
    if sdm ~= nil then c[36] = flag(sdm.isBlocked) end
end

-- One frame of one vehicle: one CSV line appended to the buffer.
function R.sample(e, dt)
    local r, v = e.rec, e.vehicle
    local c = r.cells
    for i = 1, NCOL do c[i] = "" end
    if r.n > 0 then r.tMs = r.tMs + dt end
    if dt > r.maxDt then r.maxDt = dt end
    c[1] = cell(1, r.tMs)
    c[2] = cell(2, dt)
    c[3] = cell(3, type(g_updateLoopIndex) == "number" and g_updateLoopIndex or rec.frame)
    for i = 1, 11 do r.attempted[i] = r.attempted[i] + 1 end

    local x, y, z, heading = nodePose(r, "pose", r.poseNode)
    c[4], c[5], c[6], c[7] = cell(4, x), cell(5, y), cell(6, z), cell(7, heading)
    -- on_field: the same engine call as AutoDrive.checkIsOnField (research
    -- note 2026-12-02-paint-field-asphalt-research.md), at the pose node.
    r.attempted[37] = r.attempted[37] + 1
    if x ~= nil and FSDensityMapUtil ~= nil then
        c[37] = flag((call(r, "getFieldDataAtWorldPosition", FSDensityMapUtil.getFieldDataAtWorldPosition, x, y, z)))
    end
    local speed = call(r, "getLastSpeed", v.getLastSpeed, v)
    local md = v.movingDirection
    if type(speed) == "number" and type(md) == "number" and md < 0 then speed = -speed end
    c[8] = cell(8, speed)
    c[9] = cell(9, md)
    c[10] = cell(10, v.rotatedTime)
    local nw, sum = 0, 0
    for _, w in ipairs(r.steerWheels) do
        local a = wheelAngle(w)
        if type(a) == "number" then nw, sum = nw + 1, sum + a end
    end
    if nw > 0 then c[11] = cell(11, sum / nw) end

    r.rigTimer = r.rigTimer + dt
    if r.rigTimer >= R.RIG_EVERY_MS then
        r.rigTimer = 0
        R.refreshRig(r, v)
    end
    for s = 1, R.MAX_SLOTS do
        local slot = r.slots[s]
        if slot ~= nil and slot.attached and slot.object.isDeleted ~= true then
            local k = 9 + 3 * s
            r.attempted[k], r.attempted[k + 1], r.attempted[k + 2] =
                r.attempted[k] + 1, r.attempted[k + 1] + 1, r.attempted[k + 2] + 1
            local ix, _, iz, ih = nodePose(r, "implement " .. s, slot.ref)
            c[k], c[k + 1], c[k + 2] = cell(k, ix), cell(k + 1, iz), cell(k + 2, ih)
        end
    end

    if r.adColumns then
        for i = 21, 31 do r.attempted[i] = r.attempted[i] + 1 end
        r.attempted[36] = r.attempted[36] + 1
        local ok, err = pcall(readAD, r, c, v)
        if not ok then R.err(r, "ad: " .. tostring(err)) end
    end

    for i = 1, NCOL do if c[i] ~= "" then r.present[i] = r.present[i] + 1 end end
    local line = table.concat(c, ",")
    r.n = r.n + 1
    r.lines[r.n] = line
    r.bytes = r.bytes + #line + 1
end

-- ── Static header parts, read once at the start ────────────────────────

local function staticHeader(r, e)
    local v = e.vehicle
    local mi = g_currentMission ~= nil and g_currentMission.missionInfo or nil
    local adMod = g_modManager ~= nil and call(r, "getModByName", g_modManager.getModByName, g_modManager, "FS25_AutoDrive") or nil
    local fmMod = g_modManager ~= nil and call(r, "getModByName", g_modManager.getModByName, g_modManager, modName) or nil
    local game = FarmMonitor.obj(
        "savegameId", FarmMonitor.savegameId,
        "mapName", mi and (mi.mapTitle or mi.mapId) or nil,
        "timeScale", hv(r, "game.timeScale", mi and mi.timeScale or nil),
        "farmMonitorVersion", fmMod and fmMod.version or nil,
        "autoDriveVersion", R.adLoaded() and hv(r, "game.autoDriveVersion", adMod and adMod.version or nil) or nil)

    local offset
    if r.poseNode ~= v.rootNode then
        local px, py, pz = call(r, "pose getWorldTranslation", getWorldTranslation, r.poseNode)
        if px ~= nil then
            local ox, oy, oz = call(r, "pose worldToLocal", worldToLocal, v.rootNode, px, py, pz)
            if ox ~= nil then offset = FarmMonitor.obj("x", round(ox, 3), "y", round(oy, 3), "z", round(oz, 3)) end
        end
    else
        offset = FarmMonitor.obj("x", 0, "y", 0, "z", 0)
    end
    local mass = call(r, "getTotalMass", v.getTotalMass, v, false)
    local size = type(v.size) == "table" and v.size or {}
    local aiv = type(v.spec_aiJobVehicle) == "table" and v.spec_aiJobVehicle or {}
    local motor = type(v.spec_motorized) == "table" and v.spec_motorized.motor or nil
    local maxFwd = type(motor) == "table" and call(r, "motor:getMaximumForwardSpeed", motor.getMaximumForwardSpeed, motor) or nil
    local vehicle = FarmMonitor.obj(
        "name", vehicleName(r, v), "typeName", v.typeName, "configFileName", v.configFileName,
        "rootNodeId", e.id, "netId", e.netId,
        "adPerfKey", hv(r, "vehicle.adPerfKey", v.id),
        "poseNode", r.poseName,
        "poseNodeOffset", hv(r, "vehicle.poseNodeOffset", offset),
        "massT", hv(r, "vehicle.massT", round(mass, 3)),
        "sizeLength", hv(r, "vehicle.sizeLength", size.length),
        "sizeWidth", hv(r, "vehicle.sizeWidth", size.width),
        "maxRotation", hv(r, "vehicle.maxRotation", v.maxRotation),
        "maxRotTime", hv(r, "vehicle.maxRotTime", v.maxRotTime),
        "minRotTime", hv(r, "vehicle.minRotTime", v.minRotTime),
        "maxTurningRadius", hv(r, "vehicle.maxTurningRadius", v.maxTurningRadius),
        "aiSteeringSpeed", hv(r, "vehicle.aiSteeringSpeed", aiv.aiSteeringSpeed),
        "accelerationLimit", hv(r, "vehicle.accelerationLimit", type(motor) == "table" and motor.accelerationLimit or nil),
        -- The motor's maximum forward speed is in m/s [U]; both are kept.
        "maxForwardSpeedKmh", hv(r, "vehicle.maxForwardSpeedKmh", type(maxFwd) == "number" and round(maxFwd * 3.6, 2) or nil),
        "maxForwardSpeedRaw", maxFwd,
        "wheels", hv(r, "vehicle.wheels", wheelsInfo(r, v, r.poseNode)))

    local adObj
    local ad = type(v.ad) == "table" and v.ad or nil
    if ad ~= nil then
        local sm = type(ad.stateModule) == "table" and ad.stateModule or {}
        local dpm = type(ad.drivePathModule) == "table" and ad.drivePathModule or {}
        local function marker(m)
            if type(m) ~= "table" then return nil end
            return FarmMonitor.obj("index", m.markerIndex, "name", m.name)
        end
        local cs = type(ad.settings) == "table" and ad.settings.cornerSpeed or nil
        local corner, csIdx
        if type(cs) == "table" then
            csIdx = cs.current
            local val = type(cs.values) == "table" and cs.values[csIdx] or nil
            corner = FarmMonitor.obj("index", csIdx, "value", val)
        end
        adObj = FarmMonitor.obj(
            "mode", call(r, "stateModule:getMode", sm.getMode, sm),
            "firstMarker", marker(sm.firstMarker),
            "secondMarker", marker(sm.secondMarker),
            "speedLimitKmh", hv(r, "ad.speedLimitKmh", call(r, "stateModule:getSpeedLimit", sm.getSpeedLimit, sm)),
            "fieldSpeedLimitKmh", hv(r, "ad.fieldSpeedLimitKmh", call(r, "stateModule:getFieldSpeedLimit", sm.getFieldSpeedLimit, sm)),
            "cornerSpeed", hv(r, "ad.cornerSpeed", corner),
            "minLookAhead", hv(r, "ad.minLookAhead", dpm.min_lookAhead),
            "minDistance", hv(r, "ad.minDistance", dpm.min_distance),
            "settingsRaw", FarmMonitor.obj("cornerSpeed", csIdx))
    end
    return { game = game, vehicle = vehicle, ad = adObj }
end

function R.header(r, name)
    local cols = FarmMonitor.arr()
    local unavailable = FarmMonitor.arr()
    local n = r.n
    for i, c in ipairs(R.COLUMNS) do
        cols[i] = FarmMonitor.obj("name", c[1], "unit", c[2],
            "available", n > 0 and MathUtil.round(r.present[i] / n, 4) or 0,
            "attempted", n > 0 and MathUtil.round(r.attempted[i] / n, 4) or 0)
        if r.attempted[i] > 0 and r.present[i] == 0 then unavailable[#unavailable + 1] = c[1] end
    end
    for _, k in ipairs(r.nullKeys) do unavailable[#unavailable + 1] = k end
    local errors = FarmMonitor.arr()
    for i, m in ipairs(r.errors) do errors[i] = m end
    local rig = FarmMonitor.arr()
    for i, x in ipairs(r.rig) do rig[i] = x end
    local routes = FarmMonitor.arr()
    for i, x in ipairs(r.routes) do routes[i] = x end
    local seconds = r.tMs / 1000
    return FarmMonitor.obj(
        "schema", R.SCHEMA,
        "csv", name .. ".csv",
        "label", r.label,
        "mode", r.mode,
        "startReason", r.startReason,
        "endReason", r.endReason,
        "startedAt", r.startedAt,
        "endedAt", r.endedAt,
        "durationMs", MathUtil.round(r.tMs),
        "samples", n,
        "meanFps", seconds > 0 and MathUtil.round(n / seconds, 1) or nil,
        "maxDtMs", MathUtil.round(r.maxDt, 1),
        "framesSource", r.framesSource,
        "knownLimitations", FarmMonitor.arr({ "AD fields may lag the pose by one frame",
            "implement slots are re-checked every " .. R.RIG_EVERY_MS .. " ms" }),
        "game", r.static.game,
        "vehicle", r.static.vehicle,
        "rig", rig,
        "ad", r.static.ad,
        "routes", routes,
        "columns", cols,
        "unavailable", unavailable,
        "errors", errors)
end

-- ── Start, finish, write ───────────────────────────────────────────────

function R.begin(e, reason)
    local v = e.vehicle
    local r = {
        lines = {}, n = 0, bytes = 0, tMs = 0, maxDt = 0, cells = {},
        present = {}, attempted = {}, errors = {}, errorSet = {}, nullKeys = {},
        routes = {}, routeIdx = 0, lastWps = false,
        rig = {}, slots = {}, known = {}, rigTimer = 0,
        mode = e.mode, label = e.label, startReason = reason,
        stamp = getDate("%Y-%m-%d_%H%M%S"), startedAt = getDate("%Y-%m-%dT%H:%M:%S"),
        adColumns = R.adLoaded(),
    }
    for i = 1, NCOL do r.present[i], r.attempted[i] = 0, 0 end
    local steer = call(r, "getAISteeringNode", v.getAISteeringNode, v)
    if steer ~= nil and steer ~= 0 then
        r.poseNode, r.poseName = steer, "aiSteeringNode"
    else
        r.poseNode, r.poseName = v.rootNode, "rootNode"
    end
    r.framesSource = type(g_updateLoopIndex) == "number" and "g_updateLoopIndex" or "farmMonitorFrameCounter"
    r.steerWheels = R.steerableWheels(v)
    r.static = staticHeader(r, e)
    R.refreshRig(r, v)
    e.rec, e.state, e.tailLeft = r, "recording", nil
end

function R.finish(e, reason)
    local r = e.rec
    if r == nil then return end
    e.rec, e.state, e.tailLeft = nil, "armed", nil
    r.endReason = reason
    r.endedAt = getDate("%Y-%m-%dT%H:%M:%S")
    local name = R.uniqueName(r.stamp .. "_" .. r.label)
    rec.writes[#rec.writes + 1] = { r = r, name = name, vehicleId = e.id }
end

local function dropWrite(w, err)
    if w.file ~= nil then pcall(w.file.close, w.file) end
    local dir = R.dir()
    if fileExists(dir .. w.name .. ".csv") then deleteFile(dir .. w.name .. ".csv") end
    if fileExists(dir .. w.name .. ".json") then deleteFile(dir .. w.name .. ".json") end
    rec.lastError = tostring(err)
    print("[FarmMonitor] Recorder: " .. rec.lastError .. " (recording dropped)")
end

-- One chunk of the oldest pending write; `all` writes it to the end.
function R.stepWrite(all)
    local w = rec.writes[1]
    if w == nil then return end
    local r, dir = w.r, R.dir()
    local ok, err = pcall(function()
        if w.file == nil then
            local f, oerr = io.open(dir .. w.name .. ".csv", "w")
            if f == nil then error("cannot open " .. w.name .. ".csv: " .. tostring(oerr), 0) end
            w.file, w.next = f, 1
            f:write(R.HEADER_LINE .. "\n")
        end
        local last = all and r.n or math.min(r.n, w.next + R.CHUNK_LINES - 1)
        if last >= w.next then w.file:write(table.concat(r.lines, "\n", w.next, last) .. "\n") end
        w.next = last + 1
        if w.next <= r.n then return end
        w.file:close()
        w.file = nil
        -- The header last: a pair is complete only once its .json exists.
        local jf, jerr = io.open(dir .. w.name .. ".json", "w")
        if jf == nil then error("cannot open " .. w.name .. ".json: " .. tostring(jerr), 0) end
        jf:write(R.encode(R.header(r, w.name)))
        jf:close()
        w.done = true
    end)
    if not ok then
        table.remove(rec.writes, 1)
        dropWrite(w, err)
        R.writeStatus()
        return
    end
    if w.done then
        table.remove(rec.writes, 1)
        R.addToIndex(w.name)
        rec.lastWritten = w.name
        print(string.format("[FarmMonitor] Recorder: wrote %s (%d samples)", w.name, r.n))
        R.writeStatus()
    end
end

-- Stops every recording with `reason` and writes them at once (map unload,
-- savegame change), then disarms everything.
function FarmMonitor:recorderFlushAll(reason)
    if next(rec.vehicles) == nil and rec.writes[1] == nil then return end
    for _, e in pairs(rec.vehicles) do R.finish(e, reason) end
    for k in pairs(rec.vehicles) do rec.vehicles[k] = nil end
    while rec.writes[1] ~= nil do R.stepWrite(true) end
    R.writeStatus()
    rec.statusInit = false
end

local function vehicleGone(v)
    if v.isDeleted == true then return true end
    if entityExists ~= nil and v.rootNode ~= nil then
        local ok, exists = pcall(entityExists, v.rootNode)
        if ok and exists == false then return true end
    end
    return false
end

-- Called once per FarmMonitor:update(dt).
function FarmMonitor:recorderTick(dt)
    if not rec.statusInit then
        rec.statusInit = true
        R.writeStatus()
    end
    if next(rec.vehicles) == nil then
        if rec.writes[1] ~= nil then R.stepWrite(false) end
        return
    end
    local perfOn = FarmMonitor.perfLogEnabled == true
    local t0 = perfOn and getTime() or nil
    rec.frame = rec.frame + 1
    local changed = false

    for v, e in pairs(rec.vehicles) do
        if vehicleGone(v) then
            R.finish(e, "vehicleDeleted")
            rec.vehicles[v] = nil
            changed = true
        else
            if e.mode == "auto" then
                local active = R.adActive(v)
                if e.rec == nil and active and not e.wasActive then
                    R.begin(e, "adStarted")
                    changed = true
                end
                if e.rec ~= nil then
                    if active then e.tailLeft = nil else e.tailLeft = (e.tailLeft or R.TAIL_MS) - dt end
                end
                e.wasActive = active
            end
            if e.rec ~= nil then
                R.sample(e, dt)
                if e.tailLeft ~= nil and e.tailLeft <= 0 then
                    R.finish(e, "adStopped")
                    changed = true
                elseif e.rec.n >= R.MAX_SAMPLES then
                    R.finish(e, "capReached")
                    if e.mode == "manual" then rec.vehicles[v] = nil end
                    changed = true
                end
            end
        end
    end

    local total, largest = 0, nil
    for _, e in pairs(rec.vehicles) do
        if e.rec ~= nil then
            total = total + e.rec.bytes
            if largest == nil or e.rec.bytes > largest.rec.bytes then largest = e end
        end
    end
    if largest ~= nil and total > R.MAX_MEMORY_BYTES then
        R.finish(largest, "memoryCap")
        if largest.mode == "manual" then rec.vehicles[largest.vehicle] = nil end
        changed = true
    end

    rec.statusTimer = rec.statusTimer + dt
    if changed or rec.statusTimer >= R.STATUS_EVERY_MS then R.writeStatus() end
    if rec.writes[1] ~= nil then R.stepWrite(false) end

    if perfOn then
        local ms = getTime() - t0
        rec.perfSum, rec.perfN = rec.perfSum + ms, rec.perfN + 1
        if ms > rec.perfMax then rec.perfMax = ms end
        rec.perfTimer = rec.perfTimer + dt
        if rec.perfTimer >= R.PERF_EVERY_MS then
            print(string.format("[FarmMonitor] PERF %s recorder: mean=%.3fms max=%.3fms frames=%d",
                getDate("%Y-%m-%dT%H:%M:%S"), rec.perfSum / rec.perfN, rec.perfMax, rec.perfN))
            rec.perfSum, rec.perfMax, rec.perfN, rec.perfTimer = 0, 0, 0, 0
        end
    end
end

-- ── IPC commands ───────────────────────────────────────────────────────

local function refuse(msg)
    rec.lastError = msg
    R.writeStatus()
    error("recorder.start: " .. msg, 0)
end

local function ownFarm(v)
    local farmId = g_currentMission ~= nil and type(g_currentMission.getFarmId) == "function"
        and g_currentMission:getFarmId() or nil
    local owner = v.ownerFarmId
    if owner == nil and type(v.getOwnerFarmId) == "function" then
        local ok, o = pcall(v.getOwnerFarmId, v)
        owner = ok and o or nil
    end
    return farmId ~= nil and owner == farmId
end

-- recorder.start: uniqueId, netId, mode = manual | auto, value = optional label.
function FarmMonitor:cmdRecorderStart(cmd)
    if not R.supported() then refuse("recording needs singleplayer or the MP host") end
    local mode = cmd.mode
    if mode ~= "manual" and mode ~= "auto" then refuse("unknown mode '" .. tostring(mode) .. "'") end
    if mode == "auto" and not R.adLoaded() then refuse("auto mode needs AutoDrive") end
    local v = FarmMonitor:resolveVehicle(cmd)
    if v == nil then refuse("vehicle not found") end
    if not ownFarm(v) then refuse("vehicle does not belong to your farm") end
    if rec.vehicles[v] ~= nil then refuse("vehicle already armed or recording") end
    local count = 0
    for _ in pairs(rec.vehicles) do count = count + 1 end
    if count >= R.MAX_VEHICLES then refuse("at most " .. R.MAX_VEHICLES .. " vehicles can be armed") end

    local label = R.sanitizeLabel(cmd.value)
    if label == "" then
        local ok, n = pcall(v.getName, v)
        label = R.sanitizeLabel(ok and n or "")
    end
    if label == "" then label = "vehicle" end
    local e = {
        vehicle = v, id = tostring(v.rootNode), netId = FarmMonitor:getNetworkId(v),
        mode = mode, label = label, state = "armed",
    }
    rec.vehicles[v] = e
    rec.lastError = nil
    if mode == "manual" then
        R.begin(e, "manual")
    else
        e.wasActive = R.adActive(v)
        if e.wasActive then R.begin(e, "armedWhileActive") end
    end
    R.writeStatus()
    print(string.format("[FarmMonitor] Recorder: %s %s (%s)", e.state, e.id, mode))
end

-- recorder.stop: uniqueId, netId; without ids, every vehicle.
function FarmMonitor:cmdRecorderStop(cmd)
    local all = (cmd.uniqueId == nil or cmd.uniqueId == "") and (cmd.netId == nil or cmd.netId == "")
    for v, e in pairs(rec.vehicles) do
        local match = all
        if not match then
            match = (cmd.uniqueId ~= "" and e.id == cmd.uniqueId) or (cmd.netId ~= "" and e.netId == cmd.netId)
        end
        if match then
            R.finish(e, "stop")
            rec.vehicles[v] = nil
        end
    end
    R.writeStatus()
end
