package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// Spec: docs/specs/2026-11-28-map-building-roofs-design.md

func writeRoof(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(dir, "roofs"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "roofs", name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func getRoofs(t *testing.T, dir string) (int, roofsResponse) {
	t.Helper()
	rec := httptest.NewRecorder()
	handleRoofs(dir)(rec, httptest.NewRequest("GET", "/api/map/roofs", nil))
	var got roofsResponse
	if rec.Code == 200 {
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
	}
	return rec.Code, got
}

func TestRoofsAreServedPerBuildingWithoutTheStatus(t *testing.T) {
	dir := t.TempDir()
	barn, err := os.ReadFile("testdata/roofs/synthetic_barn.json")
	if err != nil {
		t.Fatal(err)
	}
	writeRoof(t, dir, "synthBarn.json", string(barn))
	writeRoof(t, dir, "broken.json", `{"uniqueId":`)
	writeRoof(t, dir, "notes.txt", `not a roof`)
	writeRoof(t, dir, "status.json", `{"state":"done","buildings":[]}`)

	code, got := getRoofs(t, dir)
	if code != 200 {
		t.Fatalf("status %d, want 200", code)
	}
	if len(got.Buildings) != 1 {
		t.Fatalf("%d roofs served, want 1 (status, broken and non-JSON files skipped)", len(got.Buildings))
	}
	var scan struct {
		UniqueID string   `json:"uniqueId"`
		Rows     []string `json:"rows"`
	}
	if err := json.Unmarshal(got.Buildings[0], &scan); err != nil || scan.UniqueID != "synthBarn" || len(scan.Rows) != 6 {
		t.Fatalf("roof = %+v (%v), want the synthetic barn as exported", scan, err)
	}
	if got.Stamp == "" {
		t.Fatal("no stamp although status.json exists")
	}
}

func TestRoofsAbsentGive404(t *testing.T) {
	if code, _ := getRoofs(t, t.TempDir()); code != 404 {
		t.Fatalf("status %d, want 404 before any scan", code)
	}
}

func TestRoofsStatusIsWatchedAndStampedInData(t *testing.T) {
	found := false
	for _, f := range slowDataFiles("/data") {
		found = found || f == filepath.Join("/data", "roofs", "status.json")
	}
	if !found {
		t.Fatal("roofs/status.json is not watched")
	}
	dir := t.TempDir()
	if got := fetchData(t, dir); got["roofsStamp"] != nil {
		t.Fatalf("roofsStamp = %s before any scan, want absent", got["roofsStamp"])
	}
	writeRoof(t, dir, "status.json", `{"state":"done"}`)
	if got := fetchData(t, dir); len(got["roofsStamp"]) < 3 {
		t.Fatalf("roofsStamp = %s, want the status file's stamp", got["roofsStamp"])
	}
}

// Real in-game output, kept out of the repository (map-derived geometry):
// copy roofs/*.json from modSettings/FS25_FarmMonitor/ to testdata/local/roofs/.
func TestRoofsServeTheRealScan(t *testing.T) {
	src := "testdata/local/roofs"
	entries, err := os.ReadDir(src)
	if err != nil {
		t.Skip("testdata/local/roofs absent: map-derived fixture, kept out of the repository")
	}
	dir := t.TempDir()
	n := 0
	for _, e := range entries {
		data, err := os.ReadFile(filepath.Join(src, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		writeRoof(t, dir, e.Name(), string(data))
		if e.Name() != "status.json" && filepath.Ext(e.Name()) == ".json" {
			n++
		}
	}
	_, got := getRoofs(t, dir)
	if len(got.Buildings) != n {
		t.Fatalf("%d roofs served, want %d", len(got.Buildings), n)
	}
}
