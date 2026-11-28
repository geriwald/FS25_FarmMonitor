package main

// Smooth outlines of the player's fields and of the farmlands, traced at the
// full resolution of their source maps (ground 0.5 m, farmland 2 m) instead
// of the 8 m categorical grid, then simplified (Douglas-Peucker) and lightly
// smoothed (Chaikin). Areas stay computed on the raster; these outlines are
// for drawing only.

import (
	"math"
	"strconv"
)

type point2 struct{ X, Y float64 }

// smoothFinalTolM is the tolerance of the last thinning pass, in metres:
// below what the map shows even zoomed in.
const smoothFinalTolM = 0.15

// signedArea is positive for outer rings and negative for holes, as traced.
func signedArea(r []point2) float64 {
	a := 0.0
	for i := range r {
		p, q := r[i], r[(i+1)%len(r)]
		a += p.X*q.Y - q.X*p.Y
	}
	return a / 2
}

// Edge directions, clockwise on screen (y down): +x, +y, -x, -y.
var dirStep = [4][2]int{{1, 0}, {0, 1}, {-1, 0}, {0, -1}}

// traceRings follows the pixel edges between inside and outside. Inside
// pixels lie on the right of the travel direction, so outer rings come out
// with a positive signedArea and holes negative. Where two inside pixels
// touch only by a corner, the trace turns right, which keeps them apart.
// Only the corners of the rings are kept.
func traceRings(mask []bool, w, h int) [][]point2 {
	in := func(x, y int) bool { return x >= 0 && y >= 0 && x < w && y < h && mask[y*w+x] }
	vw := w + 1
	out := make([]uint8, vw*(h+1))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if !mask[y*w+x] {
				continue
			}
			if !in(x, y-1) {
				out[y*vw+x] |= 1 << 0
			}
			if !in(x+1, y) {
				out[y*vw+x+1] |= 1 << 1
			}
			if !in(x, y+1) {
				out[(y+1)*vw+x+1] |= 1 << 2
			}
			if !in(x-1, y) {
				out[(y+1)*vw+x] |= 1 << 3
			}
		}
	}
	var rings [][]point2
	for start := range out {
		for out[start] != 0 {
			d0 := 0
			for out[start]&(1<<d0) == 0 {
				d0++
			}
			out[start] &^= 1 << d0
			var ring []point2
			v, d := start, d0
			for {
				v += dirStep[d][1]*vw + dirStep[d][0]
				avail := out[v]
				if v == start {
					avail |= 1 << d0
				}
				nd := -1
				for _, c := range [3]int{(d + 1) % 4, d, (d + 3) % 4} {
					if avail&(1<<c) != 0 {
						nd = c
						break
					}
				}
				if nd != d {
					ring = append(ring, point2{float64(v % vw), float64(v / vw)})
				}
				if v == start && nd == d0 {
					break
				}
				out[v] &^= 1 << nd
				d = nd
			}
			rings = append(rings, ring)
		}
	}
	return rings
}

// simplifyRing is Douglas-Peucker on a closed ring, split at the point
// farthest from the first one.
func simplifyRing(r []point2, tol float64) []point2 {
	if len(r) < 4 {
		return r
	}
	far, best := 0, -1.0
	for i, p := range r {
		if d := math.Hypot(p.X-r[0].X, p.Y-r[0].Y); d > best {
			far, best = i, d
		}
	}
	keep := make([]bool, len(r))
	keep[0], keep[far] = true, true
	closed := append(append([]point2{}, r...), r[0])
	var dp func(a, b int)
	dp = func(a, b int) {
		if b-a < 2 {
			return
		}
		p, q := closed[a], closed[b]
		dx, dy := q.X-p.X, q.Y-p.Y
		l := math.Hypot(dx, dy)
		idx, dmax := -1, tol
		for i := a + 1; i < b; i++ {
			s := closed[i]
			var d float64
			if l == 0 {
				d = math.Hypot(s.X-p.X, s.Y-p.Y)
			} else {
				d = math.Abs(dx*(p.Y-s.Y)-dy*(p.X-s.X)) / l
			}
			if d > dmax {
				idx, dmax = i, d
			}
		}
		if idx >= 0 {
			keep[idx%len(r)] = true
			dp(a, idx)
			dp(idx, b)
		}
	}
	dp(0, far)
	dp(far, len(r))
	var s []point2
	for i, k := range keep {
		if k {
			s = append(s, r[i])
		}
	}
	return s
}

func chaikin(r []point2) []point2 {
	s := make([]point2, 0, 2*len(r))
	for i := range r {
		p, q := r[i], r[(i+1)%len(r)]
		s = append(s, point2{0.75*p.X + 0.25*q.X, 0.75*p.Y + 0.25*q.Y}, point2{0.25*p.X + 0.75*q.X, 0.25*p.Y + 0.75*q.Y})
	}
	return s
}

// smoothRings simplifies, smooths, then thins each ring: each Chaikin pass
// doubles the points, and on near-straight stretches most of them carry
// nothing, so a last Douglas-Peucker pass at a small tolerance (finalTol)
// removes them without bringing corners back.
func smoothRings(rings [][]point2, tol float64, passes int, finalTol float64) [][]point2 {
	out := make([][]point2, 0, len(rings))
	for _, r := range rings {
		s := simplifyRing(r, tol)
		if len(s) < 3 {
			continue
		}
		for i := 0; i < passes; i++ {
			s = chaikin(s)
		}
		out = append(out, simplifyRing(s, finalTol))
	}
	return out
}

