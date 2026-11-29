package main

// Inputs of the strategy module, read from the game's own files: prices and
// period factors from the installation's maps_fillTypes.xml, crop
// requirements, fertiliser nitrogen and lime usage from the PF mod's
// PrecisionFarming.xml, and the economy's price multiplier derived from
// FarmMonitor's goods.json. Spec: docs/specs/2026-11-28-strategy-module-design.md

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type gameFillType struct {
	PricePerLiter float64
	Factors       []float64 // 12 periods, March first; missing periods are 1
	MassPerLiter  float64
}

func parseGameFillTypes(raw []byte) (map[string]gameFillType, error) {
	var doc struct {
		FillTypes []struct {
			Name    string `xml:"name,attr"`
			Physics struct {
				MassPerLiter string `xml:"massPerLiter,attr"`
			} `xml:"physics"`
			Economy *struct {
				PricePerLiter string `xml:"pricePerLiter,attr"`
				Factors       []struct {
					Period int     `xml:"period,attr"`
					Value  float64 `xml:"value,attr"`
				} `xml:"factors>factor"`
			} `xml:"economy"`
		} `xml:"fillTypes>fillType"`
	}
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := map[string]gameFillType{}
	for _, f := range doc.FillTypes {
		if f.Economy == nil || f.Economy.PricePerLiter == "" {
			continue
		}
		price, err := strconv.ParseFloat(f.Economy.PricePerLiter, 64)
		if err != nil {
			continue
		}
		ft := gameFillType{PricePerLiter: price, Factors: []float64{1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1}}
		for _, fac := range f.Economy.Factors {
			if fac.Period >= 1 && fac.Period <= 12 {
				ft.Factors[fac.Period-1] = fac.Value
			}
		}
		ft.MassPerLiter, _ = strconv.ParseFloat(f.Physics.MassPerLiter, 64)
		out[f.Name] = ft
	}
	return out, nil
}

type pfStrategyData struct {
	Requirements map[string][4]pfRequirement
	NShare       map[string]float64 // nitrogen share by mass per fertiliser fill type
	LimeLPerStep float64
}

// parsePFStrategy reads the tags it needs wherever they are in the file.
func parsePFStrategy(raw []byte) (pfStrategyData, error) {
	d := pfStrategyData{Requirements: map[string][4]pfRequirement{}, NShare: map[string]float64{}}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	fruit := ""
	attr := func(se xml.StartElement, name string) string {
		for _, a := range se.Attr {
			if a.Name.Local == name {
				return a.Value
			}
		}
		return ""
	}
	num := func(se xml.StartElement, name string) float64 {
		v, _ := strconv.ParseFloat(attr(se, name), 64)
		return v
	}
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			return d, nil
		}
		if err != nil {
			return d, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "fruitRequirement":
				fruit = attr(t, "fruitTypeName")
			case "soil":
				if i, err := strconv.Atoi(attr(t, "soilTypeIndex")); err == nil && fruit != "" && i >= 1 && i <= 4 {
					r := d.Requirements[fruit]
					r[i-1] = pfRequirement{Target: num(t, "targetLevel"), Reduction: num(t, "reduction"), Potential: num(t, "yieldPotential")}
					d.Requirements[fruit] = r
				}
			case "nAmount":
				d.NShare[attr(t, "fillType")] = num(t, "amount")
			case "limeUsage":
				d.LimeLPerStep = num(t, "usagePerState")
			}
		case xml.EndElement:
			if t.Name.Local == "fruitRequirement" {
				fruit = ""
			}
		}
	}
}

type goodsMaxPrice struct {
	FillType string
	MaxPrice float64
}

// priceMultiplierFromGoods recovers the economy's price multiplier: goods.json
// gives maxPrice = pricePerLiter × best period factor × multiplier. The
// median over goods leaves out fill types that a mod prices differently.
func priceMultiplierFromGoods(goods []goodsMaxPrice, fts map[string]gameFillType) (float64, bool) {
	var ratios []float64
	for _, g := range goods {
		ft, ok := fts[g.FillType]
		if !ok || g.MaxPrice <= 0 {
			continue
		}
		best := 0.0
		for _, f := range ft.Factors {
			best = max(best, f)
		}
		if base := ft.PricePerLiter * best; base > 0 {
			ratios = append(ratios, g.MaxPrice/base)
		}
	}
	if len(ratios) == 0 {
		return 0, false
	}
	sort.Float64s(ratios)
	return ratios[len(ratios)/2], true
}

