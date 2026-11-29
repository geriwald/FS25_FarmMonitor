-- Run from the repository root: lua5.1 tests/lua/test_fruit_growth_export.lua
-- fruitTypes.json carries, per fruit, the periods it may be sown in
-- (FruitTypeDesc:getIsPlantableInPeriod with the savegame's growth mode), its
-- seasonal growth (getSeasonalGrowthData().periods[p].growthMapping) and its
-- harvest transitions (harvestTransitions), as [from, to] pairs; and the
-- growth mode at the top.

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

GrowthMode = { SEASONAL = 1, DAILY = 2, DISABLED = 3 }
local periods = {}
for p = 1, 12 do periods[p] = { growthMapping = {} } end
periods[1].growthMapping = { [1] = 2, [3] = 2 }
local rice = { name = "RICE", fillType = { title = "Rice" }, harvestTransitions = { [5] = 7 } }
function rice:getIsPlantableInPeriod(mode, p) return mode == GrowthMode.SEASONAL and (p == 2 or p == 3) end
function rice:getSeasonalGrowthData() return { periods = periods } end
local plain = { name = "WHEAT", fillType = { title = "Wheat" } }

g_currentMission = { missionInfo = { growthMode = GrowthMode.SEASONAL } }
local written
FarmMonitor.writeJSON = function(_, _, data) written = data end
g_fruitTypeManager = { fruitTypes = { rice, plain } }
FarmMonitor:exportFruitTypes()
eq(written and written.growthMode, 1, "growth mode")
eq(written and written.seasonal, true, "seasonal growth")
local r, w
for _, e in ipairs(written.fruitTypes) do if e.name == "RICE" then r = e else w = e end end
eq(#r.plantablePeriods, 2, "two sowing periods")
eq(r.plantablePeriods[1], 2, "April")
eq(#r.growthUpdates, 12, "one list per period")
eq(#r.growthUpdates[1], 2, "two updates in March")
eq(r.growthUpdates[1][1][1] .. ">" .. r.growthUpdates[1][1][2], "1>2", "sorted by state")
eq(#r.growthUpdates[2], 0, "none in April")
eq(r.harvestTransitions[1][1] .. ">" .. r.harvestTransitions[1][2], "5>7", "harvest transition")
eq(w.plantablePeriods, nil, "no API: no sowing periods")
eq(w.growthUpdates, nil, "no API: no growth")

-- A failing game call leaves the field out rather than the file.
function rice:getSeasonalGrowthData() error("boom") end
FarmMonitor:exportFruitTypes()
for _, e in ipairs(written.fruitTypes) do if e.name == "RICE" then r = e end end
eq(r.growthUpdates, nil, "growth left out on error")
eq(#r.plantablePeriods, 2, "sowing periods kept")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
