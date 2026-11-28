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
	{Name: "Header", Category: "CUTTERS", Price: 25000, HarvestFruits: []string{"WHEAT", "BARLEY", "CANOLA"}, NeedsCategory: "HARVESTERS"},
	{Name: "Combine small", Category: "HARVESTERS", Price: 200000},
	{Name: "Combine big", Category: "HARVESTERS", Price: 450000},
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
	// cheapest combine it needs: 25,000 + 200,000.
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