type fruitTypeEntry struct {
	Name            string  `json:"name"`
	LiterPerSqm     float64 `json:"literPerSqm"`
	SeedUsagePerSqm float64 `json:"seedUsagePerSqm"`
	AllowsSeeding   bool    `json:"allowsSeeding"`
	// RequiredFieldType: nil in exports older than the field.
	RequiredFieldType *string `json:"requiredFieldType"`
	// Seasonal growth (absent in exports older than the fields).
	PlantablePeriods   *[]int     `json:"plantablePeriods"`
	GrowthUpdates      [][][2]int `json:"growthUpdates"`
	HarvestTransitions [][2]int   `json:"harvestTransitions"`
}

// paddyCropsByName stand in for requiredFieldType until the mod exports it:
// both rices grow only in a rice paddy (seeding requiredFieldType="RICE" in
// the game's foliage XML).
var paddyCropsByName = map[string]bool{"RICE": true, "RICELONGGRAIN": true}

// Crops that cannot be stored and sell at harvest (FS Academy 558: "Harvested
// spinach cannot be stored, so you should sell or process it immediately").
var soldAtHarvestCrops = map[string]bool{"SPINACH": true}

// The planting material of the crops not sown with SEEDS, from the game's
// planters (fillUnit fillTypes): potato planters take potatoes, sugarcane
// planters sugarcane (both also accept SEEDS, which is not used here),
// tree planters poplar sapling pallets (palletPoplar, fill type POPLAR),
// rice planters RICESAPLINGS.
// Crops whose sale value is uncertain: poplar is priced as its fill type
// POPLAR (0.04 €/l, the sapling pallet's), while a forage harvester turns it
// into WOODCHIPS ×3 at 0.32 €/l (FORAGEHARVESTER converter); to check in
// game (Lead, 2026-11-29).
var priceToCheckCrops = map[string]bool{"POPLAR": true}

var plantingMaterial = map[string]string{"POTATO": "POTATO", "SUGARCANE": "SUGARCANE", "POPLAR": "POPLAR", "RICE": "RICESAPLINGS"}

// strategyCrops keeps the seedable crops whose fill type has a price.
func strategyCrops(fruits []fruitTypeEntry, fts map[string]gameFillType) []strategyCrop {
	var out []strategyCrop
	for _, f := range fruits {
		ft, ok := fts[f.Name]
		if !f.AllowsSeeding || f.LiterPerSqm <= 0 || !ok {
			continue
		}
		req := ""
		if f.RequiredFieldType != nil {
			req = *f.RequiredFieldType
		} else if paddyCropsByName[f.Name] {
			req = "RICE"
		}
		c := strategyCrop{Name: f.Name, LiterPerSqm: f.LiterPerSqm, SeedUsagePerSqm: f.SeedUsagePerSqm,
			PricePerLiter: ft.PricePerLiter, Factors: ft.Factors, RequiredFieldType: req, SoldAtHarvest: soldAtHarvestCrops[f.Name], MassPerLiter: ft.MassPerLiter, PriceToCheck: priceToCheckCrops[f.Name]}
		if m, ok := plantingMaterial[f.Name]; ok {
			c.SeedFillType = m
			if mft, ok := fts[m]; ok && mft.PricePerLiter > 0 {
				p := mft.PricePerLiter
				c.SeedPricePerLiter = &p
			}
		}
		out = append(out, c)
	}
	return out
}

// The selling price multiplier per difficulty and the base game's harvest
// multiplier at full care, read in strategyDebug.json on 2026-11-28:
// EconomyManager.PRICE_MULTIPLIER {3, 1.8, 1}; getHarvestScaleMultiplier
// with every care factor at 1 gives 2.0 (1 + the mission's ratios: spray
// 0.45, plough 0.15, lime 0.15, weeds 0.20, stubble 0.025, roller 0.025).
// EconomyManager.COST_MULTIPLIER {0.4, 0.7, 1} exists but does not touch
// shop purchases: a 2,000 l fertiliser IBC costs 3,200 € on easy, the base
// 1.60 €/l (measured in game by Géraud on 2026-11-28), so inputs keep their
// base price.
var priceMultiplierByDifficulty = map[string]float64{"EASY": 3, "NORMAL": 1.8, "HARD": 1}

const gameCareMultiplier = 2.0

// priceMultiplierFromSavegame reads the economic difficulty of a savegame
// (careerSavegame.xml) and returns its selling price multiplier.
func priceMultiplierFromSavegame(saveDir string) (float64, bool) {
	raw, err := os.ReadFile(filepath.Join(saveDir, "careerSavegame.xml"))
	if err != nil {
		return 0, false
	}
	var doc struct {
		Difficulty string `xml:"settings>economicDifficulty"`
	}
	if xml.Unmarshal(raw, &doc) != nil {
		return 0, false
	}
	m, ok := priceMultiplierByDifficulty[strings.ToUpper(strings.TrimSpace(doc.Difficulty))]
	return m, ok
}

