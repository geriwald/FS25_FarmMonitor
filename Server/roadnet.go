package main

// Road graph of the AI network, shared by /api/map/ai-roads and the
// contracts' road distances (spec: docs/specs/2026-11-28-map-ai-roads-design.md,
// docs/specs/2026-11-28-contracts-module-design.md version 3).

import (
	"container/heap"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"sync"
)

// contractMaxOffRoadM: farther than this from the network, a trip does not
// use the road (contracts spec, version 3). An assumption.
const contractMaxOffRoadM = 750.0

type roadCut struct {
	along float64 // metres from the start of the line
	node  int     // index into the node positions
}

// graphCuts places the graph nodes on each line: its two ends (ends within
// aiLinkTolM merged) and a junction wherever an end of another line meets it
// away from its own ends. Cuts come back sorted along each line.
func graphCuts(lines [][]aiPoint) ([][]roadCut, []aiPoint) {
	var nodePos []aiPoint
	uf := unionFind{}
	nodeAt := func(p aiPoint) int {
		for i, q := range nodePos {
			if aiDist(p, q) <= aiLinkTolM {
				return uf.find(i)
			}
		}
		nodePos = append(nodePos, p)
		uf = append(uf, len(uf))
		return len(nodePos) - 1
	}
	cuts := make([][]roadCut, len(lines))
	for i, pts := range lines {
		cuts[i] = []roadCut{{0, nodeAt(pts[0])}, {polylineLength(pts), nodeAt(pts[len(pts)-1])}}
	}
	for i, pts := range lines {
		for k, end := range []aiPoint{pts[0], pts[len(pts)-1]} {
			endNode := cuts[i][k].node
			for j, other := range lines {
				if i == j {
					continue
				}
				d, along := project(other, end)
				if d > aiLinkTolM {
					continue
				}
				l := cuts[j][1].along
				switch {
				case along <= aiLinkTolM:
					uf.union(endNode, cuts[j][0].node)
				case along >= l-aiLinkTolM:
					uf.union(endNode, cuts[j][1].node)
				default:
					cuts[j] = append(cuts[j], roadCut{along, endNode})
				}
			}
		}
	}
	for i := range cuts {
		for k := range cuts[i] {
			cuts[i][k].node = uf.find(cuts[i][k].node)
		}
		cs := cuts[i]
		sort.SliceStable(cs, func(a, b int) bool { return cs[a].along < cs[b].along })
	}
	return cuts, nodePos
}

type roadArc struct {
	to int
	m  float64
}

// roadNetwork: every road spline (map, placeable and traffic), their cuts,
// and the undirected graph between the cut nodes.
type roadNetwork struct {
	lines [][]aiPoint
	cuts  [][]roadCut
	adj   map[int][]roadArc

	mu         sync.Mutex
	detour     *detourMeasure // last measured detour, see cachedDetour
	detourRuns int            // measurements made, for the tests
}

// contractDetourFarmMoveM: the measured detour is kept until the farm (the
// mean position of its machines) moves farther than this.
const contractDetourFarmMoveM = 100.0

type detourMeasure struct {
	farm      contractPoint
	fieldsKey string
	factor    float64
	trips     int
}

func fieldsKey(fields map[int]contractPoint) string {
	ids := make([]int, 0, len(fields))
	for id := range fields {
		ids = append(ids, id)
	}
	sort.Ints(ids)
	return fmt.Sprint(ids)
}

// cachedDetour is measuredDetour, computed again only when the fields
// change or the farm moves more than contractDetourFarmMoveM.
func (n *roadNetwork) cachedDetour(farm contractPoint, fields map[int]contractPoint) (float64, int) {
	n.mu.Lock()
	defer n.mu.Unlock()
	key := fieldsKey(fields)
	if d := n.detour; d != nil && d.fieldsKey == key && math.Hypot(d.farm.X-farm.X, d.farm.Z-farm.Z) <= contractDetourFarmMoveM {
		return d.factor, d.trips
	}
	f, trips := n.measuredDetour(farm, fields)
	n.detourRuns++
	n.detour = &detourMeasure{farm, key, f, trips}
	return f, trips
}

// The network of the last aiRoads.json read, rebuilt only when the file's
// size or modification time changes.
var roadNetworkCache struct {
	sync.Mutex
	key string
	net *roadNetwork
}

