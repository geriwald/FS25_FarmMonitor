-- Run from the repository root: lua5.1 tests/lua/test_campaign_commands.lua
-- AD test campaign commands, lot 1 (spec: docs/specs/2026-12-02-ad-test-campaign-design.md,
-- acceptance criteria 9.1 items 1 to 4 and 8, plus the refill of 4.1 step 6),
-- with stubbed mission, vehicles and AutoDrive.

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
dofile("FS25_FarmMonitor/CampaignOps.lua")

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
local function near(a, b, tol) return type(a) == "number" and math.abs(a - b) < (tol or 1e-6) end

-- ── In-memory files ────────────────────────────────────────────────────
local fs = {}
io.open = function(path, mode)
    if mode == "r" then return nil, "not found" end
    fs[path] = ""
    return { write = function(_, s) fs[path] = fs[path] .. s end, close = function() end }
end
getDate = function() return "2026-12-02T18:00:00" end
local realPrint = print
print = function() end

FarmMonitor.paths.outputDir = "MEM/"
FarmMonitor.paths.campaignDir = "MEM/campaign/"
local OPS = "MEM/campaign/ops.json"

-- ── Engine stubs: a node is {x, z, yaw}; yaw = atan2(dx, dz) ──────────
getWorldTranslation = function(n) return n.x, 0, n.z end
localDirectionToWorld = function(n, _, _, _) return math.sin(n.yaw), 0, math.cos(n.yaw) end