// ricePaddyAreas reads the rice paddy area of each of the farm's farmlands
// from fields.json (map fields and fields the player made).
func ricePaddyAreas(dataDir string) map[int]float64 {
	var fj struct {
		Fields []struct {
			FarmlandID  int      `json:"farmlandId"`
			RicePaddyHa *float64 `json:"ricePaddyHa"`
		} `json:"fields"`
		PlayerMade []struct {
			FarmlandID  int      `json:"farmlandId"`
			RicePaddyHa *float64 `json:"ricePaddyHa"`
		} `json:"playerMadeFields"`
	}
	out := map[int]float64{}
	if pfReadJSON(filepath.Join(dataDir, "fields.json"), &fj) != nil {
		return out
	}
	for _, f := range fj.Fields {
		if f.RicePaddyHa != nil {
			out[f.FarmlandID] = *f.RicePaddyHa
		}
	}
	for _, f := range fj.PlayerMade {
		if f.RicePaddyHa != nil {
			out[f.FarmlandID] = *f.RicePaddyHa
		}
	}
	return out
}

var errNoGameFolder = errors.New("strategy needs the game folder (start with -game <install folder>)")

type strategyResponse struct {
	SavegameID             string          `json:"savegameId"`
	PriceMultiplier        float64         `json:"priceMultiplier"`
	PriceMultiplierKnown   bool            `json:"priceMultiplierKnown"`
	CareMultiplier         float64         `json:"careMultiplier"`
	CareMultiplierMeasured bool            `json:"careMultiplierMeasured"`
	CostMultiplier         float64         `json:"costMultiplier"`
	CostMultiplierMeasured bool            `json:"costMultiplierMeasured"`
	FleetKnown             bool            `json:"fleetKnown"`
	EquipmentCostKnown     bool            `json:"equipmentCostKnown"` // storeCatalog.json read
	Horizon                int             `json:"horizon"`            // harvests the equipment is amortised over
	Fields                 []strategyField `json:"fields"`
}

