package main

import (
	"math"
	"os"
	"testing"
	"time"
)

// mask builds a w × h binary mask from rows of '#' and '.'.
func mask(rows ...string) ([]bool, int, int) {
	h, w := len(rows), len(rows[0])
	m := make([]bool, w*h)
	for y, r := range rows {
		for x, c := range r {
			m[y*w+x] = c == '#'
		}
	}
	return m, w, h
}

func ringsArea(rings [][]point2) float64 {
	a := 0.0
	for _, r := range rings {
		a += signedArea(r)
	}
	return a
}

func TestTraceRingsSquareAndHole(t *testing.T) {
	m, w, h := mask(
		"#####",
		"#...#",
		"#.#.#",
		"#...#",
		"#####",
	)
	rings := traceRings(m, w, h)
	// Outer ring of the frame, the hole, and the island in the hole.
	if len(rings) != 3 {
		t.Fatalf("rings = %d, want 3", len(rings))
	}
	if a := ringsArea(rings); math.Abs(a-17) > 1e-9 {
		t.Errorf("net area = %v, want 17 pixels", a)
	}
	for _, r := range rings {
		if len(r) != 4 {
			t.Errorf("a rectangle ring has %d vertices, want 4 (collinear points merged)", len(r))
		}
	}
}

func TestTraceRingsDiagonalTouchDoesNotCross(t *testing.T) {
	m, w, h := mask(
		"##..",
		"##..",
		"..##",
		"..##",
	)
	rings := traceRings(m, w, h)
	if len(rings) != 2 || math.Abs(ringsArea(rings)-8) > 1e-9 {
		t.Errorf("rings = %d, area %v, want 2 separate squares of 4", len(rings), ringsArea(rings))
	}
	for _, r := range rings {
		if selfIntersects(r) {
			t.Error("ring self-intersects")
		}
	}
}

func disk(r int) ([]bool, int, int, int) {
	w := 2*r + 4
	m := make([]bool, w*w)
	n := 0
	for y := 0; y < w; y++ {
		for x := 0; x < w; x++ {
			dx, dy := float64(x)+0.5-float64(w)/2, float64(y)+0.5-float64(w)/2
			if dx*dx+dy*dy <= float64(r*r) {
				m[y*w+x] = true
				n++
			}
		}
	}
	return m, w, w, n
}

func TestSmoothOutlineKeepsAreaAndShape(t *testing.T) {
	m, w, h, n := disk(60)
	raw := traceRings(m, w, h)
	smooth := smoothRings(raw, 0.75, 2, 0.3)
	if a := ringsArea(smooth); math.Abs(a-float64(n))/float64(n) > 0.02 {
		t.Errorf("smoothed area %v vs raster %d: more than 2 %% apart", a, n)
	}
	if s := simplifyRing(raw[0], 0.75); len(smooth) != 1 || len(s)*2 > len(raw[0]) {
		t.Errorf("vertices: raw %d, simplified %d — the staircase should be simplified", len(raw[0]), len(s))
	}
	// A last Douglas-Peucker pass drops most of the points Chaikin added on
	// near-straight stretches (requested by Géraud on 2026-11-28).
	if s := simplifyRing(raw[0], 0.75); len(smooth[0])*2 > len(s)*4 {
		t.Errorf("vertices: simplified %d, smoothed %d — Chaikin's points should be thinned", len(s), len(smooth[0]))
	}
	if selfIntersects(smooth[0]) {
		t.Error("smoothed disk self-intersects")
	}
	// No two consecutive points form a staircase step: every angle of the
	// smoothed ring stays above 100° on a disk.
	r := smooth[0]
	for i := range r {
		a, b, c := r[(i+len(r)-1)%len(r)], r[i], r[(i+1)%len(r)]
		v1, v2 := point2{a.X - b.X, a.Y - b.Y}, point2{c.X - b.X, c.Y - b.Y}
		cos := (v1.X*v2.X + v1.Y*v2.Y) / (math.Hypot(v1.X, v1.Y) * math.Hypot(v2.X, v2.Y))
		if cos > math.Cos(100*math.Pi/180) {
			t.Fatalf("sharp corner at vertex %d (%.0f°)", i, math.Acos(cos)*180/math.Pi)
		}
	}
}

