package main

import (
	"os"
	"path/filepath"
	"testing"
)

// The game's fruit type categories (data/maps/maps_fruitTypes.xml, excerpt).
const synthFruitCategoriesXML = `<map><fruitTypes/><fruitTypeCategories>
  <fruitTypeCategory name="GRAINHEADER">WHEAT BARLEY OAT</fruitTypeCategory>
  <fruitTypeCategory name="SOWINGMACHINE">WHEAT BARLEY OAT PEA</fruitTypeCategory>
  <fruitTypeCategory name="PLANTER_SMALL">CARROT PARSNIP</fruitTypeCategory>
  <fruitTypeCategory name="TOPLIFTINGHARVESTER">CARROT PARSNIP</fruitTypeCategory>
  <fruitTypeCategory name="PLANTER">SUGARBEET</fruitTypeCategory>
</fruitTypeCategories></map>`

func TestParseFruitCategories(t *testing.T) {
	cats, err := parseFruitCategories([]byte(synthFruitCategoriesXML))
	if err != nil {
		t.Fatal(err)
	}
	if got := cats["CARROT"]; len(got) != 2 || got[0] != "PLANTER_SMALL" || got[1] != "TOPLIFTINGHARVESTER" {
		t.Errorf("carrot categories = %v", got)
	}
}

func TestCropEquipmentMarksWhatTheFleetLacks(t *testing.T) {
	cats, _ := parseFruitCategories([]byte(synthFruitCategoriesXML))
	fleet := []strategyTool{
		{Name: "HR 6040", SowFruits: []string{"WHEAT", "BARLEY", "OAT"}},
		{Name: "TRION 750", HarvestFruits: []string{"WHEAT", "BARLEY", "OAT"}},
	}
	known := true

	w := cropEquipment("WHEAT", cats, fleet, known)
	if w.Sow.Owned == nil || !*w.Sow.Owned || w.Sow.By != "HR 6040" || w.Harvest.Owned == nil || !*w.Harvest.Owned || !w.WithMyEquipment {
		t.Errorf("wheat = %+v", w)
	}

	c := cropEquipment("CARROT", cats, fleet, known)
	if c.Sow.Owned == nil || *c.Sow.Owned || c.Harvest.Owned == nil || *c.Harvest.Owned || c.WithMyEquipment {
		t.Errorf("carrot = %+v, want sowing and harvesting not owned", c)
	}
	if len(c.Sow.Categories) != 1 || c.Sow.Categories[0] != "PLANTER_SMALL" || len(c.Harvest.Categories) != 1 || c.Harvest.Categories[0] != "TOPLIFTINGHARVESTER" {
		t.Errorf("carrot categories = sow %v, harvest %v", c.Sow.Categories, c.Harvest.Categories)
	}

	// Sugar beet: a planter category, but no harvest category in the game's
	// list (beet harvesters name their crops one by one).
	b := cropEquipment("SUGARBEET", cats, fleet, known)
	if len(b.Harvest.Categories) != 0 || b.Harvest.Owned == nil || *b.Harvest.Owned {
		t.Errorf("sugar beet harvest = %+v", b.Harvest)
	}

	// Without the fleet's capabilities (older mod), ownership is unknown and
	// the crop is not filtered out.
	u := cropEquipment("CARROT", cats, nil, false)
	if u.Sow.Owned != nil || u.Harvest.Owned != nil || !u.WithMyEquipment {
		t.Errorf("unknown fleet = %+v", u)
	}
}

// Owning the planter but not the harvester is not enough.
func TestCropEquipmentNeedsBothSowingAndHarvesting(t *testing.T) {
	cats, _ := parseFruitCategories([]byte(synthFruitCategoriesXML))
	fleet := []strategyTool{{Name: "Small planter", SowFruits: []string{"CARROT"}}}
	c := cropEquipment("CARROT", cats, fleet, true)
	if !*c.Sow.Owned || *c.Harvest.Owned || c.WithMyEquipment {
		t.Errorf("carrot with a planter only = %+v", c)
	}
}

