-- Run from the repository root: lua5.1 tests/lua/test_store_catalog.lua
-- storeCatalog.json: the shop items of the base game and DLCs that sow or
-- harvest, or carry a header, with their price, crops and combinations
-- (spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md). Fields
-- as read in storeCatalogDebug.json on 2026-11-28.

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

StoreItemUtil = { loadSpecsFromXML = function() end }
local items = {
    { name = "MF 8570 Barre de coupe", categoryName = "CUTTERS", price = 30000, isMod = false, dlcTitle = "", showInStore = true,
      xmlFilename = "data/vehicles/mf/header.xml",
      specs = { fillTypes = { fruitTypeCategoryNames = "grainHeader" }, seedFillTypes = {}, workingWidth = { width = 7.6 },
        combinations = { { xmlFilename = "data/vehicles/mf/mf8570.xml" }, { xmlFilename = "data/vehicles/mf/trailer.xml" } } } },
    { name = "MF 8570", categoryName = "HARVESTERS", price = 104500, isMod = false, dlcTitle = "", showInStore = true,
      xmlFilename = "data/vehicles/mf/mf8570.xml", specs = { fillTypes = {}, seedFillTypes = {}, combinations = {} } },
    { name = "Versa", categoryName = "SEEDERS", price = 25500, isMod = false, dlcTitle = "", showInStore = true,
      xmlFilename = "data/vehicles/horsch/versa.xml", specs = { fillTypes = {}, seedFillTypes = { categories = "sowingMachine" }, speedLimit = 15 } },
    { name = "DLC planter", categoryName = "PLANTERS", price = 70000, isMod = false, dlcTitle = "Some DLC", showInStore = true,
      xmlFilename = "pdlc/x/planter.xml", specs = { fillTypes = {}, seedFillTypes = { categories = "planter" } } },
    { name = "Mod seeder", categoryName = "SEEDERS", price = 1, isMod = true, dlcTitle = "", showInStore = true,
      xmlFilename = "mods/x/seeder.xml", specs = { fillTypes = {}, seedFillTypes = { categories = "sowingMachine" } } },
    { name = "Hidden", categoryName = "SEEDERS", price = 2, isMod = false, dlcTitle = "", showInStore = false,
      xmlFilename = "data/x/hidden.xml", specs = { fillTypes = {}, seedFillTypes = { categories = "sowingMachine" } } },
    { name = "Tractor", categoryName = "TRACTORSL", price = 90000, isMod = false, dlcTitle = "", showInStore = true,
      xmlFilename = "data/x/tractor.xml", specs = {} },
}
g_storeManager = { getItems = function() return items end }

local list = FarmMonitor:collectStoreCatalog()
local byName = {}
for _, it in ipairs(list) do byName[it.name] = it end
eq(#list, 4, "header, combine, seeder and DLC planter; no mod, hidden or tractor item")
eq(byName["Mod seeder"], nil, "mods left out")
eq(byName["Hidden"], nil, "items not in the shop left out")
local h = byName["MF 8570 Barre de coupe"]
eq(h.price, 30000, "price")
eq(h.category, "CUTTERS", "category")
eq(h.harvestCategories[1], "GRAINHEADER", "harvest category")
eq(h.combinations[1], "data/vehicles/mf/mf8570.xml", "combinations by xml file")
eq(h.workingWidth, 7.6, "working width")
eq(h.xml, "data/vehicles/mf/header.xml", "own xml file")
eq(byName["MF 8570"].price, 104500, "combines are kept as carriers")
eq(byName["Versa"].sowCategories[1], "SOWINGMACHINE", "sowing category")
eq(byName["Versa"].speedLimit, 15, "speed limit")
eq(byName["DLC planter"].dlc, "Some DLC", "DLC named")
eq(h.dlc, nil, "base game has no DLC name")

-- Written once per session, after the map is loaded.
local written = {}
FarmMonitor.writeJSON = function(_, path, data) table.insert(written, { path = path, data = data }) end
FarmMonitor.paths.storeCatalog = "/out/storeCatalog.json"
FarmMonitor.storeCatalogExported = false
g_currentMission = { placeableSystem = { placeables = {} } }
FarmMonitor:exportStoreCatalog()
eq(#written, 0, "not before the map is loaded")
g_currentMission.placeableSystem.placeables = { {} }
FarmMonitor:exportStoreCatalog()
eq(#written, 1, "written once")
eq(written[1].path, "/out/storeCatalog.json", "path")
eq(#written[1].data.items, 4, "items in the file")

print(string.format("%d passed, %d failed", passes, failures))
if failures > 0 then os.exit(1) end
