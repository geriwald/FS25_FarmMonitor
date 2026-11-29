package main

// Crop state per pixel (spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md).
// The crop density map holds, per terrain pixel, a fruit type index and a
// growth state; the mod's diagnostic gives the bit layout and, per fruit
// type, the class of each state through the game's own methods. This file
// gives each pixel its palette index for the generic class raster (raster.go).

// cropLayout says where the fruit type and the growth state sit in a value.
type cropLayout struct {
	TypeShift, TypeBits, StateShift, StateBits uint
}

// cropStateInfo is the class of one growth state of one fruit type, and,
// for growing states, how far along the growth it is (0..1).
type cropStateInfo struct {
	Class    string  `json:"class"`
	Progress float64 `json:"progress,omitempty"`
}

type cropClasses map[int]map[int]cropStateInfo

func bits(v uint32, shift, n uint) int { return int((v >> shift) & (1<<n - 1)) }

// classifyCropPixel gives the class of a pixel: "" without a crop,
// "unknown" when the table does not know the fruit type or the state.
func classifyCropPixel(v uint32, l cropLayout, c cropClasses) cropStateInfo {
	fruit := bits(v, l.TypeShift, l.TypeBits)
	if fruit == 0 {
		return cropStateInfo{}
	}
	if info, ok := c[fruit][bits(v, l.StateShift, l.StateBits)]; ok {
		return info
	}
	return cropStateInfo{Class: "unknown"}
}

// cropStateOrder is the palette order of the crop state raster: the
// dashboard sends its CROP_STATE_COLORS in this order (empty shares cut).
var cropStateOrder = []string{"growing", "harvestReady", "preparation", "withered", "cut"}

func cropStateIndex(class string) int {
	if class == "empty" {
		class = "cut"
	}
	for i, c := range cropStateOrder {
		if c == class {
			return i
		}
	}
	return -1
}

// cropClassOf gives each pixel of a crop density map its palette index for
// renderClassRaster: -1 without a crop or for an unknown state.
func cropClassOf(img gdmImage, l cropLayout, c cropClasses) func(i int) int {
	return func(i int) int {
		info := classifyCropPixel(img.Values[i], l, c)
		if info.Class == "" {
			return -1
		}
		return cropStateIndex(info.Class)
	}
}
