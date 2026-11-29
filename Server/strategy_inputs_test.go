package main

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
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

// The field type a crop needs comes from fruitTypes.json; exports older than
// requiredFieldType leave it out, and rice then needs a paddy by name.
func TestStrategyCropsRequiredFieldType(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(`<map><fillTypes>
		<fillType name="RICE"><economy pricePerLiter="1"/></fillType>
		<fillType name="RICELONGGRAIN"><economy pricePerLiter="1"/></fillType>
		<fillType name="WHEAT"><economy pricePerLiter="1"/></fillType>
		<fillType name="MODRICE"><economy pricePerLiter="1"/></fillType>
	</fillTypes></map>`))
	rice, none := "RICE", ""
	fruits := []fruitTypeEntry{
		{Name: "RICE", LiterPerSqm: 1, AllowsSeeding: true},
		{Name: "RICELONGGRAIN", LiterPerSqm: 1, AllowsSeeding: true},
		{Name: "WHEAT", LiterPerSqm: 1, AllowsSeeding: true},
		{Name: "MODRICE", LiterPerSqm: 1, AllowsSeeding: true, RequiredFieldType: &rice},
	}
	got := map[string]string{}
	for _, c := range strategyCrops(fruits, ft) {
		got[c.Name] = c.RequiredFieldType
	}
	if got["RICE"] != "RICE" || got["RICELONGGRAIN"] != "RICE" || got["WHEAT"] != "" || got["MODRICE"] != "RICE" {
		t.Errorf("old export: %v", got)
	}
	fruits[0].RequiredFieldType = &none
	if c := strategyCrops(fruits[:1], ft); c[0].RequiredFieldType != "" {
		t.Errorf("a new export's empty field type wins: %q", c[0].RequiredFieldType)
	}
}

// Rice paddy area per farmland, from fields.json (map and player-made fields).
func TestStrategyRicePaddyAreas(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "fields.json"), []byte(`{"fields":[{"farmlandId":51,"ricePaddyHa":0.4},{"farmlandId":52}],
		"playerMadeFields":[{"farmlandId":55,"ricePaddyHa":1.2}]}`), 0644)
	got := ricePaddyAreas(dir)
	if len(got) != 2 || got[51] != 0.4 || got[55] != 1.2 {
		t.Errorf("paddy areas = %v", got)
	}
	if got := ricePaddyAreas(t.TempDir()); len(got) != 0 {
		t.Errorf("no fields.json: %v", got)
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
		CareMultiplier         float64         `json:"careMultiplier"`
		CareMultiplierMeasured bool            `json:"careMultiplierMeasured"`
		CostMultiplier         float64         `json:"costMultiplier"`
		Fields                 []strategyField `json:"fields"`
	}
	code := getJSON(t, handleStrategy(store), &body)
	if code != 200 || len(body.Fields) != 1 || body.Fields[0].FarmlandID != 1 || len(body.Fields[0].Crops) != 1 {
		t.Fatalf("status %d, body %+v", code, body)
	}
	if math.Abs(body.PriceMultiplier-3) > 1e-3 || !body.CareMultiplierMeasured || body.CareMultiplier != 2 || body.CostMultiplier != 1 {
		t.Errorf("price multiplier %v (from goods), care %v measured %v, cost %v", body.PriceMultiplier, body.CareMultiplier, body.CareMultiplierMeasured, body.CostMultiplier)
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

// The selling price multiplier comes from the savegame's difficulty, with
// the game's table read in strategyDebug.json on 2026-11-28
// (EconomyManager.PRICE_MULTIPLIER {3, 1.8, 1}).
func TestPriceMultiplierFromCareerSavegame(t *testing.T) {
	for _, c := range []struct {
		xml   string
		price float64
		ok    bool
	}{
		{`<careerSavegame><settings><economicDifficulty>EASY</economicDifficulty></settings></careerSavegame>`, 3, true},
		{`<careerSavegame><settings><economicDifficulty>NORMAL</economicDifficulty></settings></careerSavegame>`, 1.8, true},
		{`<careerSavegame><settings><economicDifficulty>HARD</economicDifficulty></settings></careerSavegame>`, 1, true},
		{`<careerSavegame><settings/></careerSavegame>`, 0, false},
	} {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "careerSavegame.xml"), []byte(c.xml), 0644)
		if price, ok := priceMultiplierFromSavegame(dir); price != c.price || ok != c.ok {
			t.Errorf("%s: price %v ok %v", c.xml, price, ok)
		}
	}
	if _, ok := priceMultiplierFromSavegame(t.TempDir()); ok {
		t.Error("no careerSavegame.xml must not be ok")
	}
}

