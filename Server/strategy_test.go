package main

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
)

// Wheat as the game defines it (fruitTypes.json; maps_fillTypes.xml) and as
// Precision Farming requires it (PrecisionFarming.xml fruitRequirements).
var testWheat = strategyCrop{
	Name: "WHEAT", LiterPerSqm: 0.89, SeedUsagePerSqm: 0.0308, PricePerLiter: 0.337,
	Factors: []float64{1.00, 1.07, 0.99, 0.94, 0.85, 0.81, 0.86, 0.99, 1.08, 1.13, 1.21, 1.08},
}

var testInputs = strategyInputs{
	SeedPrice: 0.9, FertilizerPrice: 1.6, FertilizerNPerLiter: 0.27 * 0.8, LimePrice: 0.225,
	PriceMultiplier: 1, CostMultiplier: 1,
	Requirements: map[string][4]pfRequirement{
		"WHEAT": {{Target: 140, Potential: 0.8}, {Target: 180, Potential: 1.0}, {Target: 200, Potential: 1.25}, {Target: 160, Potential: 0.9}},
		"OAT":   {{Target: 80, Potential: 0.8}, {Target: 100, Potential: 1.0}, {Target: 140, Potential: 1.25}, {Target: 100, Potential: 0.9}},
	},
}

func f64p(v float64) *float64 { return &v }
func intp(v int) *int         { return &v }

// Field 55 of savegame2 (exact values of /api/pf/fields).
var testField55 = pfFieldSummary{
	FarmlandID: 55, AreaHa: 2.92, SampledPct: 100, PHMean: f64p(6.23), LimeL: intp(986), NMean: intp(65),
	SoilShares: []float64{0.5422592997811816, 0.26066739606126915, 0.19707330415754923, 0},
}

// Hand oracle, wheat on field 55, care multiplier 1 (not yet measured):
//
//	potential  0.54226×0.8 + 0.26067×1.0 + 0.19707×1.25        = 0.940816
//	yield      0.89 l/m² × 10,000 × 0.940816                  = 8,373.27 l/ha
//	price      0.337 €/l × 1.21 (best factor, period 11)       = 0.40777 €/l
//	revenue    8,373.27 × 0.40777                             = 3,414.37 €/ha
//	seed       0.0308 × 10,000 × 0.90                         =   277.20 €/ha
//	lime       986 l / 2.92 ha × 0.225                        =    75.976 €/ha
//	nitrogen   target 0.54226×140 + 0.26067×180 + 0.19707×200 = 162.2511 kg/ha,
//	           need 162.2511 − 65 = 97.2511 kg, / 0.216 kg/l × 1.60 = 720.378 €/ha
//	margin     3,414.37 − 277.20 − 75.976 − 720.378           = 2,340.81 €/ha,
//	           × 2.92 ha                                      = 6,835.17 €
func TestStrategyWheatOnField55HandOracle(t *testing.T) {
	r := strategyForCrop(testField55, testWheat, testInputs)
	check := func(label string, got, want, tol float64) {
		if math.Abs(got-want) > tol {
			t.Errorf("%s = %.6f, want %.6f", label, got, want)
		}
	}
	check("potential", r.YieldPotential, 0.940816, 1e-6)
	check("yield l/ha", r.YieldLPerHa, 8373.27, 0.01)
	check("price €/l", r.PricePerLiter, 0.40777, 1e-6)
	check("revenue €/ha", r.RevenuePerHa, 3414.37, 0.01)
	check("seed €/ha", r.SeedCostPerHa, 277.20, 1e-6)
	check("lime €/ha", r.LimeCostPerHa, 75.976, 0.001)
	check("nitrogen €/ha", r.NitrogenCostPerHa, 720.378, 0.001)
	check("margin €/ha", r.MarginPerHa, 2340.81, 0.01)
	check("margin field €", r.MarginField, 6835.17, 0.03)
	if r.BestPeriod != 11 {
		t.Errorf("best period = %d, want 11", r.BestPeriod)
	}
}

func TestStrategyCareMultiplierAndCostMultiplier(t *testing.T) {
	in := testInputs
	in.CareMultiplier = f64p(1.5)
	in.CostMultiplier = 2
	r := strategyForCrop(testField55, testWheat, in)
	if math.Abs(r.YieldLPerHa-8373.27*1.5) > 0.02 || math.Abs(r.SeedCostPerHa-554.4) > 1e-6 {
		t.Errorf("yield %v, seed %v, want ×1.5 and ×2", r.YieldLPerHa, r.SeedCostPerHa)
	}
}