// Real oracles: the player's fields of savegame2, at the ground map's full
// resolution (0.5 m), and the whole outline build of the map.
func TestSmoothFieldOutlinesOfSavegame2(t *testing.T) {
	fl, err := os.ReadFile(localFixture(t, "infoLayer_farmlands.grle"))
	if err != nil {
		t.Fatal(err)
	}
	_, _, farmland, _ := decodeGRLE(fl)
	gdm, err := os.ReadFile(localFixture(t, "densityMap_ground.gdm"))
	if err != nil {
		t.Fatal(err)
	}
	g, _ := decodeGDM(gdm)
	types := groundTypes(g)

	start := time.Now()
	fields := buildFieldOutlines(types, g.Size, farmland, 1024, 2048)
	farmlands := buildFarmlandOutlines(farmland, 1024, 2048, func(id int) bool { return id == 55 })
	if d := time.Since(start); d > time.Second {
		t.Errorf("outline build took %v, want under 1 s", d)
	}
	area := fieldGroundByFarmland(types, g.Size, farmland, 1024)
	for _, id := range []int{55, 52, 53} {
		rings := fields[id]
		raster := groundAreaHa(area[id], g.Size, 2048) * 10000 // m²
		if a := ringsArea(rings); math.Abs(a-raster)/raster > 0.02 {
			t.Errorf("field %d: outline %0.f m² vs raster %0.f m², more than 2 %% apart", id, a, raster)
		}
		for i, r := range rings {
			if selfIntersects(r) {
				t.Errorf("field %d ring %d self-intersects", id, i)
			}
		}
	}
	if len(farmlands[55]) == 0 {
		t.Error("farmland 55 has no outline")
	}
	for id, rings := range farmlands {
		for i, r := range rings {
			if selfIntersects(r) {
				t.Errorf("farmland %d ring %d self-intersects", id, i)
			}
		}
	}
}

func TestOutlinesJSONRoundsToDecimetres(t *testing.T) {
	o := outlinesJSON(map[int][][]point2{7: {{{1.234, -2.346}, {3, 4}, {5.05, 6}}}})
	if r := o["7"]; len(r) != 1 || r[0][0] != 1.2 || r[0][1] != -2.3 || r[0][4] != 5.1 {
		t.Errorf("outlines = %v", o)
	}
}

// A speck of worked ground smaller than one 8 m cell of the former grid
// (64 m²) draws nothing, as the grid did not either.
func TestOutlinesDropSpecksUnder64SquareMetres(t *testing.T) {
	const size = 64 // 0.5 m pixels over a 32 m terrain
	ids := make([]int, size*size)
	set := func(id, x0, y0, n int) {
		for y := y0; y < y0+n; y++ {
			for x := x0; x < x0+n; x++ {
				ids[y*size+x] = id
			}
		}
	}
	set(1, 2, 2, 15)   // 56 m²
	set(2, 30, 30, 17) // 72 m²
	o := outlinesByID(ids, size, 32, func(int) float64 { return 1 })
	if len(o[1]) != 0 || len(o[2]) != 1 {
		t.Errorf("outlines: speck %d rings, field %d rings", len(o[1]), len(o[2]))
	}
}

// Other farms' farmlands are drawn coarser (1.5 px) to keep the response
// light; the player's own keep the precise tolerance.
func TestFarmlandOutlinesCoarserForOthers(t *testing.T) {
	m, w, _, _ := disk(60)
	farmland := make([]byte, len(m))
	for i, in := range m {
		if in {
			farmland[i] = 1
		}
	}
	// Same disk twice: id 1 (own) on the left half of a 2w map, id 2 on the right.
	size := 2 * w
	both := make([]byte, size*size)
	for y := 0; y < w; y++ {
		for x := 0; x < w; x++ {
			both[y*size+x] = farmland[y*w+x]
			both[y*size+w+x] = farmland[y*w+x] * 2
		}
	}
	o := buildFarmlandOutlines(both, size, float64(size)*2, func(id int) bool { return id == 1 })
	own, other := len(o[1][0]), len(o[2][0])
	if other*3 > own*2 {
		t.Errorf("points: own %d, other %d — other farms' farmlands should be coarser", own, other)
	}
}
