package main

// Soil layers per pixel from the savegame (spec:
// docs/specs/2026-11-29-map-stepped-layers-design.md, raster amendment).
// Each raw state of a pixel gives the palette index of its step: the same
// steps as the dashboard's marching-squares fallback (SOIL_LAYER_BANDS),
// weeds by state (lib/soilstates.js).

import (
	"fmt"
	"image"
	"os"
	"path/filepath"
	"time"
)

type soilBand struct {
	T     int
	Above bool
}

// soilBands are the dashboard's SOIL_LAYER_BANDS for the threshold layers,
// on the value the mod exports: floor(state / max × 255).
var soilBands = map[string][]soilBand{
	"lime":   {{240, false}, {128, false}, {64, false}},
	"spray":  {{200, false}, {64, false}},
	"plow":   {{127, false}},
	"mulch":  {{127, false}},
	"roller": {{127, true}},
	"stone":  {{63, true}, {127, true}, {191, true}},
}

// weedStep is lib/soilstates.js's table: young 1-2, penalizing 3/4/6,
// heavy 5, and the herbicide's killed weeds 7-9 apart (index 3).
var weedStep = map[int]int{1: 0, 2: 0, 3: 1, 4: 1, 6: 1, 5: 2, 7: 3, 8: 3, 9: 3}

// soilStepOf gives the palette index of a pixel's raw state, -1 for none.
// A state above the layer's maximum (fieldMeta.json) draws nothing.
func soilStepOf(layer string, state, max int) int {
	if layer == "weed" {
		if s, ok := weedStep[state]; ok {
			return s
		}
		return -1
	}
	bands := soilBands[layer]
	if bands == nil || max <= 0 || state > max {
		return -1
	}
	v := state * 255 / max
	step := -1
	for i, b := range bands {
		if (b.Above && v > b.T) || (!b.Above && v < b.T) {
			step = i
		}
	}
	return step
}

// soilRasterSource is one soil layer read from the savegame at its native
// resolution, clipped to the worked ground of the player's farmlands.
type soilRasterSource struct {
	layer  string
	file   string
	gdm    bool   // a density map (.gdm), else an info layer (.grle)
	mask   uint32 // bits of the state in a density map value
	maxKey string // its maximum in fieldMeta.json, when the mod gives it
	max    int    // otherwise
	store  *pfStore
}

// soilRasterSources are the raster sources of the soil layers, named as the
// dashboard's layers.
func soilRasterSources(store *pfStore) map[string]rasterSource {
	defs := []soilRasterSource{
		{layer: "weed", file: "densityMap_weed.gdm", gdm: true, mask: 15, max: 9},
		{layer: "stone", file: "densityMap_stones.gdm", gdm: true, mask: 7, maxKey: "stoneLevelMax", max: 4},
		{layer: "spray", file: "infoLayer_sprayLevel.grle", maxKey: "sprayLevelMax", max: 2},
		{layer: "lime", file: "infoLayer_limeLevel.grle", maxKey: "limeLevelMax", max: 3},
		{layer: "plow", file: "infoLayer_plowLevel.grle", maxKey: "plowLevelMax", max: 1},
		{layer: "mulch", file: "infoLayer_stubbleShredLevel.grle", maxKey: "stubbleShredLevelMax", max: 1},
		{layer: "roller", file: "infoLayer_rollerLevel.grle", max: 1},
	}
	out := map[string]rasterSource{}
	for _, d := range defs {
		d.store = store
		out["soil-"+d.layer] = d
	}
	return out
}

// soilDumpDir holds the mod's whole-map dumps of the shown soil layers,
// under the savegame's file names (spec:
// docs/specs/2026-11-30-map-soil-live-cadence-design.md).
const soilDumpDir = "soilDump"

// soilDumpStatusFile is written at the end of each dump cycle; its change
// is announced on /api/events as "soilDump".
const soilDumpStatusFile = soilDumpDir + "/status.json"

// soilDumpFileBytes is the size of a dumped file, taken with os.Stat: the mod
// never opens a file the engine has just written (it would leave it empty).
// ok is false for a missing or 0-byte file, which the server ignores.
func soilDumpFileBytes(dataDir, file string) (int64, bool) {
	info, err := os.Stat(filepath.Join(dataDir, soilDumpDir, file))
	if err != nil || info.Size() == 0 {
		return 0, false
	}
	return info.Size(), true
}

// decode reads one soil map file: its side and the raw state of a pixel.
func (s soilRasterSource) decode(path string) (int, func(int) int, time.Time, error) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	if s.gdm {
		g, err := decodeGDM(raw)
		if err != nil {
			return 0, nil, time.Time{}, err
		}
		return g.Size, func(i int) int { return int(g.Values[i] & s.mask) }, info.ModTime(), nil
	}
	w, h, px, err := decodeGRLE(raw)
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	if w != h || len(px) < w*h {
		return 0, nil, time.Time{}, fmt.Errorf("%s: %d×%d map", path, w, h)
	}
	return w, func(i int) int { return int(px[i]) }, info.ModTime(), nil
}

