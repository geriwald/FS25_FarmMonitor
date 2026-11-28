package main

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

const synthFillTypesXML = `<map><fillTypes>
  <fillType name="WHEAT"><physics massPerLiter="0.78"/><economy pricePerLiter="0.337"><factors>
    <factor period="1" value="1.00"/><factor period="2" value="1.07"/><factor period="11" value="1.21"/></factors></economy></fillType>
  <fillType name="SEEDS"><physics massPerLiter="0.35"/><economy pricePerLiter="0.9"/></fillType>
  <fillType name="FERTILIZER"><physics massPerLiter="0.8"/><economy pricePerLiter="1.60"/></fillType>
  <fillType name="LIME"><physics massPerLiter="1.2"/><economy pricePerLiter="0.225"/></fillType>
</fillTypes></map>`

const synthPFStrategyXML = `<precisionFarming>
  <pHMap><limeUsage usagePerState="730"/></pHMap>
  <nitrogenMap>
    <fruitRequirements>
      <fruitRequirement fruitTypeName="WHEAT">
        <soil soilTypeIndex="1" targetLevel="140" reduction="140" yieldPotential="0.8"/>
        <soil soilTypeIndex="2" targetLevel="180" reduction="160" yieldPotential="1.0"/>
        <soil soilTypeIndex="3" targetLevel="200" reduction="180" yieldPotential="1.25"/>
        <soil soilTypeIndex="4" targetLevel="160" reduction="160" yieldPotential="0.9"/>
      </fruitRequirement>
    </fruitRequirements>
    <fertilizerUsage>
      <nAmount fillType="FERTILIZER" amount="0.27"/>
      <nAmount fillType="LIQUIDFERTILIZER" amount="0.39"/>
    </fertilizerUsage>
  </nitrogenMap>
</precisionFarming>`

func TestParseGameFillTypes(t *testing.T) {
	ft, err := parseGameFillTypes([]byte(synthFillTypesXML))
	if err != nil {
		t.Fatal(err)
	}
	w := ft["WHEAT"]
	if w.PricePerLiter != 0.337 || len(w.Factors) != 12 || w.Factors[10] != 1.21 || w.Factors[1] != 1.07 || w.Factors[5] != 1 {
		t.Errorf("wheat = %+v (missing periods count as 1)", w)
	}
	if ft["FERTILIZER"].MassPerLiter != 0.8 || ft["SEEDS"].PricePerLiter != 0.9 {
		t.Errorf("inputs = %+v / %+v", ft["FERTILIZER"], ft["SEEDS"])
	}
}

func TestParsePFStrategy(t *testing.T) {
	pf, err := parsePFStrategy([]byte(synthPFStrategyXML))
	if err != nil {
		t.Fatal(err)
	}
	w := pf.Requirements["WHEAT"]
	if w[2].Target != 200 || w[2].Potential != 1.25 || w[0].Reduction != 140 {
		t.Errorf("wheat requirements = %+v", w)
	}
	if pf.NShare["FERTILIZER"] != 0.27 || pf.LimeLPerStep != 730 {
		t.Errorf("fertiliser share %v, lime %v", pf.NShare["FERTILIZER"], pf.LimeLPerStep)
	}
}

func TestPriceMultiplierFromGoods(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(synthFillTypesXML))
	// goods.json maxPrice = pricePerLiter × best factor × multiplier.
	// LIME is priced lower by a mod: the median ignores it, the first ratio would not.
	goods := []goodsMaxPrice{{"WHEAT", 0.337 * 1.21 * 3}, {"SEEDS", 0.9 * 3}, {"FERTILIZER", 1.6 * 3}, {"LIME", 0.225}, {"MILK", 9}}
	m, ok := priceMultiplierFromGoods(goods, ft)
	if !ok || math.Abs(m-3) > 1e-9 {
		t.Errorf("multiplier = %v (%v), want 3 (median, unknown MILK ignored)", m, ok)
	}
	if _, ok := priceMultiplierFromGoods(nil, ft); ok {
		t.Error("no goods gave a multiplier")
	}
}

func TestStrategyCropsFromFruitTypes(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(synthFillTypesXML))
	fruits := []fruitTypeEntry{
		{Name: "WHEAT", LiterPerSqm: 0.89, SeedUsagePerSqm: 0.0308, AllowsSeeding: true},
		{Name: "POPLAR", LiterPerSqm: 1, AllowsSeeding: false},
		{Name: "MYSTERY", LiterPerSqm: 1, AllowsSeeding: true}, // no fill type price
	}
	crops := strategyCrops(fruits, ft)
	if len(crops) != 1 || crops[0].Name != "WHEAT" || crops[0].PricePerLiter != 0.337 || crops[0].Factors[10] != 1.21 {
		t.Errorf("crops = %+v", crops)
	}
}

