package main

import (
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
		{px(0, 0), ""},         // no crop
		{px(9, 3), "unknown"},  // a fruit type the table does not know
		{px(2, 3), "unknown"},  // a state the table does not list
	} {
		if got := classifyCropPixel(c.v, testLayout, testClasses).Class; got != c.want {
			t.Errorf("value %#x: class %q, want %q", c.v, got, c.want)
		}
	}
}

func TestCropStateRaster(t *testing.T) {
	// 4×2: ready, withered, growing early, growing late / nothing, cut, ready outside the fields, unknown.
	img := gdmImage{Size: 4, Values: []uint32{
		px(2, 5), px(2, 6), px(2, 1), px(2, 4),
		0, px(2, 7), px(2, 5), px(9, 1),
	}}
	img.Values = append(img.Values, make([]uint32, 8)...) // rows 2-3 empty
	keep := func(x, y int) bool { return !(x == 2 && y == 1) }
	out := renderCropState(img, testLayout, testClasses, keep)
	if out.Bounds().Dx() != 4 || out.Bounds().Dy() != 4 {
		t.Fatalf("raster %v, want 4×4 at native resolution", out.Bounds())
	}
	want := map[[2]int]color.NRGBA{
		{0, 0}: cropStateColor("harvestReady", 0),
		{1, 0}: cropStateColor("withered", 0),
		{1, 1}: cropStateColor("cut", 0),
	}
	for p, c := range want {
		if got := out.NRGBAAt(p[0], p[1]); got != c {
			t.Errorf("pixel %v = %v, want %v", p, got, c)
		}
	}
	for _, p := range [][2]int{{0, 1}, {2, 1}, {3, 1}, {0, 3}} {
		if a := out.NRGBAAt(p[0], p[1]).A; a != 0 {
			t.Errorf("pixel %v alpha %d, want transparent (no crop, outside the fields or unknown)", p, a)
		}
	}
	early, late := out.NRGBAAt(2, 0), out.NRGBAAt(3, 0)
	if early == late || early.A == 0 || late.A == 0 {
		t.Errorf("growing colours should follow progress: early %v, late %v", early, late)
	}
	if late != cropStateColor("growing", 1) {
		t.Errorf("late growing %v, want the end of the growing gradient %v", late, cropStateColor("growing", 1))
	}
}

func TestCropColoursMatchTheLegend(t *testing.T) {
	// The legend: harvest ready #f59e0b, preparation #f97316, withered #ef4444,
	// empty or cut #6b7280, all at the shared field fill alpha (0.4).
	for class, rgb := range map[string][3]uint8{
		"harvestReady": {0xf5, 0x9e, 0x0b}, "preparation": {0xf9, 0x73, 0x16},
		"withered": {0xef, 0x44, 0x44}, "cut": {0x6b, 0x72, 0x80},
	} {
		c := cropStateColor(class, 0)
		if c.R != rgb[0] || c.G != rgb[1] || c.B != rgb[2] || c.A != 102 {
			t.Errorf("%s = %v, want %v at alpha 102", class, c, rgb)
		}
	}
}
