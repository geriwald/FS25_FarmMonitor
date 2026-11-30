-- Run from the repository root: lua5.1 tests/lua/test_pf_live_export.lua
-- Live Precision Farming maps: written as GRLE with the engine's
-- saveBitVectorMapToFile, only while a browser shows PF data (presence
-- token pfLive), timed, and spaced out when an export costs over 20 ms.
-- Every 10 s, one map per frame (spec: 2026-11-30-map-soil-live-cadence-design.md).

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v) return math.floor(v + 0.5) end }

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

local clock = 0
getTimeSec = function() return clock end
local saved = {}
local cost = 0.002 -- seconds per map
saveBitVectorMapToFile = function(handle, path) saved[#saved + 1] = { handle, path }; clock = clock + cost; return true end
local folders = {}
createFolder = function(p) folders[#folders + 1] = p end
local written = {}
FarmMonitor.writeJSON = function(_, path, data) written[#written + 1] = { path = path, data = data } end
FarmMonitor.paths.outputDir = "/out/"

FS25_precisionFarming = { g_precisionFarming = {
    soilMap = { bitVectorMap = 11 }, pHMap = { bitVectorMap = 12 }, nitrogenMap = { bitVectorMap = 13 },
} }

-- The presence token switches the export on, without touching the soil scan.
FarmMonitor.soilActiveLayers = { weed = true }
FarmMonitor:cmdSoilScanSetLayers({ layers = "weed,pfLive" })
eq(FarmMonitor.pfLiveActive, true, "pfLive token switches the export on")
eq(FarmMonitor.soilActiveLayers.pfLive, nil, "pfLive is not a soil layer")
eq(FarmMonitor.soilActiveLayers.weed, true, "soil layers kept")

-- One map per frame: the export spans three frames, one status at the end.
local function exportAll()
    local frames = 0
    repeat frames = frames + 1 until FarmMonitor:stepPFLive() or frames > 10
    return frames
end
eq(FarmMonitor:stepPFLive(), false, "frame 1 is not the end")
eq(#saved, 1, "frame 1 saves one map")
eq(#written, 0, "no status before the last map")
eq(FarmMonitor:stepPFLive(), false, "frame 2 is not the end")
eq(#saved, 2, "frame 2 saves the second map")
eq(FarmMonitor:stepPFLive(), true, "frame 3 ends the export")
eq(#written, 1, "one status per export")
eq(#saved, 3, "three maps saved")
eq(saved[1][1], 11, "soil map handle")
eq(saved[1][2], "/out/pfLive/precisionFarming_soilMap.grle", "soil map file name as in the savegame")
eq(saved[2][2], "/out/pfLive/precisionFarming_phMap.grle", "pH map file")
eq(saved[3][2], "/out/pfLive/precisionFarming_nitrogenMap.grle", "nitrogen map file")
eq(folders[#folders], "/out/pfLive/", "folder created")
local st = written[#written]
eq(st.path, "/out/pfLive/status.json", "status written")
eq(st.data.found, true, "PF found")
eq(st.data.maps.pHMap.ok, true, "pH map ok")
eq(st.data.maps.pHMap.ms, 2, "time per map in ms")
eq(st.data.totalMs, 6, "total time")
eq(st.data.intervalMs, 10000, "default interval: 10 s")
eq(st.data.backedOff, false, "no back-off under 20 ms")

-- Over 20 ms: the interval doubles, and the status says so.
cost = 0.010
eq(exportAll(), 3, "three frames")
st = written[#written]
eq(st.data.totalMs, 30, "slow export timed")
eq(st.data.backedOff, true, "back-off noted")
eq(FarmMonitor.pfLiveInterval, 20000, "interval doubled")

-- The timer runs only while active.
FarmMonitor.pfLiveTimer = 0
local before = #saved
FarmMonitor:tickPFLive(5000)
eq(#saved, before, "no export before the interval")
FarmMonitor:tickPFLive(16000)
eq(#saved, before + 1, "the interval passed: the first map")
FarmMonitor:tickPFLive(16)
FarmMonitor:tickPFLive(16)
eq(#saved, before + 3, "then one map per frame")
FarmMonitor:tickPFLive(16)
eq(#saved, before + 3, "and nothing until the next interval")
FarmMonitor:cmdSoilScanSetLayers({ layers = "weed" })
eq(FarmMonitor.pfLiveActive, false, "token gone, export off")
FarmMonitor:tickPFLive(999999)
eq(#saved, before + 3, "no export while inactive")

-- A map the engine fails to write is reported, the others still go.
saveBitVectorMapToFile = function(handle, path)
    if handle == 13 then error("disk full") end
    saved[#saved + 1] = { handle, path }
    return true
end
exportAll()
eq(written[#written].data.maps.nitrogenMap.ok, false, "failed map reported")
eq(written[#written].data.maps.pHMap.ok, true, "other maps still written")

-- Without saveBitVectorMapToFile or without PF, the status says why.
saveBitVectorMapToFile = nil
exportAll()
eq(written[#written].data.maps.soilMap.ok, false, "no engine function")
eq(written[#written].data.maps.soilMap.error, "saveBitVectorMapToFile missing", "reason")
FS25_precisionFarming = nil
exportAll()
eq(written[#written].data.found, false, "PF not reachable")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
