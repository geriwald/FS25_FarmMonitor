package main

// Strategy module: expected margin per hectare of each crop on each field,
// planned for full care (limed to the soil's optimum, fertilised to the
// crop's nitrogen target), so that PF's pH and nitrogen factors are 1.
// Spec: docs/specs/2026-11-28-strategy-module-design.md

import "sort"

// pfRequirement is one soil type's line of a PF fruitRequirement.
type pfRequirement struct {
	Target    float64 // nitrogen target, kg/ha
	Reduction float64 // nitrogen taken by a harvest, kg/ha
	Potential float64 // yield potential of the soil type for this crop
}

type strategyCrop struct {
	Name            string    `json:"name"`
	LiterPerSqm     float64   `json:"literPerSqm"`
	SeedUsagePerSqm float64   `json:"seedUsagePerSqm"`
	PricePerLiter   float64   `json:"pricePerLiter"`
	Factors         []float64 `json:"factors"` // one per period, March first
	// RequiredFieldType is the field type the game sows the crop on only
	// ("RICE": a rice paddy), "" for any field.
	RequiredFieldType string `json:"requiredFieldType,omitempty"`
	// Growth is the crop's seasonal growth (strategy_growth.go), nil when
	// unknown; MaxHarvests ends a regrowing crop's cycle (0: one year).
	Growth      *cropGrowth `json:"-"`
	MaxHarvests int         `json:"-"`
	// SoldAtHarvest: the crop cannot be stored, so it sells at harvest.
	SoldAtHarvest bool `json:"-"`
	// SeedFillType is the planting material when it is not SEEDS, priced
	// SeedPricePerLiter (nil: no price known).
	SeedFillType      string   `json:"-"`
	SeedPricePerLiter *float64 `json:"-"`
	MassPerLiter      float64  `json:"-"` // of the crop's fill type, t per 1000 l; 0 unknown
	PriceToCheck      bool     `json:"-"` // the sale value is uncertain
}

// haulLoad is what a bulky crop gives to haul per hectare and per year:
// tonnes when the fill type's mass is known, else litres.
type haulLoad struct {
	Tonnes float64 `json:"tonnes,omitempty"`
	Litres float64 `json:"litres,omitempty"`
}

// A crop is bulky from 30 t (60,000 l) per hectare and year, about twice a
// full-care wheat harvest (17,900 l at 0.78 t per 1000 l).
const bulkyTonnes, bulkyLitres = 30.0, 60000.0

type strategyInputs struct {
	SeedPrice           float64
	FertilizerPrice     float64
	FertilizerNPerLiter float64 // kg of nitrogen per litre of fertiliser
	LimePrice           float64
	PriceMultiplier     float64
	CostMultiplier      float64
	CareMultiplier      *float64 // base game's multiplier at full care; nil until measured
	Requirements        map[string][4]pfRequirement
	RicePaddyHa         map[int]float64 // rice paddy area per farmland; missing is none
	Seasonal            bool            // the savegame's growth follows the seasons
	Period              int             // current period, 1-12 (March first); 0 unknown
}

type strategyCropResult struct {
	Crop              string  `json:"crop"`
	YieldPotential    float64 `json:"yieldPotential"`
	YieldLPerHa       float64 `json:"yieldLPerHa"`
	BestPeriod        int     `json:"bestPeriod"`
	PricePerLiter     float64 `json:"pricePerLiter"`
	RevenuePerHa      float64 `json:"revenuePerHa"`
	SeedCostPerHa     float64 `json:"seedCostPerHa"`
	LimeCostPerHa     float64 `json:"limeCostPerHa"`
	NitrogenCostPerHa float64 `json:"nitrogenCostPerHa"`
	MarginPerHa       float64 `json:"marginPerHa"`
	MarginField       float64 `json:"marginField"`
	SoilStateUnknown  bool    `json:"soilStateUnknown,omitempty"`
	// SowPeriod is set when the crop cannot be sown now: the first period
	// it can be (1-12, March first).
	SowPeriod int `json:"sowPeriod,omitempty"`
	// Harvests per cycle when more than one, and the cycle's years when
	// more than one; money is then per year.
	Harvests   int `json:"harvests,omitempty"`
	CycleYears int `json:"cycleYears,omitempty"`
	// SoldAtHarvest: sold at each harvest's price (BestPeriod is then the
	// first harvest's period).
	SoldAtHarvest bool `json:"soldAtHarvest,omitempty"`
	// SeedFillType: the planting material when it is not SEEDS;
	// SeedCostUnknown when that material has no price.
	SeedFillType    string `json:"seedFillType,omitempty"`
	SeedCostUnknown bool   `json:"seedCostUnknown,omitempty"`
	// Haul is set for a bulky crop.
	Haul *haulLoad `json:"haul,omitempty"`
	// PriceToCheck: the sale value is uncertain and shown as such.
	PriceToCheck bool               `json:"priceToCheck,omitempty"`
	Equipment    cropEquipmentNeeds `json:"equipment"`
	// Equipment to buy (strategy_buy.go), set when the shop catalogue is known.
	ToBuy                *buyList `json:"toBuy,omitempty"`
	PaybackHarvests      int      `json:"paybackHarvests,omitempty"`
	AmortisedMarginPerHa float64  `json:"amortisedMarginPerHa,omitempty"`
}

