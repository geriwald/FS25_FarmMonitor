package main

import (
	"math"
	"path/filepath"
	"testing"
)

// Spec: docs/specs/2026-11-28-contracts-module-design.md, version 3.

func network(points ...string) *roadNetwork {
	f := aiRoadsFile{}
	for i, p := range points {
		f.Splines = append(f.Splines, aiRoadSpline{ID: i + 1, Kind: "map", Points: p})
	}
	return newRoadNetwork(f)
}

func TestRoadDistanceHandOracle(t *testing.T) {
	// Off the road 10 m × 1.3 at each end, on the road 100 m + 100 m.
	n := network("0,0 100,0", "100,0 100,100")
	m, ok := n.distance(contractPoint{X: 0, Z: 10}, contractPoint{X: 110, Z: 100})
	if !ok || math.Abs(m-226) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 226", m, ok)
	}
}

func TestRoadDistanceAlongOneSpline(t *testing.T) {
	n := network("0,0 100,0")
	m, ok := n.distance(contractPoint{X: 10, Z: 5}, contractPoint{X: 90, Z: 5})
	if !ok || math.Abs(m-(6.5+80+6.5)) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 93", m, ok)
	}
}

func TestRoadDistanceTakesTheShortestPath(t *testing.T) {
	// A long way round (300 m) and a short cut (100 m) between the same ends.
	n := network("0,0 100,0", "0,0 0,100 100,100 100,0")
	m, ok := n.distance(contractPoint{X: 0, Z: 0}, contractPoint{X: 100, Z: 0})
	if !ok || math.Abs(m-100) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 100", m, ok)
	}
}

func TestRoadDistanceOffNetwork(t *testing.T) {
	n := network("0,0 100,0", "500,0 600,0")
	if _, ok := n.distance(contractPoint{X: 0, Z: 5}, contractPoint{X: 600, Z: 5}); ok {
		t.Error("disconnected parts should not give a road distance")
	}
	if _, ok := n.distance(contractPoint{X: 0, Z: 800}, contractPoint{X: 100, Z: 5}); ok {
		t.Error("a machine 800 m from the network should not give a road distance")
	}
	var none *roadNetwork
	if _, ok := none.distance(contractPoint{}, contractPoint{X: 1}); ok {
		t.Error("no network, no road distance")
	}
}

func TestRoadDistanceIgnoresTraffic(t *testing.T) {
	n := newRoadNetwork(aiRoadsFile{Splines: []aiRoadSpline{
		{ID: 1, Kind: "map", Points: "0,0 100,0"},
		{ID: 2, Kind: "traffic", Points: "100,0 600,0"},
		{ID: 3, Kind: "map", Points: "600,0 700,0"},
	}})
	if _, ok := n.distance(contractPoint{X: 0, Z: 0}, contractPoint{X: 700, Z: 0}); ok {
		t.Error("workers do not drive on traffic splines")
	}
}

func roadContract(roads *roadNetwork) contractRow {
	tool := contractTool{ID: "1", Name: "Cult", WorkWidth: f64(6), WorkSpeed: f64(15), WorkAreaTypes: jsonList[string]{"CULTIVATOR"}}
	in := contractInputs{
		Missions:  []contractMission{{UniqueID: "c", Type: "cultivateMission", FarmlandID: 1, AreaHa: 2, Reward: 2000, WorkAreaTypes: jsonList[string]{"CULTIVATOR"}}},
		Vehicles:  []contractTool{tool},
		Positions: map[string]contractPoint{"1": {X: 0, Z: 10}},
		Fields:    map[int]contractPoint{1: {X: 110, Z: 100}},
		Roads:     roads,
	}
	return buildContractReport(in).Contracts[0]
}

func TestContractTravelOnTheRoad(t *testing.T) {
	c := roadContract(network("0,0 100,0", "100,0 100,100"))
	if c.TravelSource != "road" || c.TravelNote != "" {
		t.Fatalf("source %q note %q, want road and no note", c.TravelSource, c.TravelNote)
	}
	if c.TravelKm == nil || math.Abs(*c.TravelKm-0.226) > 1e-9 {
		t.Fatalf("travel km = %v, want 0.226", c.TravelKm)
	}
	if math.Abs(*c.TravelHours-0.226/30) > 1e-12 {
		t.Errorf("travel hours = %v, want km / 30", *c.TravelHours)
	}
}

func TestContractTravelFallsBackOffTheNetwork(t *testing.T) {
	straight := math.Hypot(110, 90) * 1.3 / 1000
	c := roadContract(network("2000,2000 2100,2000"))
	if c.TravelSource != "estimated" || c.TravelNote != "off network" {
		t.Errorf("source %q note %q, want estimated and off network", c.TravelSource, c.TravelNote)
	}
	if math.Abs(*c.TravelKm-straight) > 1e-9 {
		t.Errorf("travel km = %v, want the version 2 %v", *c.TravelKm, straight)
	}
	c = roadContract(nil)
	if c.TravelSource != "estimated" || c.TravelNote != "" {
		t.Errorf("without a network: source %q note %q, want estimated and no note", c.TravelSource, c.TravelNote)
	}
}

// Field 8 with the real Alps network (aiRoads.json of 2026-11-28): the
// machine stands on the farm's network (part 1, 2.4 m away) but the road
// nearest the field centre (55.1 m away) belongs to part 5, which part 1
// does not reach. An independent Python Dijkstra on the same rules finds no
// path either, so the trip falls back to the version 2 estimate.
func TestContractTravelField8OnTheRealNetwork(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts-road"))
	if err != nil {
		t.Fatal(err)
	}
	if in.Roads == nil {
		t.Fatal("aiRoads.json not loaded")
	}
	var c contractRow
	for _, r := range buildContractReport(in).Contracts {
		if r.FarmlandID == 8 {
			c = r
		}
	}
	if c.TravelSource != "estimated" || c.TravelNote != "off network" {
		t.Fatalf("source %q note %q, want estimated and off network", c.TravelSource, c.TravelNote)
	}
	if c.TravelKm == nil || math.Abs(*c.TravelKm-1.074487) > 1e-5 {
		t.Errorf("travel km = %v, want the version 2 1.074487", c.TravelKm)
	}
}
