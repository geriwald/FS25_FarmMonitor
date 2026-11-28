package main

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"path/filepath"
)

// ---------------------------------------------------------------------------
// Industry module: margin, input autonomy and bottleneck per production chain.
// Spec: docs/specs/2026-11-28-industry-module-design.md
// ---------------------------------------------------------------------------

type prodLevel struct {
	FillType   string  `json:"fillType"`
	Level      float64 `json:"level"`
	Capacity   float64 `json:"capacity"`
	OutputMode string  `json:"outputMode"`
}

type chainAmount struct {
	FillType       string  `json:"fillType"`
	AmountPerCycle float64 `json:"amountPerCycle"`
}

type productionChain struct {
	ID                   string            `json:"id"`
	Name                 string            `json:"name"`
	Status               string            `json:"status"`
	StopReason           string            `json:"stopReason"`
	CyclesPerMonth       float64           `json:"cyclesPerMonth"`
	CyclesPerMinute      *float64          `json:"cyclesPerMinute"`
	CostsPerActiveMinute *float64          `json:"costsPerActiveMinute"`
	Inputs               list[chainAmount] `json:"inputs"`
	Outputs              list[chainAmount] `json:"outputs"`
}

type productionPoint struct {
	UniqueID                 string                `json:"uniqueId"`
	Name                     string                `json:"name"`
	SharedThroughputCapacity *bool                 `json:"sharedThroughputCapacity"`
	Inputs                   list[prodLevel]       `json:"inputs"`
	Outputs                  list[prodLevel]       `json:"outputs"`
	Productions              list[productionChain] `json:"productions"`
}

type buyPrice struct {
	FillType      string  `json:"fillType"`
	PricePerLiter float64 `json:"pricePerLiter"`
}

type buyingStation struct {
	Name      string         `json:"name"`
	FillTypes list[buyPrice] `json:"fillTypes"`
}

type industryInputs struct {
	SavegameID           string
	DaysPerPeriod        int
	DaysPerPeriodAssumed bool
	TimeAdjustment       *float64
	DirectSellFactor     *float64
	Points               []productionPoint
	Goods                []good
	BuyingStations       []buyingStation
}

type bottleneck struct {
	Kind     string   `json:"kind"` // missingInputs | noOutputSpace | stopped | input | outputSpace
	FillType string   `json:"fillType,omitempty"`
	Days     *float64 `json:"days,omitempty"`
}

type chainReport struct {
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Status       string  `json:"status"`
	CyclesPerDay float64 `json:"cyclesPerDay"`
	RateSource   string  `json:"rateSource,omitempty"` // perMinute | declaredMonthly
	// ValueAddedPerInputLiter says whether the chain is worth running: output
	// value less input value and running cost, per litre of input.
	ValueAddedPerInputLiter *float64 `json:"valueAddedPerInputLiter"`
	// MarginPerMonthFullRate assumes the chain never lacks inputs.
	MarginPerMonthFullRate float64     `json:"marginPerMonthFullRate"`
	CostsKnown             bool        `json:"costsKnown"`
	IfSupplied             bool        `json:"ifSupplied"`
	UnpricedInputs         []string    `json:"unpricedInputs,omitempty"`
	UnpricedOutputs        []string    `json:"unpricedOutputs,omitempty"`
	Bottleneck             *bottleneck `json:"bottleneck"`
}

type inputReport struct {
	FillType      string   `json:"fillType"`
	Level         float64  `json:"level"`
	Days          *float64 `json:"days"`
	ValuePerLiter float64  `json:"valuePerLiter"`
	PriceSource   string   `json:"priceSource"` // buy | opportunity | none
}

type industryOutput struct {
	FillType      string   `json:"fillType"`
	Level         float64  `json:"level"`
	HeadroomDays  *float64 `json:"headroomDays"`
	ValuePerLiter float64  `json:"valuePerLiter"`
	PriceSource   string   `json:"priceSource"` // station | directSell | none
}

type pointReport struct {
	UniqueID         string           `json:"uniqueId"`
	Name             string           `json:"name"`
	SharedThroughput bool             `json:"sharedThroughput"`
	ActiveChains     int              `json:"activeChains"`
	Inputs           []inputReport    `json:"inputs"`
	Outputs          []industryOutput `json:"outputs"`
	Chains           []chainReport    `json:"chains"`
}

type industryReport struct {
	SavegameID string `json:"savegameId"`
	// CostMultiplierVerified stays false until it is known whether
	// EconomyManager.COST_MULTIPLIER (by economic difficulty) scales
	// production costs.
	CostMultiplierVerified bool          `json:"costMultiplierVerified"`
	DaysPerPeriod          int           `json:"daysPerPeriod"`
	DaysPerPeriodAssumed   bool          `json:"daysPerPeriodAssumed"`
	ProductionPoints       []pointReport `json:"productionPoints"`
}

