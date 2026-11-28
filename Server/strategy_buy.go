package main

// Cost of the equipment a crop needs and the farm lacks, from the game's
// shop catalogue, and how fast it pays back on a field.
// Spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md

import "math"

// storeItem is a shop item of the base game or a DLC (storeCatalog.json).
type storeItem struct {
	Name          string   `json:"name"`
	Category      string   `json:"category"`
	Price         float64  `json:"price"`
	SowFruits     []string `json:"sowFruits"`
	HarvestFruits []string `json:"harvestFruits"`
	NeedsCategory string   `json:"needsCategory"` // the carrier a tool needs (a header needs a combine)
}

type buyList struct {
	Items     []storeItem `json:"items"`
	Cost      float64     `json:"cost"`
	Available bool        `json:"available"` // false when the catalogue cannot cover a role
}

func listsCrop(list []string, crop string) bool {
	for _, f := range list {
		if f == crop {
			return true
		}
	}
	return false
}

// cheapestFor returns the cheapest catalogue item whose list (sowing or
// harvesting) holds the crop.
func cheapestFor(crop string, catalog []storeItem, list func(storeItem) []string) (storeItem, bool) {
	var best storeItem
	found := false
	for _, it := range catalog {
		if listsCrop(list(it), crop) && (!found || it.Price < best.Price) {
			best, found = it, true
		}
	}
	return best, found
}

func cheapestOfCategory(category string, catalog []storeItem) (storeItem, bool) {
	var best storeItem
	found := false
	for _, it := range catalog {
		if it.Category == category && (!found || it.Price < best.Price) {
			best, found = it, true
		}
	}
	return best, found
}

// equipmentToBuy picks, for each role the fleet does not cover (sowing,
// harvesting), the cheapest catalogue item that covers it, plus the
// cheapest carrier it needs when the farm has none. A role counts as
// covered when a tool lists the crop, or when the farm owns a tool of the
// same shop category as the item it would buy whose crop list is empty,
// hence unreadable (Géraud's header on 2026-11-28); a readable list that
// lacks the crop does not cover it.
func equipmentToBuy(crop string, fleet []strategyTool, catalog []storeItem) buyList {
	out := buyList{Available: true}
	ownsCategory := func(category string) bool {
		for _, t := range fleet {
			if t.Category == category {
				return true
			}
		}
		return false
	}
	roles := []struct {
		owned func(strategyTool) []string
		list  func(storeItem) []string
	}{
		{func(t strategyTool) []string { return t.SowFruits }, func(it storeItem) []string { return it.SowFruits }},
		{func(t strategyTool) []string { return t.HarvestFruits }, func(it storeItem) []string { return it.HarvestFruits }},
	}
	for _, r := range roles {
		covered := false
		for _, t := range fleet {
			if listsCrop(r.owned(t), crop) {
				covered = true
			}
		}
		if covered {
			continue
		}
		item, ok := cheapestFor(crop, catalog, r.list)
		if !ok {
			out.Available = false
			continue
		}
		unreadable := false
		for _, t := range fleet {
			if t.Category == item.Category && len(r.owned(t)) == 0 {
				unreadable = true
			}
		}
		if unreadable {
			continue
		}
		out.Items = append(out.Items, item)
		out.Cost += item.Price
		if item.NeedsCategory != "" && !ownsCategory(item.NeedsCategory) {
			if carrier, ok := cheapestOfCategory(item.NeedsCategory, catalog); ok {
				out.Items = append(out.Items, carrier)
				out.Cost += carrier.Price
			} else {
				out.Available = false
			}
		}
	}
	return out
}

// paybackHarvests is how many harvests on the field pay the equipment back:
// 0 with nothing to buy, -1 when the crop does not earn money.
func paybackHarvests(cost, marginPerHa, areaHa float64) int {
	if cost <= 0 {
		return 0
	}
	perHarvest := marginPerHa * areaHa
	if perHarvest <= 0 {
		return -1
	}
	return int(math.Ceil(cost / perHarvest))
}

// amortisedMarginPerHa spreads the equipment's cost over a horizon of
// harvests on the field.
func amortisedMarginPerHa(marginPerHa, cost float64, horizon int, areaHa float64) float64 {
	if horizon <= 0 || areaHa <= 0 {
		return marginPerHa
	}
	return marginPerHa - cost/(float64(horizon)*areaHa)
}
