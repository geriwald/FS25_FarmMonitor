package main

// Soil layers per pixel from the savegame (spec:
// docs/specs/2026-11-29-map-stepped-layers-design.md, raster amendment).
// Each raw state of a pixel gives the palette index of its step: the same
// steps as the dashboard's marching-squares fallback (SOIL_LAYER_BANDS),
// weeds by state (lib/soilstates.js).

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
