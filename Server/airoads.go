package main

// AI worker roads of the Map view (spec: docs/specs/2026-11-28-map-ai-roads-design.md).
// The mod writes aiRoads.json once per session; this file turns it into
// connected parts (the rule of the fs25-ai-network Python tool) and a road
// graph for later route distances. Stateless: computed per request.

import (
	"encoding/json"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	aiLinkTolM     = 4.0 // an endpoint within this distance of another spline links them
	aiDensifyStepM = 2.0
	aiSimplifyM    = 1.0
)

type aiRoadsFile struct {
	SavegameID string         `json:"savegameId"`
	MapID      string         `json:"mapId"`
	Splines    []aiRoadSpline `json:"splines"`
}

type aiRoadSpline struct {
	ID     int     `json:"id"`
	Name   string  `json:"name"`
	Kind   string  `json:"kind"`
	Path   string  `json:"path"`
	Length float64 `json:"length"`
	Points string  `json:"points"`
}

type aiPoint [2]float64

type aiRoadPart struct {
	ID      int     `json:"id"`
	Splines int     `json:"splines"`
	LengthM float64 `json:"lengthM"`
}

type aiRoadOut struct {
	ID     int       `json:"id"`
	Name   string    `json:"name"`
	Kind   string    `json:"kind"`
	Part   int       `json:"part"` // 0 for traffic splines, which take no part in routing
	Points []aiPoint `json:"points"`
}

type aiRoadNode struct {
	ID int     `json:"id"`
	X  float64 `json:"x"`
	Z  float64 `json:"z"`
}

type aiRoadEdge struct {
	From    int     `json:"from"`
	To      int     `json:"to"`
	Spline  int     `json:"spline"`
	LengthM float64 `json:"lengthM"`
}

type aiRoadGraph struct {
	Nodes []aiRoadNode `json:"nodes"`
	Edges []aiRoadEdge `json:"edges"`
}

type aiRoadsResponse struct {
	SavegameID string       `json:"savegameId"`
	Parts      []aiRoadPart `json:"parts"`
	Splines    []aiRoadOut  `json:"splines"`
	Graph      aiRoadGraph  `json:"graph"`
}

func parseAIPoints(s string) []aiPoint {
	var out []aiPoint
	for _, pair := range strings.Fields(s) {
		xz := strings.SplitN(pair, ",", 2)
		if len(xz) != 2 {
			continue
		}
		x, errX := strconv.ParseFloat(xz[0], 64)
		z, errZ := strconv.ParseFloat(xz[1], 64)
		if errX == nil && errZ == nil {
			out = append(out, aiPoint{x, z})
		}
	}
	return out
}

func aiDist(a, b aiPoint) float64 { return math.Hypot(a[0]-b[0], a[1]-b[1]) }

func polylineLength(pts []aiPoint) float64 {
	l := 0.0
	for i := 1; i < len(pts); i++ {
		l += aiDist(pts[i-1], pts[i])
	}
	return l
}

func densify(pts []aiPoint, step float64) []aiPoint {
	if len(pts) == 0 {
		return nil
	}
	out := []aiPoint{pts[0]}
	for i := 1; i < len(pts); i++ {
		a, b := pts[i-1], pts[i]
		n := int(aiDist(a, b) / step)
		if n < 1 {
			n = 1
		}
		for k := 1; k <= n; k++ {
			f := float64(k) / float64(n)
			out = append(out, aiPoint{a[0] + (b[0]-a[0])*f, a[1] + (b[1]-a[1])*f})
		}
	}
	return out
}

// project returns the closest point of a polyline to p: its distance and its
// position along the polyline in metres.
func project(pts []aiPoint, p aiPoint) (dist, along float64) {
	dist, run := math.Inf(1), 0.0
	for i := 1; i < len(pts); i++ {
		a, b := pts[i-1], pts[i]
		seg := aiDist(a, b)
		f := 0.0
		if seg > 0 {
			f = ((p[0]-a[0])*(b[0]-a[0]) + (p[1]-a[1])*(b[1]-a[1])) / (seg * seg)
			f = math.Max(0, math.Min(1, f))
		}
		q := aiPoint{a[0] + (b[0]-a[0])*f, a[1] + (b[1]-a[1])*f}
		if d := aiDist(p, q); d < dist {
			dist, along = d, run+f*seg
		}
		run += seg
	}
	return dist, along
}

