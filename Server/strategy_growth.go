package main

// Seasonal growth of the crops: when the game lets a crop be sown, and when
// a crop sown in a given period is harvested. Read from fruitTypes.json when
// the mod exports it (plantablePeriods, growthUpdates, harvestTransitions),
// else from the base game's foliage files (<growth><seasonal>).
//
// The game applies a period's updates on the first day of the next period
// ("updates performed at the end of the period", rice.xml), and a crop is
// sown in its first growth state.

import (
	"bytes"
	"encoding/xml"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// The game's periods, March first (Environment.PERIODS_IN_YEAR = 12).
var seasonPeriods = []string{"EARLY_SPRING", "MID_SPRING", "LATE_SPRING", "EARLY_SUMMER", "MID_SUMMER", "LATE_SUMMER",
	"EARLY_AUTUMN", "MID_AUTUMN", "LATE_AUTUMN", "EARLY_WINTER", "MID_WINTER", "LATE_WINTER"}

type cropGrowth struct {
	Plantable [12]bool
	Updates   [12]map[int]int // growth state → next state, applied at the end of the period
	Harvest   map[int]int     // harvest-ready state → state after the harvest
}

// parseFoliageGrowth reads a foliage file: its fruit type name (upper case)
// and its seasonal growth. ok is false without a <seasonal> block.
func parseFoliageGrowth(raw []byte) (string, cropGrowth, bool) {
	var g cropGrowth
	for i := range g.Updates {
		g.Updates[i] = map[int]int{}
	}
	g.Harvest = map[int]int{}
	name, seasonal := "", false
	index := map[string]int{}
	var states []struct{ name, cut, ready string }
	var transitions [][2]string
	period := -1
	dec := xml.NewDecoder(bytes.NewReader(raw))
	attr := func(se xml.StartElement, n string) string {
		for _, a := range se.Attr {
			if a.Name.Local == n {
				return a.Value
			}
		}
		return ""
	}
	var updates [][3]string // period, start, end
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", g, false
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "fruitType":
				if name == "" {
					name = strings.ToUpper(attr(t, "name"))
				}
			case "foliageState":
				n := attr(t, "name")
				if _, dup := index[n]; !dup {
					states = append(states, struct{ name, cut, ready string }{n, attr(t, "isCut"), attr(t, "isHarvestReady")})
					index[n] = len(states)
				}
			case "transition":
				transitions = append(transitions, [2]string{attr(t, "src"), attr(t, "target")})
			case "seasonal":
				seasonal = true
			case "period":
				period = -1
				for i, p := range seasonPeriods {
					if p == attr(t, "name") {
						period = i
					}
				}
				if period >= 0 && attr(t, "plantingAllowed") == "true" {
					g.Plantable[period] = true
				}
			case "update":
				if period >= 0 {
					updates = append(updates, [3]string{seasonPeriods[period], attr(t, "startState"), attr(t, "endState")})
				}
			}
		case xml.EndElement:
			if t.Name.Local == "period" || t.Name.Local == "seasonal" {
				period = -1
			}
		}
	}
	if !seasonal || name == "" {
		return name, g, false
	}
	for _, u := range updates {
		p := 0
		for i, n := range seasonPeriods {
			if n == u[0] {
				p = i
			}
		}
		if s, e := index[u[1]], index[u[2]]; s > 0 && e > 0 {
			g.Updates[p][s] = e
		}
	}
	if len(transitions) > 0 {
		for _, tr := range transitions {
			if s, e := index[tr[0]], index[tr[1]]; s > 0 && e > 0 {
				g.Harvest[s] = e
			}
		}
	} else {
		// Without explicit transitions the game harvests its harvest-ready
		// states into its cut state.
		cut := 0
		for i, s := range states {
			if cut == 0 && (s.cut == "true" || s.name == "harvested" || s.name == "cut") {
				cut = i + 1
			}
		}
		for i, s := range states {
			if cut > 0 && (s.name == "harvestReady" || s.ready == "true") && i+1 != cut {
				g.Harvest[i+1] = cut
			}
		}
	}
	return name, g, true
}

// gameCropGrowth reads every base-game fruit type listed in
// maps_fruitTypes.xml ($data/… paths under the game folder).
func gameCropGrowth(gameDir string, mapsFruitTypes []byte) map[string]cropGrowth {
	out := map[string]cropGrowth{}
	dec := xml.NewDecoder(bytes.NewReader(mapsFruitTypes))
	for {
		tok, err := dec.Token()
		if err != nil {
			return out
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "fruitType" {
			continue
		}
		for _, a := range se.Attr {
			if a.Name.Local != "filename" || !strings.HasPrefix(a.Value, "$data/") {
				continue
			}
			raw, err := os.ReadFile(filepath.Join(gameDir, "data", filepath.FromSlash(strings.TrimPrefix(a.Value, "$data/"))))
			if err != nil {
				continue
			}
			if name, g, ok := parseFoliageGrowth(raw); ok {
				out[name] = g
			}
		}
	}
}

// cropCycle is what a crop sown at a given period yields: the harvests,
// counted in periods after sowing, and the period of each.
type cropCycle struct {
	SowPeriod      int   // 1-12, March first
	HarvestOffsets []int // periods after sowing
	HarvestPeriods []int // 1-12
}

// Years the cycle holds the field: whole years up to the last harvest.
func (c cropCycle) Years() int {
	if len(c.HarvestOffsets) == 0 {
		return 1
	}
	last := c.HarvestOffsets[len(c.HarvestOffsets)-1]
	return max(1, (last+11)/12)
}

// simulate grows a crop sown at period sow (1-12), harvesting each time it
// is ready. A crop that regrows stops after maxHarvests harvests (0: a
// year after sowing).
func (g cropGrowth) simulate(sow, maxHarvests int) cropCycle {
	c := cropCycle{SowPeriod: sow}
	state := 1
	for k := 0; k < 72; k++ {
		q := (sow-1+k)%12 + 1
		if k > 0 {
			if maxHarvests == 0 && k >= 12 && len(c.HarvestOffsets) > 0 {
				break
			}
			if after, ok := g.Harvest[state]; ok {
				c.HarvestOffsets = append(c.HarvestOffsets, k)
				c.HarvestPeriods = append(c.HarvestPeriods, q)
				state = after
				if maxHarvests > 0 && len(c.HarvestOffsets) >= maxHarvests {
					break
				}
				if !g.grows(state) {
					break
				}
			}
		}
		if next, ok := g.Updates[q-1][state]; ok {
			state = next
		}
	}
	return c
}

// grows: some period moves the state on.
func (g cropGrowth) grows(state int) bool {
	for _, u := range g.Updates {
		if _, ok := u[state]; ok {
			return true
		}
	}
	return false
}

// periodMonthNum: the calendar month of a period (1 is March).
func periodMonthNum(p int) int { return (p+1)%12 + 1 }
