package main

import (
	"image"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The crop state source on synthetic data: the real crop density map and
// tables stay at the player's (licence rule).

func TestCropFruitLayoutIsTheGamesOne(t *testing.T) {
	// Field 53 of the 2026-11-29 savegame: wheat (plane 6) at growth state 2
	// reads 262 = 0b1_0000_0110: plane in bits 0-4, state in bits 7-10.
	v := uint32(262)
	if bits(v, cropFruitLayout.TypeShift, cropFruitLayout.TypeBits) != 6 || bits(v, cropFruitLayout.StateShift, cropFruitLayout.StateBits) != 2 {
		t.Fatalf("layout reads plane %d state %d, want 6 and 2",
			bits(v, cropFruitLayout.TypeShift, cropFruitLayout.TypeBits), bits(v, cropFruitLayout.StateShift, cropFruitLayout.StateBits))
	}
}

func TestCropTablesFromTheModsExport(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "cropStates.json"), []byte(`{"fruits":[{"name":"WHEAT","plane":6,"numGrowthStates":8,"classes":{"0":"empty","2":"growing","8":"harvestReady","9":"withered","10":"cut"}}]}`), 0644)
	c, ok := loadCropClasses(dir)
	if !ok || c[6][8].Class != "harvestReady" || c[6][2].Class != "growing" || c[6][2].Progress != 0.25 {
		t.Fatalf("classes = %v (ok %v)", c, ok)
	}
	// Without the export, the diagnostic's tables (cropLiveDebug.json).
	dir2 := t.TempDir()
	os.WriteFile(filepath.Join(dir2, "cropLiveDebug.json"), []byte(`{"fruitTypes":[{"name":"MAIZE","numGrowthStates":8,"fields":{"terrainDataPlaneIndex":9},"classes":{"6":"growing","9":"harvestReady"}}]}`), 0644)
	c, ok = loadCropClasses(dir2)
	if !ok || c[9][9].Class != "harvestReady" || c[9][6].Progress != 0.75 {
		t.Fatalf("fallback classes = %v (ok %v)", c, ok)
	}
	if _, ok := loadCropClasses(t.TempDir()); ok {
		t.Error("no table, no classes")
	}
}

func TestCropSourceKeepsTheOwnFarmlandsAndCrops(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "cropStates.json"), []byte(`{"fruits":[{"name":"WHEAT","plane":6,"numGrowthStates":8,"classes":{"2":"growing","8":"harvestReady"}}]}`), 0644)
	// 4×4 crop map; 2×2 farmland map (one farmland pixel covers 2×2 crop pixels):
	// farmland 7 (own) top-left, 0 elsewhere.
	val := func(plane, state uint32) uint32 { return plane | state<<7 }
	img := gdmImage{Size: 4, Values: []uint32{
		val(6, 8), val(6, 2), val(6, 8), 0,
		val(6, 2), 0, 0, 0,
		0, 0, 0, 0,
		0, 0, 0, val(6, 8),
	}}
	src := &cropSource{
		gdmPath:  func() string { return "fruits.gdm" },
		readGDM:  func(string) (gdmImage, time.Time, error) { return img, time.Unix(5, 0), nil },
		farmland: func() ([]byte, int) { return []byte{7, 0, 0, 0}, 2 },
		// Pixel 1 is a meadow in the own farmland: no field ground.
		ground: func() ([]byte, int) {
			return []byte{3, 0, 3, 0, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3}, 4
		},
	}
	size, classOf, mtime, err := src.Load(dir)
	if err != nil || size != 4 || !mtime.Equal(time.Unix(5, 0)) {
		t.Fatalf("load: %d %v %v", size, mtime, err)
	}
	for i, want := range map[int]int{0: 4, 1: -1, 4: 1, 5: -1, 2: -1, 15: -1} {
		if got := classOf(i); got != want {
			t.Errorf("pixel %d: class %d, want %d (4 ready, 1 growing at 2/8, -1 none, meadow or outside own farmlands)", i, got, want)
		}
	}
	if r := src.Rect(dir, size); r != image.Rect(0, 0, 2, 2) {
		t.Errorf("rect %v, want the own farmland's 2×2 crop pixels", r)
	}
}
