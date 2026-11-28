package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Spec: docs/specs/2026-11-28-map-ai-roads-design.md

func spline(id int, kind, points string) aiRoadSpline {
	return aiRoadSpline{ID: id, Name: "s", Kind: kind, Points: points}
}

func partSizes(r aiRoadsResponse) []int {
	out := []int{}
	for _, p := range r.Parts {
		out = append(out, p.Splines)
	}
	return out
}

// The Alps check runs on a local fixture only: the roads are the map
// author's data and stay out of the repository (licence). To regenerate it,
// run the fs25-ai-network Python tool on the Alps map and write the 192 AI
// splines (aiRoads.json format) and their part sizes to testdata/local/.
func TestAIRoadPartsMatchThePythonToolOnTheAlps(t *testing.T) {
	var f aiRoadsFile
	data, err := os.ReadFile("testdata/local/airoads_alps.json")
	if err != nil {
		t.Skip("testdata/local/airoads_alps.json absent: map-derived fixture, kept out of the repository")
	}
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatal(err)
	}
	var want []int
	data, _ = os.ReadFile("testdata/local/airoads_alps_parts.json")
	json.Unmarshal(data, &want)

	got := partSizes(buildAIRoads(f))
	if len(got) != len(want) {
		t.Fatalf("parts = %d %v, want %d %v", len(got), got, len(want), want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("part sizes = %v, want %v", got, want)
		}
	}
}

// A small synthetic network: a chain of three, a pair and a lone spline,
// numbered largest first.
func TestAIRoadPartsOnASyntheticNetwork(t *testing.T) {
	r := buildAIRoads(aiRoadsFile{Splines: []aiRoadSpline{
		spline(1, "map", "500,0 600,0"),
		spline(2, "map", "0,0 100,0"),
		spline(3, "map", "100,0 200,0"),
		spline(4, "map", "200,0 200,100"),
		spline(5, "map", "0,500 100,500"),
		spline(6, "placeable", "102,500 102,600"),
	}})
	got := partSizes(r)
	if len(got) != 3 || got[0] != 3 || got[1] != 2 || got[2] != 1 {
		t.Fatalf("part sizes = %v, want [3 2 1]", got)
	}
	if r.Parts[0].ID != 1 || r.Parts[0].LengthM != 300 {
		t.Errorf("largest part first with its length, got %+v", r.Parts[0])
	}
}

func TestTwoSplinesMeetingEndToEndShareOneNode(t *testing.T) {
	r := buildAIRoads(aiRoadsFile{Splines: []aiRoadSpline{
		spline(1, "map", "0,0 10,0"),
		spline(2, "map", "11,0 20,0"),
	}})
	if got := partSizes(r); len(got) != 1 || got[0] != 2 {
		t.Fatalf("parts = %v, want [2]", got)
	}
	if len(r.Graph.Nodes) != 3 || len(r.Graph.Edges) != 2 {
		t.Fatalf("graph = %d nodes %d edges, want 3 and 2", len(r.Graph.Nodes), len(r.Graph.Edges))
	}
	if r.Graph.Edges[0].To != r.Graph.Edges[1].From {
		t.Errorf("edges do not share the middle node: %+v", r.Graph.Edges)
	}
}

func TestASplineEndingMidwaySplitsTheOther(t *testing.T) {
	r := buildAIRoads(aiRoadsFile{Splines: []aiRoadSpline{
		spline(1, "map", "0,0 20,0"),
		spline(2, "map", "10,2 10,12"),
	}})
	if len(r.Graph.Nodes) != 4 || len(r.Graph.Edges) != 3 {
		t.Fatalf("graph = %d nodes %d edges, want 4 and 3: %+v", len(r.Graph.Nodes), len(r.Graph.Edges), r.Graph)
	}
	var first []aiRoadEdge
	for _, e := range r.Graph.Edges {
		if e.Spline == 1 {
			first = append(first, e)
		}
	}
	if len(first) != 2 || first[0].LengthM != 10 || first[1].LengthM != 10 {
		t.Errorf("spline 1 should split into two 10 m edges, got %+v", first)
	}
}

func TestAFiveMetreGapKeepsTwoParts(t *testing.T) {
	r := buildAIRoads(aiRoadsFile{Splines: []aiRoadSpline{
		spline(1, "map", "0,0 10,0"),
		spline(2, "placeable", "15,0 25,0"),
	}})
	if got := partSizes(r); len(got) != 2 {
		t.Fatalf("parts = %v, want two", got)
	}
}

func TestTrafficSplinesAreDrawnButNotRouted(t *testing.T) {
	r := buildAIRoads(aiRoadsFile{Splines: []aiRoadSpline{
		spline(1, "map", "0,0 10,0"),
		spline(2, "traffic", "10,0 20,0"),
	}})
	if got := partSizes(r); len(got) != 1 || got[0] != 1 {
		t.Fatalf("parts = %v, want [1]", got)
	}
	if len(r.Splines) != 2 || r.Splines[1].Kind != "traffic" || r.Splines[1].Part != 0 {
		t.Errorf("traffic spline should be returned with part 0, got %+v", r.Splines)
	}
	if len(r.Graph.Edges) != 1 {
		t.Errorf("traffic spline should not enter the graph, got %d edges", len(r.Graph.Edges))
	}
}

func TestDouglasPeuckerDropsCollinearPointsAndKeepsCorners(t *testing.T) {
	pts := []aiPoint{{0, 0}, {5, 0.2}, {10, 0}, {10, 10}}
	got := simplify(pts, 1)
	want := []aiPoint{{0, 0}, {10, 0}, {10, 10}}
	if len(got) != len(want) {
		t.Fatalf("simplify = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("simplify = %v, want %v", got, want)
		}
	}
}

func TestAIRoadsEndpoint(t *testing.T) {
	dir := t.TempDir()
	h := handleAIRoads(dir)
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/api/map/ai-roads", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("without aiRoads.json: status %d, want 404", rec.Code)
	}
	os.WriteFile(filepath.Join(dir, "aiRoads.json"),
		[]byte(`{"savegameId":"sg","splines":[{"id":1,"name":"a","kind":"map","points":"0,0 10,0"}]}`), 0644)
	rec = httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/api/map/ai-roads", nil))
	var r aiRoadsResponse
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &r) != nil {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	if r.SavegameID != "sg" || len(r.Parts) != 1 || len(r.Splines[0].Points) != 2 {
		t.Errorf("unexpected response %+v", r)
	}
}
