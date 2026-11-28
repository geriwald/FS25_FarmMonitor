package main

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
)

// ---------------------------------------------------------------------------
// Animals module: autonomy, occupancy and revenue per husbandry.
// Spec: docs/specs/2026-11-28-animals-module-design.md
// ---------------------------------------------------------------------------

// list decodes a JSON array, and also accepts "{}", because the mod's Lua
// encoder writes empty arrays as empty objects.
type list[T any] []T

func (l *list[T]) UnmarshalJSON(b []byte) error {
	b = bytes.TrimSpace(b)
	if bytes.Equal(b, []byte("{}")) {
		*l = nil
		return nil
	}
	var s []T
	err := json.Unmarshal(b, &s)
	*l = s
	return err
}

type level struct {
	Title    string  `json:"title"`
	Value    float64 `json:"value"`
	Capacity float64 `json:"capacity"`
}

type outputLevel struct {
	FillType string  `json:"fillType"`
	Level    float64 `json:"level"`
}

type rateOutput struct {
	FillType      string  `json:"fillType"`
	LitersPerHour float64 `json:"litersPerHour"`
}

// husbandryRates mirrors the mod's per-building hourly rates. The game moves
// litersPerHour × timeAdjustment on every in-game hour.
type husbandryRates struct {
	TimeAdjustment         float64          `json:"timeAdjustment"`
	ProductionFactor       float64          `json:"productionFactor"`
	GlobalProductionFactor float64          `json:"globalProductionFactor"`
	Food                   *float64         `json:"food"`
	Water                  *float64         `json:"water"`
	WaterAutomatic         bool             `json:"waterAutomatic"`
	Straw                  *float64         `json:"straw"`
	Manure                 *float64         `json:"manure"`
	LiquidManure           *float64         `json:"liquidManure"`
	Outputs                list[rateOutput] `json:"outputs"`
	FeedingRobot           bool             `json:"feedingRobot"`
}

// robotSpot is one unloading spot of a feeding robot (silage, hay, straw…).
type robotSpot struct {
	FillTypes list[string] `json:"fillTypes"`
	Level     float64      `json:"level"`
	Capacity  float64      `json:"capacity"`
}

// recipeIngredient is one ingredient of a feeding robot's mixing recipe.
// Ratios of all ingredients sum to 1.
type recipeIngredient struct {
	FillTypes list[string] `json:"fillTypes"`
	Ratio     float64      `json:"ratio"`
}

type husbandry struct {
	UniqueID    string                 `json:"uniqueId"`
	Name        string                 `json:"name"`
	AnimalType  string                 `json:"animalType"`
	NumAnimals  int                    `json:"numAnimals"`
	MaxAnimals  int                    `json:"maxAnimals"`
	Food        list[level]            `json:"food"`
	FoodTotal   *level                 `json:"foodTotal"`
	Water       *level                 `json:"water"`
	Straw       *level                 `json:"straw"`
	Outputs     list[outputLevel]      `json:"outputs"`
	Rates       *husbandryRates        `json:"rates"`
	RobotStock  list[robotSpot]        `json:"robotStock"`
	RobotRecipe list[recipeIngredient] `json:"robotRecipe"`
}

type foodGroup struct {
	Title     string  `json:"title"`
	EatWeight float64 `json:"eatWeight"`
}

type animalFoodDef struct {
	ConsumptionType string          `json:"consumptionType"`
	Groups          list[foodGroup] `json:"groups"`
}

type sellingStation struct {
	Name  string  `json:"name"`
	Price float64 `json:"price"`
}

type good struct {
	FillType        string               `json:"fillType"`
	SellingStations list[sellingStation] `json:"sellingStations"`
}

