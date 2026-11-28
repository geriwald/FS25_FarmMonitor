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
	// Fertilise on field 3: of the two fitting tools, the faster one per
	// hectare (R732i 24 m × 25 km/h beats K105 30 m × 18 km/h).
	if c := by[3]; c.Machine == nil || c.Machine.Name != "R732i PowrSpray" {
		t.Errorf("field 3 fertilise machine = %+v", c.Machine)
	}
	// Plough on field 58: the farm owns no plough, so the leased one is used
	// and its cost is subtracted.
	if c := by[58]; c.Machine == nil || c.Machine.Source != "lease" || c.Net != c.Reward-c.LeaseCost || c.LeaseCost == 0 {
		t.Errorf("field 58 plough = %+v", c)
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
	tool := contractTool{Name: "S", WorkWidth: f64(30), WorkSpeed: f64(18), WorkAreaTypes: jsonList[string]{"SPRAYER"}}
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

// Hand-computed oracle on the plough contract of field 58 (savegame2):
//
//	area        2.17 ha (farmland area, synthetic until the export gives the field area)
//	reward      2800 €/ha × 2.17 ha × 1.2 (easy) = 7291.2, rounded to 7291 €
//	lease cost  1500 € (synthetic), so net = 7291 − 1500 = 5791 €
//	machine     the leased plough, 2.5 m × 12 km/h / 10 = 3.0 ha/h
//	efficiency  3.0 × 0.75 = 2.25 ha/h
//	time        2.17 / 2.25 = 0.964444… h (57 min 52 s)
//	€/h         5791 / 0.964444… = 5791 × 2.25 / 2.17 = 6004.49 €/h
func TestContractPloughField58HandOracle(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	var c contractRow
	for _, r := range buildContractReport(in).Contracts {
		if r.FarmlandID == 58 {
			c = r
		}
	}
	if c.AreaHa != 2.17 || c.Reward != 7291 || c.LeaseCost != 1500 || c.Net != 5791 {
		t.Errorf("area %v, reward %v, lease %v, net %v; want 2.17, 7291, 1500, 5791", c.AreaHa, c.Reward, c.LeaseCost, c.Net)
	}
	if c.Machine == nil || c.Machine.WorkWidth != 2.5 || c.Machine.WorkSpeed != 12 {
		t.Errorf("machine = %+v, want the leased 2.5 m plough at 12 km/h", c.Machine)
	}
	if c.WorkHours == nil || math.Abs(*c.WorkHours-0.964444) > 1e-5 {
		t.Errorf("work hours = %v, want 0.964444", c.WorkHours)
	}
	if c.EurPerHour == nil || math.Abs(*c.EurPerHour-6004.49) > 0.01 {
		t.Errorf("€/h = %v, want 6004.49", c.EurPerHour)
	}
}
