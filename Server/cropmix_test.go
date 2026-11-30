package main

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The crops of each field, measured on synthetic rasters only: the real crop
// maps stay at the player's (licence rule).
// Spec: docs/specs/2026-11-30-mixed-crops-alert-design.md

const mixStatesJSON = `{"fruits":[
 {"name":"WHEAT","plane":6,"numGrowthStates":8,"classes":{"0":"empty","2":"growing","8":"harvestReady","9":"withered","10":"cut"}},
 {"name":"GRASS","plane":5,"numGrowthStates":4,"classes":{"0":"empty","1":"growing","3":"harvestReady","5":"cut"}}]}`

func mixVal(plane, state uint32) uint32 { return plane | state<<7 }

func approxHa(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestMeasureFieldCropsSortsPixelsIntoBuckets(t *testing.T) {
	classes := cropClasses{
		6: {0: {Class: "empty"}, 2: {Class: "growing"}, 9: {Class: "withered"}, 10: {Class: "cut"}},
		5: {1: {Class: "growing"}, 5: {Class: "cut"}},
	}
	names := map[int]string{6: "WHEAT", 5: "GRASS"}
	// 4×4 crop map on a 4 m terrain (1 m pixels, 0.0001 ha); 2×2 farmland
	// map: farmland 7 left, 8 top right, 0 (not own) bottom right.
	img := gdmImage{Size: 4, Values: []uint32{
		mixVal(6, 2), mixVal(5, 1), mixVal(6, 2), mixVal(6, 10),
		mixVal(6, 9), mixVal(6, 0), 0, mixVal(5, 5),
		mixVal(6, 10), mixVal(6, 12), mixVal(6, 2), mixVal(6, 2),
		0, mixVal(5, 1), mixVal(6, 2), mixVal(6, 2),
	}}
	farm := []byte{7, 8, 7, 0}
	// Pixel 1 is not field ground: its grass is a verge, not counted.
	types := []byte{
		3, 0, 3, 3,
		3, 3, 3, 3,
		3, 3, 3, 3,
		3, 3, 3, 3,
	}
	got := measureFieldCrops(img, farm, 2, types, 4, 4, classes, names)
	if len(got) != 2 || got[0].FarmlandID != 7 || got[1].FarmlandID != 8 {
		t.Fatalf("fields = %+v, want farmlands 7 and 8 only", got)
	}
	f7 := got[0]
	// Farmland 7: wheat growing (0), withered (4), unknown state 12 (9) are
	// crop; wheat cut (8) is harvested; empty (5) and no crop (12) are bare;
	// grass growing (13) is crop.
	if !approxHa(f7.BareHa, 0.0002) {
		t.Errorf("bare %.4f ha, want 0.0002", f7.BareHa)
	}
	if len(f7.Crops) != 2 || f7.Crops[0].Fruit != "WHEAT" || !approxHa(f7.Crops[0].Ha, 0.0003) || !approxHa(f7.Crops[0].CutHa, 0.0001) ||
		f7.Crops[1].Fruit != "GRASS" || !approxHa(f7.Crops[1].Ha, 0.0001) || f7.Crops[1].CutHa != 0 {
		t.Errorf("farmland 7 crops = %+v, want wheat 0.0003 + 0.0001 cut, then grass 0.0001", f7.Crops)
	}
	f8 := got[1]
	// Farmland 8: wheat growing (2), wheat cut (3), no crop (6), grass cut (7).
	if !approxHa(f8.BareHa, 0.0001) || len(f8.Crops) != 2 || f8.Crops[0].Fruit != "WHEAT" || !approxHa(f8.Crops[0].Ha, 0.0001) || !approxHa(f8.Crops[0].CutHa, 0.0001) ||
		f8.Crops[1].Fruit != "GRASS" || f8.Crops[1].Ha != 0 || !approxHa(f8.Crops[1].CutHa, 0.0001) {
		t.Errorf("farmland 8 = %+v", f8)
	}
}

func TestMeasureFieldCropsAreaFollowsThePixelSize(t *testing.T) {
	classes := cropClasses{6: {2: {Class: "growing"}}}
	img := gdmImage{Size: 2, Values: []uint32{mixVal(6, 2), mixVal(6, 2), mixVal(6, 2), mixVal(6, 2)}}
	// The farmland and ground maps are coarser than the crop map here: one
	// pixel each covers the whole 2×2 crop map.
	for _, c := range []struct {
		terrain float64
		ha      float64
	}{{2, 0.0004}, {1, 0.0001}} {
		got := measureFieldCrops(img, []byte{3}, 1, []byte{1}, 1, c.terrain, classes, map[int]string{6: "WHEAT"})
		if len(got) != 1 || !approxHa(got[0].Crops[0].Ha, c.ha) {
			t.Errorf("terrain %.0f m: %+v, want %.4f ha", c.terrain, got, c.ha)
		}
	}
}

func TestMeasureFieldCropsNamesAnUnlistedPlane(t *testing.T) {
	img := gdmImage{Size: 1, Values: []uint32{mixVal(9, 3)}}
	got := measureFieldCrops(img, []byte{4}, 1, []byte{1}, 1, 1, cropClasses{}, map[int]string{})
	if len(got) != 1 || got[0].Crops[0].Fruit != "PLANE_9" {
		t.Errorf("unlisted plane: %+v", got)
	}
}

// fieldCropsFixture is a cropMixer over a 2×2 savegame map and a 2×2 live
// grid, one own farmland covering both.
func fieldCropsFixture(t *testing.T) (*cropMixer, string, *int, *time.Time, *time.Time) {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "cropStates.json"), []byte(mixStatesJSON), 0644)
	saveAt, liveAt := time.Unix(100, 0), time.Unix(50, 0)
	reads := 0
	save := gdmImage{Size: 2, Values: []uint32{mixVal(6, 2), mixVal(6, 2), mixVal(6, 2), mixVal(6, 2)}}
	live := gdmImage{Size: 2, Values: []uint32{mixVal(6, 2), mixVal(5, 1), mixVal(5, 1), mixVal(6, 2)}}
	// The store's snapshot keeps its maps until it is rebuilt.
	farm, ground := []byte{7}, []byte{1}
	src := &cropSource{
		gdmPath:    func() string { return "fruits.gdm" },
		readGDM:    func(string) (gdmImage, time.Time, error) { reads++; return save, saveAt, nil },
		livePath:   func() string { return "crop.json" },
		readLive:   func(string) (gdmImage, string, time.Time, error) { return live, "sg", liveAt, nil },
		savegameID: func() string { return "sg" },
		farmland:   func() ([]byte, int) { return farm, 1 },
		ground:     func() ([]byte, int) { return ground, 1 },
	}
	m := newCropMixer(src, func() float64 { return 200 })
	return m, dir, &reads, &saveAt, &liveAt
}

