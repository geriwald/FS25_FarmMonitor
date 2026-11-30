package main

// The crops of each of the player's fields, measured on the crop state
// raster's pixels: per owned farmland, on field ground, the area of each
// fruit, of its harvested (cut) pixels and of bare ground. The dashboard
// decides from these areas whether a field holds more than one crop
// (lib/cropmix.js). Spec: docs/specs/2026-11-30-mixed-crops-alert-design.md

import (
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"sync"
	"time"
)

type cropMixFruit struct {
	Fruit string  `json:"fruit"`
	Ha    float64 `json:"ha"`    // standing crop: any state but empty and cut
	CutHa float64 `json:"cutHa"` // harvested or mown
}

type fieldCropMix struct {
	FarmlandID int            `json:"farmlandId"`
	BareHa     float64        `json:"bareHa"`
	Crops      []cropMixFruit `json:"crops"`
}

// loadCropFruitNames maps each fruit's data plane to its name, from the
// mod's cropStates.json.
func loadCropFruitNames(dataDir string) map[int]string {
	var states struct {
		Fruits []struct {
			Name  string `json:"name"`
			Plane int    `json:"plane"`
		} `json:"fruits"`
	}
	out := map[int]string{}
	if pfReadJSON(filepath.Join(dataDir, "cropStates.json"), &states) == nil {
		for _, f := range states.Fruits {
			out[f.Plane] = f.Name
		}
	}
	return out
}

// measureFieldCrops counts the crop map's pixels per own farmland (farm,
// fw wide: 0 or 255 outside the own farmlands), on field ground only
// (types, gw wide: 0 is not field ground), the same clip as the crop raster.
func measureFieldCrops(img gdmImage, farm []byte, fw int, types []byte, gw int, terrainSize float64, classes cropClasses, names map[int]string) []fieldCropMix {
	n := img.Size
	if n == 0 || fw == 0 || len(farm) < fw*fw {
		return nil
	}
	if len(types) < gw*gw {
		gw = 0
	}
	type counts struct {
		bare      int
		crop, cut map[int]int
	}
	by := map[int]*counts{}
	for y := 0; y < n; y++ {
		frow, grow := (y*fw/n)*fw, (y*gw/n)*gw
		for x := 0; x < n; x++ {
			id := farm[frow+x*fw/n]
			if !pfHasFarmland(id) || (gw > 0 && types[grow+x*gw/n] == 0) {
				continue
			}
			c := by[int(id)]
			if c == nil {
				c = &counts{crop: map[int]int{}, cut: map[int]int{}}
				by[int(id)] = c
			}
			v := img.Values[y*n+x]
			plane := bits(v, cropFruitLayout.TypeShift, cropFruitLayout.TypeBits)
			switch classifyCropPixel(v, cropFruitLayout, classes).Class {
			case "", "empty":
				c.bare++
			case "cut":
				c.cut[plane]++
			default:
				c.crop[plane]++
			}
		}
	}
	px := math.Pow(terrainSize/float64(n), 2) / 10000
	ha := func(k int) float64 { return math.Round(float64(k)*px*1e6) / 1e6 }
	out := make([]fieldCropMix, 0, len(by))
	for id, c := range by {
		f := fieldCropMix{FarmlandID: id, BareHa: ha(c.bare), Crops: []cropMixFruit{}}
		planes := map[int]bool{}
		for p := range c.crop {
			planes[p] = true
		}
		for p := range c.cut {
			planes[p] = true
		}
		for p := range planes {
			name := names[p]
			if name == "" {
				name = "PLANE_" + strconv.Itoa(p)
			}
			f.Crops = append(f.Crops, cropMixFruit{Fruit: name, Ha: ha(c.crop[p]), CutHa: ha(c.cut[p])})
		}
		sort.Slice(f.Crops, func(i, j int) bool {
			a, b := f.Crops[i].Ha+f.Crops[i].CutHa, f.Crops[j].Ha+f.Crops[j].CutHa
			if a != b {
				return a > b
			}
			return f.Crops[i].Fruit < f.Crops[j].Fruit
		})
		out = append(out, f)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].FarmlandID < out[j].FarmlandID })
	return out
}

type fieldCropsReport struct {
	SavegameID string         `json:"savegameId"`
	Source     string         `json:"source"` // "live" or "savegame"
	At         time.Time      `json:"at"`
	Fields     []fieldCropMix `json:"fields"`
}

// cropMixer measures the fields' crops on the crop raster's own source and
// keeps the answer until the raster, the farmland map or the tables change.
type cropMixer struct {
	src     *cropSource
	terrain func() float64

	mu       sync.Mutex
	key      string
	rep      fieldCropsReport
	computes int
}

func newCropMixer(src *cropSource, terrain func() float64) *cropMixer {
	return &cropMixer{src: src, terrain: terrain}
}

func (m *cropMixer) report(dataDir string) (fieldCropsReport, error) {
	statesPath := filepath.Join(dataDir, "cropStates.json")
	info, err := os.Stat(statesPath)
	if err != nil {
		return fieldCropsReport{}, fmt.Errorf("no crop state tables yet")
	}
	img, at, live, err := m.src.image()
	if err != nil {
		return fieldCropsReport{}, err
	}
	farm, fw := m.src.farmland()
	types, gw := m.src.ground()
	terrain := m.terrain()
	if fw == 0 || len(farm) < fw*fw || img.Size == 0 || terrain <= 0 {
		return fieldCropsReport{}, fmt.Errorf("no farmland map")
	}
	// The snapshot's slices are rebuilt, never changed in place: their
	// address says whether the farmland or ground map changed.
	key := fmt.Sprintf("%v|%d|%p|%d|%p|%d|%d|%g", live, at.UnixNano(), &farm[0], fw, types, gw, info.ModTime().UnixNano(), terrain)
	m.mu.Lock()
	defer m.mu.Unlock()
	if key == m.key {
		return m.rep, nil
	}
	classes, ok := loadCropClasses(dataDir)
	if !ok {
		return fieldCropsReport{}, fmt.Errorf("no crop state tables yet")
	}
	rep := fieldCropsReport{Source: "savegame", At: at,
		Fields: measureFieldCrops(img, farm, fw, types, gw, terrain, classes, loadCropFruitNames(dataDir))}
	if live {
		rep.Source = "live"
	}
	if m.src.savegameID != nil {
		rep.SavegameID = m.src.savegameID()
	}
	m.key, m.rep = key, rep
	m.computes++
	return rep, nil
}

// handleFieldCrops serves GET /api/fields/crops.
func handleFieldCrops(dataDir string, m *cropMixer) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rep, err := m.report(dataDir)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, rep)
	}
}
