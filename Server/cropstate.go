package main

// Crop state per pixel (spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md).
// The crop density map holds, per terrain pixel, a fruit type index and a
// growth state; the mod's diagnostic gives the bit layout and, per fruit
// type, the class of each state through the game's own methods. This file
// turns that into an RGBA raster at native resolution, clipped to fields.

import (
	"image"
	"image/color"
	"math"
)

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

// cropFillAlpha is LandStyle.FIELD_FILL_ALPHA (0.4), the shared field fill.
const cropFillAlpha = 102

// The legend's colours: growing goes from hsl(110,65%,28%) to hsl(52,85%,44%).
var (
	cropGrowStart = [3]float64{0x1f, 0x76, 0x19}
	cropGrowEnd   = [3]float64{0xd0, 0xb5, 0x11}
	cropFlat      = map[string][3]uint8{
		"harvestReady": {0xf5, 0x9e, 0x0b},
		"preparation":  {0xf9, 0x73, 0x16},
		"withered":     {0xef, 0x44, 0x44},
		"cut":          {0x6b, 0x72, 0x80},
		"empty":        {0x6b, 0x72, 0x80},
	}
)

func cropStateColor(class string, progress float64) color.NRGBA {
	if class == "growing" {
		p := math.Max(0, math.Min(1, progress))
		mix := func(i int) uint8 { return uint8(math.Round(cropGrowStart[i] + (cropGrowEnd[i]-cropGrowStart[i])*p)) }
		return color.NRGBA{mix(0), mix(1), mix(2), cropFillAlpha}
	}
	if rgb, ok := cropFlat[class]; ok {
		return color.NRGBA{rgb[0], rgb[1], rgb[2], cropFillAlpha}
	}
	return color.NRGBA{}
}

// renderCropState colours each pixel by its class, transparent where there
// is no crop, where the class is unknown, or where keep says the pixel lies
// outside the fields shown.
func renderCropState(img gdmImage, l cropLayout, c cropClasses, keep func(x, y int) bool) *image.NRGBA {
	out := image.NewNRGBA(image.Rect(0, 0, img.Size, img.Size))
	for y := 0; y < img.Size; y++ {
		for x := 0; x < img.Size; x++ {
			info := classifyCropPixel(img.Values[y*img.Size+x], l, c)
			if info.Class == "" || info.Class == "unknown" || (keep != nil && !keep(x, y)) {
				continue
			}
			out.SetNRGBA(x, y, cropStateColor(info.Class, info.Progress))
		}
	}
	return out
}
