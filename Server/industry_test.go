package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// testdata/industry holds a real productions.json and goods.json exported by
// the mod from the Alps savegame (2026-11-28 20:58), rate fields included,
// with the player's own selling stations already left out of goods.json.
// Best prices: hay 0.1697 €/L (Coopérative Agricole), silage 0.3701 €/L;
// water and grass have none.
const industryDir = "testdata/industry"

func industryFixture(t *testing.T) industryReport {
	t.Helper()
	in, err := loadIndustryInputs(industryDir)
	if err != nil {
		t.Fatal(err)
	}
	return buildIndustryReport(in)
}

func findPoint(t *testing.T, r industryReport, name string) pointReport {
	t.Helper()
	for _, p := range r.ProductionPoints {
		if p.Name == name {
			return p
		}
	}
	t.Fatalf("production point %q missing", name)
	return pointReport{}
}

func findChain(t *testing.T, p pointReport, name string) chainReport {
	t.Helper()
	for _, c := range p.Chains {
		if c.Name == name {
			return c
		}
	}
	t.Fatalf("chain %q missing", name)
	return chainReport{}
}

func findInput(t *testing.T, p pointReport, fillType string) inputReport {
	t.Helper()
	for _, i := range p.Inputs {
		if i.FillType == fillType {
			return i
		}
	}
	t.Fatalf("input %s missing", fillType)
	return inputReport{}
}

func TestIndustryGroundwaterPump(t *testing.T) {
	pump := findPoint(t, industryFixture(t), "Pompe pour eaux souterraines")
	water := findChain(t, pump, "Eau")
	// One active chain: no shared-throughput division. 240 cycles a month
	// of 1,000 L, i.e. 10,000 L per game hour with one day per month.
	near(t, "cycles per day", water.CyclesPerDay, 240, 1e-9)
	if pump.SharedThroughput {
		t.Error("one active chain flagged as shared throughput")
	}
	// Water has no selling price: the margin is only the running cost, and the
	// report says the water is not valued.
	near(t, "margin", water.MarginPerMonthFullRate, -0.041666666666667*1440, 1e-9)
	if water.IfSupplied {
		t.Error("running chain marked as if supplied")
	}
	if len(water.UnpricedOutputs) != 1 || water.UnpricedOutputs[0] != "WATER" || len(water.UnpricedInputs) != 0 {
		t.Errorf("unpriced in %v out %v, want out [WATER]", water.UnpricedInputs, water.UnpricedOutputs)
	}
	// The pump takes no groundwater per cycle, so the input never runs out.
	if water.ValueAddedPerInputLiter != nil {
		t.Errorf("value added per input litre = %v with no input litres", *water.ValueAddedPerInputLiter)
	}
	if gw := findInput(t, pump, "GROUNDWATER"); gw.Days != nil {
		t.Errorf("groundwater days = %v, want none", *gw.Days)
	}
	// Water is delivered, so it has no storage headroom to report.
	for _, o := range pump.Outputs {
		if o.HeadroomDays != nil {
			t.Errorf("%s in deliver mode has headroom %v", o.FillType, *o.HeadroomDays)
		}
	}
}