// simplify is Douglas–Peucker with tolerance eps (metres).
func simplify(pts []aiPoint, eps float64) []aiPoint {
	if len(pts) < 3 {
		return pts
	}
	a, b := pts[0], pts[len(pts)-1]
	worst, at := 0.0, 0
	for i := 1; i < len(pts)-1; i++ {
		if d, _ := project([]aiPoint{a, b}, pts[i]); d > worst {
			worst, at = d, i
		}
	}
	if worst <= eps {
		return []aiPoint{a, b}
	}
	left := simplify(pts[:at+1], eps)
	return append(left[:len(left)-1], simplify(pts[at:], eps)...)
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

type unionFind []int

func newUnionFind(n int) unionFind {
	u := make(unionFind, n)
	for i := range u {
		u[i] = i
	}
	return u
}

func (u unionFind) find(i int) int {
	for u[i] != i {
		u[i] = u[u[i]]
		i = u[i]
	}
	return i
}

func (u unionFind) union(a, b int) { u[u.find(a)] = u.find(b) }

func buildAIRoads(f aiRoadsFile) aiRoadsResponse {
	resp := aiRoadsResponse{SavegameID: f.SavegameID, Parts: []aiRoadPart{}, Splines: []aiRoadOut{},
		Graph: aiRoadGraph{Nodes: []aiRoadNode{}, Edges: []aiRoadEdge{}}}

	// Routable splines: the map's and the placeables'. Traffic is drawn only.
	type road struct {
		src   aiRoadSpline
		pts   []aiPoint
		dense []aiPoint
	}
	var roads []road
	for _, s := range f.Splines {
		pts := parseAIPoints(s.Points)
		if len(pts) < 2 {
			continue
		}
		if s.Kind == "traffic" {
			resp.Splines = append(resp.Splines, aiRoadOut{ID: s.ID, Name: s.Name, Kind: s.Kind, Points: simplify(pts, aiSimplifyM)})
			continue
		}
		roads = append(roads, road{src: s, pts: pts, dense: densify(pts, aiDensifyStepM)})
	}

	// Parts, with the Python tool's rule: an endpoint of one spline within
	// aiLinkTolM of any densified point of another links them.
	uf := newUnionFind(len(roads))
	for i, r := range roads {
		for _, end := range []aiPoint{r.pts[0], r.pts[len(r.pts)-1]} {
			for j, o := range roads {
				if i == j || uf.find(i) == uf.find(j) {
					continue
				}
				for _, q := range o.dense {
					if aiDist(end, q) <= aiLinkTolM {
						uf.union(i, j)
						break
					}
				}
			}
		}
	}
	members := map[int][]int{}
	for i := range roads {
		members[uf.find(i)] = append(members[uf.find(i)], i)
	}
	roots := make([]int, 0, len(members))
	for root := range members {
		roots = append(roots, root)
	}
	sort.Slice(roots, func(a, b int) bool {
		ma, mb := members[roots[a]], members[roots[b]]
		if len(ma) != len(mb) {
			return len(ma) > len(mb)
		}
		return ma[0] < mb[0]
	})
	partOf := make([]int, len(roads))
	for k, root := range roots {
		length := 0.0
		for _, i := range members[root] {
			partOf[i] = k + 1
			length += polylineLength(roads[i].pts)
		}
		resp.Parts = append(resp.Parts, aiRoadPart{ID: k + 1, Splines: len(members[root]), LengthM: round1(length)})
	}
	routed := make([]aiRoadOut, len(roads))
	for i, r := range roads {
		routed[i] = aiRoadOut{ID: r.src.ID, Name: r.src.Name, Kind: r.src.Kind, Part: partOf[i], Points: simplify(r.pts, aiSimplifyM)}
	}
	resp.Splines = append(routed, resp.Splines...)

	// Graph: one node per spline end, ends within aiLinkTolM merged; an end
	// that meets another spline away from its ends adds a junction there.
	var nodePos []aiPoint
	nodeUF := unionFind{}
	nodeAt := func(p aiPoint) int {
		for i, q := range nodePos {
			if aiDist(p, q) <= aiLinkTolM {
				return nodeUF.find(i)
			}
		}
		nodePos = append(nodePos, p)
		nodeUF = append(nodeUF, len(nodeUF))
		return len(nodePos) - 1
	}
	type cut struct {
		along float64
		node  int
	}
	cuts := make([][]cut, len(roads))
	for i, r := range roads {
		l := polylineLength(r.pts)
		cuts[i] = []cut{{0, nodeAt(r.pts[0])}, {l, nodeAt(r.pts[len(r.pts)-1])}}
	}
	for i, r := range roads {
		for k, end := range []aiPoint{r.pts[0], r.pts[len(r.pts)-1]} {
			endNode := cuts[i][k].node
			for j, o := range roads {
				if i == j {
					continue
				}
				d, along := project(o.pts, end)
				if d > aiLinkTolM {
					continue
				}
				l := cuts[j][1].along
				switch {
				case along <= aiLinkTolM:
					nodeUF.union(endNode, cuts[j][0].node)
				case along >= l-aiLinkTolM:
					nodeUF.union(endNode, cuts[j][1].node)
				default:
					cuts[j] = append(cuts[j], cut{along, endNode})
				}
			}
		}
	}
	ids := map[int]int{}
	idOf := func(n int) int {
		root := nodeUF.find(n)
		if id, ok := ids[root]; ok {
			return id
		}
		id := len(ids) + 1
		ids[root] = id
		resp.Graph.Nodes = append(resp.Graph.Nodes, aiRoadNode{ID: id, X: round1(nodePos[root][0]), Z: round1(nodePos[root][1])})
		return id
	}
	for i, r := range roads {
		cs := cuts[i]
		sort.SliceStable(cs, func(a, b int) bool { return cs[a].along < cs[b].along })
		for k := 1; k < len(cs); k++ {
			from, to := idOf(cs[k-1].node), idOf(cs[k].node)
			if from == to {
				continue
			}
			resp.Graph.Edges = append(resp.Graph.Edges, aiRoadEdge{From: from, To: to, Spline: r.src.ID, LengthM: round1(cs[k].along - cs[k-1].along)})
		}
	}
	return resp
}

func handleAIRoads(dataDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := os.ReadFile(filepath.Join(dataDir, "aiRoads.json"))
		if err != nil {
			http.Error(w, "aiRoads.json not exported yet", http.StatusNotFound)
			return
		}
		var f aiRoadsFile
		if err := json.Unmarshal(data, &f); err != nil {
			http.Error(w, "invalid aiRoads.json", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(buildAIRoads(f))
	}
}