// inputValue is what one litre of an input costs the player: the cheapest
// buying station when one sells it, else the best price the player could
// sell it at instead (its opportunity cost).
func inputValue(in industryInputs, fillType string) (float64, string) {
	buy := math.Inf(1)
	for _, st := range in.BuyingStations {
		for _, b := range st.FillTypes {
			if b.FillType == fillType && b.PricePerLiter < buy {
				buy = b.PricePerLiter
			}
		}
	}
	if !math.IsInf(buy, 1) {
		return buy, "buy"
	}
	if price, _ := bestPrice(in.Goods, fillType); price > 0 {
		return price, "opportunity"
	}
	return 0, "none"
}

// outputValue is what the player gets for one litre of an output: the direct
// sell price for outputs sold directly, else the best selling station.
func outputValue(in industryInputs, o prodLevel) (float64, string) {
	price, _ := bestPrice(in.Goods, o.FillType)
	if price == 0 {
		return 0, "none"
	}
	if o.OutputMode == "sell" && in.DirectSellFactor != nil {
		return price * *in.DirectSellFactor, "directSell"
	}
	return price, "station"
}

func buildPointReport(in industryInputs, pp productionPoint) pointReport {
	rep := pointReport{UniqueID: pp.UniqueID, Name: pp.Name, Inputs: []inputReport{}, Outputs: []industryOutput{}, Chains: []chainReport{}}
	dpp := float64(in.DaysPerPeriod)

	for _, c := range pp.Productions {
		if c.Status != "inactive" {
			rep.ActiveChains++
		}
	}
	// Active chains share the point's throughput unless the placeable says no.
	divisor := 1.0
	if (pp.SharedThroughputCapacity == nil || *pp.SharedThroughputCapacity) && rep.ActiveChains > 1 {
		divisor = float64(rep.ActiveChains)
		rep.SharedThroughput = true
	}

	cyclesPerDay := func(c productionChain) (float64, string) {
		if c.Status == "inactive" {
			return 0, ""
		}
		if c.CyclesPerMinute != nil && in.TimeAdjustment != nil {
			return *c.CyclesPerMinute * 1440 * *in.TimeAdjustment / divisor, "perMinute"
		}
		return c.CyclesPerMonth / dpp / divisor, "declaredMonthly"
	}

	// Daily flow per fill type over the active chains.
	inFlow, outFlow := map[string]float64{}, map[string]float64{}
	for _, c := range pp.Productions {
		cpd, _ := cyclesPerDay(c)
		for _, a := range c.Inputs {
			inFlow[a.FillType] += a.AmountPerCycle * cpd
		}
		for _, a := range c.Outputs {
			outFlow[a.FillType] += a.AmountPerCycle * cpd
		}
	}

	inputDays, inValue := map[string]*float64{}, map[string]float64{}
	for _, i := range pp.Inputs {
		price, source := inputValue(in, i.FillType)
		r := inputReport{FillType: i.FillType, Level: i.Level, Days: daysLeft(i.Level, inFlow[i.FillType]), ValuePerLiter: price, PriceSource: source}
		inputDays[i.FillType], inValue[i.FillType] = r.Days, price
		rep.Inputs = append(rep.Inputs, r)
	}
	headroom, outValue := map[string]*float64{}, map[string]float64{}
	fullness := map[string]float64{}
	for _, o := range pp.Outputs {
		value, source := outputValue(in, o)
		r := industryOutput{FillType: o.FillType, Level: o.Level, ValuePerLiter: value, PriceSource: source}
		if o.OutputMode == "keep" || o.OutputMode == "store" {
			r.HeadroomDays = daysLeft(o.Capacity-o.Level, outFlow[o.FillType])
		}
		if o.Capacity > 0 {
			fullness[o.FillType] = o.Level / o.Capacity
		}
		headroom[o.FillType], outValue[o.FillType] = r.HeadroomDays, value
		rep.Outputs = append(rep.Outputs, r)
	}

	for _, c := range pp.Productions {
		cpd, source := cyclesPerDay(c)
		cr := chainReport{ID: c.ID, Name: c.Name, Status: c.Status, CyclesPerDay: cpd, RateSource: source}
		if c.Status == "inactive" {
			rep.Chains = append(rep.Chains, cr)
			continue
		}
		// Value of one cycle, then per month at the chain's full rate.
		var perCycle, inputLiters float64
		for _, a := range c.Outputs {
			perCycle += a.AmountPerCycle * outValue[a.FillType]
			if outValue[a.FillType] == 0 && a.AmountPerCycle > 0 {
				cr.UnpricedOutputs = append(cr.UnpricedOutputs, a.FillType)
			}
		}
		for _, a := range c.Inputs {
			perCycle -= a.AmountPerCycle * inValue[a.FillType]
			inputLiters += a.AmountPerCycle
			if inValue[a.FillType] == 0 && a.AmountPerCycle > 0 {
				cr.UnpricedInputs = append(cr.UnpricedInputs, a.FillType)
			}
		}
		cr.MarginPerMonthFullRate = perCycle * cpd * dpp
		if c.CostsPerActiveMinute != nil {
			cr.MarginPerMonthFullRate -= *c.CostsPerActiveMinute * 1440 * dpp
			cr.CostsKnown = true
			// Per cycle at the chain's effective rate, which shared
			// throughput lowers while the cost per minute stays the same.
			if cpd > 0 {
				perCycle -= *c.CostsPerActiveMinute * 1440 / cpd
			}
		}
		if inputLiters > 0 {
			v := perCycle / inputLiters
			cr.ValueAddedPerInputLiter = &v
		}
		cr.IfSupplied = c.Status != "running"
		cr.Bottleneck = chainBottleneck(c, inputDays, headroom, fullness)
		rep.Chains = append(rep.Chains, cr)
	}
	return rep
}