// source is the newest usable map of the layer: the mod's dump when it
// decodes, its status names the current savegame and it is newer than the
// savegame's file (or the savegame has none), else the savegame's file.
func (s soilRasterSource) source(dataDir string) (int, func(int) int, time.Time, error) {
	size, state, mtime, err := s.decode(filepath.Join(s.store.savegameDir(), s.file))
	var st struct {
		SavegameID string `json:"savegameId"`
	}
	var meta pfMapMeta
	if pfReadJSON(filepath.Join(dataDir, soilDumpStatusFile), &st) != nil || st.SavegameID == "" ||
		pfReadJSON(filepath.Join(dataDir, "mapMeta.json"), &meta) != nil || st.SavegameID != meta.SavegameID {
		return size, state, mtime, err
	}
	if _, ok := soilDumpFileBytes(dataDir, s.file); !ok {
		return size, state, mtime, err
	}
	dSize, dState, dTime, dErr := s.decode(filepath.Join(dataDir, soilDumpDir, s.file))
	if dErr == nil && (err != nil || dTime.After(mtime)) {
		return dSize, dState, dTime, nil
	}
	return size, state, mtime, err
}

func (s soilRasterSource) Load(dataDir string) (int, func(int) int, time.Time, error) {
	snap, err := s.store.get()
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	if !snap.hasGround {
		return 0, nil, time.Time{}, fmt.Errorf("ground map not available")
	}
	size, state, fileTime, err := s.source(dataDir)
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	max := s.max
	if s.maxKey != "" {
		var meta map[string]int
		if pfReadJSON(filepath.Join(dataDir, "fieldMeta.json"), &meta) == nil && meta[s.maxKey] > 0 {
			max = meta[s.maxKey]
		}
	}
	// 2 m cells (soilCell × soilCell pixels), as the game's own map shows
	// them: a cell takes the most severe state of its worked pixels.
	keep := soilKeep(snap, size)
	cells := size / soilCell
	classOf := func(j int) int {
		cx, cy := j%cells*soilCell, j/cells*soilCell
		var buf [soilCell * soilCell]int
		steps := buf[:0]
		for y := cy; y < cy+soilCell; y++ {
			for x := cx; x < cx+soilCell; x++ {
				if i := y*size + x; keep(i) {
					steps = append(steps, soilStepOf(s.layer, state(i), max))
				}
			}
		}
		return worstStep(s.layer, steps)
	}
	mtime := fileTime
	if snap.savedAt.After(mtime) {
		mtime = snap.savedAt
	}
	return cells, classOf, mtime, nil
}

// soilCell is the side of a raster cell in map pixels: 4 × 0.5 m = 2 m.
const soilCell = 4

// worstStep is the most severe of a cell's steps: the highest step, but for
// weeds the live ones before the killed (index 3), as the mod's scan order.
func worstStep(layer string, steps []int) int {
	rank := func(s int) int {
		if layer == "weed" && s == 3 {
			return 0 // killed: only when nothing lives
		}
		return s + 1
	}
	best := -1
	for _, s := range steps {
		if s >= 0 && (best < 0 || rank(s) > rank(best)) {
			best = s
		}
	}
	return best
}

// soilKeep tells whether pixel i of a size × size map lies on worked ground
// of one of the player's farmlands.
func soilKeep(snap *pfSnapshot, size int) func(int) bool {
	fw := snap.own.W
	return func(i int) bool {
		x, y := i%size, i/size
		if !pfHasFarmland(snap.own.Farmland[(y*fw/size)*fw+x*fw/size]) {
			return false
		}
		return snap.types[(y*snap.gSize/size)*snap.gSize+x*snap.gSize/size] != 0
	}
}

// Rect is the bounding box, in the layer's pixels, of the player's farmlands.
func (s soilRasterSource) Rect(dataDir string, size int) image.Rectangle {
	snap, err := s.store.get()
	if err != nil || snap.own.W == 0 {
		return image.Rect(0, 0, size, size)
	}
	fw := snap.own.W
	r := image.Rectangle{}
	for i, id := range snap.own.Farmland {
		if pfHasFarmland(id) {
			x, y := i%fw, i/fw
			r = r.Union(image.Rect(x, y, x+1, y+1))
		}
	}
	if r.Empty() {
		return image.Rect(0, 0, size, size)
	}
	return image.Rect(r.Min.X*size/fw, r.Min.Y*size/fw, r.Max.X*size/fw, r.Max.Y*size/fw)
}
