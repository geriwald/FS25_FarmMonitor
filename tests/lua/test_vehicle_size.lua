-- Run from the repository root: lua5.1 tests/lua/test_vehicle_size.lua
-- vehicle.size is built by the game from <base><size> of the vehicle XML
-- (StoreItemUtil.getSizeValuesFromXML); the box is centred at
-- (widthOffset, lengthOffset) in the root node frame, as VehicleDebug draws it.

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

local s = FarmMonitor.vehicleSize({ size = {
    width = 2.7512, length = 5.4049, height = 3.2, widthOffset = 0.004, lengthOffset = -0.256 } })
eq(s and s.width, 2.75, "width rounded to the centimetre")
eq(s and s.length, 5.4, "length rounded to the centimetre")
eq(s and s.widthOffset, 0, "widthOffset rounded")
eq(s and s.lengthOffset, -0.26, "negative lengthOffset kept")
eq(s and s.height, nil, "height not exported")

local d = FarmMonitor.vehicleSize({ size = { width = 3, length = 7 } })
eq(d and d.widthOffset, 0, "missing widthOffset defaults to 0")
eq(d and d.lengthOffset, 0, "missing lengthOffset defaults to 0")

eq(FarmMonitor.vehicleSize({}), nil, "no size")
eq(FarmMonitor.vehicleSize(nil), nil, "no vehicle")
eq(FarmMonitor.vehicleSize({ size = { width = 0, length = 5 } }), nil, "zero width")
eq(FarmMonitor.vehicleSize({ size = { width = 3, length = -1 } }), nil, "negative length")
eq(FarmMonitor.vehicleSize({ size = { width = "x", length = 5 } }), nil, "non-numeric width")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