// cropTiming: with seasonal growth, the crop's next sowing (wait periods
// from now) and the cycle it then yields; keep is false when no sowing
// period comes, when it is never harvested, or when waiting for the sowing
// pushes its first harvest beyond the coming 12 months (a crop that never
// ripens within 12 months of its sowing is kept). Without seasonal growth
// or growth data, cycle is nil and the crop is kept.
func cropTiming(c strategyCrop, in strategyInputs) (cycle *cropCycle, wait int, keep bool) {
	if !in.Seasonal || in.Period < 1 || in.Period > 12 || c.Growth == nil {
		return nil, 0, true
	}
	for wait = 0; wait < 12; wait++ {
		if c.Growth.Plantable[(in.Period-1+wait)%12] {
			cyc := c.Growth.simulate((in.Period-1+wait)%12+1, c.MaxHarvests)
			if len(cyc.HarvestOffsets) == 0 {
				return nil, 0, false
			}
			first := cyc.HarvestOffsets[0]
			return &cyc, wait, wait == 0 || wait+first <= 12 || first > 12
		}
	}
	return nil, 0, false
}

func strategyForCrop(f pfFieldSummary, c strategyCrop, in strategyInputs) strategyCropResult {
	req := in.Requirements[c.Name]
	r := strategyCropResult{Crop: c.Name, YieldPotential: 1, PriceToCheck: c.PriceToCheck}
	harvests, years := 1, 1
	cyc, wait, _ := cropTiming(c, in)
	if cyc != nil {
		if wait > 0 {
			r.SowPeriod = cyc.SowPeriod
		}
		harvests, years = len(cyc.HarvestOffsets), cyc.Years()
		if harvests > 1 {
			r.Harvests = harvests
		}
		if years > 1 {
			r.CycleYears = years
		}
	}

	shareSum, potential, target, reduction := 0.0, 0.0, 0.0, 0.0
	for s, share := range f.SoilShares {
		if s < 4 {
			shareSum += share
			potential += share * req[s].Potential
			target += share * req[s].Target
			reduction += share * req[s].Reduction
		}
	}
	if shareSum > 0 {
		r.YieldPotential = potential / shareSum
		target /= shareSum
		reduction /= shareSum
	}

	care := 1.0
	if in.CareMultiplier != nil {
		care = *in.CareMultiplier
	}
	r.YieldLPerHa = c.LiterPerSqm * 10000 * care * r.YieldPotential

	best := 0.0
	for i, factor := range c.Factors {
		if factor > best {
			best, r.BestPeriod = factor, i+1
		}
	}
	r.PricePerLiter = c.PricePerLiter * best * in.PriceMultiplier
	r.RevenuePerHa = r.YieldLPerHa * r.PricePerLiter * float64(harvests)
	if c.SoldAtHarvest {
		// Each harvest at its period's price; without the timing, the
		// year's mean price.
		r.SoldAtHarvest = true
		factors := 0.0
		if cyc != nil {
			for _, p := range cyc.HarvestPeriods {
				if p-1 < len(c.Factors) {
					factors += c.Factors[p-1]
				}
			}
			r.BestPeriod = cyc.HarvestPeriods[0]
		} else if len(c.Factors) > 0 {
			for _, f := range c.Factors {
				factors += f
			}
			factors = factors / float64(len(c.Factors)) * float64(harvests)
		}
		r.PricePerLiter = c.PricePerLiter * factors / float64(harvests) * in.PriceMultiplier
		r.RevenuePerHa = r.YieldLPerHa * r.PricePerLiter * float64(harvests)
	}

	seedPrice := in.SeedPrice
	if c.SeedFillType != "" {
		r.SeedFillType = c.SeedFillType
		if c.SeedPricePerLiter != nil {
			seedPrice = *c.SeedPricePerLiter
		} else {
			seedPrice, r.SeedCostUnknown = 0, true
		}
	}
	r.SeedCostPerHa = c.SeedUsagePerSqm * 10000 * seedPrice * in.CostMultiplier
	if f.NMean == nil || f.LimeL == nil {
		r.SoilStateUnknown = true
	} else {
		if f.AreaHa > 0 {
			r.LimeCostPerHa = float64(*f.LimeL) / f.AreaHa * in.LimePrice * in.CostMultiplier
		}
		if need := target - float64(*f.NMean); need > 0 && in.FertilizerNPerLiter > 0 {
			r.NitrogenCostPerHa = need / in.FertilizerNPerLiter * in.FertilizerPrice * in.CostMultiplier
		}
	}
	// Each harvest after the first takes its nitrogen again.
	if harvests > 1 && in.FertilizerNPerLiter > 0 {
		r.NitrogenCostPerHa += float64(harvests-1) * reduction / in.FertilizerNPerLiter * in.FertilizerPrice * in.CostMultiplier
	}
	// Money per year of the cycle: seed and lime are paid once per cycle.
	y := float64(years)
	r.RevenuePerHa, r.SeedCostPerHa, r.LimeCostPerHa, r.NitrogenCostPerHa = r.RevenuePerHa/y, r.SeedCostPerHa/y, r.LimeCostPerHa/y, r.NitrogenCostPerHa/y
	r.MarginPerHa = r.RevenuePerHa - r.SeedCostPerHa - r.LimeCostPerHa - r.NitrogenCostPerHa
	r.MarginField = r.MarginPerHa * f.AreaHa
	litres := r.YieldLPerHa * float64(harvests) / y
	if tonnes := litres * c.MassPerLiter / 1000; c.MassPerLiter > 0 && tonnes >= bulkyTonnes {
		r.Haul = &haulLoad{Tonnes: tonnes}
	} else if c.MassPerLiter <= 0 && litres >= bulkyLitres {
		r.Haul = &haulLoad{Litres: litres}
	}
	return r
}