type animalInputs struct {
	SavegameID           string
	DaysPerPeriod        int
	DaysPerPeriodAssumed bool
	Husbandries          []husbandry
	Food                 map[string]animalFoodDef
	Goods                []good
	History              []historyRow
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

type gameTime struct {
	MonotonicDay *int `json:"monotonicDay"`
	Hour         int  `json:"hour"`
	Minute       int  `json:"minute"`
}

type historyRow struct {
	GameTime gameTime        `json:"gameTime"`
	Data     list[husbandry] `json:"data"`
}

// minute is the row's absolute in-game time in minutes.
func (r historyRow) minute() int {
	return (*r.GameTime.MonotonicDay*24+r.GameTime.Hour)*60 + r.GameTime.Minute
}

// readHusbandryHistory reads the recorded husbandry history through the
// server's history reader (history.go), which sorts it by game time and drops
// duplicates. A missing file or savegame is no history, not an error.
func readHusbandryHistory(historyDir, savegameID string) ([]historyRow, error) {
	if historyDir == "" || !safeHistoryName(savegameID) {
		return nil, nil
	}
	records, err := readHistory(historyDir, savegameID, "husbandries", nil, nil)
	if err != nil {
		return nil, err
	}
	var rows []historyRow
	for _, rec := range records {
		raw, err := json.Marshal(rec)
		if err != nil {
			return nil, err
		}
		var r historyRow
		if json.Unmarshal(raw, &r) == nil && r.GameTime.MonotonicDay != nil {
			rows = append(rows, r)
		}
	}
	return rows, nil
}

const (
	minutesPerDay   = 24 * 60
	minWindowMinute = 23 * 60
)

type sample struct {
	t, v float64
	n    int
}

// measureDailyRate measures how much a series moves per in-game day over the
// last whole day of history. The window must keep the same herd size and move
// in one direction (down for an input, up for an output); a refill, a sale or a
// feeding robot topping up the trough makes the measure invalid.
//
// The game books consumption once per in-game hour, and some hours catch up
// several ticks at once (seen at a month change: five ticks in one hour).
// Taking the window's endpoints would count those as real consumption, so the
// rate is the median amount per hourly tick, times 24.
func measureDailyRate(rows []historyRow, uniqueID string, series func(husbandry) (float64, bool), increasing bool) (float64, bool) {
	sorted := append([]historyRow(nil), rows...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].minute() < sorted[j].minute() })

	var pts []sample
	for _, r := range sorted {
		t := float64(r.minute())
		if len(pts) > 0 && pts[len(pts)-1].t == t {
			continue
		}
		for _, h := range r.Data {
			if h.UniqueID != uniqueID {
				continue
			}
			if v, ok := series(h); ok {
				pts = append(pts, sample{t, v, h.NumAnimals})
			}
		}
	}
	if len(pts) < 2 {
		return 0, false
	}

	last := pts[len(pts)-1]
	start := 0
	for i := range pts {
		if math.Abs(pts[i].t-(last.t-minutesPerDay)) < math.Abs(pts[start].t-(last.t-minutesPerDay)) {
			start = i
		}
	}
	first := pts[start]
	span := last.t - first.t
	if span < minWindowMinute {
		return 0, false
	}
	for i := start + 1; i < len(pts); i++ {
		step := pts[i].v - pts[i-1].v
		if pts[i].n != first.n || (increasing && step < 0) || (!increasing && step > 0) {
			return 0, false
		}
	}
	var perTick []float64
	for i := start + 1; i < len(pts); i++ {
		ticks := math.Floor(pts[i].t/60) - math.Floor(pts[i-1].t/60)
		if ticks > 0 {
			perTick = append(perTick, math.Abs(pts[i].v-pts[i-1].v)/ticks)
		}
	}
	if len(perTick) == 0 {
		return 0, false
	}
	sort.Float64s(perTick)
	m := perTick[len(perTick)/2]
	if len(perTick)%2 == 0 {
		m = (perTick[len(perTick)/2-1] + m) / 2
	}
	if m == 0 {
		return 0, false
	}
	return m * 24, true
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

type outputReport struct {
	FillType        string  `json:"fillType"`
	PerDay          float64 `json:"perDay"`
	PerMonth        float64 `json:"perMonth"`
	PricePerLiter   float64 `json:"pricePerLiter,omitempty"`
	Station         string  `json:"station,omitempty"`
	RevenuePerMonth float64 `json:"revenuePerMonth"`
}