// Real game files, when installed: the price multiplier of savegame2 (easy)
// is 3, and wheat's best factor is 1.21 in period 11.
func TestStrategyGameFilesWhenInstalled(t *testing.T) {
	home, _ := os.UserHomeDir()
	game := findGameDir("", "", home, "linux", nil)
	if game == "" {
		t.Skip("no game installation")
	}
	raw, err := os.ReadFile(filepath.Join(game, "data", "maps", "maps_fillTypes.xml"))
	if err != nil {
		t.Skip(err)
	}
	ft, err := parseGameFillTypes(raw)
	if err != nil || ft["WHEAT"].Factors[10] != 1.21 || ft["WHEAT"].PricePerLiter != 0.337 {
		t.Errorf("wheat from the game = %+v, %v", ft["WHEAT"], err)
	}
}

func TestStrategyEndpoint(t *testing.T) {
	dir := pfGroundWorld(t, true)
	mods := filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods")
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": synthPFStrategyXML})
	game := t.TempDir()
	os.MkdirAll(filepath.Join(game, "data", "maps"), 0755)
	os.WriteFile(filepath.Join(game, "data", "maps", "maps_fillTypes.xml"), []byte(synthFillTypesXML), 0644)
	os.WriteFile(filepath.Join(dir, "fruitTypes.json"), []byte(`{"fruitTypes":[{"name":"WHEAT","literPerSqm":0.89,"seedUsagePerSqm":0.0308,"allowsSeeding":true}]}`), 0644)
	os.WriteFile(filepath.Join(dir, "goods.json"), []byte(`{"goods":[{"fillType":"WHEAT","maxPrice":1.22331}]}`), 0644)

	store := newPFStore(dir, mods)
	store.gameDir = game
	var body struct {
		PriceMultiplier        float64         `json:"priceMultiplier"`
		CareMultiplierMeasured bool            `json:"careMultiplierMeasured"`
		Fields                 []strategyField `json:"fields"`
	}
	code := getJSON(t, handleStrategy(store), &body)
	if code != 200 || len(body.Fields) != 1 || body.Fields[0].FarmlandID != 1 || len(body.Fields[0].Crops) != 1 {
		t.Fatalf("status %d, body %+v", code, body)
	}
	if math.Abs(body.PriceMultiplier-3) > 1e-3 || body.CareMultiplierMeasured {
		t.Errorf("price multiplier %v, care measured %v", body.PriceMultiplier, body.CareMultiplierMeasured)
	}
	w := body.Fields[0].Crops[0]
	// Field A: soil type 1 on its left half, type 3 on its right half (synthMaps).
	if w.Crop != "WHEAT" || math.Abs(w.PricePerLiter-0.337*1.21*3) > 1e-3 || w.BestPeriod != 11 {
		t.Errorf("wheat = %+v", w)
	}

	store.gameDir = ""
	if code := getJSON(t, handleStrategy(store), &body); code != 404 {
		t.Errorf("without the game folder: status %d, want 404", code)
	}
}

func TestStrategyEndpointMarksEquipment(t *testing.T) {
	dir := pfGroundWorld(t, true)
	mods := filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods")
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": synthPFStrategyXML})
	game := t.TempDir()
	os.MkdirAll(filepath.Join(game, "data", "maps"), 0755)
	os.WriteFile(filepath.Join(game, "data", "maps", "maps_fillTypes.xml"), []byte(synthFillTypesXML), 0644)
	os.WriteFile(filepath.Join(game, "data", "maps", "maps_fruitTypes.xml"), []byte(synthFruitCategoriesXML), 0644)
	os.WriteFile(filepath.Join(dir, "fruitTypes.json"), []byte(`{"fruitTypes":[{"name":"WHEAT","literPerSqm":0.89,"seedUsagePerSqm":0.0308,"allowsSeeding":true}]}`), 0644)
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), []byte(`{"vehicles":[{"name":"HR 6040","sowFruits":["WHEAT"],"harvestFruits":[]},{"name":"Trailer"}]}`), 0644)
	store := newPFStore(dir, mods)
	store.gameDir = game
	var body struct {
		FleetKnown bool            `json:"fleetKnown"`
		Fields     []strategyField `json:"fields"`
	}
	if code := getJSON(t, handleStrategy(store), &body); code != 200 {
		t.Fatalf("status %d", code)
	}
	e := body.Fields[0].Crops[0].Equipment
	if !body.FleetKnown || e.Sow.Owned == nil || !*e.Sow.Owned || e.Harvest.Owned == nil || *e.Harvest.Owned || e.WithMyEquipment {
		t.Errorf("fleet known %v, wheat equipment %+v", body.FleetKnown, e)
	}
	if len(e.Harvest.Categories) != 1 || e.Harvest.Categories[0] != "GRAINHEADER" {
		t.Errorf("harvest categories = %v", e.Harvest.Categories)
	}
}
