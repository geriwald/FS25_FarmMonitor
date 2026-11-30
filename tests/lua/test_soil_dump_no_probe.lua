-- Run from the repository root: lua5.1 tests/lua/test_soil_dump_no_probe.lua
-- The one-off dump probe is gone (its findings live in the spec's "Dump probe"
-- section), and the mod's source opens no file under soilDump/ or pfLive/.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v, p) local m = 10 ^ (p or 0); return math.floor(v * m + 0.5) / m end }

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures = 0
local function eq(actual, expected, label)
    if actual ~= expected then
        failures = failures + 1
        print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected)))
    end
end

eq(FarmMonitor.tickSoilProbe, nil, "tickSoilProbe removed")
eq(FarmMonitor.onSoilProbeSaved, nil, "onSoilProbeSaved removed")
eq(FarmMonitor.soilProbe, nil, "soilProbe state removed")
eq(FarmMonitor.soilProbeClock, nil, "soilProbeClock removed")
eq(FarmMonitor.SOIL_PROBE_DELAY_MS, nil, "probe delay removed")
eq(FarmMonitor.soilReadSafe, nil, "soilReadSafe removed")

local f = assert(io.open("FS25_FarmMonitor/FarmMonitor.lua", "r"))
local src = f:read("*a")
f:close()
for _, word in ipairs({ "tickSoilProbe", "soilProbe", "stepSoilReadBacks", "readBytes", "seekBytes", "probe.json" }) do
    eq(src:find(word, 1, true), nil, "source no longer mentions " .. word)
end

-- Every io.open of the mod names a path that is not a dump or a live PF file.
for line in src:gmatch("[^\n]+") do
    if line:find("io.open", 1, true) and (line:find("soilDump", 1, true) or line:find("pfLive", 1, true)) then
        failures = failures + 1
        print("FAIL io.open on a dump path: " .. line)
    end
end

print(failures == 0 and "ok" or (failures .. " failed"))
if failures > 0 then os.exit(1) end