func TestIndustryHaySilageSharedThroughputAndBottleneck(t *testing.T) {
	plant := findPoint(t, industryFixture(t), "Hay Silage Production")
	// This placeable sets sharedThroughputCapacity="false": two active chains
	// each run at full rate.
	if plant.SharedThroughput || plant.ActiveChains != 2 {
		t.Fatalf("shared=%v active=%d, want not shared with 2 active chains", plant.SharedThroughput, plant.ActiveChains)
	}
	hay := findChain(t, plant, "De l'herbe à Foins")
	silage := findChain(t, plant, "De l'herbe à Ensilage")
	near(t, "hay cycles per day", hay.CyclesPerDay, 4800, 1e-6)
	near(t, "silage cycles per day", silage.CyclesPerDay, 4800, 1e-6)
	// If supplied: 720,000 L a month at the best price, minus the running
	// cost. Grass has no price, which the report says.
	cost := 0.016666666666667 * 1440
	near(t, "hay margin", hay.MarginPerMonthFullRate, 3.3333333333333*1440*150*0.1697-cost, 1e-6)
	near(t, "silage margin", silage.MarginPerMonthFullRate, 3.3333333333333*1440*150*0.3701-cost, 1e-6)
	// The headline figure: value added per litre of grass, here the output
	// price less a negligible running cost per cycle (0.005 € per 150 L).
	near(t, "hay value added per litre", *hay.ValueAddedPerInputLiter, 0.1697-0.016666666666667/3.3333333333333/150, 1e-12)
	near(t, "silage value added per litre", *silage.ValueAddedPerInputLiter, 0.3701-0.016666666666667/3.3333333333333/150, 1e-12)
	if len(hay.UnpricedInputs) != 1 || hay.UnpricedInputs[0] != "GRASS_WINDROW" {
		t.Errorf("hay unpriced inputs = %v, want [GRASS_WINDROW]", hay.UnpricedInputs)
	}
	if !hay.IfSupplied || !silage.IfSupplied {
		t.Error("stopped chains not marked as if supplied")
	}
	for _, c := range []chainReport{hay, silage} {
		if c.Bottleneck == nil || c.Bottleneck.Kind != "missingInputs" || c.Bottleneck.FillType != "GRASS_WINDROW" {
			t.Errorf("%s bottleneck = %+v, want missingInputs on grass", c.Name, c.Bottleneck)
		}
	}
	// 1 L of grass against 2 × 4,800 × 150 L a day.
	near(t, "grass days", *findInput(t, plant, "GRASS_WINDROW").Days, 1.0/(2*3.3333333333333*1440*150), 1e-12)
	// The inactive chain neither runs nor counts.
	off := findChain(t, plant, "Paille hachée Ensilage")
	if off.CyclesPerDay != 0 || off.Bottleneck != nil {
		t.Errorf("inactive chain = %+v", off)
	}
	if findInput(t, plant, "CHAFF").Days != nil {
		t.Error("input of an inactive chain got days")
	}
}

func TestIndustryOutputsAndCosts(t *testing.T) {
	in := industryInputs{
		DaysPerPeriod: 2, TimeAdjustment: f(1),
		Points: []productionPoint{{
			UniqueID: "p", Name: "Dairy",
			Inputs:  []prodLevel{{FillType: "MILK", Level: 1000, Capacity: 10000}},
			Outputs: []prodLevel{{FillType: "BUTTER", Level: 0, Capacity: 900, OutputMode: "keep"}, {FillType: "CHEESE", Level: 0, Capacity: 900, OutputMode: "sell"}},
			Productions: []productionChain{{
				ID: "c", Name: "Dairy", Status: "running",
				CyclesPerMinute: f(1.0 / 1440), CostsPerActiveMinute: f(1),
				Inputs:  []chainAmount{{FillType: "MILK", AmountPerCycle: 100}},
				Outputs: []chainAmount{{FillType: "BUTTER", AmountPerCycle: 30}, {FillType: "CHEESE", AmountPerCycle: 20}},
			}},
		}},
		DirectSellFactor: f(0.8),
		Goods: []good{
			{FillType: "MILK", SellingStations: []sellingStation{{Name: "Dairy", Price: 2}}},
			{FillType: "BUTTER", SellingStations: []sellingStation{{Name: "Shop", Price: 10}}},
			{FillType: "CHEESE", SellingStations: []sellingStation{{Name: "Shop", Price: 20}}},
		},
	}
	p := buildIndustryReport(in).ProductionPoints[0]
	c := p.Chains[0]
	// One cycle a game day, two days a month: 2 cycles a month.
	near(t, "cycles per day", c.CyclesPerDay, 1, 1e-9)
	// Butter kept: 60 L × 10 €. Cheese sold directly: 40 L × 20 € × 0.8.
	// Milk at its opportunity cost: 200 L × 2 €. Costs: 1 × 1,440 × 2.
	near(t, "margin", c.MarginPerMonthFullRate, 60*10+40*20*0.8-200*2-2880, 1e-9)
	var butter, cheese industryOutput
	for _, o := range p.Outputs {
		switch o.FillType {
		case "BUTTER":
			butter = o
		case "CHEESE":
			cheese = o
		}
	}
	if butter.PriceSource != "station" || cheese.PriceSource != "directSell" {
		t.Errorf("price sources = %q / %q", butter.PriceSource, cheese.PriceSource)
	}
	// Butter fills its 900 L of space at 30 L a day (30 days), but milk runs
	// out first (1,000 L at 100 L a day: 10 days) and is the bottleneck.
	near(t, "butter headroom", *butter.HeadroomDays, 30, 1e-9)
	if cheese.HeadroomDays != nil {
		t.Error("sold output has headroom")
	}
	if c.Bottleneck == nil || c.Bottleneck.Kind != "input" || c.Bottleneck.FillType != "MILK" {
		t.Fatalf("bottleneck = %+v, want milk input", c.Bottleneck)
	}
	near(t, "bottleneck days", *c.Bottleneck.Days, 10, 1e-9)
}

