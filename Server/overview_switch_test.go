package main

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// A savegame switch rewrites mapMeta.json; the overview must follow on the
// next request, not on the watcher's next 5 s tick, or a dashboard that
// reloads right at the switch gets the previous map's image.
func TestOverviewFollowsMapMetaOnRequest(t *testing.T) {
	dir := t.TempDir()
	small, wide := minimalDXT1(), minimalDXT1()
	wide = append(wide, make([]byte, 8)...)
	wide[16] = 8 // width 8, two blocks
	write := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	a, b := write("a.dds", small), write("b.dds", wide)
	metaPath := filepath.Join(dir, "mapMeta.json")
	writeMeta := func(dds string) {
		raw := `{"overviewDdsPath":"` + filepath.ToSlash(dds) + `"}`
		if err := os.WriteFile(metaPath, []byte(raw), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cache := newMapCache()
	width := func() int {
		rec := httptest.NewRecorder()
		handleMapOverview(cache, metaPath)(rec, httptest.NewRequest("GET", "/api/map/overview", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d", rec.Code)
		}
		img, err := png.Decode(bytes.NewReader(rec.Body.Bytes()))
		if err != nil {
			t.Fatal(err)
		}
		return img.Bounds().Dx()
	}
	writeMeta(a)
	cache.rebuild(metaPath)
	if w := width(); w != 4 {
		t.Fatalf("first map width = %d, want 4", w)
	}
	writeMeta(b) // the savegame switched; the watcher has not ticked yet
	if w := width(); w != 8 {
		t.Fatalf("after the switch width = %d, want 8 (stale overview served)", w)
	}
}
