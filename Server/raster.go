package main

// One raster pipeline for the per-pixel map layers (crop state, soil):
// a source gives each pixel a class, the dashboard gives the palette (the
// exact legend colours, opaque; the layer's opacity is the group's), and
// the server serves the PNG, cropped to a rectangle and cached.
// Spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md.

import (
	"bytes"
	"encoding/hex"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"strings"
	"sync"
	"time"
)

const rasterMaxPalette = 64

func parsePalette(s string) ([]color.NRGBA, error) {
	if s == "" {
		return nil, fmt.Errorf("empty palette")
	}
	parts := strings.Split(s, ",")
	if len(parts) > rasterMaxPalette {
		return nil, fmt.Errorf("palette over %d colours", rasterMaxPalette)
	}
	out := make([]color.NRGBA, len(parts))
	for i, p := range parts {
		b, err := hex.DecodeString(strings.TrimPrefix(p, "#"))
		if err != nil || len(b) != 3 {
			return nil, fmt.Errorf("bad colour %q", p)
		}
		out[i] = color.NRGBA{b[0], b[1], b[2], 255}
	}
	return out, nil
}

// renderClassRaster colours the pixels of rect (in a size×size source,
// i = y*size + x) by palette[classOf(i)]; -1, a class outside the palette
// or a pixel keep refuses stays transparent.
func renderClassRaster(rect image.Rectangle, size int, classOf func(i int) int, palette []color.NRGBA, keep func(i int) bool) *image.NRGBA {
	rect = rect.Intersect(image.Rect(0, 0, size, size))
	out := image.NewNRGBA(image.Rect(0, 0, rect.Dx(), rect.Dy()))
	for y := rect.Min.Y; y < rect.Max.Y; y++ {
		for x := rect.Min.X; x < rect.Max.X; x++ {
			i := y*size + x
			c := classOf(i)
			if c < 0 || c >= len(palette) || (keep != nil && !keep(i)) {
				continue
			}
			out.SetNRGBA(x-rect.Min.X, y-rect.Min.Y, palette[c])
		}
	}
	return out
}

// rasterSource is one per-pixel layer: Load gives the source size, the class
// of each pixel and the source's modification time; Rect the part to serve.
type rasterSource interface {
	Load(dataDir string) (size int, classOf func(int) int, mtime time.Time, err error)
	Rect(dataDir string, size int) image.Rectangle
}

type rasterCache struct {
	mu      sync.Mutex
	pngs    map[string][]byte
	renders int
}

func newRasterCache() *rasterCache { return &rasterCache{pngs: map[string][]byte{}} }

func handleRaster(dataDir string, sources map[string]rasterSource, cache *rasterCache) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		src, ok := sources[name]
		if !ok {
			http.Error(w, "unknown raster layer", http.StatusNotFound)
			return
		}
		palette, err := parsePalette(r.URL.Query().Get("palette"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		size, classOf, mtime, err := src.Load(dataDir)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		rect := src.Rect(dataDir, size)
		key := fmt.Sprintf("%s|%s|%d|%v", name, r.URL.Query().Get("palette"), mtime.UnixNano(), rect)
		cache.mu.Lock()
		data, hit := cache.pngs[key]
		cache.mu.Unlock()
		if !hit {
			var buf bytes.Buffer
			if err := png.Encode(&buf, renderClassRaster(rect, size, classOf, palette, nil)); err != nil {
				http.Error(w, err.Error(), http.StatusInternalServerError)
				return
			}
			data = buf.Bytes()
			cache.mu.Lock()
			for k := range cache.pngs { // one PNG per layer: drop the older ones
				if strings.HasPrefix(k, name+"|") {
					delete(cache.pngs, k)
				}
			}
			cache.pngs[key] = data
			cache.renders++
			cache.mu.Unlock()
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Raster-Rect", fmt.Sprintf("%d,%d,%d,%d,%d", rect.Min.X, rect.Min.Y, rect.Max.X, rect.Max.Y, size))
		w.Write(data)
	}
}

// rasterSources are the per-pixel layers served by /api/map/raster/{name};
// each layer registers its source here.
var rasterSources = map[string]rasterSource{}