// The real file, when the game is installed: the categories sit next to
// <fruitTypes>, not inside it.
func TestParseFruitCategoriesOfTheInstalledGame(t *testing.T) {
	home, _ := os.UserHomeDir()
	game := findGameDir("", "", home, "linux", nil)
	if game == "" {
		t.Skip("no game installation")
	}
	raw, err := os.ReadFile(filepath.Join(game, "data", "maps", "maps_fruitTypes.xml"))
	if err != nil {
		t.Skip(err)
	}
	cats, err := parseFruitCategories(raw)
	if err != nil {
		t.Fatal(err)
	}
	c := cats["CARROT"]
	if len(c) != 2 || c[0] != "PLANTER_SMALL" || c[1] != "TOPLIFTINGHARVESTER" {
		t.Errorf("carrot categories = %v, want [PLANTER_SMALL TOPLIFTINGHARVESTER]", c)
	}
}

// Géraud's fleet on 2026-11-28: the mod filled sowFruits on the seeder but
// left harvestFruits empty on every harvesting tool (combine, forage
// harvester, mowers). Their harvesting is then unknown, not missing: the
// filter must not hide every crop for it.
func TestCropEquipmentHarvestUnknownWhenHarvestersListNothing(t *testing.T) {
	cats, _ := parseFruitCategories([]byte(synthFruitCategoriesXML))
	fleet := []strategyTool{
		{Name: "HR 6040", Category: "SEEDERS", SowFruits: []string{"WHEAT", "BARLEY", "OAT", "PEA"}},
		{Name: "TRION 750", Category: "HARVESTERS", HarvestFruits: []string{}},
		{Name: "CONVIO FLEX 1080", Category: "CUTTERS", HarvestFruits: []string{}},
		{Name: "N60-35", Category: "CUTTERTRAILERS"},
		{Name: "DISCO 1100 C", Category: "MOWERS", HarvestFruits: []string{}},
		{Name: "AXION 950", Category: "TRACTORSL"},
	}
	w := cropEquipment("WHEAT", cats, fleet, true)
	if w.Sow.Owned == nil || !*w.Sow.Owned || w.Harvest.Owned != nil || !w.WithMyEquipment {
		t.Errorf("wheat = %+v, want sowing owned, harvesting unknown, kept", w)
	}
	c := cropEquipment("CARROT", cats, fleet, true)
	if c.WithMyEquipment || c.Sow.Owned == nil || *c.Sow.Owned {
		t.Errorf("carrot = %+v, want filtered out for want of a planter", c)
	}
	// Pea has no generic harvest category (it needs its own harvester): an
	// unreadable header says nothing about it, so it stays missing.
	if p := cropEquipment("PEA", cats, fleet, true); p.Harvest.Owned == nil || *p.Harvest.Owned || p.WithMyEquipment {
		t.Errorf("pea = %+v, want harvesting missing and filtered out", p)
	}
	// Without any harvesting tool, harvesting stays missing.
	noHarvester := fleet[:1]
	if h := cropEquipment("WHEAT", cats, noHarvester, true); h.Harvest.Owned == nil || *h.Harvest.Owned || h.WithMyEquipment {
		t.Errorf("wheat without harvester = %+v", h)
	}
	// A header trailer is not a harvesting tool.
	if h := cropEquipment("WHEAT", cats, []strategyTool{fleet[0], fleet[3]}, true); h.Harvest.Owned == nil || *h.Harvest.Owned {
		t.Errorf("wheat with a header trailer only = %+v", h)
	}
}

func TestStrategyFleetReadsTheCategory(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), []byte(`{"vehicles":[{"name":"TRION 750","category":"HARVESTERS","sowFruits":[],"harvestFruits":[]}]}`), 0644)
	fleet, known := strategyFleet(dir)
	if !known || len(fleet) != 1 || fleet[0].Category != "HARVESTERS" {
		t.Errorf("fleet %+v known %v", fleet, known)
	}
}

