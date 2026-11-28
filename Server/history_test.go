package main

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type historyFixture struct {
	t   *testing.T
	src string
	out string
	rec *historyRecorder
	now time.Time
}

func newHistoryFixture(t *testing.T) *historyFixture {
	t.Helper()
	root := t.TempDir()
	f := &historyFixture{
		t:   t,
		src: filepath.Join(root, "src"),
		out: filepath.Join(root, "out"),
		now: time.Date(2026, 11, 28, 19, 0, 0, 0, time.Local),
	}
	if err := os.MkdirAll(f.src, 0755); err != nil {
		t.Fatal(err)
	}
	f.rec = newHistoryRecorder(f.src, f.out)
	f.rec.now = func() time.Time { return f.now }
	return f
}

// write stores a source export. Each write gets a later modification time so
// the recorder sees it as new even within one filesystem timestamp tick.
func (f *historyFixture) write(name string, doc any) {
	f.t.Helper()
	data, err := json.Marshal(doc)
	if err != nil {
		f.t.Fatal(err)
	}
	f.writeRaw(name, string(data))
}

func (f *historyFixture) writeRaw(name, content string) {
	f.t.Helper()
	path := filepath.Join(f.src, name)
	if err := os.WriteFile(path, []byte(content), 0644); err != nil {
		f.t.Fatal(err)
	}
	f.now = f.now.Add(time.Second)
	if err := os.Chtimes(path, f.now, f.now); err != nil {
		f.t.Fatal(err)
	}
}

func (f *historyFixture) farm(day, hour, minute int, money float64) {
	f.write("farm.json", map[string]any{
		"timestamp": "t", "savegameId": "S",
		"farm":     map[string]any{"money": money},
		"gameTime": map[string]any{"monotonicDay": day, "hour": hour, "minute": minute},
	})
}

func (f *historyFixture) lines(savegame, source string) []map[string]any {
	f.t.Helper()
	file, err := os.Open(filepath.Join(f.out, savegame, source+".jsonl"))
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		f.t.Fatal(err)
	}
	defer file.Close()
	var out []map[string]any
	sc := bufio.NewScanner(file)
	for sc.Scan() {
		var m map[string]any
		if err := json.Unmarshal(sc.Bytes(), &m); err != nil {
			f.t.Fatalf("bad line %q: %v", sc.Text(), err)
		}
		out = append(out, m)
	}
	return out
}

func writeLines(t *testing.T, path string, lines ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0644); err != nil {
		t.Fatal(err)
	}
}

func money(r historyRecord) float64 {
	v, _ := r.Data.(map[string]any)["money"].(json.Number).Float64()
	return v
}

// ---------------------------------------------------------------------------
// Recording (ports of the Python recorder tests, plus the new rules)
// ---------------------------------------------------------------------------

func TestHistoryRecordsOnlyOwnedFieldsWithoutGeometry(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.write("fields.json", map[string]any{"timestamp": "t1", "savegameId": "S", "fields": []any{
		map[string]any{"id": "3", "owned": true, "fertPct": 0, "polygon": map[string]any{"x": []int{1}}, "cx": 1, "cz": 2},
		map[string]any{"id": "4", "owned": false, "fertPct": 0},
	}})
	f.rec.poll()

	got := f.lines("S", "fields")
	if len(got) != 1 {
		t.Fatalf("want 1 record, got %d", len(got))
	}
	data, _ := json.Marshal(got[0]["data"])
	if string(data) != `[{"fertPct":0,"id":"3","owned":true}]` {
		t.Errorf("data = %s", data)
	}
	gt := got[0]["gameTime"].(map[string]any)
	if gt["monotonicDay"] != 6.0 || gt["hour"] != 8.0 {
		t.Errorf("gameTime = %v", gt)
	}
	if got[0]["exportedAt"] != "t1" {
		t.Errorf("exportedAt = %v", got[0]["exportedAt"])
	}
}

