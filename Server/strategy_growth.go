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

// Harvests before the field must be ploughed again, for the crops that
// regrow (FS Academy 305 poplar, 307 sugarcane: "After the third harvest,
// plow the field to avoid a yield penalty").
var harvestsPerCycle = map[string]int{"SUGARCANE": 3, "POPLAR": 3}

// growthFromExport builds a crop's growth from fruitTypes.json; ok is false
// when the export lacks it.
func growthFromExport(e fruitTypeEntry) (cropGrowth, bool) {
	var g cropGrowth
	if e.PlantablePeriods == nil || len(e.GrowthUpdates) != 12 || e.HarvestTransitions == nil {
		return g, false
	}
	for _, p := range *e.PlantablePeriods {
		if p >= 1 && p <= 12 {
			g.Plantable[p-1] = true
		}
	}
	for p, list := range e.GrowthUpdates {
		g.Updates[p] = map[int]int{}
		for _, u := range list {
			g.Updates[p][u[0]] = u[1]
		}
	}
	g.Harvest = map[int]int{}
	for _, h := range e.HarvestTransitions {
		g.Harvest[h[0]] = h[1]
	}
	return g, true
}

// attachCropGrowth gives each crop its growth, from the mod's export or
// else the base game's foliage files, and its harvests per cycle.
func attachCropGrowth(crops []strategyCrop, fruits []fruitTypeEntry, fromXML map[string]cropGrowth) {
	byName := map[string]fruitTypeEntry{}
	for _, f := range fruits {
		byName[f.Name] = f
	}
	for i := range crops {
		c := &crops[i]
		if g, ok := growthFromExport(byName[c.Name]); ok {
			c.Growth = &g
		} else if g, ok := fromXML[c.Name]; ok {
			c.Growth = &g
		}
		c.MaxHarvests = harvestsPerCycle[c.Name]
	}
}

// currentPeriod reads the game's period from farm.json (0 when unknown).
func currentPeriod(dataDir string) int {
	var farm struct {
		GameTime struct {
			Period int `json:"period"`
		} `json:"gameTime"`
	}
	if pfReadJSON(filepath.Join(dataDir, "farm.json"), &farm) != nil {
		return 0
	}
	return farm.GameTime.Period
}

// seasonalGrowth: the mod's export says whether growth follows the seasons;
// older exports leave it to the savegame's growthMode (1 is
// GrowthMode.SEASONAL).
func seasonalGrowth(exported *bool, saveDir string) bool {
	if exported != nil {
		return *exported
	}
	raw, err := os.ReadFile(filepath.Join(saveDir, "careerSavegame.xml"))
	if err != nil {
		return false
	}
	var doc struct {
		GrowthMode string `xml:"settings>growthMode"`
	}
	return xml.Unmarshal(raw, &doc) == nil && strings.TrimSpace(doc.GrowthMode) == "1"
}
