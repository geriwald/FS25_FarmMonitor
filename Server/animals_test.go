package main

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

// Frozen real data: Alps savegame of 2026-11-26, history from game day 6 at
// 20:00 to day 8 at 07:01. The exports predate the rates/clusters fields.
const (
	fixtureDir   = "testdata/animals"
	historyDir   = "testdata/animals/history"
	fixtureSave  = "FS25_Alpine.LS25_Alpine_2026-11-26"
	cowBarnID    = "placeable8678c0933d50278f19d3d55758f4a3ae"
	chickenID    = "placeable3cc8155bad733ceb90c403f141bda299"
	milkPriceErl = 2.7719
)

func near(t *testing.T, label string, got, want, tol float64) {
	t.Helper()
	if math.Abs(got-want) > tol {
		t.Errorf("%s = %.3f, want %.3f ± %.3f", label, got, want, tol)
	}
}

func fixtureHistory(t *testing.T) []historyRow {
	t.Helper()
	rows, err := readHusbandryHistory(historyDir, fixtureSave)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func upTo(rows []historyRow, day, hour, minute int) []historyRow {
	limit := (day*24+hour)*60 + minute
	var out []historyRow
	for _, r := range rows {
		if r.minute() <= limit {
			out = append(out, r)
		}
	}
	return out
}

func strawLevel(h husbandry) (float64, bool) {
	if h.Straw == nil {
		return 0, false
	}
	return h.Straw.Value, true
}

func foodLevel(h husbandry) (float64, bool) {
	if h.FoodTotal == nil {
		return 0, false
	}
	return h.FoodTotal.Value, true
}

func TestMeasureCowStrawOverLastDay(t *testing.T) {
	// Hourly ticks remove about 79 L (the mod later exported 79.17 L/h). The
	// endpoints of the window give 2,217 L/day because one hour caught up five
	// ticks; the median tick ignores that.
	rate, ok := measureDailyRate(fixtureHistory(t), cowBarnID, strawLevel, false)
	if !ok {
		t.Fatal("straw rate not measured")
	}
	near(t, "cow straw per day", rate, 79.17*24, 25)
}

func TestMeasureChickenFoodOverWholeDay(t *testing.T) {
	// Day 6 23:00 → day 7 23:01, 101 chickens: 21 L per hourly tick.
	rows := upTo(fixtureHistory(t), 7, 23, 1)
	rate, ok := measureDailyRate(rows, chickenID, foodLevel, false)
	if !ok {
		t.Fatal("chicken food rate not measured")
	}
	near(t, "chicken food per day", rate, 21*24, 1)
}

func TestMeasureIgnoresCatchUpHour(t *testing.T) {
	// 10 L per hourly tick, except one hour that books five ticks at once.
	// The window's endpoints would say 280 L/day; the game's rate is 240.
	var rows []historyRow
	level := 1000.0
	for hour := 0; hour <= 24; hour++ {
		day := 5 + hour/24
		if hour > 0 {
			if hour == 12 {
				level -= 50
			} else {
				level -= 10
			}
		}
		d := day
		rows = append(rows, historyRow{
			GameTime: gameTime{MonotonicDay: &d, Hour: hour % 24, Minute: 1},
			Data:     []husbandry{{UniqueID: "h", NumAnimals: 10, Straw: levelPtr(level)}},
		})
	}
	rate, ok := measureDailyRate(rows, "h", strawLevel, false)
	if !ok {
		t.Fatal("rate not measured")
	}
	near(t, "rate with a catch-up hour", rate, 240, 1e-9)
}

func TestMeasureRejectsHerdChange(t *testing.T) {
	// The flock grows from 101 to 201 inside the last 24 game hours.
	if _, ok := measureDailyRate(fixtureHistory(t), chickenID, foodLevel, false); ok {
		t.Error("rate measured across a herd size change")
	}
}

func TestMeasureRejectsFeedingRobotTrough(t *testing.T) {
	// The GEA robot refills the trough, so its level rises: not a consumption.
	if _, ok := measureDailyRate(fixtureHistory(t), cowBarnID, foodLevel, false); ok {
		t.Error("food rate measured from a rising trough")
	}
}

func TestMeasureIgnoresRowOrderAndDuplicates(t *testing.T) {
	rows := fixtureHistory(t)
	want, _ := measureDailyRate(rows, cowBarnID, strawLevel, false)
	shuffled := make([]historyRow, 0, 2*len(rows))
	for i := len(rows) - 1; i >= 0; i-- {
		shuffled = append(shuffled, rows[i], rows[i])
	}
	got, ok := measureDailyRate(shuffled, cowBarnID, strawLevel, false)
	if !ok || got != want {
		t.Errorf("shuffled rate = %v (ok %v), want %v", got, ok, want)
	}
}

func fixtureReport(t *testing.T) animalReport {
	t.Helper()
	in, err := loadAnimalInputs(fixtureDir, historyDir)
	if err != nil {
		t.Fatal(err)
	}
	return buildAnimalReport(in)
}

func findHusbandry(t *testing.T, r animalReport, id string) husbandryReport {
	t.Helper()
	for _, h := range r.Husbandries {
		if h.UniqueID == id {
			return h
		}
	}
	t.Fatalf("husbandry %s missing from report", id)
	return husbandryReport{}
}

func TestReportCowBarnFromRealData(t *testing.T) {
	r := fixtureReport(t)
	if r.SavegameID != fixtureSave || r.DaysPerPeriod != 1 || !r.DaysPerPeriodAssumed {
		t.Errorf("header = %q %d assumed=%v", r.SavegameID, r.DaysPerPeriod, r.DaysPerPeriodAssumed)
	}
	cow := findHusbandry(t, r, cowBarnID)
	if cow.StrawDays == nil {
		t.Fatal("strawDays missing")
	}
	near(t, "cow straw days", *cow.StrawDays, 17530/(79.17*24), 0.15)
	if cow.Sources["straw"] != "measured" {
		t.Errorf("straw source = %q, want measured", cow.Sources["straw"])
	}
	if cow.FoodDays != nil {
		t.Errorf("foodDays = %v, want nil (no nominal rate, robot trough rejected)", *cow.FoodDays)
	}
	if cow.FreeSlots != 85 {
		t.Errorf("freeSlots = %d, want 85", cow.FreeSlots)
	}
	var milk *outputReport
	for i := range cow.Outputs {
		if cow.Outputs[i].FillType == "MILK" {
			milk = &cow.Outputs[i]
		}
	}
	if milk == nil {
		t.Fatal("milk output missing")
	}
	milkPerDay := 125.0 * 24 // 125 L per hourly tick
	near(t, "milk per month", milk.PerMonth, milkPerDay, 20)
	if milk.Station != "Fromagerie Erlengrat" || milk.PricePerLiter != milkPriceErl {
		t.Errorf("milk station = %q at %v", milk.Station, milk.PricePerLiter)
	}
	near(t, "milk revenue per month", milk.RevenuePerMonth, milkPerDay*milkPriceErl, 20*milkPriceErl)
	near(t, "barn revenue per month", cow.RevenuePerMonth, milkPerDay*milkPriceErl, 20*milkPriceErl)
	for _, o := range cow.Outputs {
		if (o.FillType == "MANURE" || o.FillType == "LIQUIDMANURE") && o.RevenuePerMonth != 0 {
			t.Errorf("%s counted as revenue", o.FillType)
		}
	}
}

func f(v float64) *float64 { return &v }

func TestReportNominalRates(t *testing.T) {
	in := animalInputs{
		SavegameID:    "synthetic",
		DaysPerPeriod: 3,
		Food: map[string]animalFoodDef{
			"PIG": {ConsumptionType: "PARALLEL", Groups: []foodGroup{
				{Title: "Base", EatWeight: 0.45}, {Title: "Grain", EatWeight: 0.23},
				{Title: "Protein", EatWeight: 0.17}, {Title: "Roots", EatWeight: 0.15},
			}},
			"CHICKEN": {ConsumptionType: "SERIAL", Groups: []foodGroup{{Title: "Grain", EatWeight: 1}}},
		},
		Husbandries: []husbandry{
			{
				UniqueID: "pigs", AnimalType: "PIG", NumAnimals: 10, MaxAnimals: 40,
				Food:  []level{{Value: 900}, {Value: 460}, {Value: 0}, {Value: 300}},
				Rates: &husbandryRates{TimeAdjustment: 1, Food: f(100.0 / 24), WaterAutomatic: true, Water: f(50)},
			},
			{
				UniqueID: "hens", AnimalType: "CHICKEN", NumAnimals: 100, MaxAnimals: 500,
				Food:      []level{{Value: 1000}},
				FoodTotal: &level{Value: 1000},
				Straw:     &level{Value: 300},
				Rates: &husbandryRates{
					TimeAdjustment: 0.5, ProductionFactor: 1, GlobalProductionFactor: 0.8,
					Food: f(10), Straw: f(5),
					Outputs: []rateOutput{{FillType: "EGG", LitersPerHour: 2}},
				},
			},
		},
		Goods: []good{{FillType: "EGG", SellingStations: []sellingStation{
			{Name: "Bakery", Price: 3.8}, {Name: "Market", Price: 4.0},
		}}},
	}
	r := buildAnimalReport(in)

	pigs := findHusbandry(t, r, "pigs")
	if pigs.FoodDays == nil || *pigs.FoodDays != 0 || pigs.LimitingGroup != "Protein" {
		t.Errorf("pigs food = %v limiting %q, want 0 days on Protein", pigs.FoodDays, pigs.LimitingGroup)
	}
	if !pigs.WaterAutomatic || pigs.WaterDays != nil {
		t.Errorf("pigs water automatic=%v days=%v", pigs.WaterAutomatic, pigs.WaterDays)
	}

	hens := findHusbandry(t, r, "hens")
	// 10 L/h × 0.5 × 24 = 120 L/day; 1,000 L last 8.33 days.
	near(t, "hens food days", *hens.FoodDays, 1000.0/120, 1e-9)
	near(t, "hens straw days", *hens.StrawDays, 300.0/60, 1e-9)
	if hens.LimitingGroup != "Grain" || hens.Sources["food"] != "nominal" {
		t.Errorf("hens limiting %q source %q", hens.LimitingGroup, hens.Sources["food"])
	}
	// 2 L/h × 0.5 × 24 × 1 × 0.8 = 19.2 L/day, × 3 days per month, at 4.0 €/L.
	near(t, "egg per month", hens.Outputs[0].PerMonth, 19.2*3, 1e-9)
	near(t, "hens revenue", hens.RevenuePerMonth, 19.2*3*4.0, 1e-9)
	if hens.Outputs[0].Station != "Market" {
		t.Errorf("egg station = %q, want Market", hens.Outputs[0].Station)
	}
}

func TestReportFlagsMeasuredNominalGap(t *testing.T) {
	in, err := loadAnimalInputs(fixtureDir, historyDir)
	if err != nil {
		t.Fatal(err)
	}
	for i := range in.Husbandries {
		if in.Husbandries[i].UniqueID == cowBarnID {
			// Nominal straw 3,000 L/day against ~1,900 L/day measured.
			in.Husbandries[i].Rates = &husbandryRates{TimeAdjustment: 1, Straw: f(125)}
		}
	}
	cow := findHusbandry(t, buildAnimalReport(in), cowBarnID)
	if cow.Sources["straw"] != "nominal" {
		t.Errorf("straw source = %q, want nominal", cow.Sources["straw"])
	}
	if len(cow.Mismatches) != 1 || cow.Mismatches[0] != "straw" {
		t.Errorf("mismatches = %v, want [straw]", cow.Mismatches)
	}
}

func TestLoadAcceptsLuaEmptyObjectsAsEmptyLists(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("husbandries.json", `{"savegameId":"s","husbandries":[{"uniqueId":"a","animalType":"COW","food":{},"outputs":{},"clusters":{},"rates":{"timeAdjustment":1,"outputs":{}}}]}`)
	write("animalFood.json", `{"animalFood":{}}`)
	write("goods.json", `{"goods":{}}`)
	in, err := loadAnimalInputs(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(in.Husbandries) != 1 || len(in.Husbandries[0].Food) != 0 {
		t.Errorf("husbandries = %+v", in.Husbandries)
	}
}

func TestAnimalsFlagPrintsSameJSONAsEndpoint(t *testing.T) {
	in, err := loadAnimalInputs(fixtureDir, historyDir)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := json.Marshal(buildAnimalReport(in))

	var buf bytes.Buffer
	if err := writeAnimalReport(&buf, fixtureDir, historyDir); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.TrimSpace(buf.Bytes()), want) {
		t.Errorf("CLI output differs from report JSON")
	}
}

func TestReportRobotBarnIgnoresTrough(t *testing.T) {
	// The trough of a feeding-robot barn is refilled from the robot's own
	// store, so its level says nothing about autonomy.
	in := animalInputs{
		DaysPerPeriod: 1,
		Food:          map[string]animalFoodDef{"COW": {ConsumptionType: "SERIAL", Groups: []foodGroup{{Title: "TMR", EatWeight: 1}}}},
		Husbandries: []husbandry{{
			UniqueID: "robot", AnimalType: "COW", NumAnimals: 20, MaxAnimals: 105,
			Food:      []level{{Title: "TMR (100%)", Value: 6854}},
			FoodTotal: &level{Value: 6854},
			Rates:     &husbandryRates{TimeAdjustment: 1, Food: f(146), FeedingRobot: true},
		}},
	}
	h := findHusbandry(t, buildAnimalReport(in), "robot")
	if h.FoodDays != nil || h.LimitingGroup != "" {
		t.Errorf("robot barn foodDays = %v limiting %q, want none", h.FoodDays, h.LimitingGroup)
	}
	if !h.FeedingRobot || h.RobotStore != "unknown" {
		t.Errorf("feedingRobot=%v robotStore=%q", h.FeedingRobot, h.RobotStore)
	}
	if h.Sources["food"] != "" {
		t.Errorf("food source = %q, want none", h.Sources["food"])
	}
}

func levelPtr(v float64) *level { return &level{Value: v} }

func TestReportRobotStock(t *testing.T) {
	in := animalInputs{
		DaysPerPeriod: 1,
		Husbandries: []husbandry{{
			UniqueID: "robot", AnimalType: "COW", NumAnimals: 20,
			Rates: &husbandryRates{TimeAdjustment: 1, Food: f(291.67), FeedingRobot: true},
			RobotStock: []robotSpot{
				{FillTypes: []string{"SILAGE"}, Level: 74101, Capacity: 115000},
				{FillTypes: []string{"STRAW"}, Level: 46119, Capacity: 49000},
			},
		}},
	}
	h := findHusbandry(t, buildAnimalReport(in), "robot")
	if h.RobotStore != "readable" {
		t.Errorf("robotStore = %q, want readable", h.RobotStore)
	}
	if len(h.RobotStock) != 2 || h.RobotStock[0].FillTypes[0] != "SILAGE" || h.RobotStock[1].Level != 46119 || h.RobotStock[1].Capacity != 49000 {
		t.Errorf("robotStock = %+v", h.RobotStock)
	}
	// Days per product need the recipe's ingredient shares, not exported yet.
	for _, s := range h.RobotStock {
		if s.Days != nil {
			t.Errorf("%v days = %v, want none until the recipe is known", s.FillTypes, *s.Days)
		}
	}
	if h.FoodDays != nil {
		t.Errorf("foodDays = %v, want none for a robot barn", *h.FoodDays)
	}
}

func TestReportRobotDaysFromRecipe(t *testing.T) {
	// Live values from the GEA barn on 2026-11-28: 291.67 L/h of ration,
	// recipe shares from feedingRobot.robot.recipe.ingredients.
	in := animalInputs{
		DaysPerPeriod: 1,
		Husbandries: []husbandry{{
			UniqueID: "robot", AnimalType: "COW", NumAnimals: 20,
			Rates: &husbandryRates{TimeAdjustment: 1, Food: f(291.66666666667), FeedingRobot: true},
			RobotStock: []robotSpot{
				{FillTypes: []string{"SILAGE"}, Level: 74101, Capacity: 115000},
				{FillTypes: []string{"STRAW"}, Level: 46119, Capacity: 49000},
				{FillTypes: []string{"DRYGRASS_WINDROW"}, Level: 29614, Capacity: 49000},
				{FillTypes: []string{"MINERAL_FEED"}, Level: 6475, Capacity: 49000},
				{FillTypes: []string{"UNUSED"}, Level: 10, Capacity: 100},
			},
			RobotRecipe: []recipeIngredient{
				{FillTypes: []string{"DRYGRASS_WINDROW"}, Ratio: 0.39007092198582},
				{FillTypes: []string{"SILAGE"}, Ratio: 0.39007092198582},
				{FillTypes: []string{"STRAW"}, Ratio: 0.17730496453901},
				{FillTypes: []string{"MINERAL_FEED"}, Ratio: 0.042553191489362},
			},
		}},
	}
	h := findHusbandry(t, buildAnimalReport(in), "robot")
	daily := 291.66666666667 * 24
	want := []float64{74101 / (daily * 0.39007092198582), 46119 / (daily * 0.17730496453901), 29614 / (daily * 0.39007092198582), 6475 / (daily * 0.042553191489362)}
	for i, w := range want {
		if h.RobotStock[i].Days == nil {
			t.Fatalf("%v days missing", h.RobotStock[i].FillTypes)
		}
		near(t, h.RobotStock[i].FillTypes[0]+" days", *h.RobotStock[i].Days, w, 1e-9)
	}
	if h.RobotStock[4].Days != nil {
		t.Errorf("a spot outside the recipe got days %v", *h.RobotStock[4].Days)
	}
	// Hay runs out first (about 10.8 days) and limits the barn.
	if h.FoodDays == nil || h.LimitingGroup != "DRYGRASS_WINDROW" {
		t.Fatalf("foodDays %v limiting %q, want hay", h.FoodDays, h.LimitingGroup)
	}
	near(t, "barn food days", *h.FoodDays, want[2], 1e-9)
	if h.Sources["food"] != "nominal" {
		t.Errorf("food source = %q, want nominal", h.Sources["food"])
	}
}