func loadRoadNetwork(path string) *roadNetwork {
	info, err := os.Stat(path)
	if err != nil {
		return nil
	}
	key := fmt.Sprintf("%s|%d|%d", path, info.Size(), info.ModTime().UnixNano())
	roadNetworkCache.Lock()
	defer roadNetworkCache.Unlock()
	if roadNetworkCache.key == key {
		return roadNetworkCache.net
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var f aiRoadsFile
	if json.Unmarshal(raw, &f) != nil {
		return nil
	}
	roadNetworkCache.key, roadNetworkCache.net = key, newRoadNetwork(f)
	return roadNetworkCache.net
}

func newRoadNetwork(f aiRoadsFile) *roadNetwork {
	n := &roadNetwork{adj: map[int][]roadArc{}}
	for _, s := range f.Splines {
		// Traffic splines included: the public roads join the farm and field
		// networks. Driven both ways (the graph is undirected).
		if pts := parseAIPoints(s.Points); len(pts) >= 2 {
			n.lines = append(n.lines, pts)
		}
	}
	n.cuts, _ = graphCuts(n.lines)
	for _, cs := range n.cuts {
		for k := 1; k < len(cs); k++ {
			a, b, m := cs[k-1].node, cs[k].node, cs[k].along-cs[k-1].along
			if a != b {
				n.adj[a] = append(n.adj[a], roadArc{b, m})
				n.adj[b] = append(n.adj[b], roadArc{a, m})
			}
		}
	}
	return n
}

// roadAccess is where a point joins the network: the line, the position
// along it, and the straight distance from the point.
type roadAccess struct {
	line  int
	along float64
	off   float64
}

func (n *roadNetwork) access(p contractPoint) (roadAccess, bool) {
	best := roadAccess{off: math.Inf(1)}
	for i, pts := range n.lines {
		if d, along := project(pts, aiPoint{p.X, p.Z}); d < best.off {
			best = roadAccess{i, along, d}
		}
	}
	return best, best.off <= contractMaxOffRoadM
}

// roadRoute is a trip on the network: the straight legs to and from it,
// the path along it, and the straight line between its two ends.
type roadRoute struct {
	off, net, ends float64
}

// route finds the trip from a to b through the nearest network points.
// ok is false when the road does not apply (no network, a point farther
// than contractMaxOffRoadM from it, or no path between the two points).
func (n *roadNetwork) route(a, b contractPoint) (roadRoute, bool) {
	if n == nil || len(n.lines) == 0 {
		return roadRoute{}, false
	}
	from, okA := n.access(a)
	to, okB := n.access(b)
	if !okA || !okB {
		return roadRoute{}, false
	}
	best := math.Inf(1)
	// Both points on the same stretch of one line: drive along it.
	if from.line == to.line && n.segment(from) == n.segment(to) {
		best = math.Abs(from.along - to.along)
	}
	// Otherwise through the graph, from the two ends of the stretch at a to
	// the two ends of the stretch at b.
	dist := n.dijkstra(n.stretchEnds(from))
	for node, m := range n.stretchEnds(to) {
		if d, ok := dist[node]; ok && d+m < best {
			best = d + m
		}
	}
	if math.IsInf(best, 1) {
		return roadRoute{}, false
	}
	pa, pb := pointAt(n.lines[from.line], from.along), pointAt(n.lines[to.line], to.along)
	return roadRoute{off: from.off + to.off, net: best, ends: aiDist(pa, pb)}, true
}

// distance is the trip length in metres: the legs off the road × detour,
// plus the path on the network.
func (n *roadNetwork) distance(a, b contractPoint, detour float64) (float64, bool) {
	r, ok := n.route(a, b)
	return r.off*detour + r.net, ok
}

// measuredDetour is the median, over the fields the road reaches from the
// farm, of the path on the network over the straight line between its two
// ends; contractDetourFactor when fewer than 3 trips can be measured.
func (n *roadNetwork) measuredDetour(farm contractPoint, fields map[int]contractPoint) (float64, int) {
	var ratios []float64
	for _, f := range fields {
		if r, ok := n.route(farm, f); ok && r.ends >= 1 {
			ratios = append(ratios, r.net/r.ends)
		}
	}
	if len(ratios) < 3 {
		return contractDetourFactor, len(ratios)
	}
	sort.Float64s(ratios)
	k := len(ratios) / 2
	if len(ratios)%2 == 1 {
		return ratios[k], len(ratios)
	}
	return (ratios[k-1] + ratios[k]) / 2, len(ratios)
}

// pointAt is the point at a distance along a polyline.
func pointAt(pts []aiPoint, along float64) aiPoint {
	for i := 1; i < len(pts); i++ {
		seg := aiDist(pts[i-1], pts[i])
		if along <= seg && seg > 0 {
			f := along / seg
			return aiPoint{pts[i-1][0] + (pts[i][0]-pts[i-1][0])*f, pts[i-1][1] + (pts[i][1]-pts[i-1][1])*f}
		}
		along -= seg
	}
	return pts[len(pts)-1]
}

// segment is the index of the stretch (between two cuts) holding an access point.
func (n *roadNetwork) segment(a roadAccess) int {
	cs := n.cuts[a.line]
	for k := 1; k < len(cs); k++ {
		if a.along <= cs[k].along {
			return k
		}
	}
	return len(cs) - 1
}

// stretchEnds gives the two nodes bounding an access point's stretch, with
// the distance to each along the line.
func (n *roadNetwork) stretchEnds(a roadAccess) map[int]float64 {
	cs := n.cuts[a.line]
	k := n.segment(a)
	out := map[int]float64{}
	for _, c := range []roadCut{cs[k-1], cs[k]} {
		m := math.Abs(a.along - c.along)
		if old, ok := out[c.node]; !ok || m < old {
			out[c.node] = m
		}
	}
	return out
}

type roadItem struct {
	node int
	m    float64
}
type roadQueue []roadItem

func (q roadQueue) Len() int            { return len(q) }
func (q roadQueue) Less(i, j int) bool  { return q[i].m < q[j].m }
func (q roadQueue) Swap(i, j int)       { q[i], q[j] = q[j], q[i] }
func (q *roadQueue) Push(x interface{}) { *q = append(*q, x.(roadItem)) }
func (q *roadQueue) Pop() interface{} {
	old := *q
	it := old[len(old)-1]
	*q = old[:len(old)-1]
	return it
}

func (n *roadNetwork) dijkstra(starts map[int]float64) map[int]float64 {
	dist := map[int]float64{}
	q := &roadQueue{}
	for node, m := range starts {
		heap.Push(q, roadItem{node, m})
	}
	for q.Len() > 0 {
		it := heap.Pop(q).(roadItem)
		if _, done := dist[it.node]; done {
			continue
		}
		dist[it.node] = it.m
		for _, a := range n.adj[it.node] {
			if _, done := dist[a.to]; !done {
				heap.Push(q, roadItem{a.to, it.m + a.m})
			}
		}
	}
	return dist
}
