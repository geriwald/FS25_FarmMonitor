package main

// Worker done (spec docs/specs/2026-11-29-worker-done-signal-design.md): the
// server remembers that a game worker stopped, at rest, inside one of the
// player's fields, so every device shows the same signal until the vehicle
// moves, a worker drives it again, or the player acknowledges it.

import (
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

// aiStop is the mod's last worker stop for a vehicle (vehicles.json aiStop).
type aiStop struct {
	Reason string `json:"reason"`
	Worker string `json:"worker"`
	Job    string `json:"job"`
	Seq    int    `json:"seq"`
}

// workerVehicle is what the tracker reads of a vehicles.json entry.
type workerVehicle struct {
	ID       string  `json:"id"`
	X        float64 `json:"x"`
	Z        float64 `json:"z"`
	Speed    float64 `json:"speed"`
	AIActive bool    `json:"isAIActive"`
	AIStop   *aiStop `json:"aiStop"`
}

// workerDone is one signal: a worker's stop left a vehicle in a field.
type workerDone struct {
	VehicleID string    `json:"vehicleId"`
	Field     int       `json:"field"`
	Reason    string    `json:"reason"`
	Kind      string    `json:"kind"` // finished | problem
	Worker    string    `json:"worker"`
	Job       string    `json:"job"`
	At        time.Time `json:"at"`
	x, z      float64
	seq       int
}

const (
	workerRestKmh   = 0.5 // at rest under this speed
	workerMoveClear = 5.0 // metres moved that clear a signal
)

// workerStopKind: finished, problem, or "" for a stop that is no signal.
func workerStopKind(reason string) string {
	switch reason {
	case "stoppedByUser", "":
		return ""
	case "finished", "siloEmpty":
		return "finished"
	}
	return "problem"
}

type workerDoneTracker struct {
	mu      sync.Mutex
	entries map[string]*workerDone
	seen    map[string]int // last stop seq seen per vehicle, acknowledged or not
}

func newWorkerDoneTracker() *workerDoneTracker {
	return &workerDoneTracker{entries: map[string]*workerDone{}, seen: map[string]int{}}
}

// update reads one vehicles.json state; fieldAt gives the player's field
// (farmland number) under a world position.
func (t *workerDoneTracker) update(vs []workerVehicle, fieldAt func(x, z float64) (int, bool), now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	present := map[string]bool{}
	for _, v := range vs {
		present[v.ID] = true
		if e := t.entries[v.ID]; e != nil {
			if v.AIActive || math.Hypot(v.X-e.x, v.Z-e.z) > workerMoveClear {
				delete(t.entries, v.ID)
			}
		}
		if v.AIStop == nil || v.AIActive || v.AIStop.Seq == t.seen[v.ID] {
			continue
		}
		kind := workerStopKind(v.AIStop.Reason)
		if kind == "" || v.Speed >= workerRestKmh {
			continue
		}
		field, ok := fieldAt(v.X, v.Z)
		if !ok {
			continue
		}
		t.seen[v.ID] = v.AIStop.Seq
		t.entries[v.ID] = &workerDone{VehicleID: v.ID, Field: field, Reason: v.AIStop.Reason, Kind: kind,
			Worker: v.AIStop.Worker, Job: v.AIStop.Job, At: now, x: v.X, z: v.Z, seq: v.AIStop.Seq}
	}
	for id := range t.entries {
		if !present[id] {
			delete(t.entries, id)
		}
	}
}

func (t *workerDoneTracker) ack(vehicleID string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.entries, vehicleID)
}

func (t *workerDoneTracker) list() []workerDone {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]workerDone, 0, len(t.entries))
	for _, e := range t.entries {
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	return out
}