// The base game's harvest multiplier at full care: 1 + the mission's ratios
// (spray 0.45, plough 0.15, lime 0.15, weeds 0.20, stubble 0.025, roller
// 0.025), read as 2.0 in strategyDebug.json.
func TestGameCareMultiplier(t *testing.T) {
	if gameCareMultiplier != 2.0 {
		t.Errorf("care multiplier = %v, want 2.0", gameCareMultiplier)
	}
}

// On easy the shop sells inputs at their base price: Géraud's 2,000 l
// fertiliser IBC cost 3,200 € (1.60 €/l) on 2026-11-28. The savegame's
// difficulty sets the selling price multiplier, and wins over goods.json.
func TestStrategyInputsAtBasePriceOnEasy(t *testing.T) {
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
	os.WriteFile(filepath.Join(store.savegameDir(), "careerSavegame.xml"), []byte(`<careerSavegame><settings><economicDifficulty>NORMAL</economicDifficulty></settings></careerSavegame>`), 0644)

	fts, _ := parseGameFillTypes([]byte(synthFillTypesXML))
	if got := 2000 * fts["FERTILIZER"].PricePerLiter; math.Abs(got-3200) > 1e-6 {
		t.Fatalf("2,000 l of fertiliser = %v €, want 3,200 €", got)
	}
	var body struct {
		PriceMultiplier float64         `json:"priceMultiplier"`
		Fields          []strategyField `json:"fields"`
	}
	if code := getJSON(t, handleStrategy(store), &body); code != 200 {
		t.Fatalf("status %d", code)
	}
	if body.PriceMultiplier != 1.8 {
		t.Errorf("price multiplier %v, want 1.8 from the savegame", body.PriceMultiplier)
	}
	// Seeds at their base price: 0.0308 l/m² x 10,000 x 0.90 €/l.
	if w := body.Fields[0].Crops[0]; math.Abs(w.SeedCostPerHa-277.2) > 0.01 {
		t.Errorf("seed cost %v €/ha, want 277.2 at the base price", w.SeedCostPerHa)
	}
}

// With the shop catalogue, each crop carries the equipment to buy, and the
// horizon comes from the request (the dashboard's setting, 5 by default).
func TestStrategyEndpointEquipmentCost(t *testing.T) {
	dir := pfGroundWorld(t, true)
	mods := filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods")
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": synthPFStrategyXML})
	game := t.TempDir()
	os.MkdirAll(filepath.Join(game, "data", "maps"), 0755)
	os.WriteFile(filepath.Join(game, "data", "maps", "maps_fillTypes.xml"), []byte(synthFillTypesXML), 0644)
	os.WriteFile(filepath.Join(game, "data", "maps", "maps_fruitTypes.xml"), []byte(synthFruitCategoriesXML), 0644)
	os.WriteFile(filepath.Join(dir, "fruitTypes.json"), []byte(`{"fruitTypes":[{"name":"WHEAT","literPerSqm":0.89,"seedUsagePerSqm":0.0308,"allowsSeeding":true}]}`), 0644)
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), []byte(`{"vehicles":[{"name":"HR 6040","sowFruits":["WHEAT"],"harvestFruits":[]}]}`), 0644)
	store := newPFStore(dir, mods)
	store.gameDir = game
	type body struct {
		Horizon            int             `json:"horizon"`
		EquipmentCostKnown bool            `json:"equipmentCostKnown"`
		Fields             []strategyField `json:"fields"`
	}
	get := func(url string) body {
		var b body
		w := httptest.NewRecorder()
		handleStrategy(store)(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != 200 {
			t.Fatalf("%s: status %d", url, w.Code)
		}
		json.Unmarshal(w.Body.Bytes(), &b)
		return b
	}
	if b := get("/"); b.EquipmentCostKnown || b.Fields[0].Crops[0].ToBuy != nil {
		t.Errorf("no catalogue: %+v", b)
	}
	os.WriteFile(filepath.Join(dir, "storeCatalog.json"), []byte(`{"items":[
		{"name":"Header","category":"CUTTERS","price":30000,"xml":"h.xml","harvestCategories":["GRAINHEADER"],"combinations":["c.xml"]},
		{"name":"Combine","category":"HARVESTERS","price":104500,"xml":"c.xml"}]}`), 0644)
	b := get("/?horizon=10")
	w := b.Fields[0].Crops[0]
	if !b.EquipmentCostKnown || b.Horizon != 10 || w.ToBuy == nil || w.ToBuy.Cost != 134500 {
		t.Errorf("known %v horizon %d wheat %+v", b.EquipmentCostKnown, b.Horizon, w.ToBuy)
	}
	for _, q := range []string{"/", "/?horizon=0", "/?horizon=x", "/?horizon=500"} {
		if h := get(q).Horizon; h != 5 {
			t.Errorf("%s: horizon %d, want 5", q, h)
		}
	}
}