func TestIndustryFlagsUnverifiedCostMultiplier(t *testing.T) {
	// EconomyManager.COST_MULTIPLIER varies with the economic difficulty, and
	// whether it applies to production costs is not verified yet.
	if r := industryFixture(t); r.CostMultiplierVerified {
		t.Error("cost multiplier reported as verified")
	}
}

func TestIndustryWithoutRateFields(t *testing.T) {
	// The current mod exports only cyclesPerMonth and no costs: the report
	// falls back to the declared monthly cycles and says costs are unknown.
	in := industryInputs{DaysPerPeriod: 1, Points: []productionPoint{{
		Name: "Old",
		Productions: []productionChain{{Name: "c", Status: "running", CyclesPerMonth: 48,
			Outputs: []chainAmount{{FillType: "X", AmountPerCycle: 1}}}},
	}}}
	c := buildIndustryReport(in).ProductionPoints[0].Chains[0]
	near(t, "cycles per day", c.CyclesPerDay, 48, 1e-9)
	if c.CostsKnown || c.RateSource != "declaredMonthly" {
		t.Errorf("costsKnown=%v rateSource=%q", c.CostsKnown, c.RateSource)
	}
}

func TestIndustryLoadAcceptsLuaEmptyObjects(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "productions.json"), []byte(`{"savegameId":"s","productions":[{"name":"p","inputs":{},"outputs":{},"productions":{}}]}`), 0o644)
	os.WriteFile(filepath.Join(dir, "goods.json"), []byte(`{"goods":{}}`), 0o644)
	in, err := loadIndustryInputs(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(in.Points) != 1 {
		t.Errorf("points = %+v", in.Points)
	}
}

func TestIndustryFlagPrintsSameJSONAsEndpoint(t *testing.T) {
	want, _ := json.Marshal(industryFixture(t))
	var buf bytes.Buffer
	if err := writeIndustryReport(&buf, industryDir); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.TrimSpace(buf.Bytes()), want) {
		t.Error("CLI output differs from report JSON")
	}
}

func TestIndustryInputsAtBuyPriceWhenSold(t *testing.T) {
	// Milk sells at 2 €/L but a buying station sells it at 1.5 €/L: the chain
	// pays the cheaper buy price; butter has no buying station.
	in := industryInputs{
		DaysPerPeriod: 1, TimeAdjustment: f(1),
		Points: []productionPoint{{
			Name:    "Dairy",
			Inputs:  []prodLevel{{FillType: "MILK", Level: 100}},
			Outputs: []prodLevel{{FillType: "BUTTER", OutputMode: "deliver"}},
			Productions: []productionChain{{ID: "c", Name: "c", Status: "running", CyclesPerMinute: f(1.0 / 1440),
				Inputs:  []chainAmount{{FillType: "MILK", AmountPerCycle: 10}},
				Outputs: []chainAmount{{FillType: "BUTTER", AmountPerCycle: 5}}}},
		}},
		Goods: []good{
			{FillType: "MILK", SellingStations: []sellingStation{{Name: "Dairy", Price: 2}}},
			{FillType: "BUTTER", SellingStations: []sellingStation{{Name: "Shop", Price: 10}}},
		},
		BuyingStations: []buyingStation{
			{Name: "Multifruit", FillTypes: []buyPrice{{FillType: "MILK", PricePerLiter: 1.8}}},
			{Name: "Market", FillTypes: []buyPrice{{FillType: "MILK", PricePerLiter: 1.5}}},
		},
	}
	p := buildIndustryReport(in).ProductionPoints[0]
	if p.Inputs[0].ValuePerLiter != 1.5 || p.Inputs[0].PriceSource != "buy" {
		t.Errorf("milk value %v from %q, want 1.5 from buy", p.Inputs[0].ValuePerLiter, p.Inputs[0].PriceSource)
	}
	near(t, "value added per litre", *p.Chains[0].ValueAddedPerInputLiter, (5*10-10*1.5)/10.0, 1e-12)
}
