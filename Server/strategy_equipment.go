package main

// Equipment a crop needs, and whether the farm owns it. The game lists, in
// data/maps/maps_fruitTypes.xml, which crops each sowing and harvesting
// category handles. Whether the farm can sow or harvest a crop comes from
// its own tools (vehicleMeta.json sowFruits / harvestFruits, read in game
// from the tools' specialisations), which also covers harvesters that name
// their crops one by one (beet, potato, sugarcane).

import (
	"bytes"
	"encoding/xml"
	"io"
	"strings"
)

// Which fruit type categories are about sowing and which about harvesting.
var (
	sowCategories     = map[string]bool{"SOWINGMACHINE": true, "PLANTER": true, "PLANTER_SMALL": true, "SUGARCANE_PLANTER": true}
	harvestCategories = map[string]bool{"GRAINHEADER": true, "MAIZEHEADER": true, "MAIZECUTTER": true, "DIRECTCUTTER": true, "TOPLIFTINGHARVESTER": true, "COMBINE_MOWER": true}
)

// parseFruitCategories maps each crop to its categories, in file order. The
// <fruitTypeCategory> elements are read wherever they are: in
// maps_fruitTypes.xml they sit in <fruitTypeCategories> next to <fruitTypes>.
func parseFruitCategories(raw []byte) (map[string][]string, error) {
	out := map[string][]string{}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			return out, nil
		}
		if err != nil {
			return out, err
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "fruitTypeCategory" {
			continue
		}
		var c struct {
			Name   string `xml:"name,attr"`
			Fruits string `xml:",chardata"`
		}
		if err := dec.DecodeElement(&c, &se); err != nil {
			return out, err
		}
		for _, f := range strings.Fields(c.Fruits) {
			out[f] = append(out[f], c.Name)
		}
	}
}

type strategyTool struct {
	Name     string `json:"name"`
	Category string `json:"category"` // shop category, as in vehicleMeta.json
	// From the tool's shop item (fruit type categories or crop names, upper
	// case); expandFleetCategories turns them into crops.
	SowCategories     []string `json:"sowCategories"`
	HarvestCategories []string `json:"harvestCategories"`
	HarvestFruitNames []string `json:"harvestFruitNames"`
	SowFruits         []string `json:"sowFruits"`
	HarvestFruits     []string `json:"harvestFruits"`
}

type equipmentNeed struct {
	Categories []string `json:"categories"`
	Owned      *bool    `json:"owned"` // nil when the fleet's capabilities are unknown
	By         string   `json:"by,omitempty"`
}

type cropEquipmentNeeds struct {
	Sow     equipmentNeed `json:"sow"`
	Harvest equipmentNeed `json:"harvest"`
	// Pickup is set for a crop harvested into a windrow (grass): the tool
	// that picks the windrow up.
	Pickup          *equipmentNeed `json:"pickup,omitempty"`
	WithMyEquipment bool           `json:"withMyEquipment"`
}

// isHarvestingTool tells a harvesting tool by its shop category (combines,
// forage harvesters, headers, mowers, beet or potato harvesters…), header
// trailers aside.
func isHarvestingTool(category string) bool {
	c := strings.ToUpper(category)
	if strings.HasSuffix(c, "TRAILERS") {
		return false
	}
	return strings.Contains(c, "HARVESTER") || strings.Contains(c, "CUTTER") || strings.Contains(c, "MOWER")
}

func containsCrop(list []string, crop string) bool {
	for _, f := range list {
		if f == crop {
			return true
		}
	}
	return false
}

