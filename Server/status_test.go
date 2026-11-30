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

func writeAt(t *testing.T, dir, name, body string, at time.Time) {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(p, at, at); err != nil {
		t.Fatal(err)
	}
}

func TestStatusIsPausedWhenThePauseMarkerIsNewerThanTheData(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 30, 1, 0, 0, 0, time.UTC)
	touchAt(t, dir, "vehicles.json", now.Add(-5*time.Minute))
	writeAt(t, dir, "status.json", `{"paused":true,"at":"2026-11-30T01:55:00"}`, now.Add(-5*time.Minute+time.Second))
	if got := fetchStatus(t, dir, now); got["paused"] != true {
		t.Fatalf("paused = %v, want true", got["paused"])
	}
}

func TestStatusIsNotPausedOnceDataFollowsTheMarker(t *testing.T) {
	// A resume whose marker write was lost: fresh exports prove the game runs.
	dir := t.TempDir()
	now := time.Date(2026, 11, 30, 1, 0, 0, 0, time.UTC)
	writeAt(t, dir, "status.json", `{"paused":true}`, now.Add(-time.Minute))
	touchAt(t, dir, "vehicles.json", now.Add(-time.Second))
	if got := fetchStatus(t, dir, now); got["paused"] != false {
		t.Fatalf("paused = %v, want false", got["paused"])
	}
}

func TestStatusIsNotPausedWhenTheMarkerSaysRunning(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 30, 1, 0, 0, 0, time.UTC)
	touchAt(t, dir, "vehicles.json", now.Add(-time.Hour))
	writeAt(t, dir, "status.json", `{"paused":false}`, now.Add(-time.Minute))
	if got := fetchStatus(t, dir, now); got["paused"] != false {
		t.Fatalf("paused = %v, want false", got["paused"])
	}
}

func TestStatusIsNotPausedWithoutOrWithABrokenMarker(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 30, 1, 0, 0, 0, time.UTC)
	touchAt(t, dir, "vehicles.json", now.Add(-time.Hour))
	if got := fetchStatus(t, dir, now); got["paused"] != false {
		t.Fatalf("no marker: paused = %v, want false", got["paused"])
	}
	writeAt(t, dir, "status.json", `{"paused":tr`, now.Add(-time.Minute))
	if got := fetchStatus(t, dir, now); got["paused"] != false {
		t.Fatalf("broken marker: paused = %v, want false", got["paused"])
	}
}