// chainBottleneck names what stops the chain now (the game's status) or, for
// a running chain, what stops it first: an input running out or an output
// filling up.
func chainBottleneck(c productionChain, inputDays, headroom map[string]*float64, fullness map[string]float64) *bottleneck {
	switch {
	case c.StopReason == "missingInputs":
		b := &bottleneck{Kind: "missingInputs"}
		best := math.Inf(1)
		for _, a := range c.Inputs {
			if d := inputDays[a.FillType]; d != nil && *d < best {
				best, b.FillType, b.Days = *d, a.FillType, d
			}
		}
		return b
	case c.StopReason == "noOutputSpace":
		b := &bottleneck{Kind: "noOutputSpace"}
		worst := -1.0
		for _, a := range c.Outputs {
			if f := fullness[a.FillType]; f > worst {
				worst, b.FillType = f, a.FillType
			}
		}
		return b
	case c.Status != "running":
		return &bottleneck{Kind: "stopped"}
	}
	var b *bottleneck
	consider := func(kind, fillType string, d *float64) {
		if d != nil && (b == nil || *d < *b.Days) {
			b = &bottleneck{Kind: kind, FillType: fillType, Days: d}
		}
	}
	for _, a := range c.Inputs {
		consider("input", a.FillType, inputDays[a.FillType])
	}
	for _, a := range c.Outputs {
		consider("outputSpace", a.FillType, headroom[a.FillType])
	}
	return b
}

func buildIndustryReport(in industryInputs) industryReport {
	rep := industryReport{SavegameID: in.SavegameID, DaysPerPeriod: in.DaysPerPeriod, DaysPerPeriodAssumed: in.DaysPerPeriodAssumed, ProductionPoints: []pointReport{}}
	for _, pp := range in.Points {
		rep.ProductionPoints = append(rep.ProductionPoints, buildPointReport(in, pp))
	}
	return rep
}

// loadIndustryInputs reads productions.json and goods.json from dataDir, and
// farm.json when present; without it one day per month is assumed.
func loadIndustryInputs(dataDir string) (industryInputs, error) {
	var prod struct {
		SavegameID       string                `json:"savegameId"`
		TimeAdjustment   *float64              `json:"timeAdjustment"`
		DirectSellFactor *float64              `json:"directSellFactor"`
		Productions      list[productionPoint] `json:"productions"`
		BuyingStations   list[buyingStation]   `json:"buyingStations"`
	}
	if err := readJSONFile(filepath.Join(dataDir, "productions.json"), &prod); err != nil {
		return industryInputs{}, err
	}
	in := industryInputs{
		SavegameID: prod.SavegameID, TimeAdjustment: prod.TimeAdjustment, DirectSellFactor: prod.DirectSellFactor,
		Points: prod.Productions, BuyingStations: prod.BuyingStations, DaysPerPeriod: 1, DaysPerPeriodAssumed: true,
	}
	var goods struct {
		Goods list[good] `json:"goods"`
	}
	if err := readJSONFile(filepath.Join(dataDir, "goods.json"), &goods); err == nil {
		in.Goods = goods.Goods
	}
	var farm struct {
		GameTime struct {
			DaysPerPeriod int `json:"daysPerPeriod"`
		} `json:"gameTime"`
	}
	if err := readJSONFile(filepath.Join(dataDir, "farm.json"), &farm); err == nil && farm.GameTime.DaysPerPeriod > 0 {
		in.DaysPerPeriod, in.DaysPerPeriodAssumed = farm.GameTime.DaysPerPeriod, false
	}
	return in, nil
}

func writeIndustryReport(w io.Writer, dataDir string) error {
	in, err := loadIndustryInputs(dataDir)
	if err != nil {
		return err
	}
	return json.NewEncoder(w).Encode(buildIndustryReport(in))
}

func handleIndustry(dataDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var buf bytes.Buffer
		if err := writeIndustryReport(&buf, dataDir); err != nil {
			http.Error(w, err.Error(), http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(buf.Bytes())
	}
}