func TestFieldCropsPreferTheFreshLiveGrid(t *testing.T) {
	m, dir, _, _, liveAt := fieldCropsFixture(t)
	rep, err := m.report(dir)
	if err != nil || rep.Source != "savegame" || len(rep.Fields) != 1 || len(rep.Fields[0].Crops) != 1 {
		t.Fatalf("older live grid: %+v %v, want the savegame's wheat only", rep, err)
	}
	*liveAt = time.Unix(200, 0)
	rep, err = m.report(dir)
	if err != nil || rep.Source != "live" || len(rep.Fields[0].Crops) != 2 || rep.SavegameID != "sg" {
		t.Fatalf("newer live grid: %+v %v, want the live wheat and grass", rep, err)
	}
	// 200 m terrain over 2 pixels: 100 m pixels, 1 ha each.
	if !approxHa(rep.Fields[0].Crops[0].Ha, 2) || !approxHa(rep.Fields[0].Crops[1].Ha, 2) {
		t.Errorf("areas %+v, want 2 ha each", rep.Fields[0].Crops)
	}
}

func TestFieldCropsAreComputedOncePerRaster(t *testing.T) {
	m, dir, _, saveAt, _ := fieldCropsFixture(t)
	for i := 0; i < 3; i++ {
		if _, err := m.report(dir); err != nil {
			t.Fatal(err)
		}
	}
	if m.computes != 1 {
		t.Errorf("%d computations for one raster, want 1", m.computes)
	}
	*saveAt = time.Unix(300, 0)
	m.report(dir)
	if m.computes != 2 {
		t.Errorf("%d computations after the raster changed, want 2", m.computes)
	}
}

func TestFieldCropsHandler(t *testing.T) {
	m, dir, _, _, _ := fieldCropsFixture(t)
	rec := httptest.NewRecorder()
	handleFieldCrops(dir, m)(rec, httptest.NewRequest("GET", "/api/fields/crops", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d", rec.Code)
	}
	var body struct {
		Source string         `json:"source"`
		At     string         `json:"at"`
		Fields []fieldCropMix `json:"fields"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Source != "savegame" || body.At == "" || body.Fields[0].FarmlandID != 7 {
		t.Errorf("body %s (%v)", rec.Body.String(), err)
	}
	// Without the crop tables there is no answer.
	rec = httptest.NewRecorder()
	handleFieldCrops(t.TempDir(), m)(rec, httptest.NewRequest("GET", "/api/fields/crops", nil))
	if rec.Code != http.StatusNotFound {
		t.Errorf("no tables: status %d, want 404", rec.Code)
	}
}