func TestHistoryUnchangedPayloadWithNewTimestampIsNotRecorded(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.rec.poll()
	f.farm(6, 9, 0, 100)
	if n := f.rec.poll(); n != 0 {
		t.Errorf("poll wrote %d records, want 0", n)
	}
}

func TestHistoryChangedPayloadIsAppended(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.rec.poll()
	f.farm(6, 9, 0, 250)
	f.rec.poll()
	got := f.lines("S", "farm")
	if len(got) != 2 {
		t.Fatalf("want 2 records, got %d", len(got))
	}
	if got[1]["data"].(map[string]any)["money"] != 250.0 {
		t.Errorf("second record = %v", got[1]["data"])
	}
}

func TestHistoryRestartDoesNotDuplicateLastRecord(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.rec.poll()

	again := newHistoryRecorder(f.src, f.out)
	again.now = f.rec.now
	if n := again.poll(); n != 0 {
		t.Errorf("restarted recorder wrote %d records, want 0", n)
	}
}

func TestHistoryRestartKeepsTheHourThrottle(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.rec.poll()

	again := newHistoryRecorder(f.src, f.out)
	again.now = f.rec.now
	f.farm(6, 8, 30, 200)
	if n := again.poll(); n != 0 {
		t.Errorf("restarted recorder wrote %d records within the same game hour, want 0", n)
	}
}

func TestHistoryWeatherBorrowsSavegameID(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.write("weather.json", map[string]any{
		"timestamp": "t", "current": map[string]any{"temp": 12}, "hourly": []any{1, 2},
		"gameTime": map[string]any{"hour": 8, "minute": 0},
	})
	f.rec.poll()
	got := f.lines("S", "weather")
	if len(got) != 1 {
		t.Fatalf("want 1 weather record under S, got %d", len(got))
	}
	data, _ := json.Marshal(got[0]["data"])
	if string(data) != `{"current":{"temp":12},"gameTime":{"hour":8,"minute":0}}` {
		t.Errorf("weather data = %s", data)
	}
}

func TestHistoryHalfWrittenFileIsSkipped(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.writeRaw("silos.json", `{"savegameId": "S", "silos": [`)
	f.write("husbandries.json", map[string]any{"savegameId": "S", "husbandries": []any{map[string]any{"name": "Barn"}}})
	if n := f.rec.poll(); n != 2 {
		t.Errorf("poll wrote %d records, want 2 (farm and husbandries)", n)
	}
	if got := f.lines("S", "silos"); got != nil {
		t.Errorf("half-written silos.json produced %d records", len(got))
	}
}

func TestHistoryThrottlesEverySourceToOneRecordPerGameHour(t *testing.T) {
	f := newHistoryFixture(t)
	for minute := 0; minute < 60; minute += 10 {
		f.farm(6, 8, minute, float64(100+minute))
		f.write("productions.json", map[string]any{"savegameId": "S", "productions": []any{minute}})
		f.rec.poll()
	}
	if n := len(f.lines("S", "farm")); n != 1 {
		t.Errorf("farm: %d records in one game hour, want 1", n)
	}
	if n := len(f.lines("S", "productions")); n != 1 {
		t.Errorf("productions: %d records in one game hour, want 1", n)
	}

	f.farm(6, 9, 0, 500)
	f.rec.poll()
	got := f.lines("S", "productions")
	if len(got) != 2 {
		t.Fatalf("productions: %d records after the hour change, want 2", len(got))
	}
	// The record of the new hour holds the latest state, not the one from
	// the start of the previous hour.
	if got[1]["data"].([]any)[0] != 50.0 {
		t.Errorf("productions second record = %v, want [50]", got[1]["data"])
	}
}

