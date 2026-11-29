package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// A crop sown in spring (states 1-4), harvested from state 3 into 4, which
// regrows in summer: the game's foliage file layout.
const synthFoliage = `<foliageType>
  <fruitType name="synthCrop"><harvest litersPerSqm="1"/></fruitType>
  <foliageLayer>
    <foliageState name="invisible"/><foliageState name="green"/>
    <foliageState name="harvestReady"/><foliageState name="cut" isCut="true"/>
  </foliageLayer>
  <growth><seasonal initialState="green">
    <period name="EARLY_SPRING" plantingAllowed="true"><update startState="invisible" endState="green"/></period>
    <period name="MID_SPRING"><update startState="green" endState="harvestReady"/></period>
    <period name="LATE_SPRING"/>
    <period name="EARLY_SUMMER"><update startState="cut" endState="green"/></period>
    <period name="MID_SUMMER"><update startState="green" endState="harvestReady"/></period>
  </seasonal></growth>
</foliageType>`

func TestParseFoliageGrowth(t *testing.T) {
	name, g, ok := parseFoliageGrowth([]byte(synthFoliage))
	if !ok || name != "SYNTHCROP" {
		t.Fatalf("name %q ok %v", name, ok)
	}
	if !g.Plantable[0] || g.Plantable[1] {
		t.Errorf("plantable = %v", g.Plantable)
	}
	if g.Updates[0][1] != 2 || g.Updates[1][2] != 3 || g.Updates[3][4] != 2 || !reflect.DeepEqual(g.Harvest, map[int]int{3: 4}) {
		t.Errorf("updates %v, harvest %v", g.Updates, g.Harvest)
	}
	// Sown in March: green after March, ready after April, harvested in
	// May; regrows after June, ready after July, harvested in August.
	c := g.simulate(1, 0)
	if !reflect.DeepEqual(c.HarvestPeriods, []int{3, 6}) || !reflect.DeepEqual(c.HarvestOffsets, []int{2, 5}) || c.Years() != 1 {
		t.Errorf("cycle = %+v", c)
	}
	if c := g.simulate(1, 1); len(c.HarvestPeriods) != 1 {
		t.Errorf("one harvest per cycle: %+v", c)
	}
	if _, _, ok := parseFoliageGrowth([]byte(`<foliageType><fruitType name="x"/></foliageType>`)); ok {
		t.Error("no seasonal growth: not ok")
	}
}

// The base game's crops, when installed, against the FS Academy: rice sown
// in April is harvested in August (557); spinach is harvested twice (558);
// sugarcane sown in March is harvested in October, three times before
// ploughing (307); wheat sown in September is harvested in July.
func TestGameCropGrowthWhenInstalled(t *testing.T) {
	home, _ := os.UserHomeDir()
	game := findGameDir("", "", home, "linux", nil)
	raw, err := os.ReadFile(filepath.Join(game, "data", "maps", "maps_fruitTypes.xml"))
	if game == "" || err != nil {
		t.Skip("no game installation")
	}
	all := gameCropGrowth(game, raw)
	month := func(p int) int { return periodMonthNum(p) }
	if c := all["RICE"].simulate(2, 0); len(c.HarvestPeriods) != 1 || month(c.HarvestPeriods[0]) != 8 {
		t.Errorf("rice: %+v", c)
	}
	if c := all["SPINACH"].simulate(1, 0); len(c.HarvestPeriods) != 2 {
		t.Errorf("spinach: %+v", c)
	}
	if c := all["SUGARCANE"].simulate(1, 3); len(c.HarvestPeriods) != 3 || month(c.HarvestPeriods[0]) != 10 || c.Years() != 3 {
		t.Errorf("sugarcane: %+v", c)
	}
	if c := all["WHEAT"].simulate(7, 0); len(c.HarvestPeriods) != 1 || month(c.HarvestPeriods[0]) != 7 {
		t.Errorf("wheat: %+v", c)
	}
}
