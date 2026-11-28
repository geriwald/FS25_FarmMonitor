package main

// Player fields: a field is the worked ground of a farmland, read from the
// savegame's densityMap_ground.gdm (ground type ≠ 0), numbered by the
// farmland. Spec: docs/specs/2026-11-28-player-fields-design.md

import (
	"math"
	"strconv"
)

// groundTypes keeps channels 0-3 of the ground map, the ground type
// (maps_fieldGround.xml: 1 stubble tillage … 7 sown … 14 grass, 0 none).
func groundTypes(g gdmImage) []byte {
	out := make([]byte, len(g.Values))
	for i, v := range g.Values {
		out[i] = byte(v & 15)
	}
	return out
}

func groundAreaHa(pixels, groundSize int, terrainSize float64) float64 {
	m := terrainSize / float64(groundSize)
	return float64(pixels) * m * m / 10000
}

type fieldGroundStats struct {
	Pixels int
	Blocks []int // sizes of the 4-connected blocks, in ground pixels
}

// playerFieldStats measures the field ground of one farmland. The farmland
// layer is coarser than the ground: each farmland pixel covers k × k ground
// pixels. Blocks are cut at the farmland boundary.
func playerFieldStats(types []byte, gSize int, farmland []byte, fSize, id int) fieldGroundStats {
	k := gSize / fSize
	in := func(p int) bool {
		y, x := p/gSize, p%gSize
		return types[p] != 0 && int(farmland[(y/k)*fSize+x/k]) == id
	}
	var s fieldGroundStats
	seen := make(map[int]bool)
	for p := range types {
		if !in(p) || seen[p] {
			continue
		}
		n, stack := 0, []int{p}
		seen[p] = true
		for len(stack) > 0 {
			q := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			n++
			x := q % gSize
			for _, nb := range [4]int{q - 1, q + 1, q - gSize, q + gSize} {
				if nb < 0 || nb >= len(types) || (nb == q-1 && x == 0) || (nb == q+1 && x == gSize-1) {
					continue
				}
				if !seen[nb] && in(nb) {
					seen[nb] = true
					stack = append(stack, nb)
				}
			}
		}
		s.Pixels += n
		s.Blocks = append(s.Blocks, n)
	}
	return s
}

// fieldGroundByFarmland counts, in one pass, the field ground pixels of
// every farmland.
func fieldGroundByFarmland(types []byte, gSize int, farmland []byte, fSize int) map[int]int {
	k := gSize / fSize
	counts := map[int]int{}
	for p, t := range types {
		if t == 0 {
			continue
		}
		if id := farmland[(p/gSize/k)*fSize+(p%gSize)/k]; pfHasFarmland(id) {
			counts[int(id)]++
		}
	}
	return counts
}

// fieldGroundInside counts a farmland's field ground pixels whose centre
// lies inside a map field polygon (world coordinates).
func fieldGroundInside(types []byte, gSize int, farmland []byte, fSize, id int, terrainSize float64, poly fieldPolygon) int {
	if len(poly.X) < 3 {
		return 0
	}
	k, m := gSize/fSize, terrainSize/float64(gSize)
	n := 0
	for p, t := range types {
		y, x := p/gSize, p%gSize
		if t == 0 || int(farmland[(y/k)*fSize+x/k]) != id {
			continue
		}
		if pointInPolygon((float64(x)+0.5)*m-terrainSize/2, (float64(y)+0.5)*m-terrainSize/2, poly.X, poly.Z) {
			n++
		}
	}
	return n
}

// buildFieldLayer reduces the field ground to a res × res categorical grid:
// a cell holds the farmland id whose field ground covers at least half of it.
func buildFieldLayer(types []byte, gSize int, farmland []byte, fSize, res int) pfLayer {
	k, c := gSize/fSize, gSize/res
	l := pfLayer{Res: res, Data: make([]int, res*res)}
	for row := 0; row < res; row++ {
		for col := 0; col < res; col++ {
			counts := map[int]int{}
			for y := row * c; y < (row+1)*c; y++ {
				for x := col * c; x < (col+1)*c; x++ {
					if types[y*gSize+x] != 0 {
						if id := int(farmland[(y/k)*fSize+x/k]); pfHasFarmland(byte(id)) {
							counts[id]++
						}
					}
				}
			}
			best, bestN := pfNoData, 0
			for id, n := range counts {
				if n > bestN || (n == bestN && id < best) {
					best, bestN = id, n
				}
			}
			if bestN*2 < c*c {
				best = pfNoData
			}
			l.Data[row*res+col] = best
		}
	}
	l.BBox = categoryBBoxes(l)
	return l
}

// summarizeFarmlandFields gives, for each listed farmland that has field
// ground, its area (from the ground map) and its PF values over the PF
// pixels that are at least half field ground. PF values come from sampled
// pixels only, as in summarizePFFields.
func summarizeFarmlandFields(in pfInput, types []byte, gSize int, terrainSize float64, ids []int) []pfFieldSummary {
	k := gSize / in.W
	pxHa := math.Pow(terrainSize/float64(in.W), 2) / 10000
	out := []pfFieldSummary{}
	area := fieldGroundByFarmland(types, gSize, in.Farmland, in.W)
	for _, id := range ids {
		if area[id] == 0 {
			continue
		}
		var soil [4]int
		n, sampled := 0, 0
		var phSum, limeL, nSum float64
		for i, fid := range in.Farmland {
			if int(fid) != id {
				continue
			}
			y, x := i/in.W, i%in.W
			field := 0
			for dy := 0; dy < k; dy++ {
				for dx := 0; dx < k; dx++ {
					if types[(y*k+dy)*gSize+x*k+dx] != 0 {
						field++
					}
				}
			}
			if field*2 < k*k {
				continue
			}
			n++
			t := int(in.Soil[i] & 3)
			soil[t]++
			if in.Soil[i]&pfSampledBit == 0 {
				continue
			}
			sampled++
			ph := int(in.PH[i] & 31)
			phSum += pfPH(ph)
			limeL += pfLimeSteps(t, ph) * pfLimeLPerStep * pxHa
			nSum += pfNitrogenKg(int(in.N[i] & 63))
		}
		s := pfFieldSummary{FarmlandID: id, AreaHa: math.Round(groundAreaHa(area[id], gSize, terrainSize)*100) / 100, SoilPct: map[string]int{}}
		if n > 0 {
			s.SampledPct = int(math.Round(float64(sampled) / float64(n) * 100))
			s.SoilShares = make([]float64, 4)
			for t, c := range soil {
				s.SoilShares[t] = float64(c) / float64(n)
				if c > 0 {
					s.SoilPct[strconv.Itoa(t+1)] = int(math.Round(float64(c) / float64(n) * 100))
				}
			}
		}
		if sampled > 0 {
			ph := math.Round(phSum/float64(sampled)*100) / 100
			lime := int(math.Round(limeL))
			nm := int(math.Round(nSum / float64(sampled)))
			s.PHMean, s.LimeL, s.NMean = &ph, &lime, &nm
		}
		out = append(out, s)
	}
	return out
}
