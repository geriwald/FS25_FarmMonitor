package main

import (
	"math"
	"testing"
)

// A synthetic catalogue worked out by hand
// (spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md).
var synthCatalog = []storeItem{
	{Name: "Seeder S", Category: "SEEDERS", Price: 30000, SowFruits: []string{"WHEAT", "BARLEY"}},
	{Name: "Seeder L", Category: "SEEDERS", Price: 80000, SowFruits: []string{"WHEAT", "BARLEY", "CANOLA"}},
	{Name: "Planter", Category: "PLANTERS", Price: 45000, SowFruits: []string{"SUGARBEET"}},
	{Name: "Header", Category: "CUTTERS", Price: 25000, HarvestFruits: []string{"WHEAT", "BARLEY", "CANOLA"},
		Combinations: []string{"combine-big.xml", "combine-small.xml", "header-trailer.xml"}},
	{Name: "Header trailer", Category: "CUTTERTRAILERS", Price: 5000, Xml: "header-trailer.xml"},
	{Name: "Combine small", Category: "HARVESTERS", Price: 200000, Xml: "combine-small.xml"},
	{Name: "Combine big", Category: "HARVESTERS", Price: 450000, Xml: "combine-big.xml"},
	{Name: "Combine other brand", Category: "HARVESTERS", Price: 150000, Xml: "combine-other.xml"},
	{Name: "Beet harvester", Category: "BEETHARVESTERS", Price: 300000, HarvestFruits: []string{"SUGARBEET"}},
}

func names(items []storeItem) []string {
	var out []string
	for _, it := range items {
		out = append(out, it.Name)
	}
	return out
}

func TestEquipmentToBuy(t *testing.T) {
	// The farm sows wheat and barley but has nothing to harvest.
	fleet := []strategyTool{{Name: "Own seeder", Category: "SEEDERS", SowFruits: []string{"WHEAT", "BARLEY"}}}

	// Wheat: sowing owned; harvesting needs the cheapest header plus the
	// cheapest combine it combines with (not the cheaper combine of another
	// brand, nor the header trailer): 25,000 + 200,000.
	w := equipmentToBuy("WHEAT", fleet, synthCatalog)
	if w.Cost != 225000 || len(w.Items) != 2 || names(w.Items)[0] != "Header" || names(w.Items)[1] != "Combine small" {
		t.Errorf("wheat = %+v", w)
	}
	// Canola: the cheapest seeder that sows it is the large one, plus header
	// and combine: 80,000 + 25,000 + 200,000.
	if c := equipmentToBuy("CANOLA", fleet, synthCatalog); c.Cost != 305000 {
		t.Errorf("canola = %+v", c)
	}
	// Sugar beet: planter and a self-propelled beet harvester, no carrier.
	if b := equipmentToBuy("SUGARBEET", fleet, synthCatalog); b.Cost != 345000 || len(b.Items) != 2 {
		t.Errorf("sugar beet = %+v", b)
	}
	// A farm that owns a combine needs only the header.
	withCombine := append(fleet, strategyTool{Name: "Own combine", Category: "HARVESTERS", HarvestFruits: []string{}})
	if w := equipmentToBuy("WHEAT", withCombine, synthCatalog); w.Cost != 25000 {
		t.Errorf("wheat with a combine = %+v", w)
	}
	// Géraud's case: a header whose crop list could not be read covers the
	// harvesting of the crops a header harvests.
	unread := append(withCombine, strategyTool{Name: "CONVIO FLEX", Category: "CUTTERS", HarvestFruits: []string{}})
	if w := equipmentToBuy("WHEAT", unread, synthCatalog); w.Cost != 0 || len(w.Items) != 0 {
		t.Errorf("wheat with an unreadable header = %+v, want nothing to buy", w)
	}
	// A crop the catalogue cannot cover is flagged, not priced at zero.
	if o := equipmentToBuy("OLIVE", fleet, synthCatalog); o.Available {
		t.Errorf("olive = %+v, want not available", o)
	}
	// Everything owned: nothing to buy.
	own := append(withCombine, strategyTool{Name: "Own header", Category: "CUTTERS", HarvestFruits: []string{"WHEAT"}})
	if w := equipmentToBuy("WHEAT", own, synthCatalog); w.Cost != 0 || !w.Available || len(w.Items) != 0 {
		t.Errorf("wheat fully owned = %+v", w)
	}
}

func TestPaybackAndAmortisedMargin(t *testing.T) {
	// 225,000 € of equipment on a 2.92 ha field earning 20,000 €/ha:
	// 58,400 € per harvest, so 4 harvests (225,000 / 58,400 = 3.85).
	if n := paybackHarvests(225000, 20000, 2.92); n != 4 {
		t.Errorf("payback = %d, want 4", n)
	}
	// Amortised over 5 harvests: 20,000 - 225,000 / (5 x 2.92) = 4,589.04 €/ha.
	if m := amortisedMarginPerHa(20000, 225000, 5, 2.92); math.Abs(m-4589.04) > 0.01 {
		t.Errorf("amortised margin = %v", m)
	}
	if n := paybackHarvests(0, 20000, 2.92); n != 0 {
		t.Errorf("nothing to buy: payback %d, want 0", n)
	}
	if n := paybackHarvests(1000, -5, 2.92); n != -1 {
		t.Errorf("a losing crop never pays back: %d, want -1", n)
	}
}

