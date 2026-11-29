package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Spec: docs/specs/2026-11-28-map-crop-state-pixels-design.md, generic class raster.

func TestParsePalette(t *testing.T) {
	p, err := parsePalette("ff0000,00ff00,#0000ff")
	if err != nil || len(p) != 3 || p[0] != (color.NRGBA{255, 0, 0, 255}) || p[2] != (color.NRGBA{0, 0, 255, 255}) {
		t.Fatalf("palette = %v, %v", p, err)
	}
	for _, bad := range []string{"", "ff00", "zz0000,00ff00", "ff0000,,00ff00"} {
		if _, err := parsePalette(bad); err == nil {
			t.Errorf("%q should be refused", bad)
		}
	}
	long := "000000"
	for i := 0; i < 64; i++ {
		long += ",000000"
	}
	if _, err := parsePalette(long); err == nil {
		t.Error("more than 64 colours should be refused")
	}
}

func TestRenderClassRasterCropsKeepsAndColours(t *testing.T) {
	// 4×4 source; classes by pixel index: -1 none, 0 or 1, 7 out of palette.
	classes := []int{
		0, 1, -1, 7,
		1, 0, 1, 0,
		0, 0, 0, 0,
		1, 1, 1, 1,
	}
	pal := []color.NRGBA{{10, 20, 30, 255}, {40, 50, 60, 255}}
	keep := func(i int) bool { return i != 5 }
	img := renderClassRaster(image.Rect(1, 0, 4, 2), 4, func(i int) int { return classes[i] }, pal, keep)
	if img.Bounds().Dx() != 3 || img.Bounds().Dy() != 2 {
		t.Fatalf("size %v, want the 3×2 crop", img.Bounds())
	}
	want := map[[2]int]color.NRGBA{
		{0, 0}: pal[1], // source (1,0)
		{1, 0}: {},     // -1: transparent
		{2, 0}: {},     // out of palette: transparent
		{0, 1}: {},     // source (1,1) = index 5, not kept
		{1, 1}: pal[1], // source (2,1)
		{2, 1}: pal[0], // source (3,1)
	}
	for p, c := range want {
		if got := img.NRGBAAt(p[0], p[1]); got != c {
			t.Errorf("pixel %v = %v, want %v", p, got, c)
		}
	}
}

type fakeSource struct {
	loads int
	mtime time.Time
}

func (s *fakeSource) Load(string) (int, func(int) int, time.Time, error) {
	s.loads++
	return 2, func(i int) int { return i % 2 }, s.mtime, nil
}
func (s *fakeSource) Rect(string, int) image.Rectangle { return image.Rect(0, 0, 2, 2) }

func TestRasterEndpointServesACachedPNG(t *testing.T) {
	src := &fakeSource{mtime: time.Unix(100, 0)}
	cache := newRasterCache()
	h := handleRaster(t.TempDir(), map[string]rasterSource{"test": src}, cache)
	get := func(url string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, url, nil)
		req.SetPathValue("name", "test")
		h(rec, req)
		return rec
	}
	rec := get("/api/map/raster/test?palette=ff0000,0000ff")
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("status %d type %q: %s", rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
	}
	img, err := png.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil || img.Bounds().Dx() != 2 {
		t.Fatalf("png %v %v", img, err)
	}
	if r, _, _, a := img.At(0, 0).RGBA(); r>>8 != 255 || a>>8 != 255 {
		t.Errorf("pixel 0 = class 0 = ff0000, got %v", img.At(0, 0))
	}
	get("/api/map/raster/test?palette=ff0000,0000ff")
	if cache.renders != 1 {
		t.Errorf("renders = %d, want 1: the second request hits the cache", cache.renders)
	}
	get("/api/map/raster/test?palette=00ff00,0000ff")
	src.mtime = time.Unix(200, 0)
	get("/api/map/raster/test?palette=00ff00,0000ff")
	if cache.renders != 3 {
		t.Errorf("renders = %d, want 3: a new palette and a newer source each render again", cache.renders)
	}
	if rec := get("/api/map/raster/test?palette=nope"); rec.Code != http.StatusBadRequest {
		t.Errorf("bad palette: status %d, want 400", rec.Code)
	}
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/map/raster/other?palette=ff0000", nil)
	req.SetPathValue("name", "other")
	h(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Errorf("unknown raster: status %d, want 404", rec.Code)
	}
}
