package main

// Contracts module: ranks the open contracts by euros per hour of work with
// the farm's own machines, or the leased ones when the farm has none.
// Spec: docs/specs/2026-11-28-contracts-module-design.md

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"sort"
)

// contractFieldEfficiency covers headland turns, overlaps and refills. The
// game gives no such factor: this is an assumption, shown as such in the
// interface, until a measure from the history replaces it.
const contractFieldEfficiency = 0.75

// Travel assumptions (spec, version 2): the game gives neither road
// distances nor a road speed for towed tools.
const (
	contractDetourFactor = 1.3 // road length over straight-line distance
	contractRoadSpeedKmh = 30.0
)

// Contract types timed later (spec decision 5).
var contractUntimedTypes = map[string]string{
	"harvestMission": "harvest timing is not in this version",
}

type contractMachine struct {
	Source    string  `json:"source"` // "own" or "lease"
	Name      string  `json:"name"`
	Category  string  `json:"category,omitempty"` // shop category, for the function badge
	WorkWidth float64 `json:"workWidth"`
	WorkSpeed float64 `json:"workSpeed"`
}

type contractRow struct {
	UniqueID    string           `json:"uniqueId"`
	Type        string           `json:"type"`
	FarmlandID  int              `json:"farmlandId"`
	AreaHa      float64          `json:"areaHa"`
	Reward      float64          `json:"reward"`
	LeaseCost   float64          `json:"leaseCost"`
	Net         float64          `json:"net"`
	Timed       bool             `json:"timed"`
	Reason      string           `json:"reason,omitempty"`
	Machine     *contractMachine `json:"machine"`
	WorkHours   *float64         `json:"workHours"`
	TravelKm    *float64         `json:"travelKm"`
	TravelHours *float64         `json:"travelHours"`
	TravelKnown bool             `json:"travelKnown"`
	// "road" on the AI network, "estimated" as a straight line × detour;
	// TravelNote says why the road did not apply when the network exists.
	TravelSource string   `json:"travelSource,omitempty"`
	TravelNote   string   `json:"travelNote,omitempty"`
	EurPerHour   *float64 `json:"eurPerHour"`
	EndsInHours  float64  `json:"endsInHours"`
}

type contractReport struct {
	SavegameID      string        `json:"savegameId"`
	FieldEfficiency float64       `json:"fieldEfficiency"`
	DetourFactor    float64       `json:"detourFactor"`
	RoadSpeedKmh    float64       `json:"roadSpeedKmh"`
	RoadNetwork     bool          `json:"roadNetwork"`
	DetourMeasured  bool          `json:"detourMeasured"`
	DetourTrips     int           `json:"detourTrips"`
	MaxOffRoadM     float64       `json:"maxOffRoadM"`
	Contracts       []contractRow `json:"contracts"`
}

// Contracts whose work area type (SPRAYER) is shared by tools that spread
// different products also need the right product. The game's own check
// covers only the work area type, so a fertiliser spreader would otherwise
// be offered for a herbicide contract. Slurry and digestate are left out of
// fertilising: whether the game counts them is not confirmed.
var contractRequiredProducts = map[string][]string{
	"herbicideMission": {"HERBICIDE"},
	"fertilizeMission": {"FERTILIZER", "LIQUIDFERTILIZER"},
}

func anyShared(a, b []string) bool {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return true
			}
		}
	}
	return false
}

func toolFits(tool contractTool, accepted, products []string) bool {
	if !anyShared(accepted, tool.WorkAreaTypes) {
		return false
	}
	return len(products) == 0 || anyShared(products, tool.SprayFillTypes)
}

// bestTool returns the fitting tool with the highest theoretical work rate
// (width × speed), and whether some fitting tool lacked width or speed.
// Leased machines come from the store without work area types; the game
// picked them for this contract, so they all fit, and the width and speed
// check below keeps the implement and leaves out the tractor.
func bestTool(tools []contractTool, accepted, products []string, leased bool) (best *contractTool, incomplete bool) {
	bestRate := 0.0
	for i := range tools {
		t := &tools[i]
		trusted := leased && len(t.WorkAreaTypes) == 0
		if !trusted && !toolFits(*t, accepted, products) {
			continue
		}
		if t.WorkWidth == nil || t.WorkSpeed == nil || *t.WorkWidth <= 0 || *t.WorkSpeed <= 0 {
			incomplete = true
			continue
		}
		if rate := *t.WorkWidth * *t.WorkSpeed; rate > bestRate {
			best, bestRate = t, rate
		}
	}
	return best, incomplete
}

