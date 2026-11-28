package main

import (
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func f64(v float64) *float64 { return &v }

func nearly(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestContractWorkTimeArithmetic(t *testing.T) {
	// A 6 m tool at 12 km/h does 7.2 ha/h in theory, 5.4 ha/h at 75 %
	// field efficiency, so 3.6 ha take 2/3 of an hour.
	in := contractInputs{
		Missions: []contractMission{{UniqueID: "m", Type: "cultivateMission", FarmlandID: 1, AreaHa: 3.6, Reward: 3000, WorkAreaTypes: jsonList[string]{"CULTIVATOR"}}},
		Vehicles: []contractTool{{Name: "Cult", WorkWidth: f64(6), WorkSpeed: f64(12), WorkAreaTypes: jsonList[string]{"CULTIVATOR"}}},
	}
	rep := buildContractReport(in)
	if rep.FieldEfficiency != 0.75 {
		t.Errorf("field efficiency = %v, want the 0.75 assumption", rep.FieldEfficiency)
	}
	c := rep.Contracts[0]
	if !c.Timed || c.WorkHours == nil || !nearly(*c.WorkHours, 2.0/3) {
		t.Fatalf("work hours = %v, want 0.667", c.WorkHours)
	}
	if c.EurPerHour == nil || !nearly(*c.EurPerHour, 4500) || c.Net != 3000 {
		t.Errorf("€/h = %v, net %v, want 4500 and 3000", c.EurPerHour, c.Net)
	}
	if c.Machine == nil || c.Machine.Source != "own" || c.Machine.Name != "Cult" {
		t.Errorf("machine = %+v", c.Machine)
	}
}

func TestContractsOnTheFixtures(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	rep := buildContractReport(in)
	if len(rep.Contracts) != 17 {
		t.Fatalf("want 17 contracts, got %d", len(rep.Contracts))
	}
	by := map[int]contractRow{}
	for _, c := range rep.Contracts {
		if c.FarmlandID != 0 {
			by[c.FarmlandID] = c
		}
	}

	// Cultivate on field 8: the farm's own Finer 6 SL (6 m, 15 km/h, synthetic speed).
	if c := by[8]; c.Machine == nil || c.Machine.Source != "own" || c.Machine.Name != "Finer 6 SL" || c.Net != c.Reward {
		t.Errorf("field 8 cultivate = %+v", c)
	}
	// Fertilise on field 3: of the three fitting tools (work area type
	// SPRAYER), the fastest per hour: K105 30 m × 18 km/h = 540 beats the
	// R732i 24 m × 12 km/h = 288 and the slurry tank 15 m × 16 km/h = 240.
	if c := by[3]; c.Machine == nil || c.Machine.Name != "K105" {
		t.Errorf("field 3 fertilise machine = %+v", c.Machine)
	}
	// Plough on field 58: the farm owns no plough, and the leased machines
	// come without width or speed, so the contract is not timed.
	if c := by[58]; c.Timed || c.Reason == "" || c.Machine != nil {
		t.Errorf("field 58 plough = %+v, want untimed with a reason", c)
	}
	// Harvest is not timed in this version.
	if c := by[10]; c.Timed || c.Reason == "" {
		t.Errorf("field 10 harvest = %+v, want untimed with a reason", c)
	}

	// Ranking: timed contracts by €/h, best first, then untimed by reward.
	seenUntimed := false
	for i, c := range rep.Contracts {
		if !c.Timed {
			seenUntimed = true
			if i > 0 && !rep.Contracts[i-1].Timed && rep.Contracts[i-1].Reward < c.Reward {
				t.Errorf("untimed contracts not ordered by reward at %d", i)
			}
			continue
		}
		if seenUntimed {
			t.Errorf("timed contract %s after an untimed one", c.UniqueID)
		}
		if i > 0 && *rep.Contracts[i-1].EurPerHour < *c.EurPerHour {
			t.Errorf("timed contracts not ordered by €/h at %d", i)
		}
	}
}

func TestContractShortJobBeatsLongerHigherPaidOne(t *testing.T) {
	tool := contractTool{Name: "S", WorkWidth: f64(30), WorkSpeed: f64(18), WorkAreaTypes: jsonList[string]{"SPRAYER"}, SprayFillTypes: jsonList[string]{"FERTILIZER"}}
	in := contractInputs{
		Missions: []contractMission{
			{UniqueID: "long", Type: "fertilizeMission", FarmlandID: 1, AreaHa: 40, Reward: 9000, WorkAreaTypes: jsonList[string]{"SPRAYER"}},
			{UniqueID: "short", Type: "fertilizeMission", FarmlandID: 2, AreaHa: 4, Reward: 3000, WorkAreaTypes: jsonList[string]{"SPRAYER"}},
		},
		Vehicles: []contractTool{tool},
	}
	rep := buildContractReport(in)
	if rep.Contracts[0].UniqueID != "short" {
		t.Errorf("first = %s, want the short job with the higher €/h", rep.Contracts[0].UniqueID)
	}
}

func TestContractWithoutWorkingSpeedIsUntimed(t *testing.T) {
	in := contractInputs{
		Missions: []contractMission{{UniqueID: "m", Type: "mowMission", FarmlandID: 1, AreaHa: 2, Reward: 1000, WorkAreaTypes: jsonList[string]{"MOWER"}}},
		Vehicles: []contractTool{{Name: "Mower", WorkWidth: f64(3), WorkAreaTypes: jsonList[string]{"MOWER"}}},
	}
	c := buildContractReport(in).Contracts[0]
	if c.Timed || c.Reason == "" || c.WorkHours != nil {
		t.Errorf("contract = %+v, want untimed with a reason", c)
	}
}

func TestContractNoMatchingMachine(t *testing.T) {
	in := contractInputs{Missions: []contractMission{{UniqueID: "m", Type: "stonePickMission", FarmlandID: 1, AreaHa: 2, Reward: 1000, WorkAreaTypes: jsonList[string]{"STONEPICKER"}}}}
	if c := buildContractReport(in).Contracts[0]; c.Timed || c.Machine != nil || c.Reason == "" {
		t.Errorf("contract = %+v", c)
	}
}

func TestContractEndsIn(t *testing.T) {
	// Now: day 7 at 12:30. Ends: day 8 at 18:00, so 29.5 hours.
	in := contractInputs{GameDay: 7, DayTime: 45000000, Missions: []contractMission{{UniqueID: "m", Type: "deadwoodMission", Reward: 900, EndDay: 8, EndDayTime: 64800000}}}
	if c := buildContractReport(in).Contracts[0]; !nearly(c.EndsInHours, 29.5) {
		t.Errorf("ends in %v h, want 29.5", c.EndsInHours)
	}
}

func TestContractsEndpointAndFlagGiveTheSameJSON(t *testing.T) {
	dir := filepath.Join("testdata", "contracts")
	var cli bytes.Buffer
	if err := writeContractReport(&cli, dir); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	handleContracts(dir)(w, httptest.NewRequest(http.MethodGet, "/api/contracts", nil))
	if w.Code != http.StatusOK || !bytes.Equal(w.Body.Bytes(), cli.Bytes()) {
		t.Errorf("endpoint (%d) and -contracts differ", w.Code)
	}
	var rep struct {
		SavegameID string        `json:"savegameId"`
		Contracts  []contractRow `json:"contracts"`
	}
	if err := json.Unmarshal(cli.Bytes(), &rep); err != nil || rep.SavegameID == "" || len(rep.Contracts) != 17 {
		t.Errorf("report = %+v, err %v", rep, err)
	}

	w = httptest.NewRecorder()
	handleContracts(t.TempDir())(w, httptest.NewRequest(http.MethodGet, "/api/contracts", nil))
	if w.Code != http.StatusNotFound {
		t.Errorf("without missions.json: status %d, want 404", w.Code)
	}
}

// Hand-computed oracle on the cultivate contract of field 8, with the real
// values of the in-game dump (contractDebug.json, savegame2):
//
//	area        1.9588989437971 ha (the field, from field:getAreaHa())
//	reward      5406.5610848801 € (the game's getReward(): 2300 €/ha × area × 1.2 on easy)
//	machine     the farm's Finer 6 SL, 6 m × 15 km/h (speedLimit) / 10 = 9 ha/h
//	efficiency  9 × 0.75 = 6.75 ha/h
//	time        1.9588989437971 / 6.75 = 0.290207 h (17 min 25 s)
//	€/h         5406.5610848801 / 0.290207 = 18630.00 €/h, which is also
//	            2300 × 1.2 × 6.75: the field size cancels out with an own machine.
func TestContractCultivateField8HandOracle(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	var c contractRow
	for _, r := range buildContractReport(in).Contracts {
		if r.FarmlandID == 8 {
			c = r
		}
	}
	if c.AreaHa != 1.9588989437971 || c.Reward != 5406.5610848801 || c.Net != c.Reward {
		t.Errorf("area %v, reward %v, net %v", c.AreaHa, c.Reward, c.Net)
	}
	if c.Machine == nil || c.Machine.Source != "own" || c.Machine.WorkWidth != 6 || c.Machine.WorkSpeed != 15 {
		t.Errorf("machine = %+v, want the own Finer 6 SL, 6 m at 15 km/h", c.Machine)
	}
	if c.WorkHours == nil || math.Abs(*c.WorkHours-0.290207) > 1e-6 {
		t.Errorf("work hours = %v, want 0.290207", c.WorkHours)
	}
	// Without travel the rate is 18630 €/h; the €/h shown includes travel
	// (see TestContractTravelField8HandOracle).
	if c.WorkHours != nil && math.Abs(c.Net / *c.WorkHours - 18630) > 0.01 {
		t.Errorf("work-only €/h = %v, want 18630", c.Net / *c.WorkHours)
	}
}

// A herbicide contract needs a tool that sprays herbicide: the fertiliser
// spreader K105 has the SPRAYER work area type too, but not the product.
func TestContractSprayProductMustFit(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	by := map[int]contractRow{}
	for _, c := range buildContractReport(in).Contracts {
		by[c.FarmlandID] = c
	}
	if c := by[18]; c.Machine == nil || c.Machine.Name != "R732i PowrSpray" {
		t.Errorf("field 18 herbicide machine = %+v, want the R732i crop sprayer", c.Machine)
	}
	if c := by[3]; c.Machine == nil || c.Machine.Name != "K105" {
		t.Errorf("field 3 fertilise machine = %+v, want the K105 spreader", c.Machine)
	}

	// A slurry tank alone cannot do a fertilise contract, and a sprayer whose
	// products are unknown fits no product-bound contract.
	only := contractInputs{
		Missions: []contractMission{{UniqueID: "f", Type: "fertilizeMission", FarmlandID: 1, AreaHa: 2, Reward: 1000, WorkAreaTypes: jsonList[string]{"SPRAYER"}}},
		Vehicles: []contractTool{
			{Name: "Slurry", WorkWidth: f64(15), WorkSpeed: f64(16), WorkAreaTypes: jsonList[string]{"SPRAYER"}, SprayFillTypes: jsonList[string]{"LIQUIDMANURE"}},
			{Name: "Unknown", WorkWidth: f64(24), WorkSpeed: f64(12), WorkAreaTypes: jsonList[string]{"SPRAYER"}},
		},
	}
	if c := buildContractReport(only).Contracts[0]; c.Timed || c.Machine != nil {
		t.Errorf("fertilise with a slurry tank only = %+v, want no matching machine", c)
	}
}

// Hand-computed travel oracle on the cultivate contract of field 8:
//
//	machine     Finer 6 SL at x 82.6, z -738.4 (vehicles.json)
//	field 8     centre x -702.3, z -479.4 (fields.json)
//	straight    √(784.9² + 259.0²) = 826.5283 m
//	road        826.5283 × 1.3 (assumed detour) = 1074.487 m = 1.074487 km
//	travel      1.074487 / 30 km/h (assumed road speed) = 0.035816 h
//	total       0.290207 (work) + 0.035816 = 0.326023 h
//	€/h         5406.5610848801 / 0.326023 = 16583.35 €/h
func TestContractTravelField8HandOracle(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	rep := buildContractReport(in)
	if rep.DetourFactor != 1.3 || rep.RoadSpeedKmh != 30 {
		t.Errorf("assumptions = %v / %v, want 1.3 and 30", rep.DetourFactor, rep.RoadSpeedKmh)
	}
	var c contractRow
	for _, r := range rep.Contracts {
		if r.FarmlandID == 8 {
			c = r
		}
	}
	if !c.TravelKnown || c.TravelKm == nil || math.Abs(*c.TravelKm-1.074487) > 1e-5 {
		t.Fatalf("travel km = %v (known %v), want 1.074487", c.TravelKm, c.TravelKnown)
	}
	if c.TravelHours == nil || math.Abs(*c.TravelHours-0.035816) > 1e-5 {
		t.Errorf("travel hours = %v, want 0.035816", c.TravelHours)
	}
	if c.WorkHours == nil || math.Abs(*c.WorkHours-0.290207) > 1e-6 {
		t.Errorf("work hours = %v, want 0.290207 (travel must not change it)", c.WorkHours)
	}
	if c.EurPerHour == nil || math.Abs(*c.EurPerHour-16583.35) > 0.01 {
		t.Errorf("€/h = %v, want 16583.35", c.EurPerHour)
	}
}

func TestContractTravelSeparatesFieldsOfTheSameType(t *testing.T) {
	tool := contractTool{ID: "1", Name: "Cult", WorkWidth: f64(6), WorkSpeed: f64(15), WorkAreaTypes: jsonList[string]{"CULTIVATOR"}}
	in := contractInputs{
		Missions: []contractMission{
			{UniqueID: "far", Type: "cultivateMission", FarmlandID: 1, AreaHa: 2, Reward: 2000, WorkAreaTypes: jsonList[string]{"CULTIVATOR"}},
			{UniqueID: "near", Type: "cultivateMission", FarmlandID: 2, AreaHa: 2, Reward: 2000, WorkAreaTypes: jsonList[string]{"CULTIVATOR"}},
		},
		Vehicles:  []contractTool{tool},
		Positions: map[string]contractPoint{"1": {X: 0, Z: 0}},
		Fields:    map[int]contractPoint{1: {X: 3000, Z: 0}, 2: {X: 100, Z: 0}},
	}
	rep := buildContractReport(in)
	if rep.Contracts[0].UniqueID != "near" {
		t.Errorf("first = %s, want the nearer field", rep.Contracts[0].UniqueID)
	}
}

func TestContractLeasedMachinesStartAtTheShop(t *testing.T) {
	plough := contractTool{Name: "Plough", WorkWidth: f64(3), WorkSpeed: f64(12), WorkAreaTypes: jsonList[string]{"PLOW"}}
	in := contractInputs{
		LeaseOrigin: &contractPoint{X: 0, Z: 0},
		Missions: []contractMission{{UniqueID: "p", Type: "plowMission", FarmlandID: 1, AreaHa: 1, Reward: 3000, LeaseCost: 600,
			WorkAreaTypes: jsonList[string]{"PLOW"}, LeaseVehicles: jsonList[contractTool]{plough}}},
		Fields: map[int]contractPoint{1: {X: 0, Z: 1000}},
	}
	c := buildContractReport(in).Contracts[0]
	// 1000 m × 1.3 = 1.3 km at 30 km/h.
	if !c.TravelKnown || c.TravelKm == nil || !nearly(*c.TravelKm, 1.3) || c.Machine.Source != "lease" {
		t.Errorf("leased travel = %v km (known %v), machine %+v", c.TravelKm, c.TravelKnown, c.Machine)
	}

	// Without a lease origin, travel is unknown and counts as 0.
	in.LeaseOrigin = nil
	c = buildContractReport(in).Contracts[0]
	if c.TravelKnown || c.TravelKm != nil || c.TravelHours != nil || !nearly(*c.EurPerHour, 2400/(1.0/2.7)) {
		t.Errorf("unknown travel = %+v", c)
	}
}

// Leased machines come from the store with width and speed but without
// work area types: the game chose them for this contract, so the one with
// working width and speed is the working tool, and a tractor is skipped.
func TestContractLeasedToolWithoutWorkAreaTypes(t *testing.T) {
	in := contractInputs{
		Missions: []contractMission{{UniqueID: "p", Type: "plowMission", FarmlandID: 58, AreaHa: 1.0322935582235, Reward: 3468.506355631, LeaseCost: 600,
			WorkAreaTypes: jsonList[string]{"PLOW"},
			LeaseVehicles: jsonList[contractTool]{{Name: "M8"}, {Name: "Pov 5 XL", Category: "PLOWS", WorkWidth: f64(2.5), WorkSpeed: f64(12)}, {Name: "Weight"}}}},
	}
	c := buildContractReport(in).Contracts[0]
	if !c.Timed || c.Machine == nil || c.Machine.Name != "Pov 5 XL" || c.Machine.Source != "lease" || !nearly(c.Net, 3468.506355631-600) {
		t.Errorf("contract = %+v, machine %+v", c, c.Machine)
	}
	// The shop category travels with the machine, for its function badge.
	if c.Machine != nil && c.Machine.Category != "PLOWS" {
		t.Errorf("machine category = %q, want PLOWS", c.Machine.Category)
	}
}