func TestStrategyWithoutPFData(t *testing.T) {
	// No sample: soil shares known, pH and nitrogen unknown, so no lime or
	// nitrogen cost, and a flag.
	f := pfFieldSummary{FarmlandID: 1, AreaHa: 2, SoilShares: []float64{0, 1, 0, 0}}
	r := strategyForCrop(f, testWheat, testInputs)
	if r.LimeCostPerHa != 0 || r.NitrogenCostPerHa != 0 || !r.SoilStateUnknown || r.YieldPotential != 1.0 {
		t.Errorf("unsampled field = %+v", r)
	}
	// No soil data at all: potential 1.
	g := pfFieldSummary{FarmlandID: 2, AreaHa: 1}
	if r := strategyForCrop(g, testWheat, testInputs); r.YieldPotential != 1 {
		t.Errorf("no soil data: potential %v, want 1", r.YieldPotential)
	}
}

func TestStrategyRanksCropsPerField(t *testing.T) {
	oat := strategyCrop{Name: "OAT", LiterPerSqm: 0.45, SeedUsagePerSqm: 0.0283, PricePerLiter: 0.302,
		Factors: []float64{1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1}}
	poplar := strategyCrop{Name: "POPLAR", LiterPerSqm: 1, SeedUsagePerSqm: 0.001, PricePerLiter: 1, Factors: []float64{1}}
	rep := buildStrategyReport([]pfFieldSummary{testField55}, []strategyCrop{oat, testWheat, poplar}, testInputs)
	if len(rep.Fields) != 1 {
		t.Fatalf("fields = %d", len(rep.Fields))
	}
	crops := rep.Fields[0].Crops
	if len(crops) != 2 || crops[0].Crop != "WHEAT" || crops[1].Crop != "OAT" {
		t.Errorf("ranking = %+v, want wheat then oat, poplar left out (no PF requirement)", crops)
	}
	if rep.CareMultiplierMeasured {
		t.Error("care multiplier reported as measured")
	}
}

func getJSON(t *testing.T, h http.HandlerFunc, v any) int {
	t.Helper()
	w := httptest.NewRecorder()
	h(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Code == 200 {
		if err := json.Unmarshal(w.Body.Bytes(), v); err != nil {
			t.Fatal(err)
		}
	}
	return w.Code
}

// Rice and long grain rice grow only in a rice paddy (the game's sowing
// machine refuses another field type; FS Academy news 556 and 557). A field
// counts as a paddy when paddy covers at least half of it; an unknown paddy
// area counts as none.
func TestStrategyPaddyCropsOnlyOnPaddies(t *testing.T) {
	rice := strategyCrop{Name: "RICELONGGRAIN", LiterPerSqm: 0.9, SeedUsagePerSqm: 0.05, PricePerLiter: 5,
		Factors: []float64{1}, RequiredFieldType: "RICE"}
	in := testInputs
	in.Requirements = map[string][4]pfRequirement{"WHEAT": testInputs.Requirements["WHEAT"],
		"RICELONGGRAIN": {{Potential: 1}, {Potential: 1}, {Potential: 1}, {Potential: 1}}}
	paddy := pfFieldSummary{FarmlandID: 7, AreaHa: 1}
	small := pfFieldSummary{FarmlandID: 8, AreaHa: 1}
	in.RicePaddyHa = map[int]float64{7: 0.6, 8: 0.2}
	rep := buildStrategyReport([]pfFieldSummary{testField55, paddy, small}, []strategyCrop{testWheat, rice}, in)
	names := func(i int) []string {
		var out []string
		for _, c := range rep.Fields[i].Crops {
			out = append(out, c.Crop)
		}
		return out
	}
	if got := names(0); len(got) != 1 || got[0] != "WHEAT" {
		t.Errorf("field 55 (paddy unknown) = %v, want wheat only", got)
	}
	if got := names(1); len(got) != 2 || got[0] != "RICELONGGRAIN" {
		t.Errorf("paddy field = %v, want rice first", got)
	}
	if got := names(2); len(got) != 1 || got[0] != "WHEAT" {
		t.Errorf("field with a small paddy = %v, want wheat only", got)
	}
}

// testGrowth: a crop sowable in the given periods, growing one state per
// period from state 1 to its ready state, harvested offset periods after
// sowing (0: never ready).
func testGrowth(offset int, plant ...int) *cropGrowth {
	g := &cropGrowth{Harvest: map[int]int{}}
	ready := offset + 1
	for p := range g.Updates {
		g.Updates[p] = map[int]int{}
		for s := 1; s < ready; s++ {
			g.Updates[p][s] = s + 1
		}
	}
	if offset > 0 {
		g.Harvest[ready] = ready + 1
	}
	for _, p := range plant {
		g.Plantable[p-1] = true
	}
	return g
}

// Sowing windows (Lead, 2026-11-29): in October (period 8) a crop sown now
// keeps its place; one sown later shows its sowing period; one whose first
// harvest the wait pushes beyond the coming 12 months is dropped, unless it
// never ripens within 12 months anyway (a multi-year crop); a crop that is
// never harvested is dropped.
func TestStrategySowingWindows(t *testing.T) {
	in := testInputs
	in.Seasonal, in.Period = true, 8
	reqs := map[string][4]pfRequirement{}
	crop := func(name string, g *cropGrowth) strategyCrop {
		reqs[name] = [4]pfRequirement{{Potential: 1}, {Potential: 1}, {Potential: 1}, {Potential: 1}}
		c := testWheat
		c.Name, c.Growth = name, g
		return c
	}
	crops := []strategyCrop{
		crop("NOW", testGrowth(9, 8)),
		crop("MARCH", testGrowth(6, 1)),
		crop("AUGUST", testGrowth(11, 6)),
		crop("TREES", testGrowth(14, 1)),
		crop("COVER", testGrowth(0, 8)),
		crop("NODATA", nil),
	}
	in.Requirements = reqs
	got := map[string]int{}
	for _, c := range buildStrategyReport([]pfFieldSummary{testField55}, crops, in).Fields[0].Crops {
		got[c.Crop] = c.SowPeriod
	}
	want := map[string]int{"NOW": 0, "MARCH": 1, "TREES": 1, "NODATA": 0}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("sowing periods = %v, want %v", got, want)
	}
	in.Seasonal = false
	if n := len(buildStrategyReport([]pfFieldSummary{testField55}, crops, in).Fields[0].Crops); n != 6 {
		t.Errorf("growth not seasonal: %d crops, want all 6", n)
	}
}