func TestHistoryHourFallsBackToWeatherThenRealTime(t *testing.T) {
	f := newHistoryFixture(t)
	f.write("weather.json", map[string]any{"current": 1, "gameTime": map[string]any{"period": 8, "dayInPeriod": 1, "hour": 7, "minute": 10}})
	f.write("silos.json", map[string]any{"savegameId": "S", "silos": []any{1}})
	f.rec.poll()
	f.write("silos.json", map[string]any{"savegameId": "S", "silos": []any{2}})
	f.rec.poll()
	if n := len(f.lines("S", "silos")); n != 1 {
		t.Errorf("weather game hour: %d records, want 1", n)
	}

	g := newHistoryFixture(t)
	g.write("silos.json", map[string]any{"savegameId": "S", "silos": []any{1}})
	g.rec.poll()
	g.write("silos.json", map[string]any{"savegameId": "S", "silos": []any{2}})
	g.rec.poll()
	if n := len(g.lines("S", "silos")); n != 1 {
		t.Errorf("same real hour: %d records, want 1", n)
	}
	g.now = g.now.Add(time.Hour)
	g.write("silos.json", map[string]any{"savegameId": "S", "silos": []any{3}})
	g.rec.poll()
	if n := len(g.lines("S", "silos")); n != 2 {
		t.Errorf("next real hour: %d records, want 2", n)
	}
}

func TestHistoryGoodsKeepsOnlyBestPricePerFillType(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.write("goods.json", map[string]any{"savegameId": "S", "hasPSC": false, "goods": []any{
		map[string]any{
			"fillType": "WHEAT", "title": "Wheat", "totalLiters": 1000, "maxPrice": 0.5,
			"storageLocations": []any{map[string]any{"name": "Silo", "liters": 1000}},
			"sellingStations": []any{
				map[string]any{"name": "Mill", "price": 0.42, "value": 420, "trend": "CLIMBING"},
				map[string]any{"name": "Port", "price": 0.40, "value": 400, "trend": "FALLING"},
			},
		},
		map[string]any{"fillType": "STRAW", "totalLiters": 10, "sellingStations": []any{}},
	}})
	f.rec.poll()
	got := f.lines("S", "goods")
	if len(got) != 1 {
		t.Fatalf("want 1 goods record, got %d", len(got))
	}
	data, _ := json.Marshal(got[0]["data"])
	want := `[{"bestPrice":0.42,"bestStation":"Mill","fillType":"WHEAT","trend":"CLIMBING"},{"fillType":"STRAW"}]`
	if string(data) != want {
		t.Errorf("goods data = %s\nwant          %s", data, want)
	}
}

func TestHistorySavegameIDCannotEscapeTheHistoryFolder(t *testing.T) {
	f := newHistoryFixture(t)
	f.write("silos.json", map[string]any{"savegameId": "../evil", "silos": []any{1}})
	f.rec.poll()
	if _, err := os.Stat(filepath.Join(filepath.Dir(f.out), "evil")); err == nil {
		t.Fatal("recorder wrote outside the history folder")
	}
}

