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
