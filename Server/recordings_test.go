package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Spec: docs/specs/2026-12-02-ad-trajectory-recorder-design.md, section 5
// and acceptance criteria 12 and 13.

const recA = "2026-12-02_153012_curve-R10"
const recB = "2026-12-02_160000_half"

func writeRecFile(t *testing.T, dir, name, content string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func recordingsFixture(t *testing.T) (string, *http.ServeMux) {
	t.Helper()
	data := t.TempDir()
	dir := filepath.Join(data, "recordings")
	writeRecFile(t, dir, recA+".csv", "t_ms,dt_ms\n0.00,16.00\n")
	writeRecFile(t, dir, recA+".json", `{"schema":"fm-ad-recording/1","label":"curve-R10","startedAt":"2026-12-02T15:30:12",`+
		`"durationMs":88140,"samples":5288,"endReason":"adStopped","vehicle":{"name":"Fendt 942"}}`)
	// A CSV still being written, without its header: not complete.
	writeRecFile(t, dir, recB+".csv", "t_ms\n")
	// The mod's own files and a stray file are not recordings.
	writeRecFile(t, dir, "status.json", `{"supported":true,"vehicles":[],"lastWritten":"`+recA+`","lastError":null}`)
	writeRecFile(t, dir, "index.json", `{"pairs":["`+recA+`"]}`)
	writeRecFile(t, dir, "notes.json", `{}`)
	mux := http.NewServeMux()
	registerRecordings(mux, data)
	return data, mux
}

type recordingsResponse struct {
	Status     map[string]any `json:"status"`
	Recordings []struct {
		Name       string `json:"name"`
		Label      string `json:"label"`
		Vehicle    string `json:"vehicle"`
		StartedAt  string `json:"startedAt"`
		DurationMs int64  `json:"durationMs"`
		Samples    int64  `json:"samples"`
		EndReason  string `json:"endReason"`
		CsvBytes   int64  `json:"csvBytes"`
	} `json:"recordings"`
}

func getRecordings(t *testing.T, mux *http.ServeMux) recordingsResponse {
	t.Helper()
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/recordings", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	var resp recordingsResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("body %q: %v", w.Body.String(), err)
	}
	return resp
}

// 12. Only complete pairs are listed, with the status file.
func TestRecordingsListsCompletePairsAndStatus(t *testing.T) {
	_, mux := recordingsFixture(t)
	resp := getRecordings(t, mux)
	if len(resp.Recordings) != 1 {
		t.Fatalf("recordings %+v, want only the complete pair", resp.Recordings)
	}
	r := resp.Recordings[0]
	if r.Name != recA || r.Label != "curve-R10" || r.Vehicle != "Fendt 942" || r.StartedAt != "2026-12-02T15:30:12" ||
		r.DurationMs != 88140 || r.Samples != 5288 || r.EndReason != "adStopped" {
		t.Errorf("summary %+v", r)
	}
	if r.CsvBytes != int64(len("t_ms,dt_ms\n0.00,16.00\n")) {
		t.Errorf("csvBytes %d", r.CsvBytes)
	}
	if resp.Status["supported"] != true || resp.Status["lastWritten"] != recA {
		t.Errorf("status %+v, want the status file as is", resp.Status)
	}
}

