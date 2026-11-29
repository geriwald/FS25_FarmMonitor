package main

// The crop state raster source: the savegame's densityMap_fruits.gdm,
// classed with the mod's per-fruit tables and kept to the player's own
// farmlands (spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md).

import (
	"encoding/json"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

// cropFruitLayout is the game's: the fruit's terrain data plane index in bits
// 0-4 and its growth state in bits 7-10 (checked on the 2026-11-29 savegame:
// fields 51, 52 and 53 read grass 5 / state 5, maize 9 / 6, wheat 6 / 2,
// the planes of cropLiveDebug.json and the stages of fields.json).
var cropFruitLayout = cropLayout{TypeShift: 0, TypeBits: 5, StateShift: 7, StateBits: 4}

// loadCropClasses reads the per-fruit state classes, keyed by plane index:
// the mod's cropStates.json, else the diagnostic's cropLiveDebug.json.
func loadCropClasses(dataDir string) (cropClasses, bool) {
	out := cropClasses{}
	// A growing state's progress is its rank over the fruit's growth states.
	add := func(plane, numGrowth int, classes map[string]string) {
		m := map[int]cropStateInfo{}
		for k, v := range classes {
			if s, err := strconv.Atoi(k); err == nil && v != "unknown" {
				info := cropStateInfo{Class: v}
				if v == "growing" && numGrowth > 0 {
					info.Progress = float64(s) / float64(numGrowth)
				}
				m[s] = info
			}
		}
		out[plane] = m
	}
	var states struct {
		Fruits []struct {
			Plane     int               `json:"plane"`
			NumGrowth int               `json:"numGrowthStates"`
			Classes   map[string]string `json:"classes"`
		} `json:"fruits"`
	}
	if raw, err := os.ReadFile(filepath.Join(dataDir, "cropStates.json")); err == nil && json.Unmarshal(raw, &states) == nil && len(states.Fruits) > 0 {
		for _, f := range states.Fruits {
			add(f.Plane, f.NumGrowth, f.Classes)
		}
		return out, true
	}
	var debug struct {
		FruitTypes []struct {
			NumGrowth int `json:"numGrowthStates"`
			Fields    struct {
				Plane *int `json:"terrainDataPlaneIndex"`
			} `json:"fields"`
			Classes map[string]string `json:"classes"`
		} `json:"fruitTypes"`
	}
	if raw, err := os.ReadFile(filepath.Join(dataDir, "cropLiveDebug.json")); err == nil && json.Unmarshal(raw, &debug) == nil {
		for _, f := range debug.FruitTypes {
			if f.Fields.Plane != nil {
				add(*f.Fields.Plane, f.NumGrowth, f.Classes)
			}
		}
	}
	return out, len(out) > 0
}

// cropSource implements rasterSource. Its dependencies are functions so the
// tests run on synthetic maps.
type cropSource struct {
	gdmPath  func() string                                  // the savegame's densityMap_fruits.gdm
	readGDM  func(path string) (gdmImage, time.Time, error) // decoded, cached by modification time
	farmland func() ([]byte, int)                           // own farmland ids per pixel and the map's width
	ground   func() ([]byte, int)                           // ground type per pixel (0: not field ground) and its width
}

func (s *cropSource) Load(dataDir string) (int, func(int) int, time.Time, error) {
	classes, ok := loadCropClasses(dataDir)
	if !ok {
		return 0, nil, time.Time{}, fmt.Errorf("no crop state tables yet")
	}
	img, mtime, err := s.readGDM(s.gdmPath())
	if err != nil {
		return 0, nil, time.Time{}, err
	}
	farm, w := s.farmland()
	if w == 0 || img.Size%w != 0 {
		return 0, nil, time.Time{}, fmt.Errorf("no farmland map at a matching size")
	}
	scale := img.Size / w
	inner := cropClassOf(img, cropFruitLayout, classes)
	// Field ground only: meadows and verges of a farmland carry a crop too.
	types, gw := s.ground()
	gs := 0
	if gw > 0 && gw%img.Size == 0 {
		gs = gw / img.Size
	}
	return img.Size, func(i int) int {
		x, y := i%img.Size, i/img.Size
		if !pfHasFarmland(farm[(y/scale)*w+x/scale]) {
			return -1
		}
		if gs > 0 && types[(y*gs)*gw+x*gs] == 0 {
			return -1
		}
		return inner(i)
	}, mtime, nil
}

// Rect is the box of the player's own farmlands, in crop map pixels.
func (s *cropSource) Rect(dataDir string, size int) image.Rectangle {
	farm, w := s.farmland()
	if w == 0 {
		return image.Rectangle{}
	}
	scale := size / w
	r := image.Rectangle{}
	for i, id := range farm {
		if pfHasFarmland(id) {
			x, y := i%w, i/w
			r = r.Union(image.Rect(x*scale, y*scale, (x+1)*scale, (y+1)*scale))
		}
	}
	return r
}

// gdmFileCache decodes a GDM file once per modification time.
type gdmFileCache struct {
	mu    sync.Mutex
	path  string
	mtime time.Time
	img   gdmImage
}

func (c *gdmFileCache) read(path string) (gdmImage, time.Time, error) {
	info, err := os.Stat(path)
	if err != nil {
		return gdmImage{}, time.Time{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.path == path && c.mtime.Equal(info.ModTime()) {
		return c.img, c.mtime, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return gdmImage{}, time.Time{}, err
	}
	img, err := decodeGDM(raw)
	if err != nil {
		return gdmImage{}, time.Time{}, err
	}
	c.path, c.mtime, c.img = path, info.ModTime(), img
	return img, c.mtime, nil
}

// newCropSource wires the crop state source to the PF store's savegame and
// own-farmland map.
func newCropSource(store *pfStore) *cropSource {
	cache := &gdmFileCache{}
	return &cropSource{
		gdmPath: func() string { return filepath.Join(store.savegameDir(), "densityMap_fruits.gdm") },
		readGDM: cache.read,
		farmland: func() ([]byte, int) {
			snap, err := store.get()
			if err != nil || snap == nil {
				return nil, 0
			}
			return snap.own.Farmland, snap.own.W
		},
		ground: func() ([]byte, int) {
			snap, err := store.get()
			if err != nil || snap == nil {
				return nil, 0
			}
			return snap.types, snap.gSize
		},
	}
}