// regrowGrowth: sowable every period, ready ripen periods after sowing,
// harvested into a state that starts again from state 1.
func regrowGrowth(ripen int) *cropGrowth {
	g := &cropGrowth{Harvest: map[int]int{ripen + 1: ripen + 2}}
	for p := range g.Updates {
		g.Updates[p] = map[int]int{ripen + 2: 1}
		for s := 1; s <= ripen; s++ {
			g.Updates[p][s] = s + 1
		}
		g.Plantable[p] = true
	}
	return g
}

// Several harvests per cycle (Lead, 2026-11-29): each harvest sells the
// yield and takes its nitrogen again; seed, lime and the first nitrogen are
// paid once per cycle; the margin is per year of the cycle.
//
//	field 55 wheat (hand oracle above): revenue 3,414.37, seed 277.20,
//	lime 75.976, nitrogen 720.378 €/ha; a harvest takes 30 kg N/ha,
//	30 / 0.216 × 1.60 = 222.222 €/ha.
//	3 harvests in 1 year: 3 × 3,414.37 − 277.20 − 75.976 − 720.378
//	                      − 2 × 222.222                   = 8,725.11 €/ha
//	3 harvests in 2 years (offsets 5, 11, 17): the same / 2  = 4,362.55 €/ha
func TestStrategyHarvestsPerCycle(t *testing.T) {
	in := testInputs
	in.Seasonal, in.Period = true, 8
	w := in.Requirements["WHEAT"]
	for i := range w {
		w[i].Reduction = 30
	}
	in.Requirements = map[string][4]pfRequirement{"WHEAT": w}
	c := testWheat
	c.Growth, c.MaxHarvests = regrowGrowth(1), 3
	r := strategyForCrop(testField55, c, in)
	if math.Abs(r.MarginPerHa-8725.11) > 0.02 || r.Harvests != 3 || r.CycleYears != 0 {
		t.Errorf("3 harvests a year: margin %.2f, harvests %d, years %d", r.MarginPerHa, r.Harvests, r.CycleYears)
	}
	c.Growth = regrowGrowth(5)
	r = strategyForCrop(testField55, c, in)
	if math.Abs(r.MarginPerHa-4362.55) > 0.02 || r.Harvests != 3 || r.CycleYears != 2 {
		t.Errorf("3 harvests in 2 years: margin %.2f, harvests %d, years %d", r.MarginPerHa, r.Harvests, r.CycleYears)
	}
	if math.Abs(r.MarginField-r.MarginPerHa*testField55.AreaHa) > 1e-6 {
		t.Errorf("field margin %v", r.MarginField)
	}
	// One harvest: unchanged, no cycle fields.
	c.Growth, c.MaxHarvests = testGrowth(9, 8), 0
	if r := strategyForCrop(testField55, c, in); math.Abs(r.MarginPerHa-2340.81) > 0.01 || r.Harvests != 0 {
		t.Errorf("one harvest: %+v", r)
	}
}