// The game's catalogue as the mod exports it: categories expanded into
// crops, and the real MF 8570 pair read in storeCatalogDebug.json on
// 2026-11-28 (header 30,000 €, its combine 104,500 €), prices verified in
// the game's shop by Géraud on 2026-11-29.
func TestCatalogFromTheModExport(t *testing.T) {
	cats, _ := parseFruitCategories([]byte(synthFruitCategoriesXML))
	raw := []byte(`{"items":[
		{"name":"MF 8570 Barre de coupe","category":"CUTTERS","price":30000,"xml":"h.xml","harvestCategories":["GRAINHEADER"],"combinations":["mf8570.xml","trailer.xml"]},
		{"name":"MF 8570","category":"HARVESTERS","price":104500,"xml":"mf8570.xml"},
		{"name":"Trailer","category":"CUTTERTRAILERS","price":9000,"xml":"trailer.xml"},
		{"name":"Versa","category":"SEEDERS","price":25500,"xml":"v.xml","sowCategories":["SOWINGMACHINE"]}]}`)
	catalog, err := parseStoreCatalog(raw, cats)
	if err != nil {
		t.Fatal(err)
	}
	fleet := []strategyTool{{Name: "Plough", Category: "PLOWS"}}
	w := equipmentToBuy("WHEAT", fleet, catalog)
	if w.Cost != 25500+30000+104500 || len(w.Items) != 3 {
		t.Errorf("wheat from scratch = %+v, want Versa + MF 8570 header + MF 8570 (160,000 €)", w)
	}
}

// The report gains, per crop, the equipment to buy, the payback and the
// amortised margin, and ranks by the latter; crops the catalogue cannot
// cover go last.
func TestApplyEquipmentCostRanksByAmortisedMargin(t *testing.T) {
	fleet := []strategyTool{{Name: "Own seeder", Category: "SEEDERS", SowFruits: []string{"WHEAT", "BARLEY"}}}
	rep := strategyReport{Fields: []strategyField{{FarmlandID: 55, AreaHa: 2.92, Crops: []strategyCropResult{
		{Crop: "SUGARBEET", MarginPerHa: 30000},
		{Crop: "WHEAT", MarginPerHa: 20000},
		{Crop: "OLIVE", MarginPerHa: 50000},
	}}}}
	applyEquipmentCost(&rep, fleet, synthCatalog, 5)
	crops := rep.Fields[0].Crops
	// Wheat: 225,000 € (header + small combine) -> 20,000 - 225,000/(5*2.92) = 4,589.04.
	// Sugar beet: 345,000 € -> 30,000 - 345,000/14.6 = 6,369.86.
	if crops[0].Crop != "SUGARBEET" || crops[1].Crop != "WHEAT" || crops[2].Crop != "OLIVE" {
		t.Fatalf("order = %s, %s, %s", crops[0].Crop, crops[1].Crop, crops[2].Crop)
	}
	w := crops[1]
	if w.ToBuy == nil || w.ToBuy.Cost != 225000 || w.PaybackHarvests != 4 || math.Abs(w.AmortisedMarginPerHa-4589.04) > 0.01 {
		t.Errorf("wheat = %+v / %+v", w, w.ToBuy)
	}
	if o := crops[2]; o.ToBuy == nil || o.ToBuy.Available {
		t.Errorf("olive = %+v, want flagged as not available", o.ToBuy)
	}
}

func TestStrategyHorizonSetting(t *testing.T) {
	if h := strategyHorizon("8"); h != 8 {
		t.Errorf("horizon %d, want 8", h)
	}
	for _, raw := range []string{"", "0", "-3", "51", "x"} {
		if h := strategyHorizon(raw); h != 5 {
			t.Errorf("%q: horizon %d, want the default 5", raw, h)
		}
	}
}

// A missing pickup tool is bought: the cheapest loader wagon, baler or
// forage harvester of the catalogue.
func TestApplyEquipmentCostBuysAPickupTool(t *testing.T) {
	no := false
	fleet := []strategyTool{{Name: "Mower", Category: "MOWERS", HarvestFruits: []string{"GRASS"}}, {Name: "Seeder", Category: "SEEDERS", SowFruits: []string{"GRASS"}}}
	catalog := []storeItem{{Name: "Big baler", Category: "BALERSROUND", Price: 60000}, {Name: "Wagon", Category: "LOADERWAGONS", Price: 40000}, {Name: "Plough", Category: "PLOWS", Price: 1000}}
	rep := strategyReport{Fields: []strategyField{{FarmlandID: 1, AreaHa: 2, Crops: []strategyCropResult{
		{Crop: "GRASS", MarginPerHa: 10000, Equipment: cropEquipmentNeeds{Pickup: &equipmentNeed{Categories: pickupCategories, Owned: &no}}},
	}}}}
	applyEquipmentCost(&rep, fleet, catalog, 5)
	b := rep.Fields[0].Crops[0].ToBuy
	if b == nil || b.Cost != 40000 || len(b.Items) != 1 || b.Items[0].Name != "Wagon" {
		t.Errorf("to buy = %+v", b)
	}
}
