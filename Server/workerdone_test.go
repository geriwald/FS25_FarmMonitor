package main

// Worker done (spec docs/specs/2026-11-29-worker-done-signal-design.md):
// a game worker's stop, at rest and inside one of the player's fields.

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func inField53(x, z float64) (int, bool) { // a field from x 0..100, z 0..100
	if x >= 0 && x <= 100 && z >= 0 && z <= 100 {
		return 53, true
	}
	return 0, false
}

func stopped(seq int, reason string) *aiStop {
	return &aiStop{Reason: reason, Worker: "Alex", Job: "fieldWork", Seq: seq}
}

func TestWorkerDoneFinishedInFieldAtRest(t *testing.T) {
	tr := newWorkerDoneTracker()
	now := time.Unix(1000, 0)
	tr.update([]workerVehicle{{ID: "7", X: 50, Z: 50, Speed: 0, AIStop: stopped(1, "finished")}}, inField53, now)
	got := tr.list()
	if len(got) != 1 {
		t.Fatalf("want one entry, got %v", got)
	}
	e := got[0]
	if e.VehicleID != "7" || e.Field != 53 || e.Kind != "finished" || e.Reason != "finished" || e.Worker != "Alex" || !e.At.Equal(now) {
		t.Fatalf("entry %+v", e)
	}
}

func TestWorkerDoneProblemKind(t *testing.T) {
	tr := newWorkerDoneTracker()
	tr.update([]workerVehicle{{ID: "7", X: 50, Z: 50, AIStop: stopped(1, "outOfFuel")}}, inField53, time.Now())
	if got := tr.list(); len(got) != 1 || got[0].Kind != "problem" {
		t.Fatalf("want a problem entry, got %v", got)
	}
}

func TestWorkerDoneNoEntry(t *testing.T) {
	cases := map[string]workerVehicle{
		"stopped by the player": {ID: "7", X: 50, Z: 50, AIStop: stopped(1, "stoppedByUser")},
		"outside every field":   {ID: "7", X: 500, Z: 500, AIStop: stopped(1, "finished")},
		"still moving":          {ID: "7", X: 50, Z: 50, Speed: 12, AIStop: stopped(1, "finished")},
		"worker still driving":  {ID: "7", X: 50, Z: 50, AIActive: true, AIStop: stopped(1, "finished")},
		"never stopped":         {ID: "7", X: 50, Z: 50},
	}
	for name, v := range cases {
		tr := newWorkerDoneTracker()
		tr.update([]workerVehicle{v}, inField53, time.Now())
		if got := tr.list(); len(got) != 0 {
			t.Errorf("%s: want none, got %v", name, got)
		}
	}
}

func TestWorkerDoneOneEntryPerStop(t *testing.T) {
	tr := newWorkerDoneTracker()
	v := workerVehicle{ID: "7", X: 50, Z: 50, AIStop: stopped(1, "finished")}
	first := time.Unix(1000, 0)
	tr.update([]workerVehicle{v}, inField53, first)
	tr.update([]workerVehicle{v}, inField53, first.Add(time.Minute))
	got := tr.list()
	if len(got) != 1 || !got[0].At.Equal(first) {
		t.Fatalf("the same stop twice must stay one entry from its first sight, got %v", got)
	}
	// An acknowledged stop does not come back while its seq is unchanged.
	tr.ack("7")
	tr.update([]workerVehicle{v}, inField53, first.Add(2*time.Minute))
	if got := tr.list(); len(got) != 0 {
		t.Fatalf("acknowledged stop came back: %v", got)
	}
}

