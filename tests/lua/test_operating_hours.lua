-- Run from the repository root: lua5.1 tests/lua/test_operating_hours.lua
-- vehicle.operatingTime is in milliseconds at runtime (the savegame stores
-- seconds): the AXION 950 of savegame2 has operatingTime="22391.83" in
-- vehicles.xml, i.e. 6.2 h, and the mod exported 6220 h.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p)
    local m = 10 ^ (p or 0)
    return math.floor(v * m + 0.5) / m
end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then
        passes = passes + 1
    else
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

eq(FarmMonitor.operatingHours(22391830), 6.2, "AXION 950 of savegame2: 22 391 830 ms = 6.2 h")
eq(FarmMonitor.operatingHours(3600000), 1, "one hour")
eq(FarmMonitor.operatingHours(0), 0, "new vehicle")
eq(FarmMonitor.operatingHours(nil), 0, "no operatingTime")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