type robotStockReport struct {
	FillTypes []string `json:"fillTypes"`
	Level     float64  `json:"level"`
	Capacity  float64  `json:"capacity"`
	// Days is null when the recipe is unknown or does not use this product.
	Days *float64 `json:"days"`
}

type husbandryReport struct {
	UniqueID        string             `json:"uniqueId"`
	Name            string             `json:"name"`
	AnimalType      string             `json:"animalType"`
	NumAnimals      int                `json:"numAnimals"`
	MaxAnimals      int                `json:"maxAnimals"`
	FreeSlots       int                `json:"freeSlots"`
	Occupancy       float64            `json:"occupancy"`
	FoodDays        *float64           `json:"foodDays"`
	LimitingGroup   string             `json:"limitingGroup,omitempty"`
	WaterDays       *float64           `json:"waterDays"`
	WaterAutomatic  bool               `json:"waterAutomatic,omitempty"`
	StrawDays       *float64           `json:"strawDays"`
	FeedingRobot    bool               `json:"feedingRobot,omitempty"`
	RobotStore      string             `json:"robotStore,omitempty"`
	RobotStock      []robotStockReport `json:"robotStock,omitempty"`
	Outputs         []outputReport     `json:"outputs"`
	RevenuePerMonth float64            `json:"revenuePerMonth"`
	Sources         map[string]string  `json:"sources"`
	Mismatches      []string           `json:"mismatches,omitempty"`
}

type animalReport struct {
	SavegameID           string            `json:"savegameId"`
	DaysPerPeriod        int               `json:"daysPerPeriod"`
	DaysPerPeriodAssumed bool              `json:"daysPerPeriodAssumed"`
	Husbandries          []husbandryReport `json:"husbandries"`
}

// Fertiliser outputs are reported as volumes; their value is not a sale.
var noRevenueFillTypes = map[string]bool{"MANURE": true, "LIQUIDMANURE": true, "DIGESTATE": true}

const mismatchRatio = 0.15

// pickRate returns the nominal rate when the export has one, else the measured
// one, records which was used, and flags a gap between them above 15 %.
func pickRate(rep *husbandryReport, key string, nominal *float64, measured float64, measuredOK bool) (float64, bool) {
	if nominal != nil {
		if measuredOK && *nominal > 0 && math.Abs(measured-*nominal)/(*nominal) > mismatchRatio {
			rep.Mismatches = append(rep.Mismatches, key)
		}
		rep.Sources[key] = "nominal"
		return *nominal, true
	}
	if measuredOK {
		rep.Sources[key] = "measured"
		return measured, true
	}
	return 0, false
}

func perDay(r *husbandryRates, litersPerHour *float64) *float64 {
	if r == nil || litersPerHour == nil {
		return nil
	}
	v := *litersPerHour * r.TimeAdjustment * 24
	return &v
}

func daysLeft(stock, daily float64) *float64 {
	if daily <= 0 {
		return nil
	}
	d := stock / daily
	return &d
}

func bestPrice(goods []good, fillType string) (float64, string) {
	var price float64
	var station string
	for _, g := range goods {
		if g.FillType != fillType {
			continue
		}
		for _, s := range g.SellingStations {
			if s.Price > price {
				price, station = s.Price, s.Name
			}
		}
	}
	return price, station
}

