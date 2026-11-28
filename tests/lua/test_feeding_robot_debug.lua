-- Run from the repository root: lua5.1 tests/lua/test_feeding_robot_debug.lua
-- Checks the one-shot feeding robot diagnostic dump against mock objects.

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

-- A robot instance whose class carries methods, with a nested storage,
-- a cycle back to the robot, a function field and a long string.
local RobotClass = {}
RobotClass.__index = RobotClass
function RobotClass:getFillLevel() end
function RobotClass:updateInfo(infoTable)
    table.insert(infoTable, { title = "Silage", text = "12 000 l" })
    table.insert(infoTable, { title = "Straw", text = "3 500 l" })
end
local robot = setmetatable({
    isActive = true,
    capacity = 60000,
    name = string.rep("x", 300),
    onDone = function() end,
    storage = { fillLevels = { [7] = 12000, [9] = 3500 }, deep = { deeper = { deepest = 1 } } },
}, RobotClass)
robot.owner = robot
robot.robot = { recipe = { fillType = 116, ingredients = {
    { fillTypes = { [31] = true }, minPercentage = 0.4, maxPercentage = 0.6, ratio = { value = 0.5 } },
} } }

local d = FarmMonitor:dumpValue(robot, 3)
eq(d.isActive, true, "boolean kept")
eq(d.capacity, 60000, "number kept")
eq(#d.name, 200 + #"…", "long string truncated")
eq(d.onDone, "<function>", "function marked")
eq(d.owner, "<cycle>", "cycle marked")
eq(d.storage.fillLevels["7"], 12000, "nested numeric key stringified")
eq(d.storage.deep.deeper, "<table>", "depth limit marked")
eq(d.__methods[1], "getFillLevel", "class methods listed, sorted")
eq(d.__methods[2], "updateInfo", "second method")

-- Key limit per table.
local wide = {}
for i = 1, 80 do wide["k" .. i] = i end
local w = FarmMonitor:dumpValue(wide, 1)
local count = 0
for k in pairs(w) do if k ~= "__truncated" then count = count + 1 end end
eq(count, FarmMonitor.DEBUG_MAX_KEYS, "keys capped")
eq(w.__truncated, 80 - FarmMonitor.DEBUG_MAX_KEYS, "truncated count")

-- Collection over placeables: only buildings with a robot, plus info rows.
local barn = {
    getUniqueId = function() return "barn-1" end,
    spec_husbandryFeedingRobot = { feedingRobot = robot },
}
local coop = { getUniqueId = function() return "coop-1" end }
local brokenRobot = setmetatable({}, { __index = { updateInfo = function() error("boom") end } })
local broken = {
    getUniqueId = function() return "barn-2" end,
    spec_husbandryFeedingRobot = { feedingRobot = brokenRobot },
}
FarmMonitor.placeableName = function(_, p) return p.getUniqueId() end

local rows = FarmMonitor:collectFeedingRobotDebug({ barn, coop, broken })
eq(#rows, 2, "only robot buildings")
eq(rows[1].uniqueId, "barn-1", "row uniqueId")
eq(rows[1].robot.capacity, 60000, "row robot dump")
eq(#rows[1].info, 2, "info rows")
eq(rows[1].info[1].title, "Silage", "info title")
eq(rows[1].info[1].text, "12 000 l", "info text")
eq(type(rows[2].infoError), "string", "updateInfo error captured")
eq(rows[1].recipe.fillType, 116, "recipe dumped")
eq(rows[1].recipe.ingredients["1"].minPercentage, 0.4, "ingredient fields dumped")
eq(rows[1].recipe.ingredients["1"].ratio.value, 0.5, "recipe dumped four levels deep")
eq(rows[2].recipe, nil, "no recipe when robot has none")

-- The export writes once per session, and waits until placeables are loaded.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.feedingRobotDebug = "/out/feedingRobotDebug.json"
FarmMonitor.savegameId = "save-1"
FarmMonitor.feedingRobotDebugExported = false
g_currentMission = { placeableSystem = { placeables = {} } }
FarmMonitor:exportFeedingRobotDebug()
eq(#written, 0, "nothing written before placeables load")
eq(FarmMonitor.feedingRobotDebugExported, false, "retried while no placeables")
g_currentMission.placeableSystem.placeables = { barn, coop }
FarmMonitor:exportFeedingRobotDebug()
eq(#written, 1, "written once placeables exist")
eq(written[1].path, "/out/feedingRobotDebug.json", "debug path")
eq(written[1].data.savegameId, "save-1", "savegameId in dump")
eq(#written[1].data.robots, 1, "robots in dump")
eq(FarmMonitor.feedingRobotDebugExported, true, "flag set after export")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