func buildContractRow(in contractInputs, m contractMission, detour float64) contractRow {
	row := contractRow{
		UniqueID: m.UniqueID, Type: m.Type, FarmlandID: m.FarmlandID, AreaHa: m.AreaHa,
		Reward: m.Reward, LeaseCost: m.LeaseCost, Net: m.Reward,
		EndsInHours: float64(m.EndDay-in.GameDay)*24 + (m.EndDayTime-in.DayTime)/3.6e6,
	}
	if m.FarmlandID == 0 || len(m.WorkAreaTypes) == 0 {
		row.Reason = "not a field contract"
		return row
	}
	if reason, ok := contractUntimedTypes[m.Type]; ok {
		row.Reason = reason
		return row
	}

	products := contractRequiredProducts[m.Type]
	tool, ownIncomplete := bestTool(in.Vehicles, m.WorkAreaTypes, products, false)
	source := "own"
	if tool == nil {
		var leaseIncomplete bool
		tool, leaseIncomplete = bestTool(m.LeaseVehicles, m.WorkAreaTypes, products, true)
		source = "lease"
		if tool == nil {
			if ownIncomplete || leaseIncomplete {
				row.Reason = "the matching machine has no working width or speed"
			} else {
				row.Reason = "no matching machine"
			}
			return row
		}
		row.Net = m.Reward - m.LeaseCost
	}

	rate := *tool.WorkWidth * *tool.WorkSpeed / 10 * contractFieldEfficiency // ha/h
	hours := m.AreaHa / rate
	total := hours

	// One-way trip from where the machine is (the shop for leased ones) to
	// the field centre.
	var from *contractPoint
	if source == "own" {
		if p, ok := in.Positions[tool.ID]; ok {
			from = &p
		}
	} else {
		from = in.LeaseOrigin
	}
	if to, ok := in.Fields[m.FarmlandID]; ok && from != nil {
		km := math.Hypot(to.X-from.X, to.Z-from.Z) * detour / 1000
		row.TravelSource = "estimated"
		if m, ok := in.Roads.distance(*from, to, detour); ok {
			km, row.TravelSource = m/1000, "road"
		} else if in.Roads != nil {
			row.TravelNote = "off network"
		}
		travel := km / contractRoadSpeedKmh
		row.TravelKm, row.TravelHours, row.TravelKnown = &km, &travel, true
		total += travel
	}
	eurPerHour := row.Net / total
	row.Timed = true
	row.Machine = &contractMachine{Source: source, Name: tool.Name, Category: tool.Category, WorkWidth: *tool.WorkWidth, WorkSpeed: *tool.WorkSpeed}
	row.WorkHours, row.EurPerHour = &hours, &eurPerHour
	return row
}

// farmPoint is the mean position of the farm's own machines.
func farmPoint(in contractInputs) (contractPoint, bool) {
	var sum contractPoint
	n := 0
	for _, v := range in.Vehicles {
		if p, ok := in.Positions[v.ID]; ok {
			sum.X, sum.Z, n = sum.X+p.X, sum.Z+p.Z, n+1
		}
	}
	if n == 0 {
		return sum, false
	}
	return contractPoint{X: sum.X / float64(n), Z: sum.Z / float64(n)}, true
}

func buildContractReport(in contractInputs) contractReport {
	// The detour factor is measured on the current map when the road
	// network reaches at least 3 fields from the farm (version 3).
	detour, trips := contractDetourFactor, 0
	if farm, ok := farmPoint(in); ok && in.Roads != nil {
		detour, trips = in.Roads.measuredDetour(farm, in.Fields)
	}
	rep := contractReport{SavegameID: in.SavegameID, FieldEfficiency: contractFieldEfficiency,
		DetourFactor: detour, DetourMeasured: trips >= 3, DetourTrips: trips, RoadSpeedKmh: contractRoadSpeedKmh,
		RoadNetwork: in.Roads != nil, MaxOffRoadM: contractMaxOffRoadM, Contracts: []contractRow{}}
	for _, m := range in.Missions {
		rep.Contracts = append(rep.Contracts, buildContractRow(in, m, detour))
	}
	sort.SliceStable(rep.Contracts, func(i, j int) bool {
		a, b := rep.Contracts[i], rep.Contracts[j]
		if a.Timed != b.Timed {
			return a.Timed
		}
		if a.Timed {
			return *a.EurPerHour > *b.EurPerHour
		}
		return a.Reward > b.Reward
	})
	return rep
}

func writeContractReport(w io.Writer, dataDir string) error {
	in, err := loadContractInputs(dataDir)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	return enc.Encode(buildContractReport(in))
}

func handleContracts(dataDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var buf bytes.Buffer
		if err := writeContractReport(&buf, dataDir); err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, errNoMissions) {
				status = http.StatusNotFound
			}
			http.Error(w, err.Error(), status)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(buf.Bytes())
	}
}
