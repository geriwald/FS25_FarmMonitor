package main

// AutoDrive road network of the Map view (spec:
// docs/specs/2026-11-30-map-autodrive-network-design.md). AutoDrive saves its
// graph in <savegame>/AutoDrive_config.xml; the mod's Lua cannot reach it
// (sandbox), so the server reads the file, cached until it changes on disk.

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

const adConfigFile = "AutoDrive_config.xml"

// adFlagSubprio is AutoDrive.FLAG_SUBPRIO (FS25_AutoDrive scripts/AutoDrive.lua).
const adFlagSubprio = 1

func adIsSubprio(flags int) bool { return flags&adFlagSubprio != 0 }

type adConfigXML struct {
	MapName   string `xml:"MapName"`
	Waypoints struct {
		ID    string `xml:"id"`
		X     string `xml:"x"`
		Z     string `xml:"z"`
		Out   string `xml:"out"`
		Flags string `xml:"flags"`
	} `xml:"waypoints"`
	Markers struct {
		Items []struct {
			ID    string `xml:"id"`
			Name  string `xml:"name"`
			Group string `xml:"group"`
		} `xml:",any"`
	} `xml:"mapmarker"`
}

// adMarker is an AutoDrive destination: its node index, the node's world
// position and the waypoint id it points at (addendum 2026-12-02).
type adMarker struct {
	Name  string  `json:"name"`
	Group string  `json:"group"`
	Node  int     `json:"node"`
	X     float64 `json:"x"`
	Z     float64 `json:"z"`
	WpID  int     `json:"wpId"`
}

type adNetworkStats struct {
	Waypoints   int `json:"waypoints"`
	Connections int `json:"connections"` // pairs drawn, a two-way pair once
	TwoWay      int `json:"twoWay"`
	OneWay      int `json:"oneWay"`
}

type adNetwork struct {
	MapName   string         `json:"mapName"`
	Nodes     []float64      `json:"nodes"`     // x0, z0, x1, z1, … in world metres
	Main      []int          `json:"main"`      // node index pairs a0, b0, a1, b1, …
	Secondary []int          `json:"secondary"` // the same, for subprio roads
	Markers   []adMarker     `json:"markers"`
	Stats     adNetworkStats `json:"stats"`
}

func adSplit(s, sep string) []string {
	return strings.Split(strings.TrimSpace(s), sep)
}

// parseADConfig reads the graph the way AutoDrive.readFromXML does
// (scripts/XML.lua): one entry per waypoint in each list, -1 or empty for
// none. Connections come from out, the lists AutoDrive drives along.
func parseADConfig(data []byte) (adNetwork, error) {
	var c adConfigXML
	if err := xml.Unmarshal(data, &c); err != nil {
		return adNetwork{}, err
	}
	n := adNetwork{MapName: c.MapName, Nodes: []float64{}, Main: []int{}, Secondary: []int{}, Markers: []adMarker{}}
	ids, xs, zs := adSplit(c.Waypoints.ID, ","), adSplit(c.Waypoints.X, ","), adSplit(c.Waypoints.Z, ",")
	outs, flags := adSplit(c.Waypoints.Out, ";"), adSplit(c.Waypoints.Flags, ",")

	index := map[int]int{} // waypoint id → node index
	var src []int          // node index → position in the file's lists
	for i, s := range ids {
		id, err := strconv.Atoi(strings.TrimSpace(s))
		if err != nil || i >= len(xs) || i >= len(zs) {
			continue
		}
		x, errX := strconv.ParseFloat(strings.TrimSpace(xs[i]), 64)
		z, errZ := strconv.ParseFloat(strings.TrimSpace(zs[i]), 64)
		if errX != nil || errZ != nil {
			continue
		}
		index[id] = len(src)
		src = append(src, i)
		n.Nodes = append(n.Nodes, math.Round(x*10)/10, math.Round(z*10)/10)
	}
	if len(src) == 0 {
		return n, errors.New("no waypoint")
	}
	subprio := make([]bool, len(src))
	for k, i := range src {
		if i < len(flags) {
			f, _ := strconv.Atoi(strings.TrimSpace(flags[i]))
			subprio[k] = adIsSubprio(f)
		}
	}

	type pair struct{ a, b int }
	type pairInfo struct {
		order     int
		ab, ba    bool // directions present: a→b, b→a
		secondary bool
	}
	pairs := map[pair]*pairInfo{}
	var order []pair
	for a, i := range src {
		if i >= len(outs) {
			continue
		}
		for _, s := range strings.Split(outs[i], ",") {
			id, err := strconv.Atoi(strings.TrimSpace(s))
			if err != nil || id == -1 {
				continue
			}
			b, ok := index[id]
			if !ok || b == a {
				continue
			}
			key, forward := pair{a, b}, true
			if _, seen := pairs[pair{b, a}]; seen {
				key, forward = pair{b, a}, false
			}
			p := pairs[key]
			if p == nil {
				p = &pairInfo{order: len(order)}
				pairs[key] = p
				order = append(order, key)
			}
			if forward {
				p.ab = true
			} else {
				p.ba = true
			}
			// AutoDrive draws a connection in its subprio colour when it
			// enters a subprio waypoint (AutoDrive.createNetworkOnMapCache).
			if subprio[b] {
				p.secondary = true
			}
		}
	}
	for _, key := range order {
		p := pairs[key]
		if p.secondary {
			n.Secondary = append(n.Secondary, key.a, key.b)
		} else {
			n.Main = append(n.Main, key.a, key.b)
		}
		if p.ab && p.ba {
			n.Stats.TwoWay++
		} else {
			n.Stats.OneWay++
		}
	}
	n.Stats.Waypoints, n.Stats.Connections = len(src), len(order)

	for _, m := range c.Markers.Items {
		id, err := strconv.ParseFloat(strings.TrimSpace(m.ID), 64)
		if err != nil {
			continue
		}
		if k, ok := index[int(id)]; ok {
			n.Markers = append(n.Markers, adMarker{Name: m.Name, Group: m.Group, Node: k,
				X: n.Nodes[2*k], Z: n.Nodes[2*k+1], WpID: int(id)})
		}
	}
	return n, nil
}

// adNetworkCache keeps the encoded network of the last file read, rebuilt
// only when the file's path, size or modification time changes.
type adNetworkCache struct {
	mu     sync.Mutex
	key    string
	body   []byte
	builds int // networks built, for the tests
}

func newADNetworkCache() *adNetworkCache { return &adNetworkCache{} }

func (c *adNetworkCache) get(savegameDir string) ([]byte, error) {
	if savegameDir == "" {
		return nil, os.ErrNotExist
	}
	path := filepath.Join(savegameDir, adConfigFile)
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	key := fmt.Sprintf("%s|%d|%d", path, info.Size(), info.ModTime().UnixNano())
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.key == key {
		return c.body, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	n, err := parseADConfig(data)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(n)
	if err != nil {
		return nil, err
	}
	c.key, c.body = key, body
	c.builds++
	return body, nil
}

// handler serves GET /api/autodrive/network; 404 when the savegame has no
// AutoDrive network (the map then falls back to the AI worker roads).
func (c *adNetworkCache) handler(savegameDir func() string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, err := c.get(savegameDir())
		if err != nil {
			http.Error(w, "no AutoDrive network in this savegame", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(body)
	}
}
