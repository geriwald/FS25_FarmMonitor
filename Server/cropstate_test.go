package main

import (
	"image"
	"image/color"
	"testing"
)

// Spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md. Synthetic
// rasters only: the real crop density map stays at the player's.

// Fruit type in bits 0-3, growth state in bits 4-7 (the real layout comes
// from the map XML, read by the cropLiveDebug diagnostic).
var testLayout = cropLayout{TypeShift: 0, TypeBits: 4, StateShift: 4, StateBits: 4}

// Wheat (type 2): 1-4 growing, 5 ready, 6 withered, 7 cut.
var testClasses = cropClasses{2: {
	1: {Class: "growing", Progress: 0.25}, 4: {Class: "growing", Progress: 1},
	5: {Class: "harvestReady"}, 6: {Class: "withered"}, 7: {Class: "cut"},
}}

func px(fruit, state uint32) uint32 { return fruit | state<<4 }

func TestCropPixelClass(t *testing.T) {
	for _, c := range []struct {
		v    uint32
		want string
	}{
		{px(2, 5), "harvestReady"},
		{px(2, 6), "withered"},
		{px(2, 7), "cut"},
		{px(0, 0), ""},        // no crop
		{px(9, 3), "unknown"}, // a fruit type the table does not know
		{px(2, 3), "unknown"}, // a state the table does not list
	} {
		if got := classifyCropPixel(c.v, testLayout, testClasses).Class; got != c.want {
			t.Errorf("value %#x: class %q, want %q", c.v, got, c.want)
		}
	}
}

func TestCropStateClassesFollowThePaletteOrder(t *testing.T) {
	img := gdmImage{Size: 2, Values: []uint32{px(2, 5), px(2, 1), px(0, 0), px(9, 1)}}
	classOf := cropClassOf(img, testLayout, testClasses)
	for i, want := range []int{4, 1, -1, -1} { // ready, growing at 0.25 progress (shade 1), no crop, unknown
		if got := classOf(i); got != want {
			t.Errorf("pixel %d: index %d, want %d", i, got, want)
		}
	}
	if cropStateIndex(cropStateInfo{Class: "empty"}) != 7 || cropStateIndex(cropStateInfo{Class: "cut"}) != 7 {
		t.Error("empty and cut share the last colour")
	}
	for p, want := range map[float64]int{0: 0, 0.25: 1, 0.6: 2, 1: 3} {
		if got := cropStateIndex(cropStateInfo{Class: "growing", Progress: p}); got != want {
			t.Errorf("growing at %v: shade %d, want %d", p, got, want)
		}
	}
	pal := make([]color.NRGBA, 8)
	for i := range pal {
		pal[i] = color.NRGBA{uint8(i), 0, 0, 255}
	}
	out := renderClassRaster(image.Rect(0, 0, 2, 2), 2, classOf, pal, nil)
	if out.NRGBAAt(0, 0) != pal[4] || out.NRGBAAt(1, 0) != pal[1] || out.NRGBAAt(0, 1).A != 0 {
		t.Errorf("crop raster: %v %v %v", out.NRGBAAt(0, 0), out.NRGBAAt(1, 0), out.NRGBAAt(0, 1))
	}
}