// segmentsCross tells whether segments ab and cd intersect or touch.
func segmentsCross(a, b, c, d point2) bool {
	orient := func(p, q, r point2) float64 { return (q.X-p.X)*(r.Y-p.Y) - (q.Y-p.Y)*(r.X-p.X) }
	o1, o2, o3, o4 := orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
	if ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0)) {
		return true
	}
	on := func(p, q, r point2) bool {
		return math.Min(p.X, q.X) <= r.X && r.X <= math.Max(p.X, q.X) && math.Min(p.Y, q.Y) <= r.Y && r.Y <= math.Max(p.Y, q.Y)
	}
	return (o1 == 0 && on(a, b, c)) || (o2 == 0 && on(a, b, d)) || (o3 == 0 && on(c, d, a)) || (o4 == 0 && on(c, d, b))
}

// selfIntersects checks every pair of non-adjacent edges of a closed ring.
func selfIntersects(r []point2) bool {
	n := len(r)
	for i := 0; i < n; i++ {
		a, b := r[i], r[(i+1)%n]
		for j := i + 2; j < n; j++ {
			if i == 0 && j == n-1 {
				continue
			}
			if segmentsCross(a, b, r[j], r[(j+1)%n]) {
				return true
			}
		}
	}
	return false
}

// outlinesByID traces, for every id, the pixels of a size × size id map
// inside the id's bounding box, and returns smoothed rings in world
// coordinates (metres, map centre at 0). Rings smaller than one cell of
// the former 8 m grid (64 m²) are dropped, as the grid dropped them: specks
// of worked ground and pinholes draw nothing useful.
func outlinesByID(ids []int, size int, terrainSize float64, tol func(id int) float64) map[int][][]point2 {
	type box struct{ x0, y0, x1, y1 int }
	boxes := map[int]*box{}
	for p, id := range ids {
		if id == 0 {
			continue
		}
		x, y := p%size, p/size
		b := boxes[id]
		if b == nil {
			boxes[id] = &box{x, y, x, y}
			continue
		}
		b.x0, b.y0 = min(b.x0, x), min(b.y0, y)
		b.x1, b.y1 = max(b.x1, x), max(b.y1, y)
	}
	m := terrainSize / float64(size)
	minPx := 64 / (m * m)
	finalTol := smoothFinalTolM / m
	res := map[int][][]point2{}
	for id, b := range boxes {
		w, h := b.x1-b.x0+1, b.y1-b.y0+1
		mask := make([]bool, w*h)
		for y := 0; y < h; y++ {
			row := (b.y0+y)*size + b.x0
			for x := 0; x < w; x++ {
				mask[y*w+x] = ids[row+x] == id
			}
		}
		var kept [][]point2
		for _, r := range traceRings(mask, w, h) {
			if math.Abs(signedArea(r)) >= minPx {
				kept = append(kept, r)
			}
		}
		rings := smoothRings(kept, tol(id), 2, finalTol)
		for _, r := range rings {
			for i, p := range r {
				r[i] = point2{(float64(b.x0)+p.X)*m - terrainSize/2, (float64(b.y0)+p.Y)*m - terrainSize/2}
			}
		}
		if len(rings) > 0 {
			res[id] = rings
		}
	}
	return res
}

// buildFieldOutlines outlines the field ground (ground type ≠ 0) of every
// farmland, at the ground map's resolution.
func buildFieldOutlines(types []byte, gSize int, farmland []byte, fSize int, terrainSize float64) map[int][][]point2 {
	k := gSize / fSize
	ids := make([]int, len(types))
	for p, t := range types {
		if t == 0 {
			continue
		}
		if id := farmland[(p/gSize/k)*fSize+(p%gSize)/k]; pfHasFarmland(id) {
			ids[p] = int(id)
		}
	}
	return outlinesByID(ids, gSize, terrainSize, func(int) float64 { return 1 })
}

// buildFarmlandOutlines outlines every farmland at the farmland map's
// resolution. Only precise farmlands (the player's own) keep a 0.75 px
// tolerance; the others take 1.5 px, which halves the response.
func buildFarmlandOutlines(farmland []byte, fSize int, terrainSize float64, precise func(id int) bool) map[int][][]point2 {
	ids := make([]int, len(farmland))
	for p, id := range farmland {
		if pfHasFarmland(id) {
			ids[p] = int(id)
		}
	}
	return outlinesByID(ids, fSize, terrainSize, func(id int) float64 {
		if precise(id) {
			return 0.75
		}
		return 1.5
	})
}

// outlinesJSON flattens the rings for the layer response, rounded to 0.1 m.
func outlinesJSON(o map[int][][]point2) map[string][][]float64 {
	out := make(map[string][][]float64, len(o))
	for id, rings := range o {
		for _, r := range rings {
			flat := make([]float64, 0, 2*len(r))
			for _, p := range r {
				flat = append(flat, math.Round(p.X*10)/10, math.Round(p.Y*10)/10)
			}
			out[strconv.Itoa(id)] = append(out[strconv.Itoa(id)], flat)
		}
	}
	return out
}
