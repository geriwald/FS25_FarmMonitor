package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The road network and the measured detour are cached: a dashboard refresh
// must not rebuild them (contracts spec, version 3, cost).

func TestMeasuredDetourIsCachedUntilTheFarmMovesOrFieldsChange(t *testing.T) {
	n := network("0,0 100,0", "100,0 100,100", "0,0 0,300", "0,0 -60,0 -60,80")
	fields := map[int]contractPoint{1: {X: 100, Z: 100}, 2: {X: 0, Z: 300}, 3: {X: -60, Z: 80}}
	farm := contractPoint{X: 0, Z: 0}
	f1, _ := n.cachedDetour(farm, fields)
	f2, _ := n.cachedDetour(contractPoint{X: 50, Z: 0}, fields)
	if n.detourRuns != 1 || f1 != f2 {
		t.Fatalf("runs = %d (%v, %v), want 1: a 50 m move keeps the cache", n.detourRuns, f1, f2)
	}
	n.cachedDetour(contractPoint{X: 0, Z: 200}, fields)
	if n.detourRuns != 2 {
		t.Errorf("runs = %d, want 2: a 200 m move recomputes", n.detourRuns)
	}
	fields[4] = contractPoint{X: 100, Z: 50}
	n.cachedDetour(contractPoint{X: 0, Z: 200}, fields)
	if n.detourRuns != 3 {
		t.Errorf("runs = %d, want 3: a new field recomputes", n.detourRuns)
	}
}

func TestRoadNetworkIsReloadedOnlyWhenTheFileChanges(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "aiRoads.json")
	os.WriteFile(path, []byte(`{"splines":[{"id":1,"kind":"map","points":"0,0 10,0"}]}`), 0644)
	a := loadRoadNetwork(path)
	b := loadRoadNetwork(path)
	if a == nil || a != b {
		t.Fatalf("same file: got %p and %p, want the same cached network", a, b)
	}
	later := time.Now().Add(2 * time.Second)
	os.WriteFile(path, []byte(`{"splines":[{"id":1,"kind":"map","points":"0,0 20,0"}]}`), 0644)
	os.Chtimes(path, later, later)
	if c := loadRoadNetwork(path); c == a || c == nil {
		t.Error("a changed file should give a new network")
	}
	if loadRoadNetwork(filepath.Join(dir, "missing.json")) != nil {
		t.Error("no file, no network")
	}
}
