-- Run from the repository root: lua5.1 tests/lua/test_soil_dump.lua
-- The soil dump probe (spec: docs/specs/2026-11-30-map-soil-live-cadence-design.md):
-- while a browser shows soil layers, their maps are saved whole into
-- soilDump/ under the savegame's file names, one map per frame, every
-- soilDumpInterval (10 s), never during a game save, each call timed.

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

local clock = 0
getTimeSec = function() return clock end
createFolder = function() end
FarmMonitor.paths.outputDir = "MEM/"
FarmMonitor.paths.soilDumpDir = "MEM/soilDump/"
FarmMonitor.savegameId = "sg2"
local written = {}
FarmMonitor.writeJSON = function(_, path, data) written[#written + 1] = { path = path, data = data } end

-- Map ids: weed 41 and stone 42 are density maps, the info layers bit vectors.
FieldDensityMap = { SPRAY_LEVEL = 1, LIME_LEVEL = 2, PLOW_LEVEL = 3, STUBBLE_SHRED_LEVEL = 4, ROLLER_LEVEL = 5 }
g_currentMission = {
    isMissionStarted = true,
    weedSystem = { getDensityMapData = function() return 41, 0, 4 end },
    stoneSystem = { getDensityMapData = function() return 42, 0, 3 end },
    fieldGroundSystem = {
        getDensityMapData = function(_, layer) return 10 + layer, 0, 2 end,
        getDensityMaps = function() return {
            { map = 11, filename = "infoLayer_sprayLevel.grle", isBitVector = true },
            { map = 12, filename = "infoLayer_limeLevel.grle", isBitVector = true },
        } end,
    },
}
local saving = false
g_savegameController = { getIsSaving = function() return saving end }

-- The engine's save calls, each costing `cost` seconds of the clock.
local calls, cost, pendingCallbacks = {}, 0.002, {}
local function record(name, id, path) calls[#calls + 1] = { fn = name, id = id, path = path }; clock = clock + cost end
saveBitVectorMapToFile = function(id, path) record("bitVector", id, path); return true end
saveDensityMapToFile = function(id, path) record("sync", id, path); return true end
prepareSaveDensityMapToFile = function(id, path) record("prepare", id, path) end
savePreparedDensityMapToFile = function(id, cb, target)
    record("savePrepared", id, nil)
    pendingCallbacks[#pendingCallbacks + 1] = function(ok) target[cb](target, ok) end
end
local function fireCallbacks(ok)
    local list = pendingCallbacks
    pendingCallbacks = {}
    for _, f in ipairs(list) do f(ok ~= false) end
end
local function lastStatus() return written[#written] and written[#written].data end
local function reset()
    calls, written, pendingCallbacks = {}, {}, {}
    FarmMonitor.soilDump = nil
end

-- 1. No soil layer shown: nothing is dumped.
FarmMonitor.soilActiveLayers = {}
for _ = 1, 5 do FarmMonitor:tickSoilDump(16) end
eq(#calls, 0, "no layer shown, no dump")

-- 2. Weeds and fertiliser shown: one map per frame, the right call for each.
FarmMonitor:cmdSoilScanSetLayers({ layers = "spray,weed,pfLive" })
FarmMonitor:tickSoilDump(16)
eq(#calls, 2, "frame 1: the weed map, prepared and saved in the same frame")
eq(calls[1] and calls[1].fn, "prepare", "weeds are a density map: prepared first")
eq(calls[1] and calls[1].path, "MEM/soilDump/densityMap_weed.gdm", "under the savegame's file name, in soilDump/")
eq(calls[2] and calls[2].fn, "savePrepared", "then saved, without blocking")
FarmMonitor:tickSoilDump(16)
eq(#calls, 2, "frame 2: waits for the prepared save's callback")
fireCallbacks(true)
FarmMonitor:tickSoilDump(16)
eq(#calls, 3, "frame 3: one more map")
eq(calls[3] and calls[3].fn, "bitVector", "fertiliser is a bit vector")
eq(calls[3] and calls[3].path, "MEM/soilDump/infoLayer_sprayLevel.grle", "its file")
local st = lastStatus()
eq(written[#written] and written[#written].path, "MEM/soilDump/status.json", "status written into soilDump/")
eq(#written, 1, "one status per cycle")
eq(st and st.savegameId, "sg2", "status savegame")
eq(st and st.intervalMs, 10000, "status interval")
eq(st and st.saveGuard, true, "the game's save state is known")
local weed, spray = st and st.maps.weed or {}, st and st.maps.spray or {}
eq(weed.method, "prepared", "weed method")
eq(weed.ok, true, "weed saved (callback ok)")
eq(weed.ms, 4, "weed: wall time of the frame's calls")
eq(weed.prepareMs, 2, "weed: prepare time")
eq(weed.saveMs, 2, "weed: save call time")
eq(weed.file, "densityMap_weed.gdm", "weed file")
eq(spray.method, "bitVector", "spray method")
eq(spray.ok, true, "spray saved")
eq(spray.ms, 2, "spray time")
eq(spray.backedOff, false, "under 8 ms: no back-off")
eq(st and st.maps.lime, nil, "a layer not shown is not dumped")
for _, c in ipairs(calls) do
    if c.path ~= nil then eq(c.path:sub(1, 4), "MEM/", "only into the mod's settings folder: " .. c.path) end
end

-- 3. Cadence: the next cycle 10 s after the previous one started.
local before = #calls
for _ = 1, 500 do FarmMonitor:tickSoilDump(16) end -- 8 s
eq(#calls, before, "no new cycle before 10 s")
for _ = 1, 200 do FarmMonitor:tickSoilDump(16); fireCallbacks(true) end -- past 10 s
eq(#calls > before, true, "a new cycle after 10 s")

-- 4. Never during a game save.
reset()
saving = true
for _ = 1, 5 do FarmMonitor:tickSoilDump(16) end
eq(#calls, 0, "no dump while the game saves")
saving = false
FarmMonitor:tickSoilDump(16)
eq(#calls, 2, "the dump starts once the save is over")

-- 5. No prepared pair, or a failing one: the synchronous call.
reset()
local prep, savePrep = prepareSaveDensityMapToFile, savePreparedDensityMapToFile
prepareSaveDensityMapToFile = nil
FarmMonitor:tickSoilDump(16)
eq(calls[1] and calls[1].fn, "sync", "no prepared pair: synchronous save")
FarmMonitor:tickSoilDump(16)
eq(lastStatus() and lastStatus().maps.weed.method, "sync", "status says sync")
reset()
prepareSaveDensityMapToFile = function() error("refused") end
FarmMonitor:tickSoilDump(16)
eq(calls[1] and calls[1].fn, "sync", "a failing prepare falls back to the synchronous save")
FarmMonitor:tickSoilDump(16)
eq(lastStatus() and lastStatus().maps.weed.preparedError ~= nil, true, "the prepare's error is kept")
prepareSaveDensityMapToFile, savePreparedDensityMapToFile = prep, savePrep

-- 6. A failing call is recorded and the other maps still go.
reset()
local bv = saveBitVectorMapToFile
saveBitVectorMapToFile = function() error("disk full") end
FarmMonitor:tickSoilDump(16); fireCallbacks(true)
FarmMonitor:tickSoilDump(16)
st = lastStatus()
eq(st and st.maps.spray.ok, false, "failed map reported")
eq(st and tostring(st.maps.spray.error):find("disk full", 1, true) ~= nil, true, "with its error")
eq(st and st.maps.weed.ok, true, "the other map still dumped")
saveBitVectorMapToFile = bv

-- 7. No callback within 5 s: the prepared save is given up.
reset()
FarmMonitor:tickSoilDump(16)
for _ = 1, 320 do FarmMonitor:tickSoilDump(16) end -- 5.1 s, no callback
st = lastStatus()
eq(st and st.maps.weed.ok, false, "no callback: not ok")
eq(st and st.maps.weed.error, "no callback within 5 s", "the reason")
eq(st and st.maps.spray ~= nil, true, "the cycle went on")

-- 8. A map over 8 ms is backed off to 60 s and flagged.
reset()
cost = 0.010
FarmMonitor:tickSoilDump(16); fireCallbacks(true)
FarmMonitor:tickSoilDump(16)
st = lastStatus()
eq(st and st.maps.spray.backedOff, true, "slow spray flagged")
eq(st and st.maps.spray.intervalMs, 60000, "and backed off to 60 s")
eq(st and st.maps.weed.backedOff, true, "slow weed (two calls of 10 ms) flagged")
cost = 0.002
calls = {}
for _ = 1, 700 do FarmMonitor:tickSoilDump(16); fireCallbacks(true) end -- 11 s
eq(#calls, 0, "backed-off maps skip the 10 s cycle")
for _ = 1, 3200 do FarmMonitor:tickSoilDump(16); fireCallbacks(true) end -- past 60 s
eq(#calls > 0, true, "and come back after 60 s")

-- 9. Layers gone: the probe stops.
reset()
FarmMonitor:tickSoilDump(16)
FarmMonitor:cmdSoilScanSetLayers({ layers = "pfLive" })
fireCallbacks(true)
calls = {}
for _ = 1, 1000 do FarmMonitor:tickSoilDump(16) end
eq(#calls, 0, "no dump once no soil layer is shown")

-- 10. The optional exportIntervals.soilDump#seconds in config.xml.
local xmlInts = {}
fileExists = function() return true end
loadXMLFile = function() return 1 end
getXMLInt = function(_, key) return xmlInts[key] end
getXMLBool = function() return nil end
delete = function() end
FarmMonitor.paths.config = "MEM/config.xml"
local realPrint = print
print = function() end
FarmMonitor:loadConfig()
eq(FarmMonitor.soilDumpInterval, 10000, "absent from config.xml: 10 s")
xmlInts["farmMonitor.exportIntervals.soilDump#seconds"] = 20
FarmMonitor:loadConfig()
eq(FarmMonitor.soilDumpInterval, 20000, "config.xml sets the dump interval")
local text = ""
local realOpen = io.open
io.open = function(path, mode)
    if path ~= "MEM/config.xml" then return realOpen(path, mode) end
    return { write = function(_, s) text = text .. s end, close = function() end }
end
fileExists = function() return false end
FarmMonitor:loadConfig()
io.open = realOpen
print = realPrint
eq(FarmMonitor.soilDumpInterval, 10000, "no config.xml: 10 s")
eq(text:find("soilDump", 1, true), nil, "a fresh default config does not carry the entry")

-- 11. The dumped file is never opened by the mod in the frame of its save:
-- the old read-back (io.open "rb" + seek) left 0-byte files in game. Its size
-- is read back 2 s later, in plain read mode, once the session's probe has
-- shown that reading does not truncate (FarmMonitor.soilReadSafe).
fileExists = function() return false end
FarmMonitor.soilDumpInterval = 10000
local opens = {}
local fakeFiles = { ["MEM/soilDump/infoLayer_sprayLevel.grle"] = string.rep("x", 1234),
    ["MEM/soilDump/densityMap_weed.gdm"] = string.rep("y", 77) }
local realOpen2 = io.open
io.open = function(path, mode)
    if path:sub(1, 4) ~= "MEM/" then return realOpen2(path, mode) end
    opens[#opens + 1] = { path = path, mode = mode }
    local body = fakeFiles[path]
    if body == nil then return nil end
    return { read = function() return body end, close = function() end,
        seek = function() return #body end }
end
local function opensOf(path)
    local n = 0
    for _, o in ipairs(opens) do if o.path == path then n = n + 1 end end
    return n
end
reset()
FarmMonitor.soilReadSafe = true
FarmMonitor:cmdSoilScanSetLayers({ layers = "spray,weed" })
FarmMonitor:tickSoilDump(16); fireCallbacks(true)
FarmMonitor:tickSoilDump(16)
eq(opensOf("MEM/soilDump/densityMap_weed.gdm"), 0, "weed file not opened in its save frame or callback")
eq(opensOf("MEM/soilDump/infoLayer_sprayLevel.grle"), 0, "spray file not opened in its save frame")
eq(lastStatus() and lastStatus().maps.spray.bytes, nil, "no bytes before the read-back")
for _ = 1, 60 do FarmMonitor:tickSoilDump(16) end -- ~1 s
eq(opensOf("MEM/soilDump/infoLayer_sprayLevel.grle"), 0, "still untouched 1 s after the save")
for _ = 1, 80 do FarmMonitor:tickSoilDump(16) end -- past 2 s
eq(opensOf("MEM/soilDump/infoLayer_sprayLevel.grle"), 1, "read back once, 2 s after the save")
local modes = {}
for _, o in ipairs(opens) do modes[o.mode] = true end
eq(modes.rb, nil, "never opened in binary mode")
eq(modes.r, true, "read in plain read mode")
st = lastStatus()
eq(st and st.maps.spray.bytes, 1234, "spray bytes in the rewritten status")
eq(st and st.maps.weed.bytes, 77, "weed bytes in the rewritten status")

-- Without a probe verdict the read-back is skipped and says why.
reset()
opens = {}
FarmMonitor.soilReadSafe = nil
FarmMonitor:tickSoilDump(16); fireCallbacks(true)
for _ = 1, 200 do FarmMonitor:tickSoilDump(16) end
eq(#opens, 0, "no verdict: the dumped files are never opened")
st = lastStatus()
eq(st and st.maps.spray.bytes, nil, "no bytes")
eq(st and st.maps.spray.readBack, "skipped: probe has no verdict", "the reason")
FarmMonitor.soilReadSafe = false
reset()
FarmMonitor:tickSoilDump(16); fireCallbacks(true)
for _ = 1, 200 do FarmMonitor:tickSoilDump(16) end
eq(#opens, 0, "unsafe verdict: the dumped files are never opened")
eq(lastStatus() and lastStatus().maps.spray.readBack, "skipped: probe says reading truncates", "the reason")
io.open = realOpen2
FarmMonitor.soilReadSafe = nil

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
