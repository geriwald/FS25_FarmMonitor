-- Run from the repository root: lua5.1 tests/lua/test_soil_dump_probe.lua
-- The soil dump probe: once per savegame session it saves a known-good map
-- and the soil maps under several handles, folders and calls, one engine
-- call per frame, reads back only its own read-test files, and writes its
-- verdict into soilDump/probe.json (spec:
-- docs/specs/2026-11-30-map-soil-live-cadence-design.md, amendment).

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
FarmMonitor.savegameId = "sg1"
local written = {}
FarmMonitor.writeJSON = function(_, path, data) written[#written + 1] = { path = path, data = data } end

-- In-memory disk. The engine writes 100 bytes per save; `rbTruncates`
-- models an io whose "rb" open truncates the file, the suspected cause.
local disk, opens, rbTruncates = {}, {}, true
local realOpen = io.open
io.open = function(path, mode)
    if path:sub(1, 4) ~= "MEM/" then return realOpen(path, mode) end
    opens[#opens + 1] = { path = path, mode = mode }
    if mode == "rb" and rbTruncates then disk[path] = "" end
    local body = disk[path]
    if body == nil then return nil, "no such file" end
    return { read = function() return body end, close = function() end }
end

FieldDensityMap = { SPRAY_LEVEL = 1 }
g_currentMission = {
    weedSystem = { getDensityMapData = function() return 41, 0, 4 end },
    fieldGroundSystem = {
        getDensityMapData = function() return 11, 0, 2 end,
        getDensityMaps = function() return {
            { map = 21, filename = "infoLayer_sprayLevel.grle", isBitVector = true },
            { map = 12, filename = "infoLayer_limeLevel.grle", isBitVector = true },
        } end,
    },
}
FS25_precisionFarming = { g_precisionFarming = { soilMap = { bitVectorMap = 7 } } }
local saving = false
g_savegameController = { getIsSaving = function() return saving end }
getBitVectorMapSize = function(id) return 4096, 4096 end
getDensityMapFilename = function() return "densityMap_weed.gdm" end

local calls, pendingCb = {}, nil
local function save(fn, id, path)
    calls[#calls + 1] = { fn = fn, id = id, path = path }
    if path ~= nil then disk[path] = string.rep("x", 100) end
    clock = clock + 0.002
    return true
end
saveBitVectorMapToFile = function(id, path) return save("bitVector", id, path) end
saveDensityMapToFile = function(id, path) return save("sync", id, path) end
prepareSaveDensityMapToFile = function(id, path) calls[#calls + 1] = { fn = "prepare", id = id, path = path }; disk[path] = string.rep("x", 100) end
savePreparedDensityMapToFile = function(id, cb, target)
    calls[#calls + 1] = { fn = "savePrepared", id = id }
    pendingCb = function(ok) target[cb](target, ok) end
end

local function tick(n)
    local running
    for _ = 1, n or 1 do running = FarmMonitor:tickSoilProbe(16) end
    return running
end
local function probeJSON()
    for i = #written, 1, -1 do
        if written[i].path == "MEM/soilDump/probe.json" then return written[i].data end
    end
end

-- 1. Nothing during the first 15 s of the session, nor while the game saves.
eq(tick(900), false, "no probe in the first 15 s")
eq(#calls, 0, "no call before the delay")
saving = true
eq(tick(100), false, "no probe while the game saves")
saving = false

-- 2. One engine call per frame, every handle, folder and call.
eq(tick(), true, "the probe starts")
eq(#calls, 0, "the first frame only resolves the handles")
tick()
eq(#calls, 1, "one save per frame")
eq(calls[1].fn .. ":" .. calls[1].id .. ":" .. calls[1].path, "bitVector:7:MEM/soilDump/probe_known_untouched.grle",
    "the known-good PF map first, never opened")
tick(); tick()
eq(calls[2].path, "MEM/soilDump/probe_known_rb.grle", "then the known map for the old read-back")
eq(calls[3].path, "MEM/soilDump/probe_known_r.grle", "then for a plain read")
tick(); tick(); tick()
eq(calls[4].id .. ":" .. calls[4].path, "11:MEM/soilDump/probe_spray_data.grle", "spray, getDensityMapData handle")
eq(calls[5].id .. ":" .. calls[5].path, "11:MEM/pfLive/probe_spray_data.grle", "the same into pfLive/")
eq(calls[6].id .. ":" .. calls[6].path, "21:MEM/soilDump/probe_spray_list.grle", "spray, getDensityMaps handle")
tick()
eq(calls[7].fn .. ":" .. calls[7].path, "sync:MEM/soilDump/probe_weed_sync.gdm", "weed, synchronous")
tick()
eq(calls[8].fn .. ":" .. calls[8].path, "prepare:MEM/soilDump/probe_weed_prepared.gdm", "weed, prepared")
eq(calls[9].fn, "savePrepared", "and saved in the same frame")
eq(tick(30), true, "waits for the callback")
pendingCb(true)

-- 3. Read-backs 1 s and 5 s after the last save, then probe.json.
tick(400)
local p = probeJSON()
eq(p ~= nil, true, "probe.json written")
eq(FarmMonitor.soilProbe, nil, "the probe is over")
local untouched = { "probe_known_untouched.grle", "probe_spray_data.grle", "probe_spray_list.grle",
    "probe_weed_sync.gdm", "probe_weed_prepared.gdm" }
for _, f in ipairs(untouched) do
    local n = 0
    for _, o in ipairs(opens) do if o.path == "MEM/soilDump/" .. f then n = n + 1 end end
    eq(n, 0, f .. " is never opened by the mod")
end
eq(p and p.steps.known_rb.rb0.opened, true, "the old read-back opened the file")
eq(p and p.steps.known_r.r0, 100, "plain read right after the save")
eq(p and p.r1, 100, "plain read 1 s later")
eq(p and p.r5, 100, "plain read 5 s later")
eq(p and p.verdict.readSafe, true, "a plain read keeps the file whole")
eq(p and p.verdict.rbTruncates, true, "the old read-back truncated its file")
eq(FarmMonitor.soilReadSafe, true, "the dump may read back")
eq(p and p.info.ids.sprayData, 11, "spray handle from getDensityMapData")
eq(p and p.info.ids.sprayList, 21, "spray handle from getDensityMaps")
eq(p and p.info.spraySameHandle, false, "the two differ here")
eq(p and p.info.knownSource, "pf.soilMap", "known-good source")
eq(p and p.info.weedEngineFile, "densityMap_weed.gdm", "the weed map's own file name")
eq(p and #p.info.densityMaps, 2, "the ground system's map list")
eq(p and p.steps.weed_prepared.callback, "true", "the prepared save called back")
eq(p and p.steps.weed_prepared.callbackInsideSaveCall, false, "after the save call returned")
eq(p and p.savegameId, "sg1", "savegame")

-- 4. Once per savegame.
calls = {}
eq(tick(2000), false, "no second probe for the same savegame")
eq(#calls, 0, "no call")

-- 5. A plain read that truncates: no read-back verdict for the dump, and the
-- rb file is not read at all.
FarmMonitor.savegameId = "sg2"
FarmMonitor.soilReadSafe = nil
written, opens, calls = {}, {}, {}
rbTruncates = false
local plainOpen = io.open
local reads = 0
io.open = function(path, mode)
    if mode == "r" and path == "MEM/soilDump/probe_known_r.grle" then
        reads = reads + 1
        if reads > 1 then disk[path] = "" end -- the first read truncated it
    end
    return plainOpen(path, mode)
end
tick(20)
pendingCb(true)
tick(400)
p = probeJSON()
eq(p and p.r1, 0, "the second read finds the file emptied")
eq(p and p.verdict.readSafe, false, "a plain read is not safe")
eq(FarmMonitor.soilReadSafe, false, "the dump will not read back")
eq(p and p.rbThenR, nil, "the rb file is not read")
eq(p and p.verdict.rbTruncates, nil, "no verdict on the old read-back")
io.open = realOpen

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
