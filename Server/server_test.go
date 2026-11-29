package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func fetchData(t *testing.T, dir string) map[string]json.RawMessage {
	t.Helper()
	rec := httptest.NewRecorder()
	handleData(dir)(rec, httptest.NewRequest("GET", "/api/data", nil))
	var got map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode /api/data: %v", err)
	}
	return got
}

func TestDataCarriesBuildingsAsIs(t *testing.T) {
	dir := t.TempDir()
	content := `{"savegameId":"s","playerFarmId":1,"buildings":[{"uniqueId":"a","areas":[[1,2,3,4,5,6,7,8]]}]}`
	if err := os.WriteFile(filepath.Join(dir, "buildings.json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	got := fetchData(t, dir)
	if string(got["buildings"]) != content {
		t.Fatalf("buildings = %s, want %s", got["buildings"], content)
	}
}

func TestDataBuildingsNullWhenMissing(t *testing.T) {
	got := fetchData(t, t.TempDir())
	raw, ok := got["buildings"]
	if !ok || string(raw) != "null" {
		t.Fatalf("buildings = %q (present %v), want null", raw, ok)
	}
}

func TestBuildingsFileIsWatched(t *testing.T) {
	found := false
	for _, f := range slowDataFiles("/data") {
		if f == filepath.Join("/data", "buildings.json") {
			found = true
		}
	}
	if !found {
		t.Fatal("buildings.json is not in the watched slow files")
	}
}

func TestDataCarriesPlacesAndWatchesThem(t *testing.T) {
	dir := t.TempDir()
	content := `{"savegameId":"s","places":[{"uniqueId":"p","name":"Dairy","sells":[{"fillType":"MILK","price":1.1,"maxPrice":1,"trend":"FALLING"}],"buys":[]}]}`
	if err := os.WriteFile(filepath.Join(dir, "places.json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := fetchData(t, dir); string(got["places"]) != content {
		t.Fatalf("places = %s, want %s", got["places"], content)
	}
	found := false
	for _, f := range slowDataFiles("/data") {
		found = found || f == filepath.Join("/data", "places.json")
	}
	if !found {
		t.Fatal("places.json is not watched")
	}
}

// The dashboard reads the game day from farm.json to fetch the last game days
// of history for the husbandry health trend.
func TestDataCarriesFarm(t *testing.T) {
	dir := t.TempDir()
	content := `{"farm":{"money":1},"gameTime":{"monotonicDay":8,"hour":12}}`
	if err := os.WriteFile(filepath.Join(dir, "farm.json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := fetchData(t, dir); string(got["farm"]) != content {
		t.Fatalf("farm = %s, want %s", got["farm"], content)
	}
}
