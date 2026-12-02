-- Run from the repository root: lua5.1 tests/lua/test_ad_recorder.lua
-- AutoDrive trajectory recorder (spec: docs/specs/2026-12-02-ad-trajectory-recorder-design.md,
-- acceptance criteria 9.1, items 1 to 11), with stubbed engine and AD objects.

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
dofile("FS25_FarmMonitor/ADRecorder.lua")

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

-- ── In-memory file system ──────────────────────────────────────────────
local fs, log = {}, {}
local function reset_fs() fs, log = {}, {} end
io.open = function(path, mode)
    if mode == "r" then
        if fs[path] == nil then return nil, "not found" end
        local content = fs[path]
        return { read = function() return content end, close = function() end }
    end
    if path:find("FAILDIR", 1, true) then return nil, "Permission denied" end
    fs[path] = ""
    log[#log + 1] = "open " .. path
    -- FS25's file API returns nothing from write() and close().
    return {
        write = function(_, s) fs[path] = fs[path] .. s end,
        close = function() log[#log + 1] = "close " .. path end,
    }
end
fileExists = function(path) return fs[path] ~= nil end
deleteFile = function(path) fs[path] = nil; log[#log + 1] = "delete " .. path end
createFolder = function() end
local clockSec = 0
getDate = function(f)
    local s = 12 + math.floor(clockSec)
    if f == "%Y-%m-%d_%H%M%S" then return string.format("2026-12-02_1530%02d", s % 60) end
    return string.format("2026-12-02T15:30:%02d", s % 60)
end
getTime = function() return 0 end

-- ── Engine stubs: a node is a table {x, y, z, dx, dz} ──────────────────
local nodes = {}
local function node(x, y, z, dx, dz)
    local id = #nodes + 1
    nodes[id] = { x = x, y = y, z = z, dx = dx or 0, dz = dz or 1 }
    return id
end
getWorldTranslation = function(n) local p = nodes[n]; return p.x, p.y, p.z end
localDirectionToWorld = function(n) local p = nodes[n]; return p.dx, 0, p.dz end
worldToLocal = function(n, x, y, z) local p = nodes[n]; return x - p.x, y - p.y, z - p.z end
entityExists = function(n) return nodes[n] ~= nil end
g_updateLoopIndex = 100

local DIR = "MEM/recordings/"
FarmMonitor.paths.recordingsDir = DIR
FarmMonitor.savegameId = "sg1"
g_server, g_client = {}, {}
g_modIsLoaded = { FS25_AutoDrive = true }
g_modManager = { getModByName = function(_, name)
    if name == "FS25_AutoDrive" then return { version = "3.0.1.4" } end
    return { version = "0.4.16.43" }
end }
local vehicles = {}
g_currentMission = {
    isMissionStarted = true,
    getFarmId = function() return 1 end,
    missionInfo = { mapTitle = "Test map", timeScale = 1 },
    vehicleSystem = { vehicles = vehicles },
}
-- AutoDrive's checkIsOnField reads this call; the stub says "field" west of x = 50.
local fieldProbe = function(x) return x < 50, 7, 2 end
FSDensityMapUtil = { getFieldDataAtWorldPosition = function(x, y, z) return fieldProbe(x, y, z) end }
NetworkUtil = { getObjectId = function(v) return v.netIdStub end, getObject = function() return nil end }

local function makeVehicle(opts)
    opts = opts or {}
    local root = node(10, 100, 20, 0, 1)
    local steer = node(10, 100, 21.5, 0, 1)
    local v = {
        rootNode = root, id = opts.id or 17, netIdStub = opts.netId or 501,
        ownerFarmId = opts.farm or 1, typeName = "tractor", configFileName = "data/t.xml",
        movingDirection = 1, rotatedTime = 0.25,
        size = { length = 5.2, width = 2.6 },
        maxRotation = 0.698, maxRotTime = 1.1, minRotTime = -1.1, maxTurningRadius = 6.5,
        speed = 36,
    }
    v.getName = function() return opts.name or "Fendt 942" end
    v.getAISteeringNode = function() return steer end
    v.getLastSpeed = function(self) return self.speed end
    v.getAttachedImplements = function() return {} end
    if opts.ad ~= false then
        local active = opts.active == true
        v.ad = {
            stateModule = {
                isActive = function() return active end,
                getMode = function() return 1 end,
                getSpeedLimit = function() return 50 end,
                getFieldSpeedLimit = function() return 20 end,
                firstMarker = { markerIndex = 22, name = "Garage 1" },
            },
            specialDrivingModule = { isBlocked = false },
            settings = { cornerSpeed = { current = 4, values = { 0.5, 0.75, 0.9, 1.0 } } },
        }
        if opts.dpm ~= false then
            v.ad.drivePathModule = {
                wayPoints = { { id = 1, x = 0, y = 0, z = 0 }, { id = 2, x = 0, y = 0, z = 10, incoming = { 1 } } },
                currentWayPoint = 2, targetX = 0, targetZ = 10, speedLimit = 50, acceleration = 1,
                maxAngle = 12, maxAngleSpeed = 40, distanceToLookAhead = 6, isReversing = false,
                min_lookAhead = 5.6, min_distance = 1.9,
            }
        end
        v.setActive = function(a) active = a end
    end
    vehicles[#vehicles + 1] = v
    return v
end

local R = FMRecorder
local rec = FarmMonitor.recorder
local function tick(n, dt) for _ = 1, n or 1 do FarmMonitor:recorderTick(dt or 16) ; g_updateLoopIndex = g_updateLoopIndex + 1 end end
local function cmd(t) return pcall(FarmMonitor.dispatchCommand, FarmMonitor, t) end
local function start(v, mode, label)
    return cmd({ cmd = "recorder.start", uniqueId = tostring(v.rootNode), netId = "", mode = mode, value = label or "" })
end
local function stop(v)
    return cmd({ cmd = "recorder.stop", uniqueId = v and tostring(v.rootNode) or "", netId = "" })
end
local function drain() for _ = 1, 50 do tick(1) end end
local function csvFiles()
    local list = {}
    for p in pairs(fs) do if p:match("%.csv$") and p:find(DIR, 1, true) == 1 then list[#list + 1] = p end end
    table.sort(list)
    return list
end
local function lines(s)
    local t = {}
    for l in s:gmatch("([^\n]*)\n") do t[#t + 1] = l end
    return t
end
local function split(l)
    local t = {}
    for c in (l .. ","):gmatch("([^,]*),") do t[#t + 1] = c end
    return t
end
local function resetAll()
    reset_fs()
    for k in pairs(vehicles) do vehicles[k] = nil end
    R.reset()
end
local function lookup(id)
    for _, v in ipairs(vehicles) do if tostring(v.rootNode) == id then return v end end
end
FarmMonitor.findVehicleByNodeId = function(_, id) return lookup(id) end

-- 1. Nothing armed: the tick touches no vehicle.
resetAll()
local trap = setmetatable({}, { __index = function() error("vehicle touched") end })
vehicles[1] = trap
local okTick, errTick = pcall(FarmMonitor.recorderTick, FarmMonitor, 16)
eq(okTick, true, "1: idle tick does not touch any vehicle (" .. tostring(errTick) .. ")")
eq(next(rec.vehicles), nil, "1: nothing armed")

-- 2. Manual recording of N frames: N rows, the frozen header, samples = N.
resetAll()
local v = makeVehicle({ name = "Fendt 942" })
eq((start(v, "manual", "curve-R10")), true, "2: start accepted")
local N = 37
tick(N)
eq((stop(v)), true, "2: stop accepted")
drain()
local files = csvFiles()
eq(#files, 1, "2: one CSV")
local csvPath = files[1] or ""
eq(csvPath, DIR .. "2026-12-02_153012_curve-R10.csv", "2: file name from date and label")
local rows = lines(fs[csvPath] or "")
eq(#rows, N + 1, "2: header line plus N rows")
eq(rows[1], table.concat({ "t_ms", "dt_ms", "frame", "x", "y", "z", "heading", "speed_kmh", "moving_dir",
    "rot_time", "steer_rad", "i1_x", "i1_z", "i1_heading", "i2_x", "i2_z", "i2_heading", "i3_x", "i3_z",
    "i3_heading", "ad_active", "ad_route", "ad_wp", "ad_target_x", "ad_target_z", "ad_speed_limit",
    "ad_accel", "ad_max_angle", "ad_max_angle_speed", "ad_lookahead_dist", "ad_reversing", "rev_target_x",
    "rev_target_z", "rev_angle_to_trailer", "rev_angle_to_point", "ad_blocked", "on_field" }, ","), "2: frozen column header")
eq(#split(rows[2] or ""), 37, "2: 37 cells per row")
local r2 = split(rows[2] or "")
eq(r2[1], "0.00", "2: t_ms starts at 0")
eq(r2[2], "16.00", "2: dt_ms")
eq(r2[3], "100", "2: frame from g_updateLoopIndex")
eq(r2[4], "10.000", "2: x of the pose node")
eq(r2[6], "21.500", "2: z of the pose node (AI steering node)")
eq(r2[7], "0.0000", "2: heading atan2(dx, dz) facing +z")
eq(r2[8], "36.00", "2: signed speed")
eq(r2[21], "0", "2: AD columns are read in manual mode too (ad_active, AD off)")
eq(split(rows[3] or "")[1], "16.00", "2: t_ms sums dt")
local header = fs[DIR .. "2026-12-02_153012_curve-R10.json"] or ""
ok(header:find('"samples":' .. N, 1, true), "2: header samples = N")
ok(header:find('"schema":"fm-ad-recording/2"', 1, true), "2: header schema")
ok(header:find('"mode":"manual"', 1, true), "2: header mode")
ok(header:find('"endReason":"stop"', 1, true), "2: header end reason")
ok(header:find('"framesSource":"g_updateLoopIndex"', 1, true), "2: frames source")
ok(header:find('"poseNode":"aiSteeringNode"', 1, true), "2: pose node")
ok(header:find('"autoDriveVersion":"3.0.1.4"', 1, true), "2: AD version")
ok(header:find('"cornerSpeed":{"index":4,"value":1}', 1, true), "2: corner speed index and factor")
ok(header:find('"name":"ad_speed_limit","unit":"km/h","available":1', 1, true), "2: column availability")
eq(next(rec.vehicles), nil, "2: manual stop disarms")
local st = fs[DIR .. "status.json"] or ""
ok(st:find('"lastWritten": "2026-12-02_153012_curve-R10"', 1, true), "2: status names the last recording")
ok(st:find('"supported": true', 1, true), "2: status says supported")

-- 3. The CSV is complete and closed before the JSON is opened; an
-- interrupted write leaves no JSON.
local closeCsv, openJson
for i, l in ipairs(log) do
    if l == "close " .. csvPath then closeCsv = closeCsv or i end
    if l == "open " .. DIR .. "2026-12-02_153012_curve-R10.json" then openJson = openJson or i end
end
ok(closeCsv ~= nil and openJson ~= nil and closeCsv < openJson, "3: CSV closed before the JSON is opened")
resetAll()
v = makeVehicle()
R.CHUNK_LINES = 10
start(v, "manual", "chunked")
tick(45)
stop(v)
tick(2) -- open + first chunks, not done
local partial = csvFiles()[1]
ok(partial ~= nil, "3: the CSV exists while it is written")
eq(fs[(partial or ""):gsub("%.csv$", ".json")], nil, "3: no JSON while the CSV is incomplete")
drain()
ok(fs[(partial or ""):gsub("%.csv$", ".json")] ~= nil, "3: the JSON once the CSV is complete")
eq(#lines(fs[partial or ""] or ""), 46, "3: chunked write keeps every row")
R.CHUNK_LINES = 5000
-- A failing write: buffer dropped, error in the status, no pair.
resetAll()
v = makeVehicle()
FarmMonitor.paths.recordingsDir = "FAILDIR/"
start(v, "manual", "fail")
tick(3)
stop(v)
drain()
FarmMonitor.paths.recordingsDir = DIR
local anyJson = false
for p in pairs(fs) do if p:match("fail.*%.json$") then anyJson = true end end
eq(anyJson, false, "3: a failed open leaves no pair")
ok(rec.lastError ~= nil and rec.lastError:find("Permission denied", 1, true) ~= nil, "3: the error is kept for the status")

-- 4. No drivePathModule: empty AD cells, listed as unavailable, no error.
resetAll()
v = makeVehicle({ dpm = false })
start(v, "manual", "nodpm")
tick(5)
stop(v)
drain()
rows = lines(fs[csvFiles()[1] or ""] or "")
local c4 = split(rows[2] or "")
eq(c4[21], "0", "4: ad_active still read")
eq(c4[23], "", "4: ad_wp empty")
eq(c4[26], "", "4: ad_speed_limit empty")
eq(c4[22], "0", "4: no route")
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"unavailable":%[[^%]]*"ad_speed_limit"'), "4: ad_speed_limit listed in unavailable")
ok(header:find('"unavailable":%[[^%]]*"ad_wp"'), "4: ad_wp listed in unavailable")
ok(not header:find('"unavailable":%[[^%]]*"ad_active"'), "4: ad_active is not unavailable")
ok(header:find('"unavailable":%[[^%]]*"ad.minLookAhead"'), "4: a null header field is listed too")

-- 5. Finding A: a speed limit lowered on one frame out of four comes out exactly.
resetAll()
v = makeVehicle()
start(v, "manual", "findingA")
local expected = {}
for i = 1, 40 do
    local lim = (i % 4 == 0) and 23.5 or 50
    v.ad.drivePathModule.speedLimit = lim
    expected[i] = string.format("%.2f", lim)
    tick(1)
end
stop(v)
drain()
rows = lines(fs[csvFiles()[1] or ""] or "")
local same = #rows == 41
for i = 1, 40 do if (split(rows[i + 1] or "")[26]) ~= expected[i] then same = false end end
eq(same, true, "5: ad_speed_limit reproduces the 1-in-4 pattern")

-- 6. Auto mode: one recording per AD drive, with a 2 s tail.
resetAll()
v = makeVehicle({ active = false })
start(v, "auto", "auto")
tick(10)
eq(#csvFiles(), 0, "6: armed, nothing recorded while AD is off")
eq(rec.vehicles[v] and rec.vehicles[v].state, "armed", "6: armed state")
v.setActive(true)
tick(20)
eq(rec.vehicles[v] and rec.vehicles[v].state, "recording", "6: AD start starts the recording")
v.setActive(false)
tick(100, 16) -- 1.6 s: still inside the tail
eq(rec.vehicles[v] and rec.vehicles[v].state, "recording", "6: the tail keeps recording")
tick(30, 16) -- past 2 s
drain()
eq(#csvFiles(), 1, "6: first drive written")
eq(rec.vehicles[v] and rec.vehicles[v].state, "armed", "6: re-armed after the drive")
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"startReason":"adStarted"', 1, true), "6: start reason")
ok(header:find('"endReason":"adStopped"', 1, true), "6: end reason")
clockSec = clockSec + 5
v.setActive(true)
tick(10)
v.setActive(false)
tick(200)
drain()
eq(#csvFiles(), 2, "6: second drive, second pair")
stop(v)
eq(next(rec.vehicles), nil, "6: stop disarms")
-- Armed while AD is already active: starts at once.
resetAll()
v = makeVehicle({ active = true })
start(v, "auto", "already")
tick(1)
eq(rec.vehicles[v] and rec.vehicles[v].rec and rec.vehicles[v].rec.startReason, "armedWhileActive", "6: armed while active")
-- Auto mode needs AutoDrive.
resetAll()
g_modIsLoaded.FS25_AutoDrive = false
v = makeVehicle()
eq((start(v, "auto")), false, "6: auto refused without AutoDrive")
eq((start(v, "manual")), true, "6: manual works without AutoDrive")
g_modIsLoaded.FS25_AutoDrive = true

-- 7. A new wayPoints table is a new route.
resetAll()
v = makeVehicle()
start(v, "manual", "routes")
tick(3)
v.ad.drivePathModule.wayPoints = { { id = 5, x = 1, y = 0, z = 1 }, { id = 6, x = 2, y = 0, z = 2, incoming = {} } }
tick(3)
stop(v)
drain()
rows = lines(fs[csvFiles()[1] or ""] or "")
eq(split(rows[2] or "")[22], "1", "7: first route")
eq(split(rows[4] or "")[22], "1", "7: still route 1 before the change")
eq(split(rows[5] or "")[22], "2", "7: route 2 from the frame of the change")
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"index":2,"startMs":48', 1, true), "7: route 2 starts at its t_ms")
ok(header:find('{"i":1,"id":1,"x":0,"y":0,"z":0,"reverseToNext":false}', 1, true), "7: waypoint 2 lists 1 as incoming: forward")
ok(header:find('{"i":1,"id":5,"x":1,"y":0,"z":1,"reverseToNext":true}', 1, true), "7: waypoint 6 does not list 5: reverse")

-- 8. Caps: 60 000 samples, and 4 vehicles.
resetAll()
v = makeVehicle()
R.MAX_SAMPLES = 25
start(v, "manual", "cap")
tick(40)
drain()
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"endReason":"capReached"', 1, true), "8: cap reached")
ok(header:find('"samples":25', 1, true), "8: exactly the cap")
R.MAX_SAMPLES = 60000
eq(R.MAX_SAMPLES, 60000, "8: the real cap")
resetAll()
local vs = {}
for i = 1, 5 do vs[i] = makeVehicle({ id = i }) end
for i = 1, 4 do eq((start(vs[i], "manual", "v" .. i)), true, "8: vehicle " .. i .. " accepted") end
eq((start(vs[5], "manual", "v5")), false, "8: a fifth vehicle is refused")
ok(rec.lastError ~= nil and rec.lastError:find("4", 1, true) ~= nil, "8: the refusal is in the status")
eq((start(vs[1], "manual", "again")), false, "8: an armed vehicle is refused")
-- Memory cap: the largest recording stops.
resetAll()
local small, big = makeVehicle({ id = 1 }), makeVehicle({ id = 2 })
start(big, "manual", "big")
tick(20)
start(small, "manual", "small")
-- The cap sits just above the big buffer: the next frame crosses it.
R.MAX_MEMORY_BYTES = rec.vehicles[big].rec.bytes + 1
tick(5)
R.MAX_MEMORY_BYTES = 30 * 1024 * 1024
eq(rec.vehicles[big], nil, "8: the largest recording stopped on the memory cap")
ok(rec.vehicles[small] ~= nil, "8: the smaller one goes on")
drain()
local bigJson
for p, s in pairs(fs) do if p:match("big%.json$") then bigJson = s end end
ok(bigJson and bigJson:find('"endReason":"memoryCap"', 1, true), "8: memoryCap end reason")
-- Other refusals: not own farm, MP client.
resetAll()
v = makeVehicle({ farm = 2 })
eq((start(v, "manual")), false, "8: another farm's vehicle is refused")
v = makeVehicle()
g_server = nil
eq((start(v, "manual")), false, "8: refused on an MP client")
g_server = {}

-- 9. Rotation: 50 pairs kept, only the index's own files deleted.
resetAll()
local names = {}
for i = 1, 50 do
    local n = string.format("2026-11-01_1000%02d_old%d", i % 60, i)
    names[i] = '"' .. n .. '"'
    fs[DIR .. n .. ".csv"] = "x"
    fs[DIR .. n .. ".json"] = "{}"
end
fs[DIR .. "index.json"] = '{"pairs":[' .. table.concat(names, ",") .. "]}"
fs[DIR .. "mine.csv"] = "kept"
fs[DIR .. "mine.json"] = "kept"
v = makeVehicle()
start(v, "manual", "new")
tick(2)
stop(v)
drain()
eq(fs[DIR .. "2026-11-01_100001_old1.csv"], nil, "9: oldest CSV deleted")
eq(fs[DIR .. "2026-11-01_100001_old1.json"], nil, "9: oldest JSON deleted")
ok(fs[DIR .. "2026-11-01_100002_old2.csv"] ~= nil, "9: the next one kept")
eq(fs[DIR .. "mine.csv"], "kept", "9: a file outside the index is never deleted")
local idx = fs[DIR .. "index.json"] or ""
local count = 0
for _ in idx:gmatch('"[^"]+"') do count = count + 1 end
eq(count, 51, "9: the index lists 50 pairs (plus its key)")
ok(idx:find("new", 1, true) ~= nil, "9: the new pair is in the index")
local deletes = 0
for _, l in ipairs(log) do if l:find("^delete ") then deletes = deletes + 1 end end
eq(deletes, 2, "9: exactly one pair deleted")

-- 10. Labels and collisions.
eq(R.sanitizeLabel("Kurve R10 / test"), "Kurve_R10___test", "10: label sanitised")
eq(#R.sanitizeLabel(string.rep("a", 60)), 40, "10: label cut to 40")
resetAll()
local a, b = makeVehicle({ id = 1 }), makeVehicle({ id = 2 })
start(a, "manual", "same")
start(b, "manual", "same")
tick(2)
stop()
drain()
local got = csvFiles()
eq(#got, 2, "10: two recordings")
eq(got[1], DIR .. "2026-12-02_153017_same.csv", "10: first name")
eq(got[2], DIR .. "2026-12-02_153017_same_2.csv", "10: collision gets _2")
resetAll()
v = makeVehicle({ name = "John Deere 8R" })
start(v, "manual", "")
tick(1)
stop(v)
drain()
ok((csvFiles()[1] or ""):find("_John_Deere_8R.csv", 1, true), "10: empty label: the vehicle name")

-- 11. A deleted vehicle, and a map unload.
resetAll()
v = makeVehicle()
start(v, "manual", "gone")
tick(3)
v.isDeleted = true
tick(1)
drain()
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"endReason":"vehicleDeleted"', 1, true), "11: vehicleDeleted")
eq(next(rec.vehicles), nil, "11: a deleted vehicle is disarmed")
resetAll()
v = makeVehicle()
start(v, "manual", "unload")
tick(4)
FarmMonitor:deleteMap()
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"endReason":"mapUnload"', 1, true), "11: deleteMap writes with mapUnload, at once")
ok(header:find('"samples":4', 1, true), "11: every sample kept")
eq(next(rec.vehicles), nil, "11: deleteMap clears the armed vehicles")

-- Wiring: update() ticks the recorder, a savegame change flushes it.
resetAll()
v = makeVehicle()
g_currentMission.missionInfo.savegameDirectory = "sg_a"
FarmMonitor.savegameDirectory = "sg_a"
FarmMonitor.savegameInfoReady = true
g_dedicatedServer = nil
local ticked = 0
local realTick = FarmMonitor.recorderTick
FarmMonitor.recorderTick = function(self, dt) ticked = ticked + 1 end
pcall(FarmMonitor.update, FarmMonitor, 16)
FarmMonitor.recorderTick = realTick
eq(ticked, 1, "update ticks the recorder once per call")
start(v, "manual", "sgchange")
tick(2)
g_currentMission.missionInfo.savegameDirectory = "sg_b"
-- a switch only counts once the new directory persists (a save passes through tempsavegame)
for _ = 1, FarmMonitor.savegameChangeFrames do pcall(FarmMonitor.update, FarmMonitor, 16) end
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"endReason":"savegameChanged"', 1, true), "savegame change flushes with savegameChanged")

-- 12. on_field: AutoDrive's field test at the pose node, last column.
resetAll()
v = makeVehicle()
start(v, "manual", "onfield")
tick(2)
local steerNode = v.getAISteeringNode()
nodes[steerNode].x = 80
tick(2)
stop(v)
drain()
rows = lines(fs[csvFiles()[1] or ""] or "")
eq(split(rows[2] or "")[37], "1", "12: on field at x = 10")
eq(split(rows[5] or "")[37], "0", "12: off field at x = 80")
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"name":"on_field","unit":"0/1","available":1', 1, true), "12: on_field available")
resetAll()
v = makeVehicle()
local savedProbe = FSDensityMapUtil.getFieldDataAtWorldPosition
FSDensityMapUtil.getFieldDataAtWorldPosition = nil
start(v, "manual", "nofieldfn")
tick(2)
stop(v)
drain()
FSDensityMapUtil.getFieldDataAtWorldPosition = savedProbe
rows = lines(fs[csvFiles()[1] or ""] or "")
eq(split(rows[2] or "")[37], "", "12: empty cell without the engine function")
header = fs[(csvFiles()[1] or ""):gsub("%.csv$", ".json")] or ""
ok(header:find('"unavailable":%[[^%]]*"on_field"'), "12: on_field listed in unavailable")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
