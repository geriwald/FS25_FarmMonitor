package main

// Nitrogen need: how much nitrogen the crop on a field still lacks, per
// pixel and per field. Spec: docs/specs/2026-11-29-map-pf-nitrogen-need-design.md

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strconv"
)

const (
	pfNoCrop     = 252 // cell whose farmlands hold no crop with a PF requirement
	pfNNeedCap   = 251
	pfSoilTypeOf = 3 // soil map bits 0-1: soil type − 1
)

// nitrogenNeedKg is the nitrogen a crop lacks on one pixel, kg N/ha: its
// target on the pixel's soil type (0-3) less what the soil holds.
func nitrogenNeedKg(req [4]pfRequirement, soil, nState int) float64 {
	return math.Max(0, req[soil].Target-pfNitrogenKg(nState))
}

// buildNitrogenNeedLayer averages the need over the sampled pixels of
// farmlands that have a crop; other cells read no crop, unsampled or no data.
func buildNitrogenNeedLayer(in pfInput, res int, crops map[int][4]pfRequirement) pfLayer {
	l := pfLayer{Res: res, Data: make([]int, res*res)}
	k := in.W / res
	for row := 0; row < res; row++ {
		for col := 0; col < res; col++ {
			farm, cropped, sampled := 0, 0, 0
			sum := 0.0
			for y := row * k; y < (row+1)*k; y++ {
				for x := col * k; x < (col+1)*k; x++ {
					i := y*in.W + x
					id := in.Farmland[i]
					if !pfHasFarmland(id) {
						continue
					}
					farm++
					req, ok := crops[int(id)]
					if !ok {
						continue
					}
					cropped++
					if in.Soil[i]&pfSampledBit == 0 {
						continue
					}
					sampled++
					sum += nitrogenNeedKg(req, int(in.Soil[i]&pfSoilTypeOf), int(in.N[i]&63))
				}
			}
			c := row*res + col
			switch {
			case farm == 0:
				l.Data[c] = pfNoData
			case sampled > 0:
				l.Data[c] = int(math.Min(pfNNeedCap, math.Round(sum/float64(sampled))))
			case cropped > 0:
				l.Data[c] = pfUnsampled
			default:
				l.Data[c] = pfNoCrop
			}
		}
	}
	return l
}

// nitrogenNeedCrops gives the PF requirement of each own field's crop
// (ownFields): the crop sown on it unless cut or withered; on a field
// without one, its planned crop. A crop without requirement has no need.
func nitrogenNeedCrops(fieldsJSON []byte, rows []playerFieldRow, reqs map[string][4]pfRequirement, planned map[int]string) map[int][4]pfRequirement {
	out := map[int][4]pfRequirement{}
	raw, err := ownFields(fieldsJSON, rows)
	if err != nil {
		return out
	}
	var fields []struct {
		FarmlandID int    `json:"farmlandId"`
		FruitType  string `json:"fruitType"`
		Cut        bool   `json:"cut"`
		Withered   bool   `json:"withered"`
	}
	json.Unmarshal(raw, &fields)
	for _, f := range fields {
		crop := f.FruitType
		if crop == "" || f.Cut || f.Withered {
			crop = planned[f.FarmlandID]
		}
		if req, ok := reqs[crop]; ok {
			out[f.FarmlandID] = req
		}
	}
	return out
}

type fieldNitrogenNeed struct {
	KgHa float64 `json:"kgHa"` // mean over the sampled field ground
	Kg   float64 `json:"kg"`   // that mean over the field ground's area
}

// fieldNitrogenNeeds sums the need over each cropped farmland's sampled
// field ground (pixels at least half worked, as summarizeFarmlandFields).
func fieldNitrogenNeeds(in pfInput, types []byte, gSize int, terrainSize float64, crops map[int][4]pfRequirement) map[int]fieldNitrogenNeed {
	k := gSize / in.W
	pxHa := math.Pow(terrainSize/float64(in.W), 2) / 10000
	sum, sampled, ground := map[int]float64{}, map[int]int{}, map[int]int{}
	for i, fid := range in.Farmland {
		req, ok := crops[int(fid)]
		if !ok || !pfHasFarmland(fid) {
			continue
		}
		y, x := i/in.W, i%in.W
		worked := 0
		for dy := 0; dy < k; dy++ {
			for dx := 0; dx < k; dx++ {
				if types[(y*k+dy)*gSize+x*k+dx] != 0 {
					worked++
				}
			}
		}
		if worked*2 < k*k {
			continue
		}
		ground[int(fid)]++
		if in.Soil[i]&pfSampledBit == 0 {
			continue
		}
		sampled[int(fid)]++
		sum[int(fid)] += nitrogenNeedKg(req, int(in.Soil[i]&pfSoilTypeOf), int(in.N[i]&63))
	}
	out := map[int]fieldNitrogenNeed{}
	for id, n := range sampled {
		mean := sum[id] / float64(n)
		out[id] = fieldNitrogenNeed{KgHa: math.Round(mean), Kg: math.Round(mean*float64(ground[id])*pxHa*100) / 100}
	}
	return out
}

// plannedCrops reads settings.json plannedCrops[savegameId]: the crop
// planned on each field; "" or null mean none.
func plannedCrops(settings []byte, savegameID string) map[int]string {
	var s struct {
		PlannedCrops map[string]map[string]*string `json:"plannedCrops"`
	}
	out := map[int]string{}
	if json.Unmarshal(settings, &s) != nil {
		return out
	}
	for k, crop := range s.PlannedCrops[savegameID] {
		if id, err := strconv.Atoi(k); err == nil && crop != nil && *crop != "" {
			out[id] = *crop
		}
	}
	return out
}

// nitrogenCrops reads the crops of the player's fields now (fields.json and
// the planned crops change without the maps changing).
func (s *pfStore) nitrogenCrops(snap *pfSnapshot) map[int][4]pfRequirement {
	raw, err := os.ReadFile(filepath.Join(s.dataDir, "fields.json"))
	if err != nil {
		return map[int][4]pfRequirement{}
	}
	var settings []byte
	if s.settingsFile != "" {
		settings, _ = os.ReadFile(s.settingsFile)
	}
	return nitrogenNeedCrops(raw, snap.players, snap.reqs, plannedCrops(settings, snap.savegameID))
}