// Spinach cannot be stored (FS Academy 558): each harvest sells at its own
// period's price, not at the year's best.
func TestStrategySoldAtHarvest(t *testing.T) {
	in := testInputs
	in.Seasonal, in.Period = true, 8
	c := testWheat
	c.Factors = []float64{1, 1, 1, 1, 1, 1, 1, 1, 0.9, 2, 1.1, 1}
	c.Growth, c.MaxHarvests, c.SoldAtHarvest = regrowGrowth(1), 2, true
	r := strategyForCrop(testField55, c, in)
	want := r.YieldLPerHa * (0.9 + 1.1) * c.PricePerLiter * in.PriceMultiplier
	if math.Abs(r.RevenuePerHa-want) > 1e-6 || !r.SoldAtHarvest || r.BestPeriod != 9 {
		t.Errorf("revenue %.2f want %.2f, sold at harvest %v, period %d", r.RevenuePerHa, want, r.SoldAtHarvest, r.BestPeriod)
	}
	// Without the crop's timing, the year's mean price.
	in.Seasonal = false
	r = strategyForCrop(testField55, c, in)
	mean := (9 + 0.9 + 2 + 1.1) / 12
	if math.Abs(r.RevenuePerHa-r.YieldLPerHa*mean*c.PricePerLiter) > 1e-6 || !r.SoldAtHarvest {
		t.Errorf("no timing: revenue %.2f", r.RevenuePerHa)
	}
}

// A crop planted with its own material pays that material's price; an
// unpriced material costs nothing in the margin and is flagged.
func TestStrategyPlantingMaterialCost(t *testing.T) {
	c := testWheat
	price := 0.2
	c.SeedFillType, c.SeedPricePerLiter = "POTATO", &price
	r := strategyForCrop(testField55, c, testInputs)
	if math.Abs(r.SeedCostPerHa-0.0308*10000*0.2) > 1e-9 || r.SeedFillType != "POTATO" || r.SeedCostUnknown {
		t.Errorf("priced material: %+v", r)
	}
	c.SeedPricePerLiter = nil
	r = strategyForCrop(testField55, c, testInputs)
	if r.SeedCostPerHa != 0 || !r.SeedCostUnknown {
		t.Errorf("unpriced material: %+v", r)
	}
	if r := strategyForCrop(testField55, testWheat, testInputs); math.Abs(r.SeedCostPerHa-277.2) > 1e-9 || r.SeedFillType != "" {
		t.Errorf("seeds: %+v", r)
	}
}

// Bulky crops (Lead, 2026-11-29): the load to haul per hectare and per year,
// in tonnes when the fill type's mass is known, else in litres; shown from
// 30 t (60,000 l), about twice a full-care wheat harvest (17,900 l × 0.78).
func TestStrategyHaulForBulkyCrops(t *testing.T) {
	in := testInputs
	in.Seasonal, in.Period = true, 8
	in.Requirements = map[string][4]pfRequirement{"GRASS": {{Potential: 1}, {Potential: 1}, {Potential: 1}, {Potential: 1}}}
	grass := strategyCrop{Name: "GRASS", LiterPerSqm: 4.37, PricePerLiter: 0.045, Factors: []float64{1}, MassPerLiter: 0.3,
		Growth: regrowGrowth(1), MaxHarvests: 4}
	r := strategyForCrop(testField55, grass, in)
	if r.Haul == nil || math.Abs(r.Haul.Tonnes-43700*4*0.3/1000) > 1e-6 {
		t.Errorf("grass haul = %+v", r.Haul)
	}
	grass.MassPerLiter = 0
	if r := strategyForCrop(testField55, grass, in); r.Haul == nil || r.Haul.Tonnes != 0 || math.Abs(r.Haul.Litres-43700*4) > 1e-6 {
		t.Errorf("no mass: %+v", r.Haul)
	}
	w := testWheat
	w.MassPerLiter = 0.78
	if r := strategyForCrop(testField55, w, testInputs); r.Haul != nil {
		t.Errorf("wheat is not bulky: %+v", r.Haul)
	}
}
