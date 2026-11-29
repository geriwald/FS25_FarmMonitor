package main

import (
	"os"
	"regexp"
	"strconv"
	"testing"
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
