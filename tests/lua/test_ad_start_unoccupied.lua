-- Run from the repository root: lua5.1 tests/lua/test_ad_start_unoccupied.lua
-- autodrive.startStop must leave an unoccupied vehicle awake and with its motor
-- on: AutoDrive only sets forceIsActive and never wakes the vehicle or starts
-- the motor itself, which the player's enter/leave normally does.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p) local m = 10 ^ (p or 0) return math.floor(v * m + 0.5) / m end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1
    else failures = failures + 1 print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected))) end
end

local function vehicle(opts)
    local v = { isServer = true, calls = {}, motorOn = false, active = false }
    v.ad = { stateModule = {
        isActive = function() return v.active end,
        getMode = function() return 1 end,
        firstMarker = { name = "end" },
        getCurrentMode = function() return { start = function() v.active = true v.calls[#v.calls + 1] = "mode:start" end } end,
    } }
    v.raiseActive = function() v.calls[#v.calls + 1] = "raiseActive" end
    if not opts.noMotor then
        v.getIsMotorStarted = function() return v.motorOn end
        v.getCanMotorRun = function() return opts.cannotRun ~= true end
        v.startMotor = function() v.motorOn = true v.calls[#v.calls + 1] = "startMotor" end
    end
    return v
end

local function run(v, mode)
    g_modIsLoaded = { FS25_AutoDrive = true }
    g_server, g_client = {}, {}
    NetworkUtil = { getObject = function() return v end }
    FarmMonitor:cmdAutoDriveStartStop({ netId = "85", mode = mode })
end

local v = vehicle({})
run(v, "start")
eq(v.calls[1], "mode:start", "mode starts first")
eq(v.motorOn, true, "motor started on an unoccupied vehicle")
local woke = false
for _, c in ipairs(v.calls) do if c == "raiseActive" then woke = true end end
eq(woke, true, "vehicle raised active")

local running = vehicle({})
running.motorOn = true
run(running, "start")
eq(#running.calls, 2, "running motor is left alone (mode:start + raiseActive)")

local blocked = vehicle({ cannotRun = true })
run(blocked, "start")
eq(blocked.motorOn, false, "no motor start when the engine cannot run")

local bare = vehicle({ noMotor = true })
eq(pcall(run, bare, "start"), true, "a vehicle without motor does not raise")

print(string.format("%d passed, %d failed", passes, failures))
os.exit(failures == 0 and 0 or 1)