// buildStrategy gathers the inputs from the store's snapshot, the game's
// fill types, the PF mod and FarmMonitor's exports, and ranks the crops of
// every own field.
func buildStrategy(store *pfStore, horizon int) (strategyResponse, error) {
	var resp strategyResponse
	snap, err := store.get()
	if err != nil {
		return resp, err
	}
	raw, err := os.ReadFile(filepath.Join(store.gameDir, "data", "maps", "maps_fillTypes.xml"))
	if store.gameDir == "" || err != nil {
		return resp, errNoGameFolder
	}
	fts, err := parseGameFillTypes(raw)
	if err != nil {
		return resp, err
	}

	pf := pfStrategyData{Requirements: map[string][4]pfRequirement{}, NShare: map[string]float64{}}
	if zr, err := zip.OpenReader(filepath.Join(store.modsDir, "FS25_precisionFarming.zip")); err == nil {
		m := &modFS{dir: "FS25_precisionFarming.zip", zip: zr}
		if raw, err := m.read("PrecisionFarming.xml"); err == nil {
			pf, _ = parsePFStrategy(raw)
		}
		m.close()
	}

	var fruits struct {
		Seasonal   *bool            `json:"seasonal"`
		FruitTypes []fruitTypeEntry `json:"fruitTypes"`
	}
	pfReadJSON(filepath.Join(store.dataDir, "fruitTypes.json"), &fruits)
	crops := strategyCrops(fruits.FruitTypes, fts)
	mapsFruitTypes, _ := os.ReadFile(filepath.Join(store.gameDir, "data", "maps", "maps_fruitTypes.xml"))
	attachCropGrowth(crops, fruits.FruitTypes, gameCropGrowth(store.gameDir, mapsFruitTypes))

	var goods struct {
		Goods []struct {
			FillType string  `json:"fillType"`
			MaxPrice float64 `json:"maxPrice"`
		} `json:"goods"`
	}
	pfReadJSON(filepath.Join(store.dataDir, "goods.json"), &goods)
	var gm []goodsMaxPrice
	for _, g := range goods.Goods {
		gm = append(gm, goodsMaxPrice{g.FillType, g.MaxPrice})
	}
	// The savegame's difficulty gives the price multiplier; goods.json is
	// the fallback. Inputs keep their base price (verified in game).
	cost, costKnown := 1.0, true
	mult, known := priceMultiplierFromSavegame(store.savegameDir())
	if !known {
		if mult, known = priceMultiplierFromGoods(gm, fts); !known {
			mult = 1
		}
	}
	care := gameCareMultiplier

	reqs := pf.Requirements
	if len(reqs) == 0 {
		// Without Precision Farming every soil yields the crop's base yield.
		reqs = map[string][4]pfRequirement{}
		for _, c := range crops {
			reqs[c.Name] = [4]pfRequirement{{Potential: 1}, {Potential: 1}, {Potential: 1}, {Potential: 1}}
		}
	}
	in := strategyInputs{
		SeedPrice: fts["SEEDS"].PricePerLiter, FertilizerPrice: fts["FERTILIZER"].PricePerLiter,
		FertilizerNPerLiter: pf.NShare["FERTILIZER"] * fts["FERTILIZER"].MassPerLiter,
		LimePrice:           fts["LIME"].PricePerLiter, PriceMultiplier: mult, CostMultiplier: cost, CareMultiplier: &care, Requirements: reqs,
		RicePaddyHa: ricePaddyAreas(store.dataDir),
		Seasonal:    seasonalGrowth(fruits.Seasonal, store.savegameDir()), Period: currentPeriod(store.dataDir),
	}

	fields := snap.fields
	if !snap.hasPF {
		fields = nil
		for _, p := range snap.players {
			if p.Owned {
				fields = append(fields, pfFieldSummary{FarmlandID: p.FarmlandID, AreaHa: p.AreaHa})
			}
		}
	}
	rep := buildStrategyReport(fields, crops, in)

	// Equipment each crop needs, and whether the farm owns it.
	cats := map[string][]string{}
	windrow := map[string]bool{}
	if len(mapsFruitTypes) > 0 {
		cats, _ = parseFruitCategories(mapsFruitTypes)
		windrow = parseWindrowCrops(mapsFruitTypes)
	}
	fleet, fleetKnown := strategyFleet(store.dataDir)
	fleet = expandFleetCategories(fleet, cats)
	for i := range rep.Fields {
		for j := range rep.Fields[i].Crops {
			c := &rep.Fields[i].Crops[j]
			c.Equipment = cropEquipment(c.Crop, cats, fleet, fleetKnown)
			if windrow[c.Crop] {
				addPickupNeed(&c.Equipment, fleet, fleetKnown)
			}
		}
	}
	equipKnown := false
	if raw, err := os.ReadFile(filepath.Join(store.dataDir, "storeCatalog.json")); err == nil && fleetKnown {
		if catalog, err := parseStoreCatalog(raw, cats); err == nil {
			applyEquipmentCost(&rep, fleet, catalog, horizon)
			equipKnown = true
		}
	}
	resp = strategyResponse{EquipmentCostKnown: equipKnown, Horizon: horizon, SavegameID: snap.savegameID, PriceMultiplier: mult, PriceMultiplierKnown: known,
		CareMultiplier: care, CareMultiplierMeasured: rep.CareMultiplierMeasured,
		CostMultiplier: cost, CostMultiplierMeasured: costKnown, FleetKnown: fleetKnown, Fields: rep.Fields}
	return resp, nil
}

func handleStrategy(store *pfStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		resp, err := buildStrategy(store, strategyHorizon(r.URL.Query().Get("horizon")))
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, resp)
	}
}

// strategyFleet reads the farm's tools with what they can sow and harvest.
// The fleet is known only when the mod exports those lists (sowFruits).
func strategyFleet(dataDir string) ([]strategyTool, bool) {
	var meta struct {
		Vehicles []struct {
			Name              string    `json:"name"`
			Category          string    `json:"category"`
			SowFruits         *[]string `json:"sowFruits"`
			SowCategories     []string  `json:"sowCategories"`
			HarvestCategories []string  `json:"harvestCategories"`
			HarvestFruitNames []string  `json:"harvestFruitNames"`
			HarvestFruits     *[]string `json:"harvestFruits"`
		} `json:"vehicles"`
	}
	if pfReadJSON(filepath.Join(dataDir, "vehicleMeta.json"), &meta) != nil {
		return nil, false
	}
	var fleet []strategyTool
	known := false
	for _, v := range meta.Vehicles {
		t := strategyTool{Name: v.Name, Category: v.Category,
			SowCategories: v.SowCategories, HarvestCategories: v.HarvestCategories, HarvestFruitNames: v.HarvestFruitNames}
		if len(v.SowCategories)+len(v.HarvestCategories)+len(v.HarvestFruitNames) > 0 {
			known = true
		}
		if v.SowFruits != nil {
			known, t.SowFruits = true, *v.SowFruits
		}
		if v.HarvestFruits != nil {
			known, t.HarvestFruits = true, *v.HarvestFruits
		}
		fleet = append(fleet, t)
	}
	return fleet, known
}
