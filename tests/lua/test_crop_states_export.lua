-- Run from the repository root: lua5.1 tests/lua/test_crop_states_export.lua
-- Checks cropStates.json: per fruit, its plane index in the crop density map,
-- its growth state count and the class of each state through the game's
-- own methods, written once per session (spec:
-- docs/specs/2026-11-28-map-crop-state-pixels-design.md).

addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}

dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(actual, expected, label)
    if actual == expected then passes = passes + 1
    else failures = failures + 1; print(string.format("FAIL %s: got %s, want %s", label, tostring(actual), tostring(expected))) end
end

local wheat = { name = "WHEAT", index = 1, numGrowthStates = 8, numStateChannels = 4, terrainDataPlaneIndex = 6 }
function wheat:getIsGrowing(s) return s >= 1 and s <= 7 end
function wheat:getIsHarvestReady(s) return s == 8 end
function wheat:getIsWithered(s) return s == 9 end
function wheat:getIsCut(s) return s == 10 end
function wheat:getIsPreparable() return false end
local noPlane = { name = "DECO", index = 2, numStateChannels = 4 }
g_fruitTypeManager = { fruitTypes = { wheat, noPlane } }

local d = FarmMonitor:collectCropStates()
eq(#d.fruits, 1, "only fruits with a plane index")
local w = d.fruits[1]
eq(w.name, "WHEAT", "name")
eq(w.plane, 6, "plane index")
eq(w.numGrowthStates, 8, "growth states")
eq(w.classes["0"], "empty", "state 0")
eq(w.classes["7"], "growing", "growing")
eq(w.classes["8"], "harvestReady", "ready")
eq(w.classes["9"], "withered", "withered")
eq(w.classes["10"], "cut", "cut")
eq(w.classes["11"], "unknown", "beyond the states")

local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, path) end
FarmMonitor.paths.cropStates = "/out/cropStates.json"
FarmMonitor.cropStatesExported = false
g_fruitTypeManager = { fruitTypes = {} }
FarmMonitor:exportCropStates()
eq(#written, 0, "nothing before the fruit types load")
g_fruitTypeManager = { fruitTypes = { wheat } }
FarmMonitor:exportCropStates()
eq(written[1], "/out/cropStates.json", "written once fruit types exist")
eq(FarmMonitor.cropStatesExported, true, "once per session")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
