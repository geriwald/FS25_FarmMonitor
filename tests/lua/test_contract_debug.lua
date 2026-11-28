-- Run from the repository root: lua5.1 tests/lua/test_contract_debug.lua
-- Checks the one-shot contracts diagnostic dump (contractDebug.json) against
-- mock objects: mission types and rates, available missions with the game's
-- own reward, work area type names, and per-tool working speed and areas.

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

WorkAreaType = { PLOW = 3, CULTIVATOR = 4, SPRAYER = 7 }
AbstractMission = { VEHICLE_USE_COST = 1500 }
g_workAreaTypeManager = { workAreaTypes = { { name = "PLOW" }, { name = "CULTIVATOR" } },
    getWorkAreaTypeNameByIndex = function(_, i) return ({ [3] = "PLOW", [4] = "CULTIVATOR", [7] = "SPRAYER" })[i] end }

local field = { getAreaHa = function() return 3.25 end, getId = function() return 58 end }
local plow = {
    status = 0, farmId = nil, field = field,
    workAreaTypes = { [3] = true },
    vehiclesToLoad = { { filename = "data/vehicles/lemken/juwel8.xml" } },
    getMissionTypeName = function() return "plowMission" end,
    getReward = function() return 10920 end,
    getVehicleCosts = function() return 2100 end,
}
local rocks = {
    status = 0,
    getMissionTypeName = function() return "destructibleRockMission" end,
    getReward = function() return 2200 end,
    getVehicleCosts = function() error("no vehicles") end,
}
local taken = { status = 1, farmId = 1, getMissionTypeName = function() return "mowMission" end, getReward = function() return 1 end }
g_missionManager = {
    missionTypes = { { name = "plowMission", data = { rewardPerHa = 2800, maxNumInstances = 2 } } },
    getMissions = function() return { plow, rocks, taken } end,
}

local function tool(name, speedLimit, areas, extra)
    local v = { rootNode = 1, getName = function() return name end, typeName = "implement",
        speedLimit = speedLimit, getSpeedLimit = function() return speedLimit, true end,
        spec_workArea = { workAreas = areas }, ownerFarmId = 1, configFileName = name .. ".xml" }
    for k, x in pairs(extra or {}) do v[k] = x end
    return v
end
local cultivator = tool("Finer 6 SL", 15, { { type = 4, workWidth = 6, functionName = "processCultivatorArea" } })
local sprayer = tool("R732i", 30, { { type = 7, workWidth = 24 } }, { spec_sprayer = { usageScale = { workingWidth = 24, default = 1 } } })
local trailer = { rootNode = 2, getName = function() return "Trailer" end, ownerFarmId = 1 }
local foreign = tool("Other farm plow", 12, { { type = 3, workWidth = 4 } }, { ownerFarmId = 2 })
g_currentMission = {
    getFarmId = function() return 1 end,
    missionInfo = { economicDifficulty = 1 },
    vehicleSystem = { vehicles = { cultivator, sprayer, trailer, foreign } },
    placeableSystem = { placeables = { {} } },
}
g_storeManager = { getItemByXMLFilename = function(_, f) return { specs = { speedLimit = 15, workingWidth = 6 }, xmlFilename = f } end }

local d = FarmMonitor:collectContractDebug()
eq(d.economicDifficulty, 1, "economic difficulty")
eq(d.vehicleUseCost, 1500, "vehicle use cost constant")
eq(d.workAreaTypeClass.PLOW, 3, "work area type constants")
eq(d.workAreaTypeNames["3"], "PLOW", "work area type name lookup")
eq(d.workAreaTypeNames["7"], "SPRAYER", "work area type name of the sprayer")
eq(d.missionTypes["1"].data.rewardPerHa, 2800, "mission type rate")

eq(#d.missions, 2, "only missions still open to the player")
local m = d.missions[1]
eq(m.type, "plowMission", "mission type name")
eq(m.reward, 10920, "game's own reward")
eq(m.vehicleCosts, 2100, "lease cost")
eq(m.farmlandId, 58, "field id")
eq(m.areaHa, 3.25, "field area")
eq(m.workAreaTypes["3"], true, "accepted work area types")
eq(m.vehiclesToLoad["1"].filename, "data/vehicles/lemken/juwel8.xml", "leased vehicles")
eq(d.missions[2].reward, 2200, "non-field mission reward")
eq(d.missions[2].vehicleCosts, nil, "failing getter gives nil, not a crash")

eq(#d.tools, 2, "only own vehicles with working areas")
local c = d.tools[1]
eq(c.name, "Finer 6 SL", "tool name")
eq(c.speedLimit, 15, "speed limit field")
eq(c.getSpeedLimit, 15, "speed limit getter")
eq(c.workAreas["1"].type, 4, "work area type index")
eq(c.workAreas["1"].typeName, "CULTIVATOR", "work area type name")
eq(c.workAreas["1"].workWidth, 6, "work area width")
eq(c.storeSpecs.speedLimit, 15, "store spec speed limit")
eq(d.tools[2].sprayer.usageScale.workingWidth, 24, "sprayer spec")

-- One write per session, once placeables exist.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.contractDebug = "/out/contractDebug.json"
FarmMonitor.contractDebugExported = false
FarmMonitor:exportContractDebug()
eq(#written, 1, "written once")
eq(written[1].path, "/out/contractDebug.json", "debug path")
eq(FarmMonitor.contractDebugExported, true, "flag set")
g_currentMission.placeableSystem.placeables = {}
FarmMonitor.contractDebugExported = false
FarmMonitor:exportContractDebug()
eq(#written, 1, "nothing written before placeables load")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
