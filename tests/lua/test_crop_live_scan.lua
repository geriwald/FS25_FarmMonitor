-- Run from the repository root: lua5.1 tests/lua/test_crop_live_scan.lua
-- The live crop state scan (spec: docs/specs/2026-11-30-map-crop-state-live-design.md):
-- 1 m cells of the owned farmlands inside the grown 8 m blocks, packed as
-- plane | state << 7, run-length coded rows, a 4 ms frame budget, one file
-- per full scan, on demand (cropLive token) every cropLiveInterval (10 s by
-- default, exportIntervals.cropLive#seconds), independent of the « Champs »
-- interval.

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

-- A 64 m terrain, world coordinates -32..32. Farmland 3 (own) covers
-- x in [-8, 4) and z in [0, 8); farmland 4 (another farm's) the rest.
local function farmlandAt(x, z)
    if x >= -8 and x < 4 and z >= 0 and z < 8 then return 3 end
    return 4
end
-- Wheat (fruit index 1, plane 6) at state 3 where x < -2, nothing elsewhere.
local WHEAT = { index = 1, name = "WHEAT", terrainDataPlaneIndex = 6 }
local fruitCalls = 0
FSDensityMapUtil = { getFruitTypeIndexAtWorldPos = function(x, z)
    fruitCalls = fruitCalls + 1
    if farmlandAt(x, z) ~= 3 then error("fruit read outside the own farmland") end
    if x < -2 then return 1, 3 end
    return nil, nil
end }
g_fruitTypeManager = { getFruitTypeByIndex = function(_, i) return i == 1 and WHEAT or nil end }
g_farmlandManager = {
    farmlands = { { id = 3, farmId = 1, showOnFarmlandsScreen = true }, { id = 4, farmId = 2, showOnFarmlandsScreen = true } },
    getFarmlandIdAtWorldPosition = function(_, x, z) return farmlandAt(x, z) end,
}
g_currentMission = { terrainSize = 64, isMissionStarted = true, getFarmId = function() return 1 end }
local clock = 0
local tick = 0.0001 -- each clock read costs 0.1 ms
getTimeSec = function() clock = clock + tick; return clock end
createFolder = function() end
FarmMonitor.paths = { outputDir = "MEM/", cropLiveDir = "MEM/cropLive/" }
FarmMonitor.savegameId = "sg2"
FarmMonitor.fieldInterval = 60000

-- Files are caught in memory.
local files, writes = {}, {}
local realOpen = io.open
io.open = function(path, mode)
    if path:sub(1, 4) ~= "MEM/" then return realOpen(path, mode) end
    local buf = {}
    return { write = function(_, ...) for _, s in ipairs({ ... }) do buf[#buf + 1] = s end end,
        close = function() files[path] = table.concat(buf); writes[path] = (writes[path] or 0) + 1 end }
end

-- 1. Packing.
eq(FarmMonitor:cropLivePack(1, 3), 6 + 3 * 128, "plane | state << 7")
eq(FarmMonitor:cropLivePack(nil, nil), 0, "no crop is 0")
eq(FarmMonitor:cropLivePack(9, 2), 0, "an unknown fruit is 0")

-- 2. Run-length coding.
eq(FarmMonitor.cropLiveRLE({ "-", "-", 390, 390, 390, 0, "-" }), "-*2,390*3,0,-", "runs")

-- 3. The job: the own farmland's block (x [-8, 0), z [0, 8)) grown by one
-- block, so cells x [-16, 8) and z [-8, 16) at 1 m: a 24 × 24 box at (16, 24).
local job = FarmMonitor:newCropLiveJob()
eq(job ~= nil, true, "a job for an owned farmland")
eq(job.size, 64, "64 cells per side at 1 m")
eq(job.x0, 16, "box x0"); eq(job.z0, 24, "box z0"); eq(job.w, 24, "box width"); eq(job.h, 24, "box height")

-- 4. A full scan, frame by frame within the budget.
fruitCalls = 0
local frames, maxFrame = 0, 0
repeat
    frames = frames + 1
    local t0 = clock
    local done = FarmMonitor:stepCropLive(job)
    maxFrame = math.max(maxFrame, (clock - t0) * 1000)
until done or frames > 10000
eq(fruitCalls, 96, "only the 12 × 8 own cells are read")
eq(frames >= 4, true, "the scan spreads over frames")
eq(maxFrame <= FarmMonitor.CROP_LIVE_BUDGET_MS + 1, true, "a frame stays near the 4 ms budget (max " .. maxFrame .. " ms)")
local crop = files["MEM/cropLive/crop.json"]
eq(crop ~= nil, true, "crop.json written")
eq(writes["MEM/cropLive/crop.json"], 1, "written once per scan")
crop = crop or ""
eq(crop:match('"savegameId":"([^"]*)"'), "sg2", "savegame id")
eq(tonumber(crop:match('"cell":(%d+)')), 1, "cell size")
eq(tonumber(crop:match('"size":(%d+)')), 64, "size")
eq(tonumber(crop:match('"x0":(%d+)')), 16, "x0 in the file")
local rows = {}
for r in (crop:match('"rows":%[(.*)%]') or ""):gmatch('"([^"]*)"') do rows[#rows + 1] = r end
eq(#rows, 24, "one row per box row")
eq(rows[1], "-*24", "a row outside the farmland is not scanned")
-- Box row 8 is z cell 32, world z [0, 1).
eq(rows[9], "-*8,390*6,0*6,-*4", "wheat at state 3, then no crop, then the other farm's land")
eq(rows[17], "-*24", "z 8 is past the farmland")
local status = files["MEM/cropLive/status.json"] or ""
eq(tonumber(status:match('"cells": *(%d+)')), 96, "status counts the cells read")
eq(tonumber(status:match('"frames": *(%d+)')), frames, "status counts the frames")
eq(status:match('"usPerCell":') ~= nil, true, "status gives the cost per cell")

-- 5. On demand, every cropLiveInterval (10 s), not at the « Champs » interval.
eq(FarmMonitor.cropLiveInterval, 10000, "the crop scan's own cadence defaults to 10 s")
files, writes = {}, {}
FarmMonitor.cropLiveJob = nil
FarmMonitor:tickCropLive(16)
eq(FarmMonitor.cropLiveJob, nil, "no token, no scan")
FarmMonitor:cmdSoilScanSetLayers({ layers = "weed,cropLive" })
eq(FarmMonitor.cropLiveActive, true, "the token turns the scan on")
eq(FarmMonitor.soilActiveLayers.cropLive, nil, "the token is not a soil layer")
FarmMonitor:tickCropLive(16)
eq(FarmMonitor.cropLiveJob ~= nil, true, "the first scan starts at once")
local elapsed = 16
local function runFor(ms)
    local t = 0
    while t < ms do FarmMonitor:tickCropLive(16); t = t + 16; elapsed = elapsed + 16 end
end
runFor(5000)
eq(writes["MEM/cropLive/crop.json"], 1, "the scan finished")
eq(FarmMonitor.cropLiveJob, nil, "no scan until the interval")
runFor(10000 - elapsed - 200)
eq(FarmMonitor.cropLiveJob == nil and writes["MEM/cropLive/crop.json"] == 1, true, "still none just before 10 s")
runFor(232)
eq(FarmMonitor.cropLiveJob ~= nil or writes["MEM/cropLive/crop.json"] == 2, true, "the next scan after 10 s, not after the 60 s « Champs » interval")
eq(tonumber((files["MEM/cropLive/status.json"] or ""):match('"intervalMs": *(%d+)')), 10000, "status gives the crop scan's interval")
-- A scan longer than the interval: the next one starts when it finishes.
FarmMonitor.cropLiveInterval = 50
FarmMonitor.cropLiveJob = nil
FarmMonitor.cropLiveSince = nil
FarmMonitor:tickCropLive(16)
local n = 0
while FarmMonitor.cropLiveJob ~= nil and n < 10000 do FarmMonitor:tickCropLive(16); n = n + 1 end
eq(n * 16 > 50, true, "the scan took longer than the interval")
FarmMonitor:tickCropLive(16)
eq(FarmMonitor.cropLiveJob ~= nil, true, "the next scan starts right after it")
FarmMonitor:cmdSoilScanSetLayers({ layers = "weed" })
eq(FarmMonitor.cropLiveActive, false, "the token gone turns the scan off")
eq(FarmMonitor.cropLiveJob, nil, "a running scan stops")
FarmMonitor:tickCropLive(16)
eq(FarmMonitor.cropLiveJob, nil, "and none starts")

-- 6. No owned farmland, no job.
g_currentMission.getFarmId = function() return 9 end
eq(FarmMonitor:newCropLiveJob(), nil, "nothing owned, nothing to scan")

-- 7. The optional exportIntervals.cropLive#seconds in config.xml.
local xmlInts = {}
fileExists = function() return true end
loadXMLFile = function() return 1 end
getXMLInt = function(_, key) return xmlInts[key] end
getXMLBool = function() return nil end
delete = function() end
FarmMonitor.paths.config = "MEM/config.xml"
xmlInts["farmMonitor.exportIntervals.fields#seconds"] = 60
FarmMonitor:loadConfig()
eq(FarmMonitor.cropLiveInterval, 10000, "absent from config.xml: 10 s")
xmlInts["farmMonitor.exportIntervals.cropLive#seconds"] = 5
FarmMonitor:loadConfig()
eq(FarmMonitor.cropLiveInterval, 5000, "config.xml sets the crop scan interval")
eq(FarmMonitor.fieldInterval, 60000, "and the « Champs » interval stays its own")
-- A freshly written default config does not carry the hidden entry.
fileExists = function() return false end
files = {}
FarmMonitor:loadConfig()
eq(FarmMonitor.cropLiveInterval, 10000, "no config.xml: 10 s")
eq(files["MEM/config.xml"] ~= nil, true, "a default config.xml is written")
eq((files["MEM/config.xml"] or ""):find("cropLive", 1, true), nil, "without the cropLive entry")

io.open = realOpen
print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