func TestHistoryOffCreatesNoFolder(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	startHistory(historyConfig{Enabled: false, Dir: f.out, SourceDir: f.src})
	if _, err := os.Stat(f.out); !os.IsNotExist(err) {
		t.Errorf("history folder exists with history off (err = %v)", err)
	}
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

func TestHistoryReadSortsByGameTimeAndDropsDuplicates(t *testing.T) {
	dir := t.TempDir()
	writeLines(t, filepath.Join(dir, "S", "farm.jsonl"),
		`{"recordedAt":"2026-11-26T10:00:00","exportedAt":"a","gameTime":{"monotonicDay":7,"hour":3,"minute":0},"data":{"money":3}}`,
		`{"recordedAt":"2026-11-26T10:05:00","exportedAt":"b","gameTime":{"monotonicDay":7,"hour":1,"minute":0},"data":{"money":1}}`,
		`{"recordedAt":"2026-11-26T10:06:00","exportedAt":"c","gameTime":{"monotonicDay":7,"hour":2,"minute":0},"data":{"money":2}}`,
		`{"recordedAt":"2026-11-26T10:07:00","exportedAt":"d","gameTime":{"monotonicDay":7,"hour":2,"minute":0},"data":{"money":2}}`,
		`not json`,
	)
	got, err := readHistory(dir, "S", "farm", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	var seq []float64
	for _, r := range got {
		seq = append(seq, money(r))
	}
	if len(seq) != 3 || seq[0] != 1 || seq[1] != 2 || seq[2] != 3 {
		t.Errorf("money sequence = %v, want [1 2 3]", seq)
	}
}

func TestHistoryReadFiltersByGameDay(t *testing.T) {
	dir := t.TempDir()
	writeLines(t, filepath.Join(dir, "S", "farm.jsonl"),
		`{"recordedAt":"r1","gameTime":{"monotonicDay":5,"hour":0},"data":{"money":5}}`,
		`{"recordedAt":"r2","gameTime":{"monotonicDay":6,"hour":0},"data":{"money":6}}`,
		`{"recordedAt":"r3","gameTime":{"monotonicDay":7,"hour":0},"data":{"money":7}}`,
	)
	from, to := 6, 6
	got, err := readHistory(dir, "S", "farm", &from, &to)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || money(got[0]) != 6 {
		t.Errorf("got %d records, want only day 6", len(got))
	}
}

func TestHistoryReadWithoutMonotonicDaySortsByRecordedAt(t *testing.T) {
	dir := t.TempDir()
	writeLines(t, filepath.Join(dir, "S", "silos.jsonl"),
		`{"recordedAt":"2026-11-26T10:05:00","gameTime":{"hour":9},"data":{"money":2}}`,
		`{"recordedAt":"2026-11-26T10:00:00","gameTime":{"hour":8},"data":{"money":1}}`,
	)
	got, err := readHistory(dir, "S", "silos", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || money(got[0]) != 1 {
		t.Errorf("records not in recordedAt order")
	}
}

func TestHistoryReadsPythonRecorderFiles(t *testing.T) {
	got, err := readHistory(filepath.Join("testdata", "history"), "FS25_Alpine.LS25_Alpine_2026-11-26", "husbandries", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) == 0 {
		t.Fatal("no records read from the Python recorder file")
	}
	for i := 1; i < len(got); i++ {
		a, b := gameKey(got[i-1].GameTime), gameKey(got[i].GameTime)
		if b.less(a) {
			t.Fatalf("record %d is out of game-time order", i)
		}
	}
	if _, ok := got[0].Data.([]any); !ok {
		t.Errorf("husbandries data is %T, want an array", got[0].Data)
	}
}

func TestHistoryReadRejectsPathTraversal(t *testing.T) {
	dir := t.TempDir()
	for _, bad := range [][2]string{{"../x", "farm"}, {"S", "../farm"}, {"S", "vehicles"}} {
		if _, err := readHistory(dir, bad[0], bad[1], nil, nil); err == nil {
			t.Errorf("readHistory(%q, %q) accepted", bad[0], bad[1])
		}
	}
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

func TestHistoryRetentionDropsOldGameDays(t *testing.T) {
	dir := t.TempDir()
	writeLines(t, filepath.Join(dir, "S", "farm.jsonl"),
		`{"recordedAt":"r1","gameTime":{"monotonicDay":1,"hour":0},"data":{"money":1}}`,
		`{"recordedAt":"r2","gameTime":{"monotonicDay":5,"hour":0},"data":{"money":5}}`,
		`{"recordedAt":"r3","gameTime":{"monotonicDay":10,"hour":0},"data":{"money":10}}`,
	)
	writeLines(t, filepath.Join(dir, "S", "silos.jsonl"),
		`{"recordedAt":"r4","gameTime":{"monotonicDay":3,"hour":0},"data":{"money":3}}`,
	)
	applyHistoryRetention(dir, 6, 7*24*time.Hour, time.Now())

	farm, _ := readHistory(dir, "S", "farm", nil, nil)
	if len(farm) != 2 || money(farm[0]) != 5 {
		t.Errorf("farm after retention = %d records, want days 5 and 10", len(farm))
	}
	// The newest day of the whole savegame (10) sets the limit, not the
	// newest day of each file.
	silos, _ := readHistory(dir, "S", "silos", nil, nil)
	if len(silos) != 0 {
		t.Errorf("silos after retention = %d records, want 0", len(silos))
	}
}

func TestHistoryRetentionDeletesIdleUnsavedFolders(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 28, 12, 0, 0, 0, time.Local)
	idle := filepath.Join(dir, "MapUS_unsaved", "farm.jsonl")
	fresh := filepath.Join(dir, "MapEU_unsaved", "farm.jsonl")
	saved := filepath.Join(dir, "MapAS_2026-11-01", "farm.jsonl")
	for _, p := range []string{idle, fresh, saved} {
		writeLines(t, p, `{"recordedAt":"r","gameTime":null,"data":{}}`)
	}
	old := now.Add(-8 * 24 * time.Hour)
	os.Chtimes(idle, old, old)
	os.Chtimes(saved, old, old)
	os.Chtimes(fresh, now, now)

	applyHistoryRetention(dir, 365, 7*24*time.Hour, now)

	if _, err := os.Stat(filepath.Dir(idle)); !os.IsNotExist(err) {
		t.Error("idle _unsaved folder was kept")
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Error("recent _unsaved folder was deleted")
	}
	if _, err := os.Stat(saved); err != nil {
		t.Error("saved savegame folder was deleted")
	}
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

func TestHistoryHandler(t *testing.T) {
	f := newHistoryFixture(t)
	f.farm(6, 8, 0, 100)
	f.rec.poll()
	f.farm(7, 8, 0, 200)
	f.rec.poll()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/history/{source}", handleHistory(f.out, f.rec))
	get := func(url string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		return w
	}

	w := get("/api/history/farm?fromDay=7")
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var body struct {
		SavegameID string          `json:"savegameId"`
		Records    []historyRecord `json:"records"`
	}
	if err := decodeJSON(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.SavegameID != "S" || len(body.Records) != 1 || money(body.Records[0]) != 200 {
		t.Errorf("body = %+v", body)
	}

	if w := get("/api/history/vehicles"); w.Code != http.StatusBadRequest {
		t.Errorf("unknown source: status %d, want 400", w.Code)
	}
	if w := get("/api/history/farm?fromDay=x"); w.Code != http.StatusBadRequest {
		t.Errorf("bad fromDay: status %d, want 400", w.Code)
	}

	off := http.NewServeMux()
	off.HandleFunc("/api/history/{source}", handleHistory(f.out, nil))
	w = httptest.NewRecorder()
	off.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/history/farm", nil))
	if w.Code != http.StatusNotFound {
		t.Errorf("history off: status %d, want 404", w.Code)
	}
}

func TestHistoryEnabledByDefault(t *testing.T) {
	yes, no := true, false
	cases := []struct {
		name      string
		explicit  bool
		flagValue bool
		settings  *historySettings
		want      bool
	}{
		{"no flag, no settings", false, false, nil, true},
		{"no flag, settings without the key", false, false, &historySettings{}, true},
		{"no flag, settings on", false, false, &historySettings{Enabled: &yes}, true},
		{"no flag, settings off", false, false, &historySettings{Enabled: &no}, false},
		{"-history=false wins over settings", true, false, &historySettings{Enabled: &yes}, false},
		{"-history wins over settings off", true, true, &historySettings{Enabled: &no}, true},
	}
	for _, c := range cases {
		if got := resolveHistoryEnabled(c.explicit, c.flagValue, c.settings); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
