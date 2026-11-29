-- Run from the repository root: lua5.1 tests/lua/test_stone_pickable_export.lua
-- Stones a stone picker can pick now (fields.json stonePickablePct) and stones
-- under grass (stoneGrassPct). FS22 FSDensityMapUtil.updateStonePickerArea,
-- called the same way by FS25's StonePicker.lua: the picker takes stone
-- levels 2-4, only where the ground type is STUBBLE_TILLAGE, CULTIVATED,
-- SEEDBED or PLOWED. Sown ground, rolled seedbed, crops and grass are left.
-- Field 53 (Géraud, 2026-11-29): grass full of stones, 184 kg picked.
addModEventListener = function() end
Class = function(_, base) return { __index = base } end
InitEventClass = function() end
Event = {}
MathUtil = { round = function(v) return math.floor(v + 0.5) end }
dofile("FS25_FarmMonitor/FarmMonitor.lua")

local failures, passes = 0, 0
local function eq(a, b, label)
    if a == b then passes = passes + 1 else failures = failures + 1; print(("FAIL %s: got %s, want %s"):format(label, tostring(a), tostring(b))) end
end

-- FS22 FieldGroundType numbering. The map stores another value per type
-- (getFieldGroundValue), here type * 2, to prove that the mapping is used.
FieldGroundType = { NONE = 0, STUBBLE_TILLAGE = 1, CULTIVATED = 2, SEEDBED = 3, PLOWED = 4,
    ROLLED_SEEDBED = 5, SOWN = 7, HARVEST_READY = 12, GRASS = 14, GRASS_CUT = 15 }
local G = function(name) return FieldGroundType[name] * 2 end
FieldDensityMap = { GROUND_TYPE = "GROUND_TYPE" }
DensityValueCompareType = { EQUAL = 1 }
g_terrainNode = 1

-- A fake field of ten cells: the stone level and the ground value of each.
local cells
DensityMapModifier = { new = function(mapId) return {
    map = mapId,
    executeGet = function(_, ...)
        local hit = 0
        for _, c in ipairs(cells) do
            local ok = true
            for _, f in ipairs({ ... }) do
                if c[f.map] ~= f.value then ok = false end
            end
            if ok then hit = hit + 1 end
        end
        return hit, hit, #cells
    end,
} end }
DensityMapFilter = { new = function(modifier) return {
    map = modifier.map,
    setValueCompareParams = function(self, _, v) self.value = v end,
} end }
local field = { getDensityMapPolygon = function() return { applyToModifier = function() end } end }

local fgs = {
    getDensityMapData = function(_, id) if id == "GROUND_TYPE" then return "ground", 0, 4 end end,
    getFieldGroundValue = function(_, t) return t * 2 end,
}
local samplers = {
    stone = (function()
        local m = DensityMapModifier.new("stone")
        return { modifier = m, filter = DensityMapFilter.new(m) }
    end)(),
    ground = FarmMonitor.buildGroundSampler(fgs),
}
eq(samplers.ground ~= nil, true, "a ground sampler on the ground type map")

-- Grass full of stones (field 53): nothing to pick.
cells = {}
for i = 1, 10 do cells[i] = { stone = (i <= 6) and 3 or 0, ground = G("GRASS") } end
local pick, grass = FarmMonitor.stonePickShares(field, samplers)
eq(pick, 0, "grass: no stone can be picked")
eq(grass, 60, "grass: 60 % of the field has stones under grass")

-- Worked soil: cultivated, ploughed, seedbed and stubble tillage all count.
cells = {
    { stone = 2, ground = G("CULTIVATED") }, { stone = 3, ground = G("PLOWED") },
    { stone = 4, ground = G("SEEDBED") },    { stone = 2, ground = G("STUBBLE_TILLAGE") },
    { stone = 1, ground = G("CULTIVATED") }, -- hidden stones: not pickable
    { stone = 5, ground = G("CULTIVATED") }, -- already picked
    { stone = 3, ground = G("SOWN") },       -- sown: left
    { stone = 3, ground = G("ROLLED_SEEDBED") },
    { stone = 3, ground = G("HARVEST_READY") },
    { stone = 2, ground = G("GRASS_CUT") },
}
pick, grass = FarmMonitor.stonePickShares(field, samplers)
eq(pick, 40, "levels 2-4 on the four sowable ground types")
eq(grass, 10, "cut grass counts as grass")

-- A game without FieldGroundType or without the ground map: unknown (nil),
-- so the dashboard falls back on the crop of fields.json.
local saved = FieldGroundType
FieldGroundType = nil
eq(FarmMonitor.buildGroundSampler(fgs), nil, "no FieldGroundType: no ground sampler")
FieldGroundType = saved
eq(FarmMonitor.buildGroundSampler({ getDensityMapData = function() end }), nil, "no ground map: no ground sampler")
pick, grass = FarmMonitor.stonePickShares(field, { stone = samplers.stone })
eq(pick, nil, "no ground sampler: pickable share unknown")
eq(grass, nil, "no ground sampler: grass share unknown")

-- Without getFieldGroundValue the type itself is the map value.
local plain = FarmMonitor.buildGroundSampler({ getDensityMapData = fgs.getDensityMapData })
cells = { { stone = 3, ground = FieldGroundType.PLOWED }, { stone = 3, ground = FieldGroundType.GRASS } }
pick, grass = FarmMonitor.stonePickShares(field, { stone = samplers.stone, ground = plain })
eq(pick, 50, "plain values: ploughed")
eq(grass, 50, "plain values: grass")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
