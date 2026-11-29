-- Run from the repository root: lua5.1 tests/lua/test_local_player.lua
-- vehicles.json flags the local player (isLocal), so the map can follow it in
-- multiplayer too, where every player of the session is exported.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = {
    round = function(v, p) local m = 10 ^ (p or 0); return math.floor(v * m + 0.5) / m end,
    getYRotationFromDirection = function() return 0 end,
}

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1 else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

local positions = { [11] = { 100, 200 }, [12] = { -50, 30 } }
getWorldTranslation = function(node) local p = positions[node]; return p[1], 0, p[2] end
localDirectionToWorld = function() return 0, 0, 1 end

local function player(node, nick)
    return { rootNode = node, getCurrentVehicle = function() return nil end,
        getNickname = function() return nick end }
end
local me, other = player(11, "Me"), player(12, "Other")
g_localPlayer = me
g_modIsLoaded = {}

g_currentMission = {
    getFarmId = function() return 1 end,
    vehicleSystem = { vehicles = {} },
    playerSystem = { players = { me, other } },
}

local byName = {}
for _, v in ipairs(FarmMonitor:collectVehicles()) do byName[v.name] = v end
eq(byName.Me and byName.Me.isLocal, true, "the local player is flagged")
eq(byName.Other and byName.Other.isLocal, nil, "another player is not")
eq(byName.Me and byName.Me.x, 100, "position kept")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