local farmId = 1
local vehicles = {}
local nextNode = 1000
local function vehicle(name, opts)
    opts = opts or {}
    nextNode = nextNode + 1
    local v = {
        rootNode = { id = nextNode, x = opts.x or 0, z = opts.z or 0, yaw = opts.yaw or 0 },
        ownerFarmId = opts.farm or farmId, name = name, speed = opts.speed or 0,
        implements = {}, aiActive = false, fills = {},
    }
    v.rootVehicle = v
    function v:getName() return self.name end
    function v:getLastSpeed() return self.speed end
    function v:getAttachedImplements() return self.implements end
    function v:getIsAIActive() return self.aiActive end
    vehicles[#vehicles + 1] = v
    return v
end
local function attach(root, impl)
    root.implements[#root.implements + 1] = { object = impl }
    impl.rootVehicle = root
end
-- findVehicleByNodeId compares tostring(rootNode) with uniqueId.
local function idOf(v) return tostring(v.rootNode) end

local teleports = {}
local function mission()
    return {
        vehicleSystem = { vehicles = vehicles },
        getFarmId = function() return farmId end,
        teleportVehicle = function(_, v, x, z, rotY)
            teleports[#teleports + 1] = { v = v, x = x, z = z, rotY = rotY }
            -- The engine moves the whole chain; implements keep their offset.
            v.rootNode.x, v.rootNode.z, v.rootNode.yaw = x, z, rotY
            for _, impl in ipairs(v.implements) do impl.object.rootNode.yaw = rotY end
        end,
    }
end

local function withAD(v, active)
    local sm = { active = active }
    function sm:isActive() return self.active end
    v.ad = { stateModule = sm }
    v.stops = 0
    function v:stopAutoDrive() self.stops = self.stops + 1; self.ad.stateModule.active = false end
    return v
end

local function reset()
    fs, teleports, vehicles = {}, {}, {}
    g_currentMission = mission()
    g_server, g_client = {}, {}
    g_localPlayer = { getCurrentVehicle = function() return nil end }
    FMCampaign.reset()
end

local function cmd(t)
    t.cmd = t.cmd or "vehicle.place"
    t.id = t.id or "op1"
    for _, k in ipairs({ "uniqueId", "netId", "x", "z", "heading", "refill" }) do t[k] = t[k] or "" end
    return pcall(FarmMonitor.dispatchCommand, FarmMonitor, t)
end
local function op(id)
    for _, o in ipairs(FarmMonitor.campaign.ops) do if o.id == id then return o end end
end
local function tick(ms, n) for _ = 1, n or 1 do FarmMonitor:campaignTick(ms) end end

-- 1. Place given an implement's id teleports the root with heading in radians.
do
    reset()
    local tractor = vehicle("Tractor", { x = 10, z = 20 })
    local trailer = vehicle("Trailer", { x = 10, z = 12 })
    attach(tractor, trailer)
    local good = cmd({ uniqueId = idOf(trailer), x = "1548.5", z = "-1179", heading = "90" })
    ok(good, "1: place accepted")
    eq(#teleports, 1, "1: one teleport")
    ok(teleports[1] and teleports[1].v == tractor, "1: the root vehicle is teleported")
    ok(teleports[1] and near(teleports[1].x, 1548.5) and near(teleports[1].z, -1179), "1: target x, z")
    ok(teleports[1] and near(teleports[1].rotY, math.pi / 2), "1: heading 90 deg = pi/2")
    eq(op("op1").state, "placed", "1: state placed")
    eq(op("op1").root.name, "Tractor", "1: root described")
    eq(#op("op1").vehicles, 2, "1: whole chain listed")
    ok(fs[OPS] and fs[OPS]:find('"state": *"placed"'), "1: ops.json written")
end

-- 2. Refusals write an error entry.
do
    local function refused(setup, label, want)
        reset()
        local v = vehicle("Tractor")
        local args = setup(v) or {}
        args.uniqueId = args.uniqueId or idOf(v)
        args.x, args.z, args.heading = args.x or "1", args.z or "2", args.heading or "0"
        local good = cmd(args)
        ok(not good, "2: " .. label .. " refused")
        eq(#teleports, 0, "2: " .. label .. " no teleport")
        local o = op("op1")
        eq(o and o.state, "error", "2: " .. label .. " state error")
        ok(o and o.error and o.error:find(want, 1, true), "2: " .. label .. " error text (" .. tostring(o and o.error) .. ")")
        ok(fs[OPS] and fs[OPS]:find('"error"', 1, true), "2: " .. label .. " ops.json written")
    end
    refused(function() g_server = nil end, "pure client", "singleplayer")
    refused(function(v) g_localPlayer = { getCurrentVehicle = function() return v end } end, "player inside", "inside")
    refused(function(v)
        local t = vehicle("Trailer"); attach(v, t)
        g_localPlayer = { getCurrentVehicle = function() return t end }
    end, "player inside an implement", "inside")
    refused(function(v) v.aiActive = true end, "other AI job", "AI job")
    refused(function() g_currentMission.teleportVehicle = nil end, "teleportVehicle missing", "teleportVehicle missing")
    refused(function(v) v.ownerFarmId = 2 end, "other farm", "farm")
    refused(function() return { uniqueId = "nope" } end, "unknown vehicle", "not found")
    refused(function() return { x = "abc" } end, "bad x", "x")
    refused(function() return { heading = "" } end, "missing heading", "heading")
end

-- 3. AD active: stop now, teleport on the next frame.
do
    reset()
    local v = withAD(vehicle("Tractor"), true)
    v.aiActive = true -- AD counts as an AI job; it is not "another" one.
    ok(cmd({ uniqueId = idOf(v), x = "5", z = "6", heading = "0" }), "3: accepted with AD active")
    eq(v.stops, 1, "3: stopAutoDrive called")
    eq(#teleports, 0, "3: no teleport in the same frame")
    eq(op("op1").state, "stopping", "3: state stopping")
    v.aiActive = false
    tick(16)
    eq(#teleports, 1, "3: teleport on the next frame")
    eq(op("op1").state, "placed", "3: then placed")
end

-- 4. Settle watch.
do
    reset()
    local v = vehicle("Tractor")
    local trailer = vehicle("Trailer"); attach(v, trailer)
    ok(cmd({ uniqueId = idOf(v), x = "100", z = "200", heading = "0" }), "4: accepted")
    v.speed = 0.2
    tick(100, 9)
    eq(op("op1").state, "placed", "4: still placed after 0.9 s below threshold")
    v.speed = 3 -- a bump resets the still time
    tick(100)
    v.speed = 0.1
    tick(100, 9)
    eq(op("op1").state, "placed", "4: the still time restarts after a bump")
    tick(100, 1)
    eq(op("op1").state, "settled", "4: settled after 1.0 s below 0.5 km/h")
    local o = op("op1")
    ok(near(o.settleMs, 2000), "4: settleMs counts from the teleport (" .. tostring(o.settleMs) .. ")")
    ok(o.pose and near(o.pose.errM, 0, 1e-3), "4: position error 0")
    ok(o.pose and near(o.pose.yawErrDeg, 0, 1e-3), "4: yaw error 0")
    ok(o.pose and o.pose.implYawErrDeg and near(o.pose.implYawErrDeg[1], 0, 1e-3), "4: implement yaw error listed")
    ok(fs[OPS]:find('"settled"', 1, true), "4: ops.json says settled")
    tick(100, 5)
    eq(#FMCampaign.watchList(), 0, "4: no watch left after settling")

    -- Off by 1 m and 3 degrees, trailer at 10 degrees from the root.
    reset()
    v = vehicle("Tractor")
    trailer = vehicle("Trailer"); attach(v, trailer)
    g_currentMission.teleportVehicle = function(_, veh, x, z, rotY)
        teleports[#teleports + 1] = { v = veh }
        veh.rootNode.x, veh.rootNode.z, veh.rootNode.yaw = x + 1, z, rotY + math.rad(3)
        trailer.rootNode.yaw = rotY + math.rad(13)
    end
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "0" }), "4b: accepted")
    tick(100, 11)
    o = op("op1")
    eq(o.state, "settled", "4b: settled")
    ok(near(o.pose.errM, 1, 1e-3), "4b: errM 1 m")
    ok(near(o.pose.yawErrDeg, 3, 1e-3), "4b: yawErrDeg 3")
    ok(near(o.pose.implYawErrDeg[1], 10, 1e-3), "4b: implement yaw error against the root heading")

    -- Yaw error wraps around +-180 degrees.
    reset()
    v = vehicle("Tractor")
    g_currentMission.teleportVehicle = function(_, veh, x, z, rotY)
        veh.rootNode.x, veh.rootNode.z, veh.rootNode.yaw = x, z, rotY - math.rad(358)
    end
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "179" }), "4c: accepted")
    tick(100, 11)
    ok(near(op("op1").pose.yawErrDeg, 2, 1e-3), "4c: 358 deg off reads as 2 deg")

    -- Never still: error after 10 s.
    reset()
    v = vehicle("Tractor")
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "0" }), "4d: accepted")
    v.speed = 2
    tick(100, 99)
    eq(op("op1").state, "placed", "4d: placed before 10 s")
    tick(100, 1)
    eq(op("op1").state, "error", "4d: error after 10 s above the threshold")
    ok(op("op1").error and op("op1").error:find("not settled", 1, true), "4d: error says not settled")

    -- Vehicle gone while settling.
    reset()
    v = vehicle("Tractor")
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "0" }), "4e: accepted")
    v.isDeleted = true
    tick(100)
    eq(op("op1").state, "error", "4e: deleted vehicle ends the watch with an error")

    -- A new placement of the same vehicle supersedes the pending one.
    reset()
    v = vehicle("Tractor")
    ok(cmd({ id = "a", uniqueId = idOf(v), x = "0", z = "0", heading = "0" }), "4f: first accepted")
    ok(cmd({ id = "b", uniqueId = idOf(v), x = "9", z = "9", heading = "0" }), "4f: second accepted")
    eq(op("a").state, "error", "4f: first superseded")
    eq(#FMCampaign.watchList(), 1, "4f: one watch per vehicle")
end

-- 6 (lot 1 part of 4.1 step 6). refill="1" tops up the consumer fill units.
do
    reset()
    FillType = { DIESEL = 1, DEF = 2, ELECTRICCHARGE = 3, METHANE = 4 }
    ToolType = { UNDEFINED = 0 }
    local v = vehicle("Tractor")
    local units = { [1] = { cap = 500, lvl = 120 }, [2] = { cap = 50, lvl = 50 } }
    local adds = {}
    function v:getConsumerFillUnitIndex(ft) if ft == 1 then return 1 elseif ft == 2 then return 2 end end
    function v:getFillUnitCapacity(i) return units[i].cap end
    function v:getFillUnitFillLevel(i) return units[i].lvl end
    function v:getFillUnitFirstSupportedFillType(i) return i == 1 and 1 or 2 end
    function v:addFillUnitFillLevel(farm, i, delta, ft, tool)
        adds[#adds + 1] = { farm = farm, i = i, delta = delta, ft = ft, tool = tool }
        units[i].lvl = units[i].lvl + delta
    end
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "0", refill = "1" }), "6: accepted")
    eq(#adds, 1, "6: one fill unit needed fuel")
    ok(adds[1] and adds[1].i == 1 and near(adds[1].delta, 380) and adds[1].farm == farmId and adds[1].ft == 1
        and adds[1].tool == 0, "6: diesel topped up by 380 l")
    eq(units[1].lvl, 500, "6: tank full")
    eq(op("op1").refilled, 1, "6: ops entry counts the refilled units")

    reset()
    v = vehicle("Tractor")
    adds = {}
    function v:getConsumerFillUnitIndex() return 1 end
    function v:getFillUnitCapacity() return 100 end
    function v:getFillUnitFillLevel() return 0 end
    function v:getFillUnitFirstSupportedFillType() return 1 end
    function v:addFillUnitFillLevel() adds[#adds + 1] = true end
    ok(cmd({ uniqueId = idOf(v), x = "0", z = "0", heading = "0" }), "6b: accepted without refill")
    eq(#adds, 0, "6b: no refill unless asked")
end

-- 8. ops.json keeps the last 50 entries.
do
    reset()
    local v = vehicle("Tractor")
    for i = 1, 60 do cmd({ id = "o" .. i, uniqueId = idOf(v), x = "0", z = "0", heading = "0" }) end
    eq(#FarmMonitor.campaign.ops, 50, "8: 50 entries kept")
    eq(FarmMonitor.campaign.ops[1].id, "o11", "8: the oldest are dropped")
    eq(FarmMonitor.campaign.ops[50].id, "o60", "8: the newest is last")

    -- A re-sent command id replaces its entry instead of adding one.
    reset()
    v = vehicle("Tractor")
    cmd({ id = "same", uniqueId = idOf(v), x = "0", z = "0", heading = "0" })
    cmd({ id = "same", uniqueId = idOf(v), x = "0", z = "0", heading = "0" })
    eq(#FarmMonitor.campaign.ops, 1, "8: a re-sent id keeps one entry")
end

-- Parser: heading and refill reach the command table.
do
    local got
    local saved = FarmMonitor.cmdVehiclePlace
    FarmMonitor.cmdVehiclePlace = function(_, c) got = c end
    local attrs = { ["#id"] = "p", ["#cmd"] = "vehicle.place", ["#heading"] = "90", ["#refill"] = "1" }
    fileExists = function() return true end
    loadXMLFile = function() return 1 end
    deleteFile = function() end
    getXMLInt = function() return 1 end
    getXMLString = function(_, key) return attrs[key:match("(#.*)$")] end
    FarmMonitor.paths.commandsXml = "MEM/commands.xml"
    FarmMonitor.paths.commandsAck = "MEM/commands.ack"
    FarmMonitor:processCommands()
    FarmMonitor.cmdVehiclePlace = saved
    eq(got and got.heading, "90", "parser: heading")
    eq(got and got.refill, "1", "parser: refill")
end

print = realPrint
print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
