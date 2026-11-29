package main

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func touchAt(t *testing.T, dir, name string, at time.Time) {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, at, at); err != nil {
		t.Fatal(err)
	}
}

func fetchStatus(t *testing.T, dir string, now time.Time) map[string]any {
	t.Helper()
	rec := httptest.NewRecorder()
	handleStatus(dir, func() time.Time { return now })(rec, httptest.NewRequest("GET", "/api/status", nil))
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode /api/status: %v", err)
	}
	return got
}

func TestStatusGivesTheAgeOfTheNewestGameExport(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	touchAt(t, dir, "silos.json", now.Add(-8*time.Second))
	touchAt(t, dir, "vehicles.json", now.Add(-3*time.Second))
	got := fetchStatus(t, dir, now)
	if got["dataAgeMs"] != float64(3000) {
		t.Fatalf("dataAgeMs = %v, want 3000", got["dataAgeMs"])
	}
	if got["dataUpdatedAt"] != float64(now.Add(-3*time.Second).UnixMilli()) {
		t.Fatalf("dataUpdatedAt = %v, want the vehicles.json mtime", got["dataUpdatedAt"])
	}
}

func TestStatusIgnoresFilesTheModWritesOncePerSession(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	touchAt(t, dir, "vehicles.json", now.Add(-10*time.Minute))
	// fillTypes.json is written once at load; the server's own roofs/ scan and
	// the dashboard's commands.xml are not written by the running game loop.
	touchAt(t, dir, "fillTypes.json", now.Add(-1*time.Second))
	touchAt(t, dir, "commands.xml", now.Add(-1*time.Second))
	got := fetchStatus(t, dir, now)
	if got["dataAgeMs"] != float64(10*60*1000) {
		t.Fatalf("dataAgeMs = %v, want 600000", got["dataAgeMs"])
	}
}

func TestStatusAgeIsNullWithoutAnyExport(t *testing.T) {
	got := fetchStatus(t, t.TempDir(), time.Now())
	if v, ok := got["dataAgeMs"]; !ok || v != nil {
		t.Fatalf("dataAgeMs = %v (present %v), want null", v, ok)
	}
	if v, ok := got["dataUpdatedAt"]; !ok || v != nil {
		t.Fatalf("dataUpdatedAt = %v (present %v), want null", v, ok)
	}
}
