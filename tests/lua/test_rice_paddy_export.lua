-- Run from the repository root: lua5.1 tests/lua/test_rice_paddy_export.lua
-- Rice paddies: the fruit types that the game sows only on a given field type
-- (FruitTypeDesc.seedRequiredFieldType, RICE for rice and long grain rice),
-- and the rice paddy area of each of the farm's farmlands, read with the
-- sowing machine's own check (FSDensityMapUtil.getFieldTypeAtWorldPos).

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

FieldType = { DEFAULT = 1, RICE = 2 }
FieldDensityMap = { FIELD_TYPE = "FIELD_TYPE" }

-- Fruit types: the name of the field type a crop needs, "" for none.
eq(FarmMonitor.requiredFieldTypeName({ seedRequiredFieldType = FieldType.RICE }), "RICE", "rice needs a paddy")
eq(FarmMonitor.requiredFieldTypeName({}), "", "wheat needs no field type")
eq(FarmMonitor.requiredFieldTypeName({ seedRequiredFieldType = 9 }), "9", "unknown value kept as a number")

local written
FarmMonitor.writeJSON = function(_, _, data) written = data end
local function ft(name, req)
    return { name = name, fillType = { title = name }, seedRequiredFieldType = req }
end
g_fruitTypeManager = { fruitTypes = { ft("WHEAT"), ft("RICELONGGRAIN", FieldType.RICE) } }
FarmMonitor:exportFruitTypes()
local byName = {}
for _, e in ipairs(written and written.fruitTypes or {}) do byName[e.name] = e end
eq(byName.RICELONGGRAIN and byName.RICELONGGRAIN.requiredFieldType, "RICE", "fruitTypes.json: long grain rice")
eq(byName.WHEAT and byName.WHEAT.requiredFieldType, "", "fruitTypes.json: wheat, written empty")

-- Farmlands on a 64 m terrain (8 x 8 cells of 8 m): 55 covers x < 0, 51 the
-- rest. A paddy covers x < -16 (2 columns of 8 cells, 16 cells of 64 m²).
g_farmlandManager = {
    farmlands = {
        [55] = { id = 55, name = "55", farmId = 1, showOnFarmlandsScreen = true, areaInHa = 0.2 },
        [51] = { id = 51, name = "51", farmId = 1, showOnFarmlandsScreen = true, field = {} },
    },
    getFarmlandIdAtWorldPosition = function(_, x) return x < 0 and 55 or 51 end,
}
local layer = { "map", 0, 2 }
g_currentMission = { terrainSize = 64, getFarmId = function() return 1 end,
    fieldGroundSystem = { getDensityMapData = function(_, id)
        if id == FieldDensityMap.FIELD_TYPE then return layer[1], layer[2], layer[3] end
    end } }
FSDensityMapUtil = {
    getFruitTypeIndexAtWorldPos = function() return 0, 0 end,
    getFieldTypeAtWorldPos = function(x) return x < -16 and FieldType.RICE or FieldType.DEFAULT end,
}
FarmMonitor.playerMadeCells = nil

eq(FarmMonitor:farmlandRicePaddyHa(55), 0.1, "16 cells of 64 m² = 0.1 ha")
eq(FarmMonitor:farmlandRicePaddyHa(51), 0, "no paddy on farmland 51")

local list = FarmMonitor:collectPlayerMadeFields()
eq(list[1] and list[1].ricePaddyHa, 0.1, "playerMadeFields carry the paddy area")

-- A map without the field type layer has no paddy; a game without the API
-- leaves the area unknown.
layer = {}
eq(FarmMonitor:farmlandRicePaddyHa(55), 0, "no field type layer: no paddy")
FieldType = nil
eq(FarmMonitor:farmlandRicePaddyHa(55), nil, "no FieldType: unknown")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
