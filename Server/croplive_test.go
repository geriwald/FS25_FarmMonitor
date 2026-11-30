package main

import (
	"bufio"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The live crop grid the mod writes (spec:
// docs/specs/2026-11-30-map-crop-state-live-design.md), on synthetic data.

func TestDecodeCropLive(t *testing.T) {
	// A 4×4 grid, box (1, 1) 3×2: wheat ready (6 | 8<<7 = 1030) and a
	// cell without a crop; "-" is not scanned.
	raw := []byte(`{"savegameId":"sg2","terrainSize":8,"cell":2,"size":4,"x0":1,"z0":1,"w":3,"h":2,"rows":["1030*2,0","-,1030,-"]}`)
	img, sg, err := decodeCropLive(raw)
	if err != nil {
		t.Fatal(err)
	}
	if sg != "sg2" || img.Size != 4 || len(img.Values) != 16 {
		t.Fatalf("savegame %q size %d values %d", sg, img.Size, len(img.Values))
	}
	want := map[int]uint32{5: 1030, 6: 1030, 7: 0, 9: 0, 10: 1030, 11: 0, 0: 0}
	for i, v := range want {
		if img.Values[i] != v {
			t.Errorf("cell %d = %d, want %d", i, img.Values[i], v)
		}
	}
	for name, bad := range map[string]string{
		"row too short":  `{"size":4,"x0":0,"z0":0,"w":2,"h":1,"rows":["1030"]}`,
		"row too long":   `{"size":4,"x0":0,"z0":0,"w":2,"h":1,"rows":["1030*3"]}`,
		"box off grid":   `{"size":4,"x0":3,"z0":0,"w":2,"h":1,"rows":["0*2"]}`,
		"rows missing":   `{"size":4,"x0":0,"z0":0,"w":1,"h":2,"rows":["0"]}`,
		"bad token":      `{"size":4,"x0":0,"z0":0,"w":1,"h":1,"rows":["x"]}`,
		"no size":        `{"size":0,"rows":[]}`,
		"truncated file": `{"size":4,"x0":0,"z0":0,"w":1,"h":1,"rows":["0`,
	} {
		if _, _, err := decodeCropLive([]byte(bad)); err == nil {
			t.Errorf("%s: decoded, want an error", name)
		}
	}
}

// The savegame map (4×4) holds wheat growing at state 2 on the own
// farmland; the live grid (2×2, coarser than the farmland map) holds it
// ready. Farmland map 4×4: farmland 7 (own) on the left half.
func cropLiveWorld(t *testing.T) (*cropSource, string, string) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "cropStates.json"), []byte(`{"fruits":[{"name":"WHEAT","plane":6,"numGrowthStates":8,"classes":{"2":"growing","8":"harvestReady"}}]}`), 0644)
	live := filepath.Join(dir, "cropLive", "crop.json")
	os.MkdirAll(filepath.Dir(live), 0755)
	val := func(plane, state uint32) uint32 { return plane | state<<7 }
	g := val(6, 2)
	save := gdmImage{Size: 4, Values: []uint32{g, g, 0, 0, g, g, 0, 0, g, g, 0, 0, g, g, 0, 0}}
	sg := "sg2"
	src := &cropSource{
		gdmPath:    func() string { return "fruits.gdm" },
		readGDM:    func(string) (gdmImage, time.Time, error) { return save, time.Unix(1000, 0), nil },
		farmland:   func() ([]byte, int) { return []byte{7, 7, 0, 0, 7, 7, 0, 0, 7, 7, 0, 0, 7, 7, 0, 0}, 4 },
		ground:     func() ([]byte, int) { return nil, 0 },
		livePath:   func() string { return live },
		readLive:   (&cropLiveCache{}).read,
		savegameID: func() string { return sg },
	}
	return src, dir, live
}

func writeLive(t *testing.T, path, body string, at time.Time) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0644); err != nil {
		t.Fatal(err)
	}
	os.Chtimes(path, at, at)
}

