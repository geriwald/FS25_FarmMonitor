package main

// AutoDrive trajectory recordings written by the mod's recorder
// (FS25_FarmMonitor/ADRecorder.lua) into recordings/: one CSV and one JSON
// header per drive, the header written last, so a pair is complete only once
// its .json exists. Spec: docs/specs/2026-12-02-ad-trajectory-recorder-design.md.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const recordingsDir = "recordings"

// recorderStatusFile is rewritten by the mod on each recorder state change
// and every second while a vehicle is armed; its change is announced on
// /api/events as "recorder".
const recorderStatusFile = "recordings/status.json"

// recordingNameRe is the only accepted file stem: the mod's
// <date>_<time>_<label> names. Anything else is a 404, which also keeps
// "../" out of the download routes.
var recordingNameRe = regexp.MustCompile(`^[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{6}_[A-Za-z0-9_-]{1,48}$`)

func validRecordingName(name string) bool { return recordingNameRe.MatchString(name) }

type recordingSummary struct {
	Name       string `json:"name"`
	Label      string `json:"label"`
	Vehicle    string `json:"vehicle"`
	StartedAt  string `json:"startedAt"`
	DurationMs int64  `json:"durationMs"`
	Samples    int64  `json:"samples"`
	EndReason  string `json:"endReason"`
	CsvBytes   int64  `json:"csvBytes"`
}

type cachedHeader struct {
	mtime   time.Time
	summary recordingSummary
}

// recordingsStore lists the complete pairs, re-reading a header only when
// its modification time changes (a header holds every route's waypoints).
type recordingsStore struct {
	dir   string
	mu    sync.Mutex
	cache map[string]cachedHeader
}

func newRecordingsStore(dataDir string) *recordingsStore {
	return &recordingsStore{dir: filepath.Join(dataDir, recordingsDir), cache: map[string]cachedHeader{}}
}

func (s *recordingsStore) summary(name string, info os.FileInfo) (recordingSummary, bool) {
	s.mu.Lock()
	c, ok := s.cache[name]
	s.mu.Unlock()
	if ok && c.mtime.Equal(info.ModTime()) {
		return c.summary, true
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, name+".json"))
	if err != nil {
		return recordingSummary{}, false
	}
	var h struct {
		Label      string `json:"label"`
		StartedAt  string `json:"startedAt"`
		DurationMs int64  `json:"durationMs"`
		Samples    int64  `json:"samples"`
		EndReason  string `json:"endReason"`
		Vehicle    struct {
			Name string `json:"name"`
		} `json:"vehicle"`
	}
	if err := json.Unmarshal(raw, &h); err != nil {
		return recordingSummary{}, false
	}
	sum := recordingSummary{Name: name, Label: h.Label, Vehicle: h.Vehicle.Name, StartedAt: h.StartedAt,
		DurationMs: h.DurationMs, Samples: h.Samples, EndReason: h.EndReason}
	s.mu.Lock()
	s.cache[name] = cachedHeader{mtime: info.ModTime(), summary: sum}
	s.mu.Unlock()
	return sum, true
}

// list gives the complete pairs, newest first.
func (s *recordingsStore) list() []recordingSummary {
	out := []recordingSummary{}
	entries, err := os.ReadDir(s.dir)
	if err != nil {
		return out
	}
	for _, e := range entries {
		name, isJSON := strings.CutSuffix(e.Name(), ".json")
		if !isJSON || !validRecordingName(name) {
			continue
		}
		csv, err := os.Stat(filepath.Join(s.dir, name+".csv"))
		if err != nil {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		sum, ok := s.summary(name, info)
		if !ok {
			continue
		}
		sum.CsvBytes = csv.Size()
		out = append(out, sum)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name > out[j].Name })
	return out
}

func (s *recordingsStore) handleList(w http.ResponseWriter, r *http.Request) {
	var status json.RawMessage = []byte("null")
	if raw, err := os.ReadFile(filepath.Join(s.dir, "status.json")); err == nil && json.Valid(raw) {
		status = raw
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(struct {
		Status     json.RawMessage    `json:"status"`
		Recordings []recordingSummary `json:"recordings"`
	}{status, s.list()})
}

// handleFile serves <name>.csv or <name>.json of a recording as a download.
func (s *recordingsStore) handleFile(w http.ResponseWriter, r *http.Request) {
	file := r.PathValue("file")
	name, ext := file, ""
	if n, ok := strings.CutSuffix(file, ".csv"); ok {
		name, ext = n, ".csv"
	} else if n, ok := strings.CutSuffix(file, ".json"); ok {
		name, ext = n, ".json"
	}
	if ext == "" || !validRecordingName(name) {
		http.NotFound(w, r)
		return
	}
	data, err := os.ReadFile(filepath.Join(s.dir, name+ext))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ctype := "text/csv; charset=utf-8"
	if ext == ".json" {
		ctype = "application/json"
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, name+ext))
	w.Header().Set("Cache-Control", "no-store")
	w.Write(data)
}

// registerRecordings adds GET /api/recordings and the two download routes.
// All are read-only, so guardWrites is not involved.
func registerRecordings(mux *http.ServeMux, dataDir string) {
	s := newRecordingsStore(dataDir)
	mux.HandleFunc("GET /api/recordings", s.handleList)
	mux.HandleFunc("GET /api/recordings/{file}", s.handleFile)
}

// watchRecorderStatus watches the recorder's status file and announces each
// change as the named event "recorder".
func watchRecorderStatus(dataDir string, every time.Duration) namedBroker {
	b := newBroker()
	go watchFiles([]string{filepath.Join(dataDir, recorderStatusFile)}, every, b)
	return namedBroker{"recorder", b}
}