// The mod exports what a tool sows and harvests from its shop item, as the
// game's categories or crop names; the server expands the categories with
// maps_fruitTypes.xml. Géraud's header (GRAINHEADER) then harvests wheat.
func TestStrategyFleetExpandsShopCategories(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), []byte(`{"vehicles":[
		{"name":"CONVIO FLEX 1080","category":"CUTTERS","harvestCategories":["GRAINHEADER"],"harvestFruitNames":[]},
		{"name":"Beet harvester","category":"BEETHARVESTERS","harvestCategories":[],"harvestFruitNames":["SUGARBEET"]},
		{"name":"Small planter","category":"VEGETABLEPLANTERS","sowCategories":["PLANTER_SMALL"]},
		{"name":"Trailer","category":"TRAILERS"}]}`), 0644)
	cats, _ := parseFruitCategories([]byte(synthFruitCategoriesXML))
	fleet, known := strategyFleet(dir)
	fleet = expandFleetCategories(fleet, cats)
	if !known {
		t.Fatal("shop categories make the fleet known")
	}
	byName := map[string]strategyTool{}
	for _, f := range fleet {
		byName[f.Name] = f
	}
	h := byName["CONVIO FLEX 1080"].HarvestFruits
	if !containsCrop(h, "WHEAT") || !containsCrop(h, "BARLEY") || !containsCrop(h, "OAT") || containsCrop(h, "CARROT") {
		t.Errorf("header harvests %v, want the GRAINHEADER crops", h)
	}
	if !containsCrop(byName["Beet harvester"].HarvestFruits, "SUGARBEET") {
		t.Errorf("beet harvester harvests %v", byName["Beet harvester"].HarvestFruits)
	}
	if s := byName["Small planter"].SowFruits; !containsCrop(s, "CARROT") || !containsCrop(s, "PARSNIP") {
		t.Errorf("small planter sows %v", s)
	}
	if w := cropEquipment("WHEAT", cats, fleet, known); w.Harvest.Owned == nil || !*w.Harvest.Owned || w.Harvest.By != "CONVIO FLEX 1080" {
		t.Errorf("wheat harvest = %+v, want owned by the header", w.Harvest)
	}
}

// Grass is mown into a windrow (MOWER and FORAGEHARVESTER converters give
// GRASS_WINDROW), so selling it needs a tool that picks the windrow up: a
// loader wagon, a baler or a forage harvester (Lead, 2026-11-29). Cereals
// mown into straw are not a windrow harvest of the crop.
func TestWindrowCropsNeedAPickupTool(t *testing.T) {
	w := parseWindrowCrops([]byte(`<map><fruitTypeConverters>
	  <fruitTypeConverter name="MOWER"><converter from="GRASS" to="GRASS_WINDROW" factor="1.0"/><converter from="WHEAT" to="STRAW" factor="1.0"/></fruitTypeConverter>
	  <fruitTypeConverter name="FORAGEHARVESTER"><converter from="MAIZE" to="CHAFF" factor="7.8"/></fruitTypeConverter>
	</fruitTypeConverters></map>`))
	if len(w) != 1 || !w["GRASS"] {
		t.Fatalf("windrow crops = %v", w)
	}
	mower := strategyTool{Name: "DISCO 3600", Category: "MOWERS", HarvestFruits: []string{"GRASS"}}
	seeder := strategyTool{Name: "Seeder", Category: "SEEDERS", SowFruits: []string{"GRASS"}}
	n := cropEquipment("GRASS", nil, []strategyTool{mower, seeder}, true)
	addPickupNeed(&n, []strategyTool{mower, seeder}, true)
	if n.Pickup == nil || n.Pickup.Owned == nil || *n.Pickup.Owned || n.WithMyEquipment {
		t.Errorf("mower only: %+v / %+v", n, n.Pickup)
	}
	baler := strategyTool{Name: "Baler", Category: "BALERSSQUARE"}
	fleet := []strategyTool{mower, seeder, baler}
	n = cropEquipment("GRASS", nil, fleet, true)
	addPickupNeed(&n, fleet, true)
	if n.Pickup == nil || !*n.Pickup.Owned || n.Pickup.By != "Baler" || !n.WithMyEquipment {
		t.Errorf("with a baler: %+v / %+v", n, n.Pickup)
	}
	n = cropEquipment("GRASS", nil, nil, false)
	addPickupNeed(&n, nil, false)
	if n.Pickup == nil || n.Pickup.Owned != nil || !n.WithMyEquipment {
		t.Errorf("fleet unknown: %+v", n.Pickup)
	}
}
