package main

import (
	"encoding/json"
	"math"
	"os"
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
	m, ok := n.distance(contractPoint{X: 0, Z: 10}, contractPoint{X: 110, Z: 100}, 1.3)
	if !ok || math.Abs(m-226) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 226", m, ok)
	}
}

func TestRoadDistanceAlongOneSpline(t *testing.T) {
	n := network("0,0 100,0")
	m, ok := n.distance(contractPoint{X: 10, Z: 5}, contractPoint{X: 90, Z: 5}, 1.3)
	if !ok || math.Abs(m-(6.5+80+6.5)) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 93", m, ok)
	}
}

func TestRoadDistanceTakesTheShortestPath(t *testing.T) {
	// A long way round (300 m) and a short cut (100 m) between the same ends.
	n := network("0,0 100,0", "0,0 0,100 100,100 100,0")
	m, ok := n.distance(contractPoint{X: 0, Z: 0}, contractPoint{X: 100, Z: 0}, 1.3)
	if !ok || math.Abs(m-100) > 1e-9 {
		t.Fatalf("distance = %v (ok %v), want 100", m, ok)
	}
}

func TestRoadDistanceOffNetwork(t *testing.T) {
	n := network("0,0 100,0", "500,0 600,0")
	if _, ok := n.distance(contractPoint{X: 0, Z: 5}, contractPoint{X: 600, Z: 5}, 1.3); ok {
		t.Error("disconnected parts should not give a road distance")
	}
	if _, ok := n.distance(contractPoint{X: 0, Z: 800}, contractPoint{X: 100, Z: 5}, 1.3); ok {
		t.Error("a machine 800 m from the network should not give a road distance")
	}
	var none *roadNetwork
	if _, ok := none.distance(contractPoint{}, contractPoint{X: 1}, 1.3); ok {
		t.Error("no network, no road distance")
	}
}

func TestRoadDistanceUsesTrafficSplines(t *testing.T) {
	// The public roads (traffic splines) join the farm and field networks.
	n := newRoadNetwork(aiRoadsFile{Splines: []aiRoadSpline{
		{ID: 1, Kind: "map", Points: "0,0 100,0"},
		{ID: 2, Kind: "traffic", Points: "100,0 600,0"},
		{ID: 3, Kind: "map", Points: "600,0 700,0"},
	}})
	m, ok := n.distance(contractPoint{X: 0, Z: 0}, contractPoint{X: 700, Z: 0}, 1.3)
	if !ok || math.Abs(m-700) > 1e-9 {
		t.Errorf("distance = %v (ok %v), want 700 through the traffic spline", m, ok)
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

// Field 8 with the real Alps network (the game's aiRoads.json of 2026-11-28): the
// machine stands 2.4 m from the road, the field centre 55.1 m. With the
// traffic splines, which join the farm's and the field's networks, an
// independent Python Dijkstra on the same rules gives 1255.157424 m with
// the 1.3 factor on the two legs off the road.
func TestContractTravelField8OnTheRealNetwork(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts-road"))
	if err != nil {
		t.Fatal(err)
	}
	// The real Alps roads are the map author's data: kept out of the
	// repository, in testdata/local/ (copy the game's aiRoads.json there as
	// airoads_alps_runtime.json to run this oracle).
	raw, err := os.ReadFile(filepath.Join("testdata", "local", "airoads_alps_runtime.json"))
	if err != nil {
		t.Skip("testdata/local/airoads_alps_runtime.json absent: map-derived fixture, kept out of the repository")
	}
	var roads aiRoadsFile
	if err := json.Unmarshal(raw, &roads); err != nil {
		t.Fatal(err)
	}
	in.Roads = newRoadNetwork(roads)
	m, ok := in.Roads.distance(in.Positions["268790"], in.Fields[8], 1.3)
	if !ok || math.Abs(m-1255.157424) > 1e-3 {
		t.Fatalf("field 8 road distance = %v (ok %v), want 1255.157424", m, ok)
	}
	// Measured detour and the field 8 contract, from the same independent
	// Python oracle: median 1.492868 over 36 trips from the farm; the trip
	// is (2.38 + 55.1) m × 1.492868 off the road plus the network path,
	// 1.266244 km, 0.042208 h at 30 km/h; 5406.56 € over 0.290207 h of work
	// plus travel gives 16,264.49 €/h (16,583.35 with version 2).
	rep := buildContractReport(in)
	if !rep.DetourMeasured || rep.DetourTrips != 36 || math.Abs(rep.DetourFactor-1.492868) > 1e-6 {
		t.Fatalf("detour %v measured %v on %d trips, want 1.492868 on 36", rep.DetourFactor, rep.DetourMeasured, rep.DetourTrips)
	}
	var c contractRow
	for _, r := range rep.Contracts {
		if r.FarmlandID == 8 {
			c = r
		}
	}
	if c.TravelSource != "road" || math.Abs(*c.TravelKm-1.266244) > 1e-5 {
		t.Fatalf("field 8: source %q, %v km, want road and 1.266244", c.TravelSource, *c.TravelKm)
	}
	if math.Abs(*c.EurPerHour-16264.49) > 0.05 {
		t.Errorf("field 8 €/h = %v, want 16264.49", *c.EurPerHour)
	}
}

// The detour factor is the median, over the routable fields, of the network
// path over the straight line between its two ends, from the farm (the mean
// position of the farm's machines). Below 3 trips the 1.3 assumption stays.
func TestMeasuredDetourFactor(t *testing.T) {
	// From the farm at (0,0): three fields: an L of 200 m
	// over 141.4), a straight road (ratio 1), and an L of 140 m over 100 m (1.4).
	n := network("0,0 100,0", "100,0 100,100", "0,0 0,300", "0,0 -60,0 -60,80")
	fields := map[int]contractPoint{
		1: {X: 100, Z: 100}, // 200 m on the road for 141.42 m straight: 1.414
		2: {X: 0, Z: 300},   // straight: 1
		3: {X: -60, Z: 80},  // 140 m for 100 m straight: 1.4
	}
	f, trips := n.measuredDetour(contractPoint{X: 0, Z: 0}, fields)
	if trips != 3 || math.Abs(f-1.4) > 1e-9 {
		t.Fatalf("detour = %v on %d trips, want the median 1.4 on 3", f, trips)
	}
	delete(fields, 3)
	if f, trips := n.measuredDetour(contractPoint{X: 0, Z: 0}, fields); trips != 2 || f != contractDetourFactor {
		t.Errorf("with 2 trips: %v on %d, want the 1.3 assumption", f, trips)
	}
}
