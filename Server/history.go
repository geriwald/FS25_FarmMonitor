package main

// History recorder: appends a record to <historyDir>/<savegameId>/<source>.jsonl
// whenever the meaningful part of an export changes, at most once per game
// hour and per source. The on-disk format is the one of the former Python
// recorder (fs25-farm-history), so files written by either can be read here.

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	historyPollInterval      = 30 * time.Second
	historyRetentionInterval = 24 * time.Hour
	historyDefaultKeepDays   = 365
	historyUnsavedIdle       = 7 * 24 * time.Hour
)

type historySource struct {
	name    string
	file    string
	extract func(doc map[string]any) any
}

// The order matters only for readability of the logs; farm comes first
// because it provides the game time of every record.
var historySources = []historySource{
	{"farm", "farm.json", func(d map[string]any) any { return d["farm"] }},
	{"fields", "fields.json", historyOwnedFields},
	{"silos", "silos.json", func(d map[string]any) any { return d["silos"] }},
	{"husbandries", "husbandries.json", func(d map[string]any) any { return d["husbandries"] }},
	{"productions", "productions.json", func(d map[string]any) any { return d["productions"] }},
	{"weather", "weather.json", func(d map[string]any) any {
		return map[string]any{"current": d["current"], "gameTime": d["gameTime"]}
	}},
	{"goods", "goods.json", historyGoodsPrices},
}

func historySourceByName(name string) (historySource, bool) {
	for _, s := range historySources {
		if s.name == name {
			return s, true
		}
	}
	return historySource{}, false
}

// Lua serialises empty arrays as {}, so a list field may arrive as an object.
func asList(v any) []any {
	l, _ := v.([]any)
	return l
}

func historyOwnedFields(doc map[string]any) any {
	fields := []any{}
	for _, f := range asList(doc["fields"]) {
		m, ok := f.(map[string]any)
		if !ok || m["owned"] != true {
			continue
		}
		kept := make(map[string]any, len(m))
		for k, v := range m {
			if k != "polygon" && k != "cx" && k != "cz" {
				kept[k] = v
			}
		}
		fields = append(fields, kept)
	}
	return fields
}

// historyGoodsPrices keeps, per fill type, the best current selling price.
// goods.json lists its stations sorted by price, best first. Stock quantities
// are left out because the silos source already records them.
func historyGoodsPrices(doc map[string]any) any {
	goods, ok := doc["goods"]
	if !ok {
		return nil
	}
	out := []any{}
	for _, g := range asList(goods) {
		m, ok := g.(map[string]any)
		if !ok {
			continue
		}
		entry := map[string]any{"fillType": m["fillType"]}
		if stations := asList(m["sellingStations"]); len(stations) > 0 {
			if best, ok := stations[0].(map[string]any); ok {
				entry["bestPrice"] = best["price"]
				entry["bestStation"] = best["name"]
				entry["trend"] = best["trend"]
			}
		}
		out = append(out, entry)
	}
	return out
}

// ---------------------------------------------------------------------------
// Records and game time
// ---------------------------------------------------------------------------

type historyRecord struct {
	RecordedAt string         `json:"recordedAt"`
	ExportedAt any            `json:"exportedAt"`
	GameTime   map[string]any `json:"gameTime"`
	Data       any            `json:"data"`
}

func decodeJSON(data []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	return dec.Decode(v)
}

func num(v any) (float64, bool) {
	switch n := v.(type) {
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	case float64:
		return n, true
	case int:
		return float64(n), true
	}
	return 0, false
}

type gameTimeKey struct {
	day, hour, minute float64
	hasDay            bool
}

func gameKey(gt map[string]any) gameTimeKey {
	var k gameTimeKey
	k.day, k.hasDay = num(gt["monotonicDay"])
	k.hour, _ = num(gt["hour"])
	k.minute, _ = num(gt["minute"])
	return k
}

func (a gameTimeKey) less(b gameTimeKey) bool {
	if a.day != b.day {
		return a.day < b.day
	}
	if a.hour != b.hour {
		return a.hour < b.hour
	}
	return a.minute < b.minute
}