func TestCropSourcePrefersANewerLiveGrid(t *testing.T) {
	src, dir, live := cropLiveWorld(t)
	ready := `{"savegameId":"sg2","size":2,"x0":0,"z0":0,"w":2,"h":2,"rows":["1030,0","1030,0"]}`

	// Without a live file (an older mod): the savegame map.
	size, classOf, mtime, err := src.Load(dir)
	if err != nil || size != 4 || classOf(0) != 1 || !mtime.Equal(time.Unix(1000, 0)) {
		t.Fatalf("no live file: size %d class %d mtime %v err %v, want the savegame's growing wheat", size, classOf(0), mtime, err)
	}

	// A newer live grid of the current savegame: it wins, at its own size,
	// and the farmland clip still holds although the grid is coarser.
	writeLive(t, live, ready, time.Unix(2000, 0))
	size, classOf, mtime, err = src.Load(dir)
	if err != nil || size != 2 || !mtime.Equal(time.Unix(2000, 0)) {
		t.Fatalf("newer live: size %d mtime %v err %v", size, mtime, err)
	}
	if classOf(0) != 4 || classOf(2) != 4 || classOf(1) != -1 {
		t.Errorf("live classes %d %d %d, want ready, ready, outside the own farmland", classOf(0), classOf(2), classOf(1))
	}
	if r := src.Rect(dir, size); r.Dx() != 1 || r.Dy() != 2 || r.Min.X != 0 {
		t.Errorf("rect %v, want the own left half of the 2×2 grid", r)
	}

	// Saved after the last scan: the savegame map is the newer one.
	writeLive(t, live, ready, time.Unix(500, 0))
	if size, _, _, _ := src.Load(dir); size != 4 {
		t.Errorf("older live: size %d, want the savegame's 4", size)
	}

	// Another savegame's live grid is ignored.
	writeLive(t, live, `{"savegameId":"sg1","size":2,"x0":0,"z0":0,"w":2,"h":2,"rows":["1030,0","1030,0"]}`, time.Unix(3000, 0))
	if size, _, _, _ := src.Load(dir); size != 4 {
		t.Errorf("other savegame: size %d, want the savegame's 4", size)
	}

	// A file caught mid-write falls back to the savegame map.
	writeLive(t, live, `{"savegameId":"sg2","size":2,"x0":0,"z0":0,"w":2,"h":2,"rows":["1030,`, time.Unix(4000, 0))
	if size, _, _, err := src.Load(dir); err != nil || size != 4 {
		t.Errorf("broken live: size %d err %v, want the savegame's 4", size, err)
	}
}

func TestCropSourceClipsAFinerGridToACoarserFarmlandMap(t *testing.T) {
	// The savegame case of today: crop map 4×4, farmland map 2×2.
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "cropStates.json"), []byte(`{"fruits":[{"name":"WHEAT","plane":6,"numGrowthStates":8,"classes":{"8":"harvestReady"}}]}`), 0644)
	r := uint32(6 | 8<<7)
	src := &cropSource{
		gdmPath: func() string { return "" },
		readGDM: func(string) (gdmImage, time.Time, error) {
			return gdmImage{Size: 4, Values: []uint32{r, r, r, 0, r, r, 0, 0, r, 0, 0, 0, 0, 0, 0, r}}, time.Unix(1, 0), nil
		},
		farmland: func() ([]byte, int) { return []byte{7, 0, 0, 0}, 2 },
		ground:   func() ([]byte, int) { return nil, 0 },
	}
	_, classOf, _, err := src.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if classOf(0) != 4 || classOf(5) != 4 || classOf(2) != -1 || classOf(15) != -1 {
		t.Errorf("classes %d %d %d %d, want ready inside the own 2×2, none outside", classOf(0), classOf(5), classOf(2), classOf(15))
	}
}

func TestPresenceAcceptsTheCropLiveToken(t *testing.T) {
	if !validSoilLayers["cropLive"] {
		t.Error("the presence union must carry cropLive to the mod")
	}
}

// A finished live scan is announced on /api/events as its own message, so
// the map refetches the crop raster without the full data reload.
func TestEventsAnnounceTheLiveCropScan(t *testing.T) {
	data, crop := newBroker(), newBroker()
	srv := httptest.NewServer(handleEvents(data, namedBroker{"cropLive", crop}))
	defer srv.Close()
	res, err := http.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := bufio.NewScanner(res.Body)
	next := func() string {
		for lines.Scan() {
			if l := lines.Text(); l != "" {
				return l
			}
		}
		t.Fatal("event stream closed")
		return ""
	}
	if l := next(); l != "data: connected" {
		t.Fatalf("first message %q", l)
	}
	crop.broadcast()
	if l := next(); l != "data: cropLive" {
		t.Fatalf("after a crop scan: %q, want data: cropLive", l)
	}
	data.broadcast()
	if l := next(); l != "data: update" {
		t.Fatalf("after a data change: %q, want data: update", l)
	}
}

// The soil dump and the live PF export are announced on /api/events too,
// each as its own message (spec: 2026-11-30-map-soil-live-cadence-design.md).
func TestEventsAnnounceTheSoilDumpAndPFLive(t *testing.T) {
	data, crop, soil, pf := newBroker(), newBroker(), newBroker(), newBroker()
	srv := httptest.NewServer(handleEvents(data, namedBroker{"cropLive", crop}, namedBroker{"soilDump", soil}, namedBroker{"pfLive", pf}))
	defer srv.Close()
	res, err := http.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := bufio.NewScanner(res.Body)
	next := func() string {
		for lines.Scan() {
			if l := lines.Text(); l != "" {
				return l
			}
		}
		t.Fatal("event stream closed")
		return ""
	}
	if l := next(); l != "data: connected" {
		t.Fatalf("first message %q", l)
	}
	soil.broadcast()
	if l := next(); l != "data: soilDump" {
		t.Fatalf("after a soil dump: %q", l)
	}
	pf.broadcast()
	if l := next(); l != "data: pfLive" {
		t.Fatalf("after a PF export: %q", l)
	}
}
