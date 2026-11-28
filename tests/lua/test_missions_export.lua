-- Run from the repository root: lua5.1 tests/lua/test_missions_export.lua
-- Checks the contracts exports: missions.json (open contracts with the
-- game's own reward and lease cost) and the per-tool work info added to
-- vehicleMeta.json (working speed, work area types, spray fill types).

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

-- Indices and names as in the in-game dump of 2026-11-28.
local areaNames = { [4] = "CULTIVATOR", [10] = "MOWER", [11] = "PLOW", [18] = "SPRAYER", [24] = "DEFAULT", [25] = "AUXILIARY" }
g_workAreaTypeManager = { getWorkAreaTypeNameByIndex = function(_, i) return areaNames[i] end }
local fillNames = { [145] = "FERTILIZER", [149] = "LIME", [146] = "LIQUIDFERTILIZER", [150] = "HERBICIDE" }
g_fillTypeManager = { getFillTypeNameByIndex = function(_, i) return fillNames[i] end }
MissionStatus = { CREATED = 1, RUNNING = 2 }

-- getToolWorkInfo -----------------------------------------------------------
local mower = { speedLimit = 22, spec_workArea = { workAreas = {
    { type = 25, workWidth = 1.5 }, { type = 10, workWidth = 3.9 }, { type = 10, workWidth = 3.9 } } } }
local info = FarmMonitor:getToolWorkInfo(mower)
eq(info.workSpeed, 22, "mower working speed is its speed limit")
eq(#info.workAreaTypes, 1, "auxiliary areas are left out, duplicates merged")
eq(info.workAreaTypes[1], "MOWER", "mower work area type")
eq(info.sprayFillTypes, nil, "no spray fill types without a sprayer")

local sprayer = { speedLimit = 12, spec_workArea = { workAreas = { { type = 18, workWidth = 24 } } },
    spec_sprayer = { supportedSprayTypes = { 150, 146 } } }
info = FarmMonitor:getToolWorkInfo(sprayer)
eq(info.workAreaTypes[1], "SPRAYER", "sprayer work area type")
eq(#info.sprayFillTypes, 2, "sprayer fill types")
eq(info.sprayFillTypes[1], "HERBICIDE", "spray fill types sorted by name (1)")
eq(info.sprayFillTypes[2], "LIQUIDFERTILIZER", "spray fill types sorted by name (2)")

eq(FarmMonitor:getToolWorkInfo({ speedLimit = 40 }), nil, "no work info for a vehicle without working areas")

-- collectMissions -----------------------------------------------------------
local field8 = { getId = function() return 8 end, getAreaHa = function() return 1.9588989437971 end }
local cultivate = { uniqueId = "mission-c8", status = 1, field = field8, workAreaTypes = { [4] = true },
    endDate = { endDay = 8, endDayTime = 86399999 },
    vehiclesToLoad = { { filename = "data/vehicles/x/series8000/series8000.xml" }, { filename = "data/vehicles/y/tga560.xml" } },
    getMissionTypeName = function() return "cultivateMission" end,
    getReward = function() return 5406.5610848801 end,
    getVehicleCosts = function() return 400 end }
local rocks = { uniqueId = "mission-r", status = 1, endDate = { endDay = 8, endDayTime = 43200000 },
    getMissionTypeName = function() return "destructibleRockMission" end,
    getReward = function() return 2200 end,
    getVehicleCosts = function() error("broken") end }
local running = { uniqueId = "mission-run", status = 2, farmId = 1, getMissionTypeName = function() return "mowMission" end }
g_missionManager = { getMissions = function() return { cultivate, rocks, running } end }
g_storeManager = { getItemByXMLFilename = function(_, f)
    if f:find("series8000") then return { name = "8R 410" } end
    return nil
end }
g_currentMission = { environment = { currentMonotonicDay = 7, dayTime = 45000000 } }
FarmMonitor.savegameId = "S"

local doc = FarmMonitor:collectMissions()
eq(doc.gameDay, 7, "current game day")
eq(doc.dayTime, 45000000, "current day time")
eq(#doc.missions, 2, "only contracts still open to the player")
local m = doc.missions[1]
eq(m.uniqueId, "mission-c8", "unique id")
eq(m.type, "cultivateMission", "type")
eq(m.farmlandId, 8, "field id")
eq(m.areaHa, 1.9588989437971, "field area, unrounded")
eq(m.reward, 5406.5610848801, "the game's reward")
eq(m.leaseCost, 400, "the game's lease cost")
eq(m.endDay, 8, "end day")
eq(m.endDayTime, 86399999, "end day time")
eq(m.workAreaTypes[1], "CULTIVATOR", "accepted work area types by name")
eq(m.leaseVehicles[1].name, "8R 410", "leased machine name from the store")
eq(m.leaseVehicles[2].name, "tga560", "leased machine name from the file when the store has none")
local r = doc.missions[2]
eq(r.farmlandId, nil, "no field for a rock contract")
eq(r.leaseCost, 0, "a failing getter gives 0, not a crash")
eq(r.reward, 2200, "rock contract reward")

-- Leased machines: working width and speed from the store specs ---------------
g_storeManager = { getItemByXMLFilename = function(_, f)
    if f:find("juwel") then return { name = "Juwel 8", categoryName = "PLOWS", specs = { workingWidth = 2.5, speedLimit = 12 } } end
    if f:find("lazy") then return { name = "Lazy plough" } end
    if f:find("tractor") then return { name = "Tractor", specs = { power = 300, maxSpeed = 50 } } end
    return nil
end }
StoreItemUtil = { loadSpecsFromXML = function(item) item.specs = { workingWidth = { width = 4 }, speedLimit = 10 } end }
local savedManager = g_missionManager
local plow = { uniqueId = "p", status = 1, field = field8, workAreaTypes = {},
    vehiclesToLoad = { { filename = "a/tractor.xml" }, { filename = "b/juwel8.xml" }, { filename = "c/lazy.xml" } },
    getMissionTypeName = function() return "plowMission" end, getReward = function() return 3000 end, getVehicleCosts = function() return 600 end }
g_missionManager = { getMissions = function() return { plow } end }
doc = FarmMonitor:collectMissions()
local lv = doc.missions[1].leaseVehicles
eq(lv[1].workWidth, nil, "a tractor has no working width")
eq(lv[2].name, "Juwel 8", "leased plough name")
eq(lv[2].workWidth, 2.5, "leased plough width from the store specs")
eq(lv[2].workSpeed, 12, "leased plough speed from the store specs")
eq(lv[2].category, "PLOWS", "leased plough shop category, for its function badge")
eq(lv[3].category, nil, "no category when the store item has none")
eq(lv[3].workWidth, 4, "specs loaded on demand, width given as a table")
eq(lv[3].workSpeed, 10, "specs loaded on demand, speed")
g_missionManager = savedManager

-- leaseOrigin: where the game spawns leased machines (storeSpawnPlaces) --------
eq(doc.leaseOrigin, nil, "no lease origin without store spawn places")
g_currentMission.storeSpawnPlaces = { { startX = -12.5, startY = 80, startZ = -60.25 }, { startX = 1, startZ = 2 } }
doc = FarmMonitor:collectMissions()
eq(doc.leaseOrigin ~= nil and doc.leaseOrigin.x, -12.5, "lease origin x from the first spawn place")
eq(doc.leaseOrigin ~= nil and doc.leaseOrigin.z, -60.25, "lease origin z from the first spawn place")
g_currentMission.storeSpawnPlaces = { { x = 3, z = 4 } }
doc = FarmMonitor:collectMissions()
eq(doc.leaseOrigin ~= nil and doc.leaseOrigin.x, 3, "lease origin from x/z when start fields are absent")
g_currentMission.storeSpawnPlaces = nil

-- collectAndSave writes missions.json -----------------------------------------
getDate = function() return "2026-11-28T20:30:00" end
g_modIsLoaded = {}
g_currentMission.getFarmId = function() return 1 end
FarmMonitor.paths = { silos = "s", productions = "p", husbandries = "h", goods = "g", missions = "missions.json" }
for _, f in ipairs({ "collectSilos", "collectProductions", "collectHusbandries", "collectGoods" }) do
    FarmMonitor[f] = function() return FarmMonitor.arr() end
end
local written = {}
FarmMonitor.writeJSON = function(_, path, data) written[path] = data end
FarmMonitor:collectAndSave()
eq(written["missions.json"] ~= nil, true, "missions.json written with the main export")
eq(written["missions.json"] and #written["missions.json"].missions, 2, "missions.json content")
eq(written["g"] ~= nil, true, "goods still written")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