// expandFleetCategories adds to each tool's crop lists the crops of its shop
// categories (maps_fruitTypes.xml) and the crop names its shop item gives.
func expandFleetCategories(fleet []strategyTool, cats map[string][]string) []strategyTool {
	byCategory := map[string][]string{}
	for crop, cs := range cats {
		for _, c := range cs {
			byCategory[c] = append(byCategory[c], crop)
		}
	}
	add := func(list []string, crops ...string) []string {
		for _, c := range crops {
			if !containsCrop(list, c) {
				list = append(list, c)
			}
		}
		return list
	}
	out := make([]strategyTool, len(fleet))
	for i, t := range fleet {
		for _, c := range t.SowCategories {
			t.SowFruits = add(t.SowFruits, byCategory[c]...)
		}
		for _, c := range t.HarvestCategories {
			t.HarvestFruits = add(t.HarvestFruits, byCategory[c]...)
		}
		t.HarvestFruits = add(t.HarvestFruits, t.HarvestFruitNames...)
		out[i] = t
	}
	return out
}

func cropEquipment(crop string, cats map[string][]string, fleet []strategyTool, fleetKnown bool) cropEquipmentNeeds {
	var n cropEquipmentNeeds
	for _, c := range cats[crop] {
		if sowCategories[c] {
			n.Sow.Categories = append(n.Sow.Categories, c)
		}
		if harvestCategories[c] {
			n.Harvest.Categories = append(n.Harvest.Categories, c)
		}
	}
	if !fleetKnown {
		n.WithMyEquipment = true
		return n
	}
	find := func(list func(strategyTool) []string) (bool, string) {
		for _, t := range fleet {
			for _, f := range list(t) {
				if f == crop {
					return true, t.Name
				}
			}
		}
		return false, ""
	}
	sow, sowBy := find(func(t strategyTool) []string { return t.SowFruits })
	harvest, harvestBy := find(func(t strategyTool) []string { return t.HarvestFruits })
	n.Sow.Owned, n.Sow.By = &sow, sowBy
	n.Harvest.Owned, n.Harvest.By = &harvest, harvestBy
	// A harvesting tool that lists no crop (the mod could not read it) makes
	// harvesting unknown rather than missing for the crops a generic tool
	// harvests (those with a harvest category); a crop that needs its own
	// harvester stays missing (Géraud's fleet, 2026-11-28).
	harvestUnknown := false
	if len(n.Harvest.Categories) == 0 {
		fleet = nil
	}
	for _, t := range fleet {
		if isHarvestingTool(t.Category) && len(t.HarvestFruits) == 0 {
			harvestUnknown = true
		}
	}
	if !harvest && harvestUnknown {
		n.Harvest.Owned = nil
	}
	n.WithMyEquipment = sow && (harvest || harvestUnknown)
	return n
}

// Shop categories of the tools that pick a windrow up: loader wagons,
// balers and forage harvesters (Lead, 2026-11-29).
var pickupCategories = []string{"LOADERWAGONS", "BALERSROUND", "BALERSSQUARE", "FORAGEHARVESTERS"}

// parseWindrowCrops lists the crops a fruit type converter turns into a
// windrow (<converter from="GRASS" to="GRASS_WINDROW"/>, maps_fruitTypes.xml):
// harvesting them leaves a windrow to pick up.
func parseWindrowCrops(raw []byte) map[string]bool {
	out := map[string]bool{}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	for {
		tok, err := dec.Token()
		if err != nil {
			return out
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "converter" {
			continue
		}
		from, to := "", ""
		for _, a := range se.Attr {
			switch a.Name.Local {
			case "from":
				from = strings.ToUpper(a.Value)
			case "to":
				to = strings.ToUpper(a.Value)
			}
		}
		if from != "" && strings.HasSuffix(to, "_WINDROW") {
			out[from] = true
		}
	}
}

// addPickupNeed adds to a windrow crop's needs the pickup tool, owned when
// the fleet has a tool of a pickup category.
func addPickupNeed(n *cropEquipmentNeeds, fleet []strategyTool, fleetKnown bool) {
	p := &equipmentNeed{Categories: pickupCategories}
	n.Pickup = p
	if !fleetKnown {
		return
	}
	owned := false
	for _, t := range fleet {
		for _, c := range pickupCategories {
			if !owned && t.Category == c {
				owned, p.By = true, t.Name
			}
		}
	}
	p.Owned = &owned
	n.WithMyEquipment = n.WithMyEquipment && owned
}
