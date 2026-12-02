package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Spec: docs/specs/2026-11-30-map-autodrive-network-design.md
//
// A synthetic network, no map data (licence):
//
//	1 ⇄ 2 → 3      main road, 1–2 two-way, 2→3 one-way
//	3 → 4 (subprio) a one-way connection into a subprio waypoint
//	4 ⇄ 5          two-way, 4 subprio: secondary
//	5 → 99         unknown target, dropped
//	6              no connection (out "-1"), 7 an empty entry
const adSyntheticXML = `<?xml version="1.0" encoding="utf-8" standalone="no"?>
<AutoDrive>
  <MapName>Synthetic</MapName>
  <waypoints>
    <id>1,2,3,4,5,6,7</id>
    <x>0,10,20,30,40,50,60</x>
    <y>100,100,100,100,100,100,100</y>
    <z>0,0,0.04,5,5,0,0</z>
    <out>2;1,3;4;5;4,99,5;-1;</out>
    <incoming>2;1;2;3,5;4;-1;-1</incoming>
    <flags>0,0,0,1,0,8,0</flags>
  </waypoints>
  <mapmarker>
    <mm1>
      <id>1</id>
      <name>Farm</name>
      <group>All</group>
    </mm1>
    <mm2>
      <id>42</id>
      <name>Nowhere</name>
      <group>All</group>
    </mm2>
  </mapmarker>
</AutoDrive>
`

func parseSynthetic(t *testing.T) adNetwork {
	t.Helper()
	n, err := parseADConfig([]byte(adSyntheticXML))
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func pairsOf(flat []int) [][2]int {
	var out [][2]int
	for i := 0; i+1 < len(flat); i += 2 {
		out = append(out, [2]int{flat[i], flat[i+1]})
	}
	return out
}

func TestADNetworkReadsTheWaypointsInFileOrder(t *testing.T) {
	n := parseSynthetic(t)
	if n.MapName != "Synthetic" {
		t.Errorf("mapName = %q", n.MapName)
	}
	want := []float64{0, 0, 10, 0, 20, 0, 30, 5, 40, 5, 50, 0, 60, 0}
	if len(n.Nodes) != len(want) {
		t.Fatalf("nodes = %v, want %v", n.Nodes, want)
	}
	for i := range want {
		if n.Nodes[i] != want[i] {
			t.Fatalf("nodes = %v, want %v (rounded to 0.1 m)", n.Nodes, want)
		}
	}
}

func TestADNetworkDrawsEachTwoWayPairOnceAndClassesBySubprioTarget(t *testing.T) {
	n := parseSynthetic(t)
	// Main: 1–2 (two-way, once) and 2→3. Secondary: 3→4 (into subprio 4)
	// and 4⇄5 (its 5→4 direction enters subprio 4).
	main, sec := pairsOf(n.Main), pairsOf(n.Secondary)
	if len(main) != 2 || main[0] != [2]int{0, 1} || main[1] != [2]int{1, 2} {
		t.Errorf("main = %v, want [[0 1] [1 2]]", main)
	}
	if len(sec) != 2 || sec[0] != [2]int{2, 3} || sec[1] != [2]int{3, 4} {
		t.Errorf("secondary = %v, want [[2 3] [3 4]]", sec)
	}
	if n.Stats != (adNetworkStats{Waypoints: 7, Connections: 4, TwoWay: 2, OneWay: 2}) {
		t.Errorf("stats = %+v", n.Stats)
	}
}

func TestADNetworkFieldPointFlagIsNotSubprio(t *testing.T) {
	// Waypoint 6 carries FLAG_FIELD_POINT (8) only; 4 carries FLAG_SUBPRIO.
	// 3 = SUBPRIO | TRAFFIC_SYSTEM is still subprio.
	if adIsSubprio(8) || !adIsSubprio(1) || !adIsSubprio(3) || adIsSubprio(0) {
		t.Fatal("subprio is bit 1 of the flags (AutoDrive.FLAG_SUBPRIO)")
	}
}

func TestADNetworkKeepsOnlyMarkersOnKnownWaypoints(t *testing.T) {
	n := parseSynthetic(t)
	if len(n.Markers) != 1 || n.Markers[0] != (adMarker{Name: "Farm", Group: "All", Node: 0, X: 0, Z: 0, WpID: 1}) {
		t.Errorf("markers = %+v, want only Farm on node 0", n.Markers)
	}
}

// Addendum 2026-12-02: a destination carries its waypoint's position and id.
func TestADNetworkMarkersCarryTheirWaypointPosition(t *testing.T) {
	n, err := parseADConfig([]byte(`<AutoDrive><waypoints><id>7,9,11</id><x>1.04,-250.26,3</x><y>0,0,0</y><z>2,812.35,4</z><out>9;11;-1</out><flags>0,0,0</flags></waypoints>
<mapmarker><mm1><id>9</id><name>Silo</name><group>Farm</group></mm1><mm2><id>10</id><name>Gone</name><group>All</group></mm2><mm3><id>11.0</id><name>Shop</name><group>All</group></mm3><mm4><id>x</id><name>Bad</name></mm4></mapmarker></AutoDrive>`))
	if err != nil {
		t.Fatal(err)
	}
	want := []adMarker{
		{Name: "Silo", Group: "Farm", Node: 1, X: -250.3, Z: 812.4, WpID: 9},
		{Name: "Shop", Group: "All", Node: 2, X: 3, Z: 4, WpID: 11},
	}
	if len(n.Markers) != len(want) {
		t.Fatalf("markers = %+v, want %+v (10 points at no waypoint, x is no id)", n.Markers, want)
	}
	for i := range want {
		if n.Markers[i] != want[i] {
			t.Errorf("marker %d = %+v, want %+v", i, n.Markers[i], want[i])
		}
	}
}

func TestADNetworkWithoutFlagsIsAllMain(t *testing.T) {
	n, err := parseADConfig([]byte(`<AutoDrive><waypoints><id>1,2</id><x>0,1</x><y>0,0</y><z>0,1</z><out>2;-1</out><incoming>-1;1</incoming></waypoints></AutoDrive>`))
	if err != nil {
		t.Fatal(err)
	}
	if len(n.Main) != 2 || len(n.Secondary) != 0 {
		t.Errorf("main = %v, secondary = %v", n.Main, n.Secondary)
	}
}

func TestADNetworkWithoutWaypointsIsAnError(t *testing.T) {
	if _, err := parseADConfig([]byte(`<AutoDrive><waypoints><id></id></waypoints></AutoDrive>`)); err == nil {
		t.Fatal("an empty network must be an error (served as 404)")
	}
}

func writeADConfig(t *testing.T, dir, body string, at time.Time) {
	t.Helper()
	p := filepath.Join(dir, adConfigFile)
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, at, at); err != nil {
		t.Fatal(err)
	}
}

