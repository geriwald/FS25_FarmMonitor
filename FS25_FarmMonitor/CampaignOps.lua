-- AD test campaign commands, a debug module of the integration branch
-- (spec: docs/specs/2026-12-02-ad-test-campaign-design.md, lot 1).
-- vehicle.place teleports an owned vehicle to a lane start: a lone vehicle
-- through the engine's own g_currentMission:teleportVehicle, a vehicle with
-- implements by the same steps with every implement straightened behind its
-- parent (the engine keeps each implement's old angle). It optionally tops
-- up the fuel, then watches the vehicle settle. Every command and its
-- result go to campaign/ops.json, keyed by the command id, because
-- commands.ack only says "processed". The campaign runner
-- (tools/ad_campaign/) reads that file through /api/campaign/ops.

FMCampaign = {
    MAX_OPS = 50,
    SETTLE_KMH = 0.5,
    SETTLE_MS = 1000,
    SETTLE_TIMEOUT_MS = 10000,
    -- Consumer fill units topped up by refill="1" (gsVehicleFuelSet pattern).
    FUEL_TYPES = { "DIESEL", "DEF", "ELECTRICCHARGE", "METHANE" },
}
local C = FMCampaign

FarmMonitor.campaign = { ops = {}, watches = {} }
local camp = FarmMonitor.campaign

function C.reset()
    camp.ops, camp.watches = {}, {}
end

-- The pending watches, for tests and the per-frame tick.
function C.watchList()
    local list = {}
    for _, w in pairs(camp.watches) do list[#list + 1] = w end
    return list
end

local function now() return getDate("%Y-%m-%dT%H:%M:%S") end

local function round(v, p)
    if type(v) ~= "number" then return nil end
    return MathUtil.round(v, p)
end

-- ── ops.json ───────────────────────────────────────────────────────────

local function vehicleJson(d)
    return FarmMonitor.obj("id", d.id, "netId", d.netId, "name", d.name, "isRoot", d.isRoot)
end

local function opJson(o)
    local list = FarmMonitor.arr()
    for i, d in ipairs(o.vehicles or {}) do list[i] = vehicleJson(d) end
    local pose
    if o.pose ~= nil then
        local impl = FarmMonitor.arr()
        for i, e in ipairs(o.pose.implYawErrDeg) do impl[i] = round(e, 2) end
        pose = FarmMonitor.obj(
            "x", round(o.pose.x, 2), "z", round(o.pose.z, 2), "headingDeg", round(o.pose.headingDeg, 2),
            "errM", round(o.pose.errM, 3), "yawErrDeg", round(o.pose.yawErrDeg, 2), "implYawErrDeg", impl)
    end
    local target
    if o.target ~= nil then
        target = FarmMonitor.obj("x", o.target.x, "z", o.target.z, "headingDeg", o.target.headingDeg)
    end
    return FarmMonitor.obj(
        "id", o.id, "cmd", o.cmd, "state", o.state, "error", o.error,
        "at", o.at, "updatedAt", o.updatedAt,
        "root", o.root ~= nil and vehicleJson(o.root) or nil,
        "vehicles", list, "target", target, "pose", pose,
        "settleMs", o.settleMs, "refilled", o.refilled)
end

function C.writeOps()
    local dir = FarmMonitor.paths.campaignDir
    if dir == nil then return end
    local list = FarmMonitor.arr()
    for i, o in ipairs(camp.ops) do list[i] = opJson(o) end
    FarmMonitor:writeJSON(dir .. "ops.json", FarmMonitor.obj("at", now(), "ops", list))
end

-- A new entry, last in the list; a re-sent command id replaces its entry.
local function newOp(cmd)
    for i = #camp.ops, 1, -1 do
        if camp.ops[i].id == cmd.id then table.remove(camp.ops, i) end
    end
    local o = { id = cmd.id, cmd = cmd.cmd, state = "received", at = now() }
    camp.ops[#camp.ops + 1] = o
    while #camp.ops > C.MAX_OPS do table.remove(camp.ops, 1) end
    return o
end

local function setState(o, state, err)
    o.state, o.updatedAt = state, now()
    if err ~= nil then o.error = err end
    C.writeOps()
end

local function refuse(o, msg)
    setState(o, "error", msg)
    error(o.cmd .. ": " .. msg, 0)
end

-- ── Vehicle helpers ────────────────────────────────────────────────────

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

-- Root first, then every attached implement, recursively.
local function chainOf(root)
    local list, seen = {}, {}
    local function add(v)
        if v == nil or seen[v] then return end
        seen[v] = true
        list[#list + 1] = v
        if type(v.getAttachedImplements) == "function" then
            local ok, impls = pcall(v.getAttachedImplements, v)
            if ok and type(impls) == "table" then
                for _, impl in pairs(impls) do add(impl.object) end
            end
        end
    end
    add(root)
    return list
end

local function describe(v, isRoot)
    local ok, name = pcall(v.getName, v)
    return { id = tostring(v.rootNode), netId = FarmMonitor:getNetworkId(v),
        name = ok and name or nil, isRoot = isRoot }
end

local function adActive(v)
    local sm = type(v.ad) == "table" and v.ad.stateModule or nil
    if type(sm) ~= "table" or type(sm.isActive) ~= "function" then return false end
    local ok, active = pcall(sm.isActive, sm)
    return ok and active == true
end

local function aiActive(v)
    if type(v.getIsAIActive) ~= "function" then return false end
    local ok, active = pcall(v.getIsAIActive, v)
    return ok and active == true
end

local function playerInside(chain)
    if g_localPlayer == nil or type(g_localPlayer.getCurrentVehicle) ~= "function" then return false end
    local ok, cur = pcall(g_localPlayer.getCurrentVehicle, g_localPlayer)
    if not ok or cur == nil then return false end
    for _, v in ipairs(chain) do if v == cur then return true end end
    return false
end

local function gone(v)
    if v.isDeleted == true then return true end
    if entityExists ~= nil and v.rootNode ~= nil then
        local ok, exists = pcall(entityExists, v.rootNode)
        if ok and exists == false then return true end
    end
    return false
end

local function yawOf(v)
    local dx, _, dz = localDirectionToWorld(v.rootNode, 0, 0, 1)
    return math.atan2(dx, dz)
end

-- Smallest absolute angle between two yaws, in degrees.
local function yawDiffDeg(a, b)
    local d = (a - b) % (2 * math.pi)
    if d > math.pi then d = 2 * math.pi - d end
    return math.deg(d)
end

-- Tops up every consumer fill unit (fuel, DEF, electric, methane) of v.
-- Returns the number of units filled.
local function refill(v)
    if FillType == nil or type(v.getConsumerFillUnitIndex) ~= "function" then return 0 end
    local farmId = g_currentMission:getFarmId()
    local filled = 0
    for _, name in ipairs(C.FUEL_TYPES) do
        local ft = FillType[name]
        if ft ~= nil then
            local ok, err = pcall(function()
                local idx = v:getConsumerFillUnitIndex(ft)
                if idx == nil then return end
                local delta = v:getFillUnitCapacity(idx) - v:getFillUnitFillLevel(idx)
                if delta <= 0 then return end
                v:addFillUnitFillLevel(farmId, idx, delta, v:getFillUnitFirstSupportedFillType(idx),
                    ToolType ~= nil and ToolType.UNDEFINED or nil, nil)
                filled = filled + 1
            end)
            if not ok then print("[FarmMonitor] vehicle.place refill " .. name .. ": " .. tostring(err)) end
        end
    end
    return filled
end

-- ── Teleport and settle watch ──────────────────────────────────────────

-- The implements to straighten, parents first: {parent, object,
-- jointDescIndex, inputIndex, moveDown}. Additional attachments (weights,
-- twin wheels) are left to the engine, as FS22's teleportVehicle does.
local function hitches(root)
    local list = {}
    local function walk(v)
        if type(v.getAttachedImplements) ~= "function" then return end
        for _, impl in ipairs(v:getAttachedImplements()) do
            local obj = impl.object
            local additional = obj ~= nil and type(obj.getIsAdditionalAttachment) == "function"
                and obj:getIsAdditionalAttachment()
            if obj ~= nil and not additional then
                local jd = v:getAttacherJoints()[impl.jointDescIndex]
                list[#list + 1] = { parent = v, object = obj, jointDescIndex = impl.jointDescIndex,
                    inputIndex = obj:getActiveInputAttacherJointDescIndex(),
                    moveDown = jd ~= nil and jd.moveDown == true }
                walk(obj)
            end
        end
    end
    walk(root)
    return list
end

-- Puts h.object on heading yaw with its input attacher joint on the parent's
-- attacher joint: first at the joint, then shifted by what is left between
-- the two joint nodes (setAbsolutePosition also lays its components out
-- straight, Vehicle.lua:2184-2201 in FS25).
local function placeBehind(h, yaw)
    local jx, jy, jz = getWorldTranslation(h.parent:getAttacherJoints()[h.jointDescIndex].jointTransform)
    local input = h.object:getInputAttacherJoints()[h.inputIndex].node
    h.object:setAbsolutePosition(jx, jy, jz, 0, yaw, 0)
    local ix, iy, iz = getWorldTranslation(input)
    h.object:setAbsolutePosition(2 * jx - ix, 2 * jy - iy, 2 * jz - iz, 0, yaw, 0)
end

-- FS22's FSBaseMission:teleportVehicle order (detach, remove from physics,
-- place, add to physics, re-attach), with every implement placed straight
-- behind its parent instead of at its old angle. Re-attach as a savegame
-- load does (AttacherJoints.lua:667 in FS25): no event, no smooth attach.
-- Whatever fails, the chain goes back into physics and is re-attached.
local function straightTeleport(root, list, x, z, yaw)
    local all = { root }
    for _, h in ipairs(list) do all[#all + 1] = h.object end
    local detached, removed = {}, {}
    local ok, err = pcall(function()
        for i = #list, 1, -1 do
            list[i].parent:detachImplementByObject(list[i].object, true)
            detached[list[i]] = true
        end
        for _, v in ipairs(all) do
            v:removeFromPhysics()
            removed[#removed + 1] = v
        end
        local terrain = g_terrainNode or g_currentMission.terrainRootNode
        root:setAbsolutePosition(x, getTerrainHeightAtWorldPos(terrain, x, 300, z) + 0.5, z, 0, yaw, 0)
        for _, h in ipairs(list) do placeBehind(h, yaw) end
    end)
    for _, v in ipairs(removed) do pcall(v.addToPhysics, v) end
    for _, h in ipairs(list) do
        if detached[h] then
            local okA, errA = pcall(h.parent.attachImplement, h.parent, h.object, h.inputIndex, h.jointDescIndex,
                true, nil, h.moveDown, true, true)
            if not okA and ok then ok, err = false, "re-attach: " .. tostring(errA) end
        end
    end
    if not ok then error(err, 0) end
end

local function teleport(w)
    local o, t = w.op, w.op.target
    local yaw = math.rad(t.headingDeg)
    local ok, err
    if #w.hitches > 0 then
        ok, err = pcall(straightTeleport, w.root, w.hitches, t.x, t.z, yaw)
    else
        ok, err = pcall(g_currentMission.teleportVehicle, g_currentMission, w.root, t.x, t.z, yaw)
    end
    if not ok then
        camp.watches[w.root] = nil
        setState(o, "error", "teleport failed: " .. tostring(err))
        return
    end
    if w.refill then o.refilled = refill(w.root) end
    w.phase, w.elapsed, w.still = "settle", 0, 0
    setState(o, "placed")
    print(string.format("[FarmMonitor] vehicle.place %s: %s to %.1f, %.1f heading %.1f (%d implements straightened)",
        o.id, tostring(o.root.name), t.x, t.z, t.headingDeg, #w.hitches))
end

local function settle(w)
    local o, root, t = w.op, w.root, w.op.target
    local x, _, z = getWorldTranslation(root.rootNode)
    local yaw = yawOf(root)
    local impl = {}
    for i, h in ipairs(w.hitches) do impl[i] = yawDiffDeg(yawOf(h.object), yaw) end
    o.pose = {
        x = x, z = z, headingDeg = math.deg(yaw) % 360,
        errM = math.sqrt((x - t.x) ^ 2 + (z - t.z) ^ 2),
        yawErrDeg = yawDiffDeg(yaw, math.rad(t.headingDeg)),
        implYawErrDeg = impl,
    }
    o.settleMs = round(w.elapsed)
    camp.watches[root] = nil
    setState(o, "settled")
end

-- Called once per FarmMonitor:update(dt): one table check when idle.
function FarmMonitor:campaignTick(dt)
    if next(camp.watches) == nil then return end
    for root, w in pairs(camp.watches) do
        if gone(root) then
            camp.watches[root] = nil
            setState(w.op, "error", "vehicle deleted")
        elseif w.phase == "teleport" then
            teleport(w)
        else
            w.elapsed = w.elapsed + dt
            local ok, speed = pcall(root.getLastSpeed, root)
            if ok and type(speed) == "number" and speed < C.SETTLE_KMH then
                w.still = w.still + dt
            else
                w.still = 0
            end
            if w.still >= C.SETTLE_MS then
                settle(w)
            elseif w.elapsed >= C.SETTLE_TIMEOUT_MS then
                camp.watches[root] = nil
                setState(w.op, "error", "not settled after " .. C.SETTLE_TIMEOUT_MS / 1000 .. " s")
            end
        end
    end
end

-- Stops every watch (map unload, savegame change).
function FarmMonitor:campaignAbort(reason)
    for root, w in pairs(camp.watches) do
        camp.watches[root] = nil
        w.op.state, w.op.error = "error", "aborted: " .. tostring(reason)
    end
end

-- ── IPC commands ───────────────────────────────────────────────────────

local function number(o, cmd, key)
    local v = tonumber(cmd[key])
    if v == nil or v ~= v or v == math.huge or v == -math.huge then
        refuse(o, key .. " must be a number (got '" .. tostring(cmd[key]) .. "')")
    end
    return v
end

-- vehicle.place: uniqueId, netId, x, z, heading (degrees, 0 = +Z), refill = "1".
function FarmMonitor:cmdVehiclePlace(cmd)
    local o = newOp(cmd)
    if g_server == nil or g_client == nil then refuse(o, "needs singleplayer or the MP host") end
    local x, z, heading = number(o, cmd, "x"), number(o, cmd, "z"), number(o, cmd, "heading")
    o.target = { x = x, z = z, headingDeg = heading }
    local v = FarmMonitor:resolveVehicle(cmd)
    if v == nil then refuse(o, "vehicle not found") end
    local root = v.rootVehicle or v
    if not ownFarm(root) then refuse(o, "vehicle does not belong to your farm") end
    local chain = chainOf(root)
    o.root = describe(root, true)
    o.vehicles = {}
    for i, c in ipairs(chain) do o.vehicles[i] = i == 1 and o.root or describe(c, false) end
    if playerInside(chain) then refuse(o, "the player is inside the vehicle") end
    local ad = adActive(root)
    if aiActive(root) and not ad then refuse(o, "another AI job is active") end
    local list = hitches(root)
    if #list == 0 and type(g_currentMission.teleportVehicle) ~= "function" then refuse(o, "teleportVehicle missing") end

    local old = camp.watches[root]
    if old ~= nil then setState(old.op, "error", "superseded by " .. tostring(cmd.id)) end
    local w = { op = o, root = root, chain = chain, hitches = list, refill = cmd.refill == "1" }
    camp.watches[root] = w
    if ad then
        root:stopAutoDrive()
        w.phase = "teleport"
        setState(o, "stopping")
    else
        teleport(w)
    end
end
