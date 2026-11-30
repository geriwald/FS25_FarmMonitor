package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
	"time"
)

// Soil layers per pixel from the savegame (spec: docs/specs/2026-11-29-map-stepped-layers-design.md,
// raster amendment): each raw state gives the palette index of its step, the
// same steps as the dashboard's marching-squares fallback.
func TestSoilStepOfStates(t *testing.T) {
	cases := []struct {
		layer string
		max   int
		want  []int // index = raw state
	}{
		// young 1-2, penalizing 3/4/6, heavy 5, killed 7-9 (apart, index 3).
		{"weed", 9, []int{-1, 0, 0, 1, 1, 2, 1, 3, 3, 3, -1}},
		// 1 = base stones (ignored), 2/3/4 rising; 5-6 picked.
		{"stone", 4, []int{-1, -1, 0, 1, 2, -1, -1}},
		// fertiliser 0..2: none (worst) is the last step, full is clear.
		{"spray", 2, []int{1, 0, -1, -1}},
		// lime 0..3: 2 is the mildest step, 0 the worst, 3 clear.
		{"lime", 3, []int{2, 1, 0, -1}},
		{"plow", 1, []int{0, -1}},
		{"mulch", 1, []int{0, -1}},
		{"roller", 1, []int{-1, 0}},
	}
	for _, c := range cases {
		for s, want := range c.want {
			if got := soilStepOf(c.layer, s, c.max); got != want {
				t.Errorf("%s state %d (max %d) = %d, want %d", c.layer, s, c.max, got, want)
			}
		}
	}
}

// The Go steps of the threshold layers are the dashboard's SOIL_LAYER_BANDS,
// read from dashboard.html, so the raster and the fallback never disagree.
func TestSoilBandsMatchTheDashboard(t *testing.T) {
	html, err := os.ReadFile("static/dashboard.html")
	if err != nil {
		t.Fatal(err)
	}
	block := regexp.MustCompile(`(?s)const SOIL_LAYER_BANDS = \{(.*?)\n\};`).FindSubmatch(html)
	if block == nil {
		t.Fatal("SOIL_LAYER_BANDS not found")
	}
	layer := regexp.MustCompile(`(?s)\n  (\w+):\s*\[(.*?)\]`)
	band := regexp.MustCompile(`t: *(\d+), above: (true|false)`)
	seen := 0
	for _, m := range layer.FindAllSubmatch(block[1], -1) {
		name := string(m[1])
		if name == "weed" {
			continue // classed by state (lib/soilstates.js)
		}
		var js []soilBand
		for _, b := range band.FindAllSubmatch(m[2], -1) {
			v, _ := strconv.Atoi(string(b[1]))
			js = append(js, soilBand{v, string(b[2]) == "true"})
		}
		got := soilBands[name]
		if len(got) != len(js) {
			t.Errorf("%s: Go %v, dashboard %v", name, got, js)
			continue
		}
		for i := range js {
			if got[i] != js[i] {
				t.Errorf("%s step %d: Go %v, dashboard %v", name, i, got[i], js[i])
			}
		}
		seen++
	}
	if seen != 6 {
		t.Errorf("%d threshold layers compared, want 6", seen)
	}
}

// The weed table is lib/soilstates.js's.
func TestWeedStatesMatchSoilStatesJS(t *testing.T) {
	js, err := os.ReadFile("static/lib/soilstates.js")
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`steps: \{ 1: 1, 2: 1, 3: 2, 4: 2, 6: 2, 5: 3 \}, apart: \[7, 8, 9\]`).Match(js) {
		t.Error("lib/soilstates.js weed table changed: update weedStep")
	}
}