func getADNetwork(t *testing.T, h http.Handler) (int, adNetwork) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/autodrive/network", nil))
	var n adNetwork
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &n); err != nil {
			t.Fatal(err)
		}
	}
	return rec.Code, n
}

func TestADNetworkEndpointIs404WithoutAFile(t *testing.T) {
	dir := t.TempDir()
	if code, _ := getADNetwork(t, newADNetworkCache().handler(func() string { return dir })); code != http.StatusNotFound {
		t.Errorf("no file: code = %d, want 404", code)
	}
	if code, _ := getADNetwork(t, newADNetworkCache().handler(func() string { return "" })); code != http.StatusNotFound {
		t.Errorf("no savegame: code = %d, want 404", code)
	}
}

func TestADNetworkEndpointRebuildsOnlyWhenTheFileChanges(t *testing.T) {
	dir := t.TempDir()
	at := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	writeADConfig(t, dir, adSyntheticXML, at)
	c := newADNetworkCache()
	h := c.handler(func() string { return dir })

	code, n := getADNetwork(t, h)
	if code != http.StatusOK || n.Stats.Waypoints != 7 {
		t.Fatalf("code = %d, stats = %+v", code, n.Stats)
	}
	getADNetwork(t, h)
	if c.builds != 1 {
		t.Fatalf("builds = %d after two reads of an unchanged file, want 1", c.builds)
	}

	small := `<AutoDrive><waypoints><id>1,2</id><x>0,1</x><y>0,0</y><z>0,1</z><out>2;1</out><incoming>2;1</incoming><flags>0,0</flags></waypoints></AutoDrive>`
	writeADConfig(t, dir, small, at.Add(time.Minute))
	code, n = getADNetwork(t, h)
	if code != http.StatusOK || n.Stats.Waypoints != 2 || c.builds != 2 {
		t.Fatalf("after a save: code = %d, stats = %+v, builds = %d", code, n.Stats, c.builds)
	}
}