func buildHusbandryReport(in animalInputs, h husbandry) husbandryReport {
	rep := husbandryReport{
		UniqueID: h.UniqueID, Name: h.Name, AnimalType: h.AnimalType,
		NumAnimals: h.NumAnimals, MaxAnimals: h.MaxAnimals,
		FreeSlots: max(h.MaxAnimals-h.NumAnimals, 0),
		Outputs:   []outputReport{},
		Sources:   map[string]string{},
	}
	if h.MaxAnimals > 0 {
		rep.Occupancy = float64(h.NumAnimals) / float64(h.MaxAnimals)
	}
	r := h.Rates
	measure := func(series func(husbandry) (float64, bool), increasing bool) (float64, bool) {
		return measureDailyRate(in.History, h.UniqueID, series, increasing)
	}

	robot := r != nil && r.FeedingRobot
	if robot {
		rep.FeedingRobot, rep.RobotStore = true, "unknown"
		if len(h.RobotStock) > 0 {
			rep.RobotStore = "readable"
			// The robot mixes the barn's hourly ration from its stock, each
			// product at its recipe share.
			daily := perDay(r, r.Food)
			for _, s := range h.RobotStock {
				out := robotStockReport{FillTypes: s.FillTypes, Level: s.Level, Capacity: s.Capacity}
				if daily != nil {
					var share float64
					for _, ing := range h.RobotRecipe {
						if sameFillTypes(ing.FillTypes, s.FillTypes) {
							share += ing.Ratio
						}
					}
					out.Days = daysLeft(s.Level, *daily*share)
				}
				if out.Days != nil && (rep.FoodDays == nil || *out.Days < *rep.FoodDays) {
					rep.FoodDays, rep.LimitingGroup = out.Days, s.FillTypes[0]
					rep.Sources["food"] = "nominal"
				}
				rep.RobotStock = append(rep.RobotStock, out)
			}
		}
	}

	// Food. A feeding robot refills the trough from its own store, so the
	// trough level gives no autonomy; the robot's store is not readable yet.
	mFood, okFood := measure(func(x husbandry) (float64, bool) {
		if x.FoodTotal == nil {
			return 0, false
		}
		return x.FoodTotal.Value, true
	}, false)
	if !robot {
		if daily, ok := pickRate(&rep, "food", perDay(r, rateField(r, func(r *husbandryRates) *float64 { return r.Food })), mFood, okFood); ok {
			def := in.Food[h.AnimalType]
			groupTitle := func(i int) string {
				if i < len(def.Groups) {
					return def.Groups[i].Title
				}
				return h.Food[i].Title
			}
			if def.ConsumptionType == "PARALLEL" && len(def.Groups) == len(h.Food) {
				for i, g := range h.Food {
					d := daysLeft(g.Value, daily*def.Groups[i].EatWeight)
					if d != nil && (rep.FoodDays == nil || *d < *rep.FoodDays) {
						rep.FoodDays, rep.LimitingGroup = d, groupTitle(i)
					}
				}
			} else {
				var stock float64
				for i, g := range h.Food {
					stock += g.Value
					if rep.LimitingGroup == "" && g.Value > 0 {
						rep.LimitingGroup = groupTitle(i)
					}
				}
				if h.FoodTotal != nil {
					stock = h.FoodTotal.Value
				}
				rep.FoodDays = daysLeft(stock, daily)
			}
		}
	}

	// Water
	if r != nil && r.WaterAutomatic {
		rep.WaterAutomatic = true
	} else if h.Water != nil {
		mWater, ok := measure(func(x husbandry) (float64, bool) {
			if x.Water == nil {
				return 0, false
			}
			return x.Water.Value, true
		}, false)
		if daily, ok := pickRate(&rep, "water", perDay(r, rateField(r, func(r *husbandryRates) *float64 { return r.Water })), mWater, ok); ok {
			rep.WaterDays = daysLeft(h.Water.Value, daily)
		}
	}

	// Straw
	if h.Straw != nil {
		mStraw, ok := measure(func(x husbandry) (float64, bool) {
			if x.Straw == nil {
				return 0, false
			}
			return x.Straw.Value, true
		}, false)
		if daily, ok := pickRate(&rep, "straw", perDay(r, rateField(r, func(r *husbandryRates) *float64 { return r.Straw })), mStraw, ok); ok {
			rep.StrawDays = daysLeft(h.Straw.Value, daily)
		}
	}

	// Outputs: nominal rates first, then measured levels for the others.
	nominal := map[string]*float64{}
	var order []string
	add := func(ft string, v *float64) {
		if _, seen := nominal[ft]; !seen {
			order = append(order, ft)
		}
		nominal[ft] = v
	}
	if r != nil {
		for _, o := range r.Outputs {
			v := o.LitersPerHour * r.TimeAdjustment * 24 * r.ProductionFactor * r.GlobalProductionFactor
			add(o.FillType, &v)
		}
		if v := perDay(r, r.Manure); v != nil {
			add("MANURE", v)
		}
		if v := perDay(r, r.LiquidManure); v != nil {
			add("LIQUIDMANURE", v)
		}
	}
	for _, o := range h.Outputs {
		if _, seen := nominal[o.FillType]; !seen {
			add(o.FillType, nil)
		}
	}
	for _, ft := range order {
		ft := ft
		m, ok := measure(func(x husbandry) (float64, bool) {
			for _, o := range x.Outputs {
				if o.FillType == ft {
					return o.Level, true
				}
			}
			return 0, false
		}, true)
		daily, ok := pickRate(&rep, ft, nominal[ft], m, ok)
		if !ok || daily <= 0 {
			continue
		}
		out := outputReport{FillType: ft, PerDay: daily, PerMonth: daily * float64(in.DaysPerPeriod)}
		if !noRevenueFillTypes[ft] {
			out.PricePerLiter, out.Station = bestPrice(in.Goods, ft)
			out.RevenuePerMonth = out.PerMonth * out.PricePerLiter
			rep.RevenuePerMonth += out.RevenuePerMonth
		}
		rep.Outputs = append(rep.Outputs, out)
	}
	return rep
}

