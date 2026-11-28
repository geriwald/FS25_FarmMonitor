-- Run from the repository root: lua5.1 tests/lua/test_strategy_fleet.lua
-- Checks what each tool can sow and harvest, as exported in vehicleMeta.json
-- for the strategy module.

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

local fruitNames = { [1] = "WHEAT", [2] = "BARLEY", [5] = "SUGARBEET", [7] = "GRASS" }
g_fruitTypeManager = { getFruitTypeByIndex = function(_, i) return fruitNames[i] and { name = fruitNames[i] } or nil end }

-- A seeder lists the fruit type indices it can sow (spec_sowingMachine.seeds).
local seeder = { spec_sowingMachine = { seeds = { 2, 1 } } }
local f = FarmMonitor:getToolFruits(seeder)
eq(#f.sowFruits, 2, "seeder sows 2 crops")
eq(f.sowFruits[1], "BARLEY", "sow crops sorted (1)")
eq(f.sowFruits[2], "WHEAT", "sow crops sorted (2)")
eq(#f.harvestFruits, 0, "seeder harvests nothing")
eq(f.harvestFruits.__isArray, true, "empty list encodes as [] for the server")

-- A header or a beet harvester lists its fruit types (spec_cutter.fruitTypes,
-- a set keyed by index or a list of indices).
local header = { spec_cutter = { fruitTypes = { [1] = true, [2] = true } } }
f = FarmMonitor:getToolFruits(header)
eq(#f.harvestFruits, 2, "header harvests 2 crops")
local beet = { spec_cutter = { fruitTypes = { 5 } } }
eq(FarmMonitor:getToolFruits(beet).harvestFruits[1], "SUGARBEET", "a list of indices works too")

-- Géraud's header exported nothing on 2026-11-28: the list may hold fruit
-- type objects rather than indices.
local header25 = { spec_cutter = { fruitTypes = { { index = 1, name = "WHEAT" }, { index = 2, name = "BARLEY" } } } }
f = FarmMonitor:getToolFruits(header25)
eq(#f.harvestFruits, 2, "fruit type objects are read")
eq(f.harvestFruits[1], "BARLEY", "by their index")

-- A mower harvests the crops it converts (spec_mower.fruitTypeConverters,
-- keyed by fruit type index).
local mower = { spec_mower = { fruitTypeConverters = { [7] = { fillTypeIndex = 28 } } } }
f = FarmMonitor:getToolFruits(mower)
eq(f ~= nil and f.harvestFruits[1], "GRASS", "mower harvests grass")
eq(f ~= nil and #f.sowFruits, 0, "mower sows nothing")

eq(FarmMonitor:getToolFruits({}), nil, "a trailer gets no lists")

-- The shop item's specs say what a tool sows and harvests, as the game's
-- fruit type categories or crop names (storeCatalogDebug.json, 2026-11-28):
-- Géraud's header exported no crop through its specialisation.
local loaded = 0
StoreItemUtil = { loadSpecsFromXML = function(item) loaded = loaded + 1; item.specs = item.lazySpecs end }
local headerItem = { lazySpecs = { fillTypes = { fruitTypeCategoryNames = "grainHeader" }, seedFillTypes = {} } }
local beetItem = { specs = { fillTypes = { fruitTypeNames = "sugarBeet beetroot" }, seedFillTypes = {} } }
local seederItem = { specs = { fillTypes = { fillTypeNames = "seeds" }, seedFillTypes = { categories = "sowingMachine" } } }
local h = FarmMonitor:getStoreItemCrops(headerItem)
eq(loaded, 1, "specs loaded when missing")
eq(h.harvestCategories[1], "GRAINHEADER", "harvest category, upper case like maps_fruitTypes")
eq(#h.sowCategories, 0, "a header sows nothing")
eq(h.harvestCategories.__isArray, true, "lists encode as arrays")
local b = FarmMonitor:getStoreItemCrops(beetItem)
eq(b.harvestFruitNames[1], "SUGARBEET", "crop names upper case")
eq(b.harvestFruitNames[2], "BEETROOT", "every crop name")
eq(FarmMonitor:getStoreItemCrops(seederItem).sowCategories[1], "SOWINGMACHINE", "sowing category")
eq(FarmMonitor:getStoreItemCrops(nil), nil, "no store item, no lists")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