// fieldAtGround: the farmland under a position when its pixel is worked
// ground and the farmland is one of the player's fields (the /api/fields/mine
// source: own map fields and the fields the player made).
func fieldAtGround(types []byte, gSize int, farmland []byte, fSize int, terrainSize float64, mine map[int]bool) func(x, z float64) (int, bool) {
	return func(x, z float64) (int, bool) {
		if gSize == 0 || fSize == 0 || len(types) < gSize*gSize || len(farmland) < fSize*fSize {
			return 0, false
		}
		m := terrainSize / float64(gSize)
		gx, gy := int(math.Floor((x+terrainSize/2)/m)), int(math.Floor((z+terrainSize/2)/m))
		if gx < 0 || gy < 0 || gx >= gSize || gy >= gSize || types[gy*gSize+gx] == 0 {
			return 0, false
		}
		k := gSize / fSize
		id := farmland[(gy/k)*fSize+gx/k]
		if !pfHasFarmland(id) || !mine[int(id)] {
			return 0, false
		}
		return int(id), true
	}
}

type fieldPolygonOwned struct {
	FarmlandID int       `json:"farmlandId"`
	Owned      bool      `json:"owned"`
	X          []float64 `json:"-"`
	Z          []float64 `json:"-"`
}

// fieldAtPolygons: without worked-ground data, the owned map field polygons.
func fieldAtPolygons(fields []fieldPolygonOwned) func(x, z float64) (int, bool) {
	return func(x, z float64) (int, bool) {
		for _, f := range fields {
			if f.Owned && len(f.X) >= 3 && pointInPolygon(x, z, f.X, f.Z) {
				return f.FarmlandID, true
			}
		}
		return 0, false
	}
}

// workerFieldAt builds the field lookup from the data directory and the PF store.
func workerFieldAt(dataDir string, store *pfStore) func(x, z float64) (int, bool) {
	raw, err := os.ReadFile(filepath.Join(dataDir, "fields.json"))
	if err != nil {
		return func(float64, float64) (int, bool) { return 0, false }
	}
	var doc struct {
		Fields []struct {
			FarmlandID int  `json:"farmlandId"`
			Owned      bool `json:"owned"`
			Polygon    struct {
				X []float64 `json:"x"`
				Z []float64 `json:"z"`
			} `json:"polygon"`
		} `json:"fields"`
	}
	_ = json.Unmarshal(raw, &doc)
	if snap, err := store.get(); err == nil && snap.hasGround && len(snap.types) > 0 && snap.own.W > 0 {
		mine := map[int]bool{}
		if own, err := ownFields(raw, snap.players); err == nil {
			var list []struct {
				FarmlandID int `json:"farmlandId"`
			}
			_ = json.Unmarshal(own, &list)
			for _, f := range list {
				mine[f.FarmlandID] = true
			}
		}
		return fieldAtGround(snap.types, snap.gSize, snap.own.Farmland, snap.own.W, snap.terrainSize, mine)
	}
	polys := make([]fieldPolygonOwned, 0, len(doc.Fields))
	for _, f := range doc.Fields {
		polys = append(polys, fieldPolygonOwned{FarmlandID: f.FarmlandID, Owned: f.Owned, X: f.Polygon.X, Z: f.Polygon.Z})
	}
	return fieldAtPolygons(polys)
}

// watchWorkerDone feeds the tracker whenever vehicles.json changes.
func watchWorkerDone(dataDir string, store *pfStore, tr *workerDoneTracker) {
	path := filepath.Join(dataDir, "vehicles.json")
	var last time.Time
	for range time.Tick(time.Second) {
		info, err := os.Stat(path)
		if err != nil || !info.ModTime().After(last) {
			continue
		}
		last = info.ModTime()
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		var doc struct {
			Vehicles []workerVehicle `json:"vehicles"`
		}
		if json.Unmarshal(raw, &doc) != nil {
			continue
		}
		tr.update(doc.Vehicles, workerFieldAt(dataDir, store), time.Now())
	}
}

// handleWorkerDone serves GET /api/worker-done and POST /api/worker-done/ack?id=.
func handleWorkerDone(tr *workerDoneTracker) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			if id := r.URL.Query().Get("id"); id != "" {
				tr.ack(id)
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(tr.list())
	}
}
