-- Run from the repository root: lua5.1 tests/lua/test_pf_live_debug.lua
-- Checks the one-shot Precision Farming live diagnostic (pfLiveDebug.json):
-- which PF objects the FarmMonitor sandbox can reach, and whether their
-- density map handles answer a DensityMapModifier, so that a live PF export
-- can be written from facts rather than guessed names.

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}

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

-- Engine stubs: a modifier answers executeGet on map handle 7 only.
g_terrainNode = 99
DensityMapModifier = {
    new = function(map, first, num, terrain)
        if map ~= 7 then error("not a density map") end
        return {
            setParallelogramWorldCoords = function() end,
            executeGet = function() return 42, 100, 400 end,
        }
    end,
}
DensityCoordType = { POINT_POINT_POINT = 1 }

-- PF reachable as a global, with a pH map holding a handle and channels.
g_precisionFarming = {
    pHMap = { bitVectorMap = 7, numChannels = 5, sizeX = 1024 },
    soilMap = { bitVectorMap = 8, numChannels = 2 },
    version = "1.0",
}
g_modIsLoaded = { FS25_precisionFarming = true }

local vehicle = { ["spec_FS25_precisionFarming.soilSampler"] = { samplingRadius = 10 }, spec_motorized = {} }
g_currentMission = {
    terrainSize = 2048,
    precisionFarmingHook = { a = 1 },
    vehicleSystem = { vehicles = { vehicle } },
    placeableSystem = { placeables = { {} } },
}

local d = FarmMonitor:collectPFLiveDebug()
eq(d.modLoaded, true, "PF mod loaded flag")
eq(d.reachable.g_precisionFarming, "table", "global PF object reachable")
eq(d.reachable.FS25_precisionFarming, "nil", "mod environment not reachable")
eq(d.objects.g_precisionFarming.version, "1.0", "PF object dumped")
eq(d.missionKeys[1], "precisionFarmingHook", "mission keys mentioning precision farming")
eq(d.vehicleSpecs[1], "spec_FS25_precisionFarming.soilSampler", "PF vehicle specialisations listed")
eq(d.vehicleSpecDumps["spec_FS25_precisionFarming.soilSampler"].samplingRadius, 10, "PF vehicle spec dumped")

-- Every numeric map handle found is tried with a modifier.
local probes = {}
for _, p in ipairs(d.mapProbes) do probes[p.path] = p end
eq(probes["g_precisionFarming.pHMap.bitVectorMap"].ok, true, "pH map answers a modifier")
eq(probes["g_precisionFarming.pHMap.bitVectorMap"].numChannels, 5, "channel count used")
eq(probes["g_precisionFarming.pHMap.bitVectorMap"].sum, 42, "executeGet sum over the terrain")
eq(probes["g_precisionFarming.pHMap.bitVectorMap"].total, 400, "executeGet total")
eq(probes["g_precisionFarming.soilMap.bitVectorMap"].ok, false, "a handle that fails is reported")
eq(type(probes["g_precisionFarming.soilMap.bitVectorMap"].error), "string", "with its error")

-- Without PF the dump still says what was looked for.
g_precisionFarming = nil
g_modIsLoaded = {}
local none = FarmMonitor:collectPFLiveDebug()
eq(none.modLoaded, false, "no PF mod")
eq(none.reachable.g_precisionFarming, "nil", "nothing reachable")
eq(#none.mapProbes, 0, "no probe without PF")

-- One shot, once the placeables are loaded.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.pfLiveDebug = "/out/pfLiveDebug.json"
FarmMonitor.pfLiveDebugExported = false
g_currentMission.placeableSystem.placeables = {}
FarmMonitor:exportPFLiveDebug()
eq(#written, 0, "no dump before the map is loaded")
eq(FarmMonitor.pfLiveDebugExported, false, "retried later")
g_currentMission.placeableSystem.placeables = { {} }
FarmMonitor:exportPFLiveDebug()
eq(#written, 1, "dump written once")
eq(written[1].path, "/out/pfLiveDebug.json", "dump path")
eq(FarmMonitor.pfLiveDebugExported, true, "one-shot flag set")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
