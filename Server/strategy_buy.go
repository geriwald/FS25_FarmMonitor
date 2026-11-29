package main

// Cost of the equipment a crop needs and the farm lacks, from the game's
// shop catalogue, and how fast it pays back on a field.
// Spec: docs/specs/2026-11-28-strategy-equipment-cost-design.md

import (
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
)

// storeItem is a shop item of the base game or a DLC (storeCatalog.json).
type storeItem struct {
	Name              string   `json:"name"`
	Category          string   `json:"category"`
	Price             float64  `json:"price"`
	Xml               string   `json:"xml"`
	SowCategories     []string `json:"sowCategories"`
	HarvestCategories []string `json:"harvestCategories"`
	HarvestFruitNames []string `json:"harvestFruitNames"`
	Combinations      []string `json:"combinations"`  // xml files of the vehicles it works with
	SowFruits         []string `json:"sowFruits"`     // expanded by parseStoreCatalog
	HarvestFruits     []string `json:"harvestFruits"` // expanded by parseStoreCatalog
}

// parseStoreCatalog reads the mod's storeCatalog.json and expands each
// item's sowing and harvesting categories into crops.
func parseStoreCatalog(raw []byte, cats map[string][]string) ([]storeItem, error) {
	var doc struct {
		Items []storeItem `json:"items"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	tools := make([]strategyTool, len(doc.Items))
	for i, it := range doc.Items {
		tools[i] = strategyTool{SowCategories: it.SowCategories, HarvestCategories: it.HarvestCategories, HarvestFruitNames: it.HarvestFruitNames}
	}
	tools = expandFleetCategories(tools, cats)
	for i := range doc.Items {
		doc.Items[i].SowFruits, doc.Items[i].HarvestFruits = tools[i].SowFruits, tools[i].HarvestFruits
	}
	return doc.Items, nil
}

// carriers are the catalogue vehicles an item combines with, header
// trailers aside (a header's combines).
func carriers(item storeItem, catalog []storeItem) []storeItem {
	var out []storeItem
	for _, c := range catalog {
		if c.Xml != "" && containsCrop(item.Combinations, c.Xml) && !strings.HasSuffix(strings.ToUpper(c.Category), "TRAILERS") {
			out = append(out, c)
		}
	}
	return out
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

// equipmentToBuy picks, for each role the fleet does not cover (sowing,
// harvesting), the cheapest catalogue item that covers it, plus the
// cheapest vehicle it combines with (a header's combine) when the farm owns
// none of that kind. A role counts as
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
		if cs := carriers(item, catalog); len(cs) > 0 {
			owned := false
			best := cs[0]
			for _, c := range cs {
				if ownsCategory(c.Category) {
					owned = true
				}
				if c.Price < best.Price {
					best = c
				}
			}
			if !owned {
				out.Items = append(out.Items, best)
				out.Cost += best.Price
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

// applyEquipmentCost adds to every crop of the report the equipment to buy,
// its payback on the field and the margin amortised over horizon harvests,
// then ranks the crops by that margin; crops the catalogue cannot cover go
// last.
func applyEquipmentCost(rep *strategyReport, fleet []strategyTool, catalog []storeItem, horizon int) {
	for i := range rep.Fields {
		f := &rep.Fields[i]
		for j := range f.Crops {
			c := &f.Crops[j]
			buy := equipmentToBuy(c.Crop, fleet, catalog)
			if pk := c.Equipment.Pickup; pk != nil && pk.Owned != nil && !*pk.Owned {
				if item, ok := cheapestInCategories(catalog, pk.Categories); ok {
					buy.Items = append(buy.Items, item)
					buy.Cost += item.Price
				} else {
					buy.Available = false
				}
			}
			c.ToBuy = &buy
			c.PaybackHarvests = paybackHarvests(buy.Cost, c.MarginPerHa, f.AreaHa)
			c.AmortisedMarginPerHa = amortisedMarginPerHa(c.MarginPerHa, buy.Cost, horizon, f.AreaHa)
		}
		sort.SliceStable(f.Crops, func(a, b int) bool {
			ca, cb := f.Crops[a], f.Crops[b]
			if ca.ToBuy.Available != cb.ToBuy.Available {
				return ca.ToBuy.Available
			}
			return ca.AmortisedMarginPerHa > cb.AmortisedMarginPerHa
		})
	}
}

// strategyHorizon reads the amortisation horizon, in harvests, from the
// request's horizon parameter (the dashboard's setting): 1 to 50, else 5.
func strategyHorizon(param string) int {
	h, err := strconv.Atoi(param)
	if err != nil || h < 1 || h > 50 {
		return 5
	}
	return h
}

// cheapestInCategories: the cheapest catalogue item of one of the shop
// categories.
func cheapestInCategories(catalog []storeItem, categories []string) (storeItem, bool) {
	var best storeItem
	found := false
	for _, it := range catalog {
		for _, c := range categories {
			if it.Category == c && (!found || it.Price < best.Price) {
				best, found = it, true
			}
		}
	}
	return best, found
}