// The savegame source: pfGroundWorld's own farmland 1 has field ground in
// ground columns 32-479 (1024 ground pixels on a 256 m terrain); farmland 2
// is for sale. Weeds: killed (8) at (100, 10), heavy (5) at (200, 10), and
// heavy (5) on farmland 2's ground at (600, 10).
func TestSoilRasterSourceFromTheSavegame(t *testing.T) {
	dir := pfGroundWorld(t, true)
	store := newPFStore(dir, filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods"))
	weed := make([]byte, 1024*1024)
	weed[10*1024+100], weed[10*1024+200], weed[10*1024+600] = 8, 5, 5
	os.WriteFile(filepath.Join(store.savegameDir(), "densityMap_weed.gdm"), encodeGDM(1024, weed), 0644)
	lime := make([]byte, 1024*1024)
	for i := range lime {
		lime[i] = 3 // limed everywhere ...
	}
	lime[10*1024+150] = 0 // ... but one pixel
	os.WriteFile(filepath.Join(store.savegameDir(), "infoLayer_limeLevel.grle"), encodeGRLE(1024, 1024, lime), 0644)
	os.WriteFile(filepath.Join(dir, "fieldMeta.json"), []byte(`{"limeLevelMax":3,"sprayLevelMax":2}`), 0644)

	src := soilRasterSources(store)
	size, classOf, mtime, err := src["soil-weed"].Load(dir)
	// 2 m cells (4 × 4 ground pixels), as the game's own weed map.
	if err != nil || size != 256 || mtime.IsZero() {
		t.Fatalf("weed: size %d, mtime %v, %v", size, mtime, err)
	}
	for _, c := range []struct{ x, y, want int }{{100, 10, 3}, {200, 10, 2}, {600, 10, -1}, {300, 10, -1}, {10, 10, -1}} {
		if got := classOf((c.y/4)*256 + c.x/4); got != c.want {
			t.Errorf("weed (%d, %d) = %d, want %d", c.x, c.y, got, c.want)
		}
	}
	_, classOf, _, err = src["soil-lime"].Load(dir)
	if err != nil || classOf(2*256+37) != 2 || classOf(2*256+38) != -1 {
		t.Errorf("lime: %v, cell with an unlimed pixel %d, limed cell %d", err, classOf(2*256+37), classOf(2*256+38))
	}
	r := src["soil-weed"].Rect(dir, size)
	if r.Min.X > 8 || r.Max.X < 120 || r.Max.X > 128 {
		t.Errorf("rect %v, want the player's farmland 1 (cells 0-127)", r)
	}
	if _, _, _, err := src["soil-stone"].Load(dir); err == nil {
		t.Error("no stone map in the savegame: want an error (the dashboard falls back)")
	}
}

// A 2 m cell takes its most severe state; for weeds, live weeds before the
// killed ones (the scan order of the mod).
func TestSoilCellTakesTheWorstState(t *testing.T) {
	for _, c := range []struct {
		layer string
		steps []int
		want  int
	}{
		{"weed", []int{-1, 0, 3, 1}, 1},
		{"weed", []int{3, -1, 3, -1}, 3},
		{"weed", []int{2, 3, 0, -1}, 2},
		{"lime", []int{-1, 0, 2, 1}, 2},
		{"stone", []int{-1, -1, -1, -1}, -1},
	} {
		if got := worstStep(c.layer, c.steps); got != c.want {
			t.Errorf("%s %v = %d, want %d", c.layer, c.steps, got, c.want)
		}
	}
}

// A dump of the mod (soilDump/, spec: 2026-11-30-map-soil-live-cadence-design.md)
// wins over the savegame's file when it is of the current savegame and
// newer; otherwise the savegame's file is read, as before.
func TestSoilRasterSourcePrefersAFreshDump(t *testing.T) {
	dir := pfGroundWorld(t, true)
	store := newPFStore(dir, filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods"))
	var meta pfMapMeta
	pfReadJSON(filepath.Join(dir, "mapMeta.json"), &meta)
	os.WriteFile(filepath.Join(dir, "fieldMeta.json"), []byte(`{"sprayLevelMax":2}`), 0644)
	full := func(v byte) []byte {
		px := make([]byte, 1024*1024)
		for i := range px {
			px[i] = v
		}
		return px
	}
	savePath := filepath.Join(store.savegameDir(), "infoLayer_sprayLevel.grle")
	dumpDir := filepath.Join(dir, soilDumpDir)
	os.MkdirAll(dumpDir, 0755)
	dumpPath := filepath.Join(dumpDir, "infoLayer_sprayLevel.grle")
	status := func(sg string) {
		os.WriteFile(filepath.Join(dumpDir, "status.json"), []byte(`{"savegameId":"`+sg+`"}`), 0644)
	}
	// Cell (40, 2) lies on the own farmland's ground: 0 = unfertilised
	// (step 1), 2 = fertilised (no step).
	cell := 2*256 + 40
	spray := func() (int, error) {
		_, classOf, _, err := soilRasterSources(store)["soil-spray"].Load(dir)
		if err != nil {
			return 0, err
		}
		return classOf(cell), nil
	}
	old := time.Now().Add(-time.Hour)

	// The savegame says unfertilised; the dump, newer, says fertilised.
	os.WriteFile(savePath, encodeGRLE(1024, 1024, full(0)), 0644)
	os.Chtimes(savePath, old, old)
	os.WriteFile(dumpPath, encodeGRLE(1024, 1024, full(2)), 0644)
	status(meta.SavegameID)
	if got, err := spray(); err != nil || got != -1 {
		t.Errorf("fresh dump: step %d (%v), want -1 (fertilised)", got, err)
	}
	// A dump of another savegame is ignored.
	status("other")
	if got, _ := spray(); got != 1 {
		t.Errorf("dump of another savegame: step %d, want 1 (the savegame's)", got)
	}
	status(meta.SavegameID)
	// A dump older than the savegame's file is ignored.
	os.Chtimes(dumpPath, old.Add(-time.Hour), old.Add(-time.Hour))
	if got, _ := spray(); got != 1 {
		t.Errorf("older dump: step %d, want 1", got)
	}
	// A broken dump is ignored.
	os.WriteFile(dumpPath, []byte("broken"), 0644)
	if got, _ := spray(); got != 1 {
		t.Errorf("broken dump: step %d, want 1", got)
	}
	// The dump alone, without the savegame's file.
	os.WriteFile(dumpPath, encodeGRLE(1024, 1024, full(2)), 0644)
	os.Remove(savePath)
	if got, err := spray(); err != nil || got != -1 {
		t.Errorf("dump alone: step %d (%v), want -1", got, err)
	}
	// A density map dump (weeds) decodes too.
	weed := make([]byte, 1024*1024)
	weed[10*1024+100] = 5
	os.WriteFile(filepath.Join(dumpDir, "densityMap_weed.gdm"), encodeGDM(1024, weed), 0644)
	_, classOf, _, err := soilRasterSources(store)["soil-weed"].Load(dir)
	if err != nil || classOf((10/4)*256+100/4) != 2 {
		t.Errorf("weed dump: %v", err)
	}
}

// The mod no longer reads its dumps back (any open of a fresh dump left it at
// 0 bytes), so the server takes the sizes with os.Stat and ignores empty files.
func TestSoilDumpFileBytes(t *testing.T) {
	dir := t.TempDir()
	dumpDir := filepath.Join(dir, soilDumpDir)
	os.MkdirAll(dumpDir, 0755)
	os.WriteFile(filepath.Join(dumpDir, "full.grle"), []byte("12345"), 0644)
	os.WriteFile(filepath.Join(dumpDir, "empty.grle"), nil, 0644)
	if n, ok := soilDumpFileBytes(dir, "full.grle"); !ok || n != 5 {
		t.Errorf("full: %d, %v; want 5, true", n, ok)
	}
	if n, ok := soilDumpFileBytes(dir, "empty.grle"); ok || n != 0 {
		t.Errorf("empty: %d, %v; want 0, false (ignored)", n, ok)
	}
	if _, ok := soilDumpFileBytes(dir, "missing.grle"); ok {
		t.Error("missing file reported as usable")
	}
}

// A 0-byte dump is ignored and the savegame's raster is kept.
func TestSoilRasterSourceIgnoresAnEmptyDump(t *testing.T) {
	dir := pfGroundWorld(t, true)
	store := newPFStore(dir, filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods"))
	var meta pfMapMeta
	pfReadJSON(filepath.Join(dir, "mapMeta.json"), &meta)
	os.WriteFile(filepath.Join(dir, "fieldMeta.json"), []byte(`{"sprayLevelMax":2}`), 0644)
	px := make([]byte, 1024*1024)
	savePath := filepath.Join(store.savegameDir(), "infoLayer_sprayLevel.grle")
	os.WriteFile(savePath, encodeGRLE(1024, 1024, px), 0644)
	old := time.Now().Add(-time.Hour)
	os.Chtimes(savePath, old, old)
	dumpDir := filepath.Join(dir, soilDumpDir)
	os.MkdirAll(dumpDir, 0755)
	os.WriteFile(filepath.Join(dumpDir, "status.json"), []byte(`{"savegameId":"`+meta.SavegameID+`"}`), 0644)
	os.WriteFile(filepath.Join(dumpDir, "infoLayer_sprayLevel.grle"), nil, 0644)
	_, classOf, _, err := soilRasterSources(store)["soil-spray"].Load(dir)
	if err != nil {
		t.Fatalf("savegame raster not kept: %v", err)
	}
	if got := classOf(2*256 + 40); got != 1 {
		t.Errorf("step %d, want 1 (the savegame's)", got)
	}
}