func TestRecordingsWithoutFolderIsEmpty(t *testing.T) {
	mux := http.NewServeMux()
	registerRecordings(mux, t.TempDir())
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/recordings", nil))
	if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"status":null,"recordings":[]}` {
		t.Fatalf("got %d %s", w.Code, w.Body.String())
	}
}

// The newest recording first; a header is re-read only when it changes.
func TestRecordingsNewestFirstAndHeaderCache(t *testing.T) {
	data, mux := recordingsFixture(t)
	dir := filepath.Join(data, "recordings")
	writeRecFile(t, dir, recB+".json", `{"label":"half","samples":10}`)
	resp := getRecordings(t, mux)
	if len(resp.Recordings) != 2 || resp.Recordings[0].Name != recB {
		t.Fatalf("order %+v, want the newest first", resp.Recordings)
	}
	header := filepath.Join(dir, recB+".json")
	info, _ := os.Stat(header)
	writeRecFile(t, dir, recB+".json", `{"label":"half","samples":99}`)
	_ = os.Chtimes(header, info.ModTime(), info.ModTime())
	if got := getRecordings(t, mux).Recordings[0].Samples; got != 10 {
		t.Errorf("samples %d: an unchanged mtime keeps the cached summary", got)
	}
	later := info.ModTime().Add(2 * time.Second)
	_ = os.Chtimes(header, later, later)
	if got := getRecordings(t, mux).Recordings[0].Samples; got != 99 {
		t.Errorf("samples %d: a new mtime re-reads the header", got)
	}
}

// 13. Downloads: attachment for the pair's files, 404 for anything else.
func TestRecordingDownloads(t *testing.T) {
	_, mux := recordingsFixture(t)
	for _, c := range []struct{ file, ctype, body string }{
		{recA + ".csv", "text/csv", "t_ms,dt_ms\n0.00,16.00\n"},
		{recA + ".json", "application/json", `"samples":5288`},
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/recordings/"+c.file, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s: status %d", c.file, w.Code)
		}
		if cd := w.Header().Get("Content-Disposition"); cd != `attachment; filename="`+c.file+`"` {
			t.Errorf("%s: Content-Disposition %q", c.file, cd)
		}
		if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, c.ctype) {
			t.Errorf("%s: Content-Type %q", c.file, ct)
		}
		if body, _ := io.ReadAll(w.Body); !strings.Contains(string(body), c.body) {
			t.Errorf("%s: body %q", c.file, body)
		}
	}
	for _, bad := range []string{
		"status.json", "index.json", "notes.json",
		recA + ".txt", recA, "2026-12-02_153012_.csv", "x" + recA + ".csv",
		"..%2Fstatus.json", "..%2F..%2Fsecret.csv", "%2E%2E%2Frecordings%2F" + recA + ".csv",
		"2026-12-02_153012_" + strings.Repeat("a", 49) + ".csv",
		"2026-12-02_999999_missing.csv",
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/recordings/"+bad, nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("%s: status %d, want 404", bad, w.Code)
		}
	}
}

func TestRecordingNamePattern(t *testing.T) {
	for _, ok := range []string{recA, "2026-12-02_153012_same_2", "2026-12-02_153012_" + strings.Repeat("a", 48)} {
		if !validRecordingName(ok) {
			t.Errorf("%q should be valid", ok)
		}
	}
	for _, bad := range []string{"", "../" + recA, recA + "/x", "2026-12-02_153012_a.b", "2026-12-2_153012_a", "status"} {
		if validRecordingName(bad) {
			t.Errorf("%q should be refused", bad)
		}
	}
}

// The status file's change is announced on /api/events as "recorder".
func TestRecorderStatusIsWatched(t *testing.T) {
	data := t.TempDir()
	dir := filepath.Join(data, "recordings")
	writeRecFile(t, dir, "status.json", `{}`)
	nb := watchRecorderStatus(data, 20*time.Millisecond)
	if nb.name != "recorder" {
		t.Fatalf("event name %q", nb.name)
	}
	ch := nb.b.subscribe()
	defer nb.b.unsubscribe(ch)
	// Touched again until seen: the watcher takes its first mtime in its own goroutine.
	deadline := time.After(2 * time.Second)
	for i := 1; ; i++ {
		later := time.Now().Add(time.Duration(i) * time.Second)
		_ = os.Chtimes(filepath.Join(dir, "status.json"), later, later)
		select {
		case <-ch:
			return
		case <-time.After(50 * time.Millisecond):
		case <-deadline:
			t.Fatal("no recorder event after the status changed")
		}
	}
}
