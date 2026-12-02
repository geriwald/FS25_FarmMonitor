package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestCampaignOpsRoute(t *testing.T) {
	dir := t.TempDir()
	mux := http.NewServeMux()
	registerCampaign(mux, dir)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/campaign/ops", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("absent file: code %d, want 404", rec.Code)
	}

	os.MkdirAll(filepath.Join(dir, "campaign"), 0o755)
	content := `{"at":"2026-12-02 18:04:11","ops":[{"id":"c1","state":"settled"}]}`
	os.WriteFile(filepath.Join(dir, "campaign", "ops.json"), []byte(content), 0o644)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/campaign/ops", nil))
	if rec.Code != 200 || rec.Body.String() != content {
		t.Fatalf("code %d body %q", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("content type %q", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("cache control %q", cc)
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/campaign/ops", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST: code %d, want 405", rec.Code)
	}
}

// GET /api/terrain/paint serves terrainPaint.json (TerrainPaint.lua) for
// tools/ad_campaign/paint_lanes.py.
func TestTerrainPaintStatusRoute(t *testing.T) {
	dir := t.TempDir()
	mux := http.NewServeMux()
	registerCampaign(mux, dir)

	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/terrain/paint", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("absent file: code %d, want 404", rec.Code)
	}
	content := `{"id":"p1","cmd":"terrain.paintPath","state":"done"}`
	os.WriteFile(filepath.Join(dir, "terrainPaint.json"), []byte(content), 0o644)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/terrain/paint", nil))
	if rec.Code != 200 || rec.Body.String() != content {
		t.Fatalf("code %d body %q", rec.Code, rec.Body.String())
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("cache control %q", cc)
	}
}