type strategyField struct {
	FarmlandID int                  `json:"farmlandId"`
	AreaHa     float64              `json:"areaHa"`
	Crops      []strategyCropResult `json:"crops"`
}

type strategyReport struct {
	CareMultiplierMeasured bool            `json:"careMultiplierMeasured"`
	Fields                 []strategyField `json:"fields"`
}

// cropFitsField: the game sows a crop that needs a field type only on that
// type (SowingMachine: getFieldTypeAtWorldPos ~= seedRequiredFieldType), so
// rice and long grain rice need a rice paddy. A field is a paddy when paddy
// covers at least half of it. FarmMonitor measures no other field type, so a
// crop needing one is left out.
func cropFitsField(c strategyCrop, f pfFieldSummary, in strategyInputs) bool {
	switch c.RequiredFieldType {
	case "":
		return true
	case "RICE":
		return f.AreaHa > 0 && in.RicePaddyHa[f.FarmlandID] >= f.AreaHa/2
	default:
		return false
	}
}

// buildStrategyReport ranks, per field, every crop that has a PF
// requirement, by margin per hectare.
func buildStrategyReport(fields []pfFieldSummary, crops []strategyCrop, in strategyInputs) strategyReport {
	rep := strategyReport{CareMultiplierMeasured: in.CareMultiplier != nil, Fields: []strategyField{}}
	for _, f := range fields {
		sf := strategyField{FarmlandID: f.FarmlandID, AreaHa: f.AreaHa, Crops: []strategyCropResult{}}
		for _, c := range crops {
			if _, ok := in.Requirements[c.Name]; !ok || c.LiterPerSqm <= 0 || !cropFitsField(c, f, in) {
				continue
			}
			if _, _, keep := cropTiming(c, in); !keep {
				continue
			}
			sf.Crops = append(sf.Crops, strategyForCrop(f, c, in))
		}
		sort.SliceStable(sf.Crops, func(i, j int) bool { return sf.Crops[i].MarginPerHa > sf.Crops[j].MarginPerHa })
		rep.Fields = append(rep.Fields, sf)
	}
	return rep
}