func TestStrategyCropsSoldAtHarvest(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(`<map><fillTypes><fillType name="SPINACH"><economy pricePerLiter="1"/></fillType><fillType name="WHEAT"><economy pricePerLiter="1"/></fillType></fillTypes></map>`))
	crops := strategyCrops([]fruitTypeEntry{{Name: "SPINACH", LiterPerSqm: 1, AllowsSeeding: true}, {Name: "WHEAT", LiterPerSqm: 1, AllowsSeeding: true}}, ft)
	if !crops[0].SoldAtHarvest || crops[1].SoldAtHarvest {
		t.Errorf("crops = %+v", crops)
	}
}

// Planting material (Lead, 2026-11-29): potatoes, sugarcane, poplar and
// rice are planted with their own material, priced as that fill type, never
// at the seed price; without a price the cost is unknown.
func TestStrategyCropsPlantingMaterial(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(`<map><fillTypes>
		<fillType name="POTATO"><economy pricePerLiter="0.222"/></fillType>
		<fillType name="RICE"><economy pricePerLiter="1"/></fillType>
		<fillType name="RICESAPLINGS"><economy pricePerLiter="3.33"/></fillType>
		<fillType name="POPLAR"><economy pricePerLiter="0.04"/></fillType>
		<fillType name="SUGARCANE"><economy pricePerLiter="0.119"/></fillType>
		<fillType name="WHEAT"><economy pricePerLiter="1"/></fillType>
	</fillTypes></map>`))
	delete(ft, "SUGARCANE_MISSING")
	fruits := []fruitTypeEntry{}
	for _, n := range []string{"POTATO", "RICE", "POPLAR", "SUGARCANE", "WHEAT"} {
		fruits = append(fruits, fruitTypeEntry{Name: n, LiterPerSqm: 1, AllowsSeeding: true})
	}
	got := map[string]strategyCrop{}
	for _, c := range strategyCrops(fruits, ft) {
		got[c.Name] = c
	}
	for name, want := range map[string]struct {
		ft    string
		price float64
	}{"POTATO": {"POTATO", 0.222}, "RICE": {"RICESAPLINGS", 3.33}, "POPLAR": {"POPLAR", 0.04}, "SUGARCANE": {"SUGARCANE", 0.119}} {
		c := got[name]
		if c.SeedFillType != want.ft || c.SeedPricePerLiter == nil || *c.SeedPricePerLiter != want.price {
			t.Errorf("%s: %q %v", name, c.SeedFillType, c.SeedPricePerLiter)
		}
	}
	if c := got["WHEAT"]; c.SeedFillType != "" || c.SeedPricePerLiter != nil {
		t.Errorf("wheat sows seeds: %+v", c)
	}
	delete(ft, "RICESAPLINGS")
	for _, c := range strategyCrops(fruits[1:2], ft) {
		if c.SeedFillType != "RICESAPLINGS" || c.SeedPricePerLiter != nil {
			t.Errorf("unpriced saplings: %+v", c)
		}
	}
}

func TestStrategyCropsMassPerLiter(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(`<map><fillTypes><fillType name="GRASS"><physics massPerLiter="0.30"/><economy pricePerLiter="0.045"/></fillType></fillTypes></map>`))
	if c := strategyCrops([]fruitTypeEntry{{Name: "GRASS", LiterPerSqm: 4.37, AllowsSeeding: true}}, ft); c[0].MassPerLiter != 0.3 {
		t.Errorf("mass = %v", c[0].MassPerLiter)
	}
}

// Poplar's sale value is uncertain (Lead, 2026-11-29): its fill type POPLAR
// is the sapling pallet's, while a forage harvester turns poplar into
// WOODCHIPS ×3; the price stays, flagged to check.
func TestStrategyCropsPriceToCheck(t *testing.T) {
	ft, _ := parseGameFillTypes([]byte(`<map><fillTypes><fillType name="POPLAR"><economy pricePerLiter="0.04"/></fillType><fillType name="WHEAT"><economy pricePerLiter="1"/></fillType></fillTypes></map>`))
	crops := strategyCrops([]fruitTypeEntry{{Name: "POPLAR", LiterPerSqm: 1, AllowsSeeding: true}, {Name: "WHEAT", LiterPerSqm: 1, AllowsSeeding: true}}, ft)
	if !crops[0].PriceToCheck || crops[1].PriceToCheck {
		t.Errorf("crops = %+v", crops)
	}
	r := strategyForCrop(testField55, crops[0], testInputs)
	if !r.PriceToCheck {
		t.Error("result not flagged")
	}
}
