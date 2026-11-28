-- Run from the repository root: lua5.1 tests/lua/test_player_made_fields.lua
-- Crop of the fields the player made: an owned farmland without a Field
-- object is sampled on an 8 m grid; the majority crop and stage win, empty
-- cells are ignored (spec: docs/specs/2026-11-28-map-crop-layer-design.md).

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

-- A 64 m terrain (8 x 8 cells of 8 m), world coordinates -32..32.
-- Farmland 55 (own, no Field) covers x < 0; farmland 51 (own, with a Field)
-- covers x >= 0 and z < 0; farmland 60 (another farm) the rest.
local function farmlandAt(x, z)
    if x < 0 then return 55 end
    if z < 0 then return 51 end
    return 60
end
local WHEAT, BARLEY = 2, 3
-- Farmland 55, 8 rows of cells: 4 empty, 1 of barley, 3 of wheat (2 at
-- stage 4, 1 at stage 5). Empty cells outnumber the wheat but do not count.
local function fruitAt(x, z)
    if x >= 0 then return WHEAT, 4 end
    if z < 0 then return 0, 0 end
    if z < 8 then return BARLEY, 2 end
    if z < 24 then return WHEAT, 4 end
    return WHEAT, 5
end

local function fruitType(name, title)
    return {
        name = name, fillType = { title = title },
        minHarvestingGrowthState = 6, maxHarvestingGrowthState = 7,
        getIsHarvestReady = function(_, s) return s >= 6 and s <= 7 end,
        getIsPreparable = function() return false end,
        getIsCut = function(_, s) return s == 9 end,
        getIsWithered = function(_, s) return s == 8 end,
    }
end
g_fruitTypeManager = { getFruitTypeByIndex = function(_, i)
    return ({ [WHEAT] = fruitType("WHEAT", "Wheat"), [BARLEY] = fruitType("BARLEY", "Barley") })[i]
end }
FSDensityMapUtil = { getFruitTypeIndexAtWorldPos = function(x, z) return fruitAt(x, z) end }
g_farmlandManager = {
    farmlands = {
        [55] = { id = 55, name = "55", farmId = 1, showOnFarmlandsScreen = true, areaInHa = 4.66 },
        [51] = { id = 51, name = "51", farmId = 1, showOnFarmlandsScreen = true, field = {} },
        [60] = { id = 60, name = "60", farmId = 2, showOnFarmlandsScreen = true },
    },
    getFarmlandIdAtWorldPosition = function(_, x, z) return farmlandAt(x, z) end,
}
g_currentMission = { terrainSize = 64, getFarmId = function() return 1 end }

local list = FarmMonitor:collectPlayerMadeFields()
eq(#list, 1, "only the own farmland without a Field")
local f = list[1]
eq(f.farmlandId, 55, "farmland id")
eq(f.id, "55", "id as fields.json")
eq(f.owned, true, "owned")
eq(f.playerMade, true, "playerMade flag")
eq(f.fruitType, "WHEAT", "majority crop, empty cells ignored")
eq(f.fruitTitle, "Wheat", "crop title")
eq(f.growthStage, 4, "majority stage of that crop")
eq(f.harvestReady, false, "state from the fruit type")
eq(f.area, 4.66, "farmland area")
eq(f.cx < 0, true, "centre inside the farmland")
eq(f.polygon, nil, "no polygon")

-- Map fields take the same majority as player-made ones, rather than the
-- crop at their centre (field 53 read WHEAT at its centre while the game
-- saved OAT ready, 2026-11-28). Farmland 51 has a Field: wheat at stage 4
-- everywhere on its cells.
local idx, gs = FarmMonitor:farmlandMajorityFruit(51)
eq(idx, WHEAT, "majority crop of a map field's farmland")
eq(gs, 4, "its majority stage")
eq(FarmMonitor:farmlandMajorityFruit(60), nil, "farmlands of other farms are not sampled")

-- collectFields: field 51's centre reads barley, its cells are wheat; the
-- majority wins.
g_farmlandManager.farmlands[51].field = {
    getCenterOfFieldWorldPosition = function() return 16, -16 end,
    areaHa = 0.1,
}
local centreRead = FSDensityMapUtil.getFruitTypeIndexAtWorldPos
FSDensityMapUtil.getFruitTypeIndexAtWorldPos = function(x, z)
    if x == 16 and z == -16 then return BARLEY, 2 end
    return centreRead(x, z)
end
local ok, fields = pcall(FarmMonitor.collectFields, FarmMonitor)
eq(ok, true, "collectFields runs: " .. tostring(fields))
if ok then
    local f51
    for _, f in ipairs(fields) do if f.farmlandId == 51 then f51 = f end end
    eq(f51 and f51.fruitType, "WHEAT", "map field: majority crop, not the centre")
    eq(f51 and f51.growthStage, 4, "map field: majority stage")
end
FSDensityMapUtil.getFruitTypeIndexAtWorldPos = centreRead

-- A player-made farmland with only empty cells has no crop.
FSDensityMapUtil.getFruitTypeIndexAtWorldPos = function(x, z) if x < 0 then return 0, 0 end return WHEAT, 4 end
FarmMonitor.playerMadeCells = nil
local empty = FarmMonitor:collectPlayerMadeFields()
eq(#empty, 1, "still listed")
eq(empty[1].fruitType, "", "no crop on empty ground")

-- The farmland grid is scanned once per set of target farmlands.
local scans = 0
g_farmlandManager.getFarmlandIdAtWorldPosition = function(_, x, z) scans = scans + 1; return farmlandAt(x, z) end
FarmMonitor.playerMadeCells = nil
FarmMonitor:collectPlayerMadeFields()
local first = scans
FarmMonitor:collectPlayerMadeFields()
eq(scans, first, "farmland grid cached between exports")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