// historyHour names the game hour a record belongs to. Without any game time
// the real hour of the record stands in for it.
func historyHour(gt map[string]any, recordedAt string) string {
	if h, ok := num(gt["hour"]); ok {
		if d, ok := num(gt["monotonicDay"]); ok {
			return fmt.Sprintf("d%g h%g", d, h)
		}
		p, okP := num(gt["period"])
		d, okD := num(gt["dayInPeriod"])
		if okP && okD {
			return fmt.Sprintf("p%g d%g h%g", p, d, h)
		}
	}
	if len(recordedAt) >= 13 {
		return "r" + recordedAt[:13]
	}
	return "r" + recordedAt
}

func payloadDigest(v any) string {
	data, _ := json.Marshal(v)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// safeHistoryName rejects anything that could leave the history folder.
func safeHistoryName(name string) bool {
	return name != "" && name != "." && name != ".." &&
		!strings.ContainsAny(name, `/\`) && !strings.Contains(name, "..") && len(name) <= 200
}

// ---------------------------------------------------------------------------
// Recorder
// ---------------------------------------------------------------------------

type historyCachedDoc struct {
	modTime time.Time
	doc     map[string]any
}

type historyLast struct {
	digest string
	hour   string
}

type historyRecorder struct {
	sourceDir string
	outDir    string
	now       func() time.Time

	docs map[string]historyCachedDoc // file name -> last parsed content
	last map[[2]string]historyLast   // (savegameId, source) -> last record

	mu       sync.Mutex
	savegame string
}

func newHistoryRecorder(sourceDir, outDir string) *historyRecorder {
	return &historyRecorder{
		sourceDir: sourceDir,
		outDir:    outDir,
		now:       time.Now,
		docs:      map[string]historyCachedDoc{},
		last:      map[[2]string]historyLast{},
	}
}

func (r *historyRecorder) currentSavegame() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.savegame
}

// readDoc returns the parsed export, re-reading it only when its modification
// time changed. A missing or half-written file gives nil.
func (r *historyRecorder) readDoc(file string) map[string]any {
	path := filepath.Join(r.sourceDir, file)
	info, err := os.Stat(path)
	if err != nil {
		delete(r.docs, file)
		return nil
	}
	if c, ok := r.docs[file]; ok && c.modTime.Equal(info.ModTime()) {
		return c.doc
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var doc map[string]any
	if err := decodeJSON(data, &doc); err != nil {
		// Probably being written by the game: keep the last good version.
		return r.docs[file].doc
	}
	r.docs[file] = historyCachedDoc{modTime: info.ModTime(), doc: doc}
	return doc
}

// poll reads every source once and appends the changed ones. It returns the
// number of records written.
func (r *historyRecorder) poll() int {
	docs := make(map[string]map[string]any, len(historySources))
	for _, s := range historySources {
		docs[s.name] = r.readDoc(s.file)
	}

	gameTime, _ := docs["farm"]["gameTime"].(map[string]any)
	if gameTime == nil {
		gameTime, _ = docs["weather"]["gameTime"].(map[string]any)
	}

	// weather.json carries no savegameId: borrow it from a source that has one.
	current := "unknown"
	for _, s := range historySources {
		if id := savegameIDOf(docs[s.name]); id != "" {
			current = id
			break
		}
	}
	r.mu.Lock()
	r.savegame = current
	r.mu.Unlock()

	recordedAt := r.now().Format("2006-01-02T15:04:05")
	hour := historyHour(gameTime, recordedAt)
	written := 0
	for _, s := range historySources {
		doc := docs[s.name]
		if doc == nil {
			continue
		}
		savegame := savegameIDOf(doc)
		if savegame == "" {
			savegame = current
		}
		if !safeHistoryName(savegame) {
			log.Printf("[history] ignoring unsafe savegame ID %q", savegame)
			continue
		}
		payload := s.extract(doc)
		if payload == nil {
			continue
		}

		key := [2]string{savegame, s.name}
		path := filepath.Join(r.outDir, savegame, s.name+".jsonl")
		last, ok := r.last[key]
		if !ok {
			last = readLastHistory(path)
		}
		digest := payloadDigest(payload)
		if digest == last.digest || hour == last.hour {
			r.last[key] = last
			continue
		}

		rec := historyRecord{RecordedAt: recordedAt, ExportedAt: doc["timestamp"], GameTime: gameTime, Data: payload}
		if err := appendHistory(path, rec); err != nil {
			log.Printf("[history] cannot write %s: %v", path, err)
			continue
		}
		r.last[key] = historyLast{digest: digest, hour: hour}
		written++
	}
	return written
}

func savegameIDOf(doc map[string]any) string {
	switch v := doc["savegameId"].(type) {
	case string:
		return v
	case json.Number:
		return v.String()
	}
	return ""
}

func appendHistory(path string, rec historyRecord) error {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(rec); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0644)
	if err != nil {
		return err
	}
	_, err = f.Write(buf.Bytes())
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}

// readLastHistory returns the digest and game hour of the last valid record
// of a file, so that a restart neither duplicates it nor breaks the throttle.
func readLastHistory(path string) historyLast {
	f, err := os.Open(path)
	if err != nil {
		return historyLast{}
	}
	defer f.Close()
	if info, err := f.Stat(); err == nil && info.Size() > 1_000_000 {
		f.Seek(info.Size()-1_000_000, io.SeekStart)
	}
	data, _ := io.ReadAll(f)
	lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
	for i := len(lines) - 1; i >= 0; i-- {
		var rec historyRecord
		if decodeJSON(lines[i], &rec) == nil && rec.Data != nil {
			return historyLast{digest: payloadDigest(rec.Data), hour: historyHour(rec.GameTime, rec.RecordedAt)}
		}
	}
	return historyLast{}
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

// readHistory returns the records of one source in game-time order, without
// adjacent duplicates. When a record lacks a monotonic day, the whole series
// is ordered by real time instead. fromDay and toDay are inclusive.
func readHistory(dir, savegameID, source string, fromDay, toDay *int) ([]historyRecord, error) {
	if !safeHistoryName(savegameID) {
		return nil, fmt.Errorf("invalid savegame ID %q", savegameID)
	}
	if _, ok := historySourceByName(source); !ok {
		return nil, fmt.Errorf("unknown history source %q", source)
	}
	f, err := os.Open(filepath.Join(dir, savegameID, source+".jsonl"))
	if errors.Is(err, os.ErrNotExist) {
		return []historyRecord{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()

	records := []historyRecord{}
	allHaveDay := true
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
	for sc.Scan() {
		var rec historyRecord
		if decodeJSON(sc.Bytes(), &rec) != nil {
			continue
		}
		k := gameKey(rec.GameTime)
		if fromDay != nil || toDay != nil {
			if !k.hasDay || (fromDay != nil && k.day < float64(*fromDay)) || (toDay != nil && k.day > float64(*toDay)) {
				continue
			}
		}
		allHaveDay = allHaveDay && k.hasDay
		records = append(records, rec)
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}

	if allHaveDay {
		sort.SliceStable(records, func(i, j int) bool {
			return gameKey(records[i].GameTime).less(gameKey(records[j].GameTime))
		})
	} else {
		sort.SliceStable(records, func(i, j int) bool { return records[i].RecordedAt < records[j].RecordedAt })
	}

	out := records[:0]
	var prev string
	for _, rec := range records {
		id := payloadDigest([]any{rec.GameTime, rec.Data})
		if len(out) > 0 && id == prev {
			continue
		}
		out = append(out, rec)
		prev = id
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

// applyHistoryRetention removes, per savegame, the records older than
// keepDays game days before the newest day of that savegame. Savegame folders
// named *_unsaved are deleted once no file in them changed for unsavedIdle.
func applyHistoryRetention(dir string, keepDays int, unsavedIdle time.Duration, now time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		sgDir := filepath.Join(dir, e.Name())
		files, _ := filepath.Glob(filepath.Join(sgDir, "*.jsonl"))

		if strings.HasSuffix(e.Name(), "_unsaved") {
			var newest time.Time
			for _, p := range files {
				if info, err := os.Stat(p); err == nil && info.ModTime().After(newest) {
					newest = info.ModTime()
				}
			}
			if now.Sub(newest) > unsavedIdle {
				if err := os.RemoveAll(sgDir); err != nil {
					log.Printf("[history] cannot delete %s: %v", sgDir, err)
				}
			}
			continue
		}

		maxDay, found := 0.0, false
		for _, p := range files {
			forEachHistoryLine(p, func(_ []byte, k gameTimeKey) {
				if k.hasDay && (!found || k.day > maxDay) {
					maxDay, found = k.day, true
				}
			})
		}
		if !found {
			continue
		}
		limit := maxDay - float64(keepDays)
		for _, p := range files {
			pruneHistoryFile(p, limit)
		}
	}
}

func forEachHistoryLine(path string, fn func(line []byte, k gameTimeKey)) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
	for sc.Scan() {
		var rec historyRecord
		var k gameTimeKey
		if decodeJSON(sc.Bytes(), &rec) == nil {
			k = gameKey(rec.GameTime)
		}
		fn(sc.Bytes(), k)
	}
}

// pruneHistoryFile drops the records whose day is at or before limit. Lines
// without a day are kept, because their age is unknown. The file is
// rewritten only when something is dropped, through a temporary file.
func pruneHistoryFile(path string, limit float64) {
	var kept bytes.Buffer
	dropped := false
	forEachHistoryLine(path, func(line []byte, k gameTimeKey) {
		if k.hasDay && k.day <= limit {
			dropped = true
			return
		}
		kept.Write(line)
		kept.WriteByte('\n')
	})
	if !dropped {
		return
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, kept.Bytes(), 0644); err != nil {
		log.Printf("[history] cannot prune %s: %v", path, err)
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		log.Printf("[history] cannot prune %s: %v", path, err)
		os.Remove(tmp)
	}
}

// ---------------------------------------------------------------------------
// Startup and HTTP
// ---------------------------------------------------------------------------

type historyConfig struct {
	Enabled   bool
	Dir       string
	SourceDir string
	KeepDays  int
}

// resolveHistoryEnabled decides whether the recorder runs: an explicit
// -history flag wins, then history.enabled in settings.json, and the history
// is on when neither says otherwise.
func resolveHistoryEnabled(explicit, flagValue bool, s *historySettings) bool {
	if explicit {
		return flagValue
	}
	if s != nil && s.Enabled != nil {
		return *s.Enabled
	}
	return true
}

func defaultHistoryDir() string {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(configDir, "FS25_FarmMonitor", "history")
}

// startHistory runs the recorder in the background and returns it, or
// returns nil without touching the disk when history is off.
func startHistory(cfg historyConfig) *historyRecorder {
	if !cfg.Enabled || cfg.Dir == "" {
		return nil
	}
	keep := cfg.KeepDays
	if keep <= 0 {
		keep = historyDefaultKeepDays
	}
	rec := newHistoryRecorder(cfg.SourceDir, cfg.Dir)
	log.Printf("[history] recording to %s (keeping %d game days)", cfg.Dir, keep)
	// Retention and recording share one goroutine, so a file is never pruned
	// while a record is being appended to it. The first pass runs before
	// returning, so the current state is recorded at startup.
	applyHistoryRetention(cfg.Dir, keep, historyUnsavedIdle, time.Now())
	rec.poll()
	go func() {
		nextRetention := time.Now().Add(historyRetentionInterval)
		for {
			time.Sleep(historyPollInterval)
			if !time.Now().Before(nextRetention) {
				applyHistoryRetention(cfg.Dir, keep, historyUnsavedIdle, time.Now())
				nextRetention = time.Now().Add(historyRetentionInterval)
			}
			rec.poll()
		}
	}()
	return rec
}

// handleHistory serves GET /api/history/{source}?savegameId=&fromDay=&toDay=.
// savegameId defaults to the savegame currently being recorded.
func handleHistory(dir string, rec *historyRecorder) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if rec == nil {
			http.Error(w, "history is disabled (start the server with -history)", http.StatusNotFound)
			return
		}
		q := r.URL.Query()
		savegame := q.Get("savegameId")
		if savegame == "" {
			savegame = rec.currentSavegame()
		}
		var from, to *int
		for name, dst := range map[string]**int{"fromDay": &from, "toDay": &to} {
			if v := q.Get(name); v != "" {
				n, err := strconv.Atoi(v)
				if err != nil {
					http.Error(w, "invalid "+name, http.StatusBadRequest)
					return
				}
				*dst = &n
			}
		}
		records, err := readHistory(dir, savegame, r.PathValue("source"), from, to)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		enc := json.NewEncoder(w)
		enc.SetEscapeHTML(false)
		enc.Encode(map[string]any{"savegameId": savegame, "source": r.PathValue("source"), "records": records})
	}
}