func sameFillTypes(a, b []string) bool {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return true
			}
		}
	}
	return false
}

func rateField(r *husbandryRates, get func(*husbandryRates) *float64) *float64 {
	if r == nil {
		return nil
	}
	return get(r)
}

func buildAnimalReport(in animalInputs) animalReport {
	rep := animalReport{
		SavegameID:           in.SavegameID,
		DaysPerPeriod:        in.DaysPerPeriod,
		DaysPerPeriodAssumed: in.DaysPerPeriodAssumed,
		Husbandries:          []husbandryReport{},
	}
	for _, h := range in.Husbandries {
		rep.Husbandries = append(rep.Husbandries, buildHusbandryReport(in, h))
	}
	return rep
}

// ---------------------------------------------------------------------------
// Loading, endpoint and CLI
// ---------------------------------------------------------------------------

func readJSONFile(path string, v any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

// loadAnimalInputs reads the exports from dataDir. farm.json and the history
// are optional; without farm.json one day per month is assumed.
func loadAnimalInputs(dataDir, historyDir string) (animalInputs, error) {
	var hus struct {
		SavegameID  string          `json:"savegameId"`
		Husbandries list[husbandry] `json:"husbandries"`
	}
	if err := readJSONFile(filepath.Join(dataDir, "husbandries.json"), &hus); err != nil {
		return animalInputs{}, err
	}
	in := animalInputs{SavegameID: hus.SavegameID, Husbandries: hus.Husbandries, DaysPerPeriod: 1, DaysPerPeriodAssumed: true}

	var food struct {
		AnimalFood map[string]animalFoodDef `json:"animalFood"`
	}
	if err := readJSONFile(filepath.Join(dataDir, "animalFood.json"), &food); err == nil {
		in.Food = food.AnimalFood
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
	history, err := readHusbandryHistory(historyDir, in.SavegameID)
	if err != nil {
		return animalInputs{}, err
	}
	in.History = history
	return in, nil
}

func writeAnimalReport(w io.Writer, dataDir, historyDir string) error {
	in, err := loadAnimalInputs(dataDir, historyDir)
	if err != nil {
		return err
	}
	return json.NewEncoder(w).Encode(buildAnimalReport(in))
}

func handleAnimals(dataDir, historyDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var buf bytes.Buffer
		if err := writeAnimalReport(&buf, dataDir, historyDir); err != nil {
			http.Error(w, err.Error(), http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(buf.Bytes())
	}
}