func TestWorkerDoneClears(t *testing.T) {
	base := workerVehicle{ID: "7", X: 50, Z: 50, AIStop: stopped(1, "finished")}
	moved := base
	moved.X = 56
	small := base
	small.X = 53
	driving := base
	driving.AIActive = true
	for name, c := range map[string]struct {
		next  workerVehicle
		clear bool
	}{
		"moved more than 5 m": {moved, true},
		"moved less than 5 m": {small, false},
		"worker drives again": {driving, true},
	} {
		tr := newWorkerDoneTracker()
		tr.update([]workerVehicle{base}, inField53, time.Now())
		tr.update([]workerVehicle{c.next}, inField53, time.Now())
		if got := len(tr.list()) == 0; got != c.clear {
			t.Errorf("%s: cleared=%v, want %v", name, got, c.clear)
		}
	}
	tr := newWorkerDoneTracker()
	tr.update([]workerVehicle{base}, inField53, time.Now())
	tr.update(nil, inField53, time.Now())
	if len(tr.list()) != 0 {
		t.Error("a vehicle gone from the export (sold) clears its entry")
	}
}

func TestWorkerDoneNewStopAfterAck(t *testing.T) {
	tr := newWorkerDoneTracker()
	tr.update([]workerVehicle{{ID: "7", X: 50, Z: 50, AIStop: stopped(1, "finished")}}, inField53, time.Now())
	tr.ack("7")
	tr.update([]workerVehicle{{ID: "7", X: 50, Z: 50, AIStop: stopped(2, "outOfFill")}}, inField53, time.Now())
	if got := tr.list(); len(got) != 1 || got[0].Reason != "outOfFill" {
		t.Fatalf("a new stop after an acknowledgement gives a new entry, got %v", got)
	}
}

func TestFieldAtFromGroundAndFarmlands(t *testing.T) {
	// A 4 m terrain in 4×4 ground pixels and 2×2 farmland pixels: farmland 9
	// covers the top-left quarter, worked ground only in its top-left pixel.
	types := []byte{1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}
	farmland := []byte{9, 4, 4, 4}
	at := fieldAtGround(types, 4, farmland, 2, 4, map[int]bool{9: true, 4: true})
	if id, ok := at(-1.5, -1.5); !ok || id != 9 {
		t.Fatalf("on the worked ground of farmland 9: got %d %v", id, ok)
	}
	if _, ok := at(1.5, 1.5); ok {
		t.Fatal("no worked ground under the vehicle: not in a field")
	}
	notMine := fieldAtGround(types, 4, farmland, 2, 4, map[int]bool{4: true})
	if _, ok := notMine(-1.5, -1.5); ok {
		t.Fatal("a farmland that is not one of the player's fields does not count")
	}
}

func TestFieldAtFromPolygons(t *testing.T) {
	at := fieldAtPolygons([]fieldPolygonOwned{{FarmlandID: 53, Owned: true, X: []float64{0, 10, 10, 0}, Z: []float64{0, 0, 10, 10}},
		{FarmlandID: 54, Owned: false, X: []float64{20, 30, 30, 20}, Z: []float64{0, 0, 10, 10}}})
	if id, ok := at(5, 5); !ok || id != 53 {
		t.Fatalf("inside an owned field polygon: got %d %v", id, ok)
	}
	if _, ok := at(25, 5); ok {
		t.Fatal("inside a field the player does not own: not counted")
	}
}

func TestWorkerDoneRoutes(t *testing.T) {
	src, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`mux.HandleFunc("/api/worker-done", handleWorkerDone(wdt))`, `mux.HandleFunc("/api/worker-done/ack", handleWorkerDone(wdt))`, `go watchWorkerDone(dataDir, pfs, wdt)`} {
		if !strings.Contains(string(src), want) {
			t.Errorf("server.go lacks %s", want)
		}
	}
}

func TestWorkerDoneHandler(t *testing.T) {
	tr := newWorkerDoneTracker()
	tr.update([]workerVehicle{{ID: "7", X: 50, Z: 50, AIStop: stopped(1, "finished")}}, inField53, time.Now())
	h := handleWorkerDone(tr)
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/api/worker-done", nil))
	if !strings.Contains(rec.Body.String(), `"vehicleId":"7"`) || !strings.Contains(rec.Body.String(), `"field":53`) {
		t.Fatalf("GET body %s", rec.Body.String())
	}
	h(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/worker-done/ack?id=7", nil))
	if len(tr.list()) != 0 {
		t.Fatal("POST ack did not clear the entry")
	}
}
