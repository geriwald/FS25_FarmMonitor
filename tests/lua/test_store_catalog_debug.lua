-- Run from the repository root: lua5.1 tests/lua/test_store_catalog_debug.lua
-- One-shot diagnostic of the shop catalogue (storeCatalogDebug.json): a
-- sample of the sowing and harvesting items with their fields, so the
-- strategy's equipment-cost export is written from facts
-- (spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md).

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

local loaded = 0
StoreItemUtil = { loadSpecsFromXML = function(item) loaded = loaded + 1; item.specs = { seedFillTypes = { 1, 2 }, workingWidth = 6 } end }
local items = {}
for i = 1, 5 do table.insert(items, { name = "Seeder " .. i, categoryName = "SEEDERS", price = 1000 * i, customEnvironment = nil }) end
table.insert(items, { name = "Header", categoryName = "CUTTERS", price = 50000, dlcTitle = "Some DLC" })
table.insert(items, { name = "Modded mower", categoryName = "MOWERS", price = 9000, customEnvironment = "FS25_SomeMod" })
table.insert(items, { name = "Tractor", categoryName = "TRACTORSL", price = 90000 })
g_storeManager = { getItems = function() return items end }
g_currentMission = { placeableSystem = { placeables = { {} } } }

local d = FarmMonitor:collectStoreCatalogDebug()
eq(d.itemCount, 8, "every item counted")
eq(d.countsByCategory.SEEDERS, 5, "counts per category")
eq(d.countsByCategory.TRACTORSL, 1, "all categories counted")
eq(#d.samples.SEEDERS, 3, "three samples per sowing or harvesting category")
eq(d.samples.TRACTORSL, nil, "no sample for other categories")
eq(d.samples.SEEDERS[1].item.name, "Seeder 1", "item dumped")
eq(d.samples.SEEDERS[1].specs.workingWidth, 6, "specs loaded and dumped")
eq(d.samples.CUTTERS[1].item.dlcTitle, "Some DLC", "origin fields dumped")
eq(d.samples.MOWERS[1].item.customEnvironment, "FS25_SomeMod", "mod origin visible")

-- One shot, once the map is loaded.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.storeCatalogDebug = "/out/storeCatalogDebug.json"
FarmMonitor.storeCatalogDebugExported = false
g_currentMission.placeableSystem.placeables = {}
FarmMonitor:exportStoreCatalogDebug()
eq(#written, 0, "not before the map is loaded")
g_currentMission.placeableSystem.placeables = { {} }
FarmMonitor:exportStoreCatalogDebug()
eq(#written, 1, "written once")
eq(written[1].path, "/out/storeCatalogDebug.json", "path")
eq(FarmMonitor.storeCatalogDebugExported, true, "one-shot flag")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
