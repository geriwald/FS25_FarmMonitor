package main

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

// groundWorld is a 1024 × 1024 ground (ground types) over a 256 × 256
// farmland layer, 4 ground pixels per farmland pixel per axis, on a 256 m
// terrain (ground pixel = 0.25 m, so 160,000 ground pixels = 1 ha).
//   - farmland 1 (farmland columns 0-127) has field ground in ground
//     columns 40-199 (inside 1) and nowhere else;
//   - farmland 2 (columns 128-191, ground columns 512-767) has a grass
//     strip in ground columns 600-719;
//   - farmland 3 (columns 192-255) has none.
func groundWorld() (types []byte, farmland []byte) {
	const g, f = 1024, 256
	types = make([]byte, g*g)
	farmland = make([]byte, f*f)
	for y := 0; y < f; y++ {
		for x := 0; x < f; x++ {
			switch {
			case x < 128:
				farmland[y*f+x] = 1
			case x < 192:
				farmland[y*f+x] = 2
			default:
				farmland[y*f+x] = 3
			}
		}
	}
	for y := 0; y < g; y++ {
		for x := 40; x < 200; x++ {
			types[y*g+x] = 7 // sown
		}
		for x := 600; x < 720; x++ {
			types[y*g+x] = 14 // grass, inside farmland 2 (ground columns 512-767)
		}
	}
	return types, farmland
}

func TestPlayerFieldStats(t *testing.T) {
	types, farmland := groundWorld()
	s := playerFieldStats(types, 1024, farmland, 256, 1)
	if s.Pixels != 160*1024 || len(s.Blocks) != 1 || s.Blocks[0] != 160*1024 {
		t.Errorf("farmland 1 = %d pixels in %v, want 163840 in one block", s.Pixels, s.Blocks)
	}
	if s := playerFieldStats(types, 1024, farmland, 256, 3); s.Pixels != 0 {
		t.Errorf("farmland 3 = %d pixels, want 0", s.Pixels)
	}
	if got := groundAreaHa(160*1024, 1024, 256); math.Abs(got-160*1024*0.0625/10000) > 1e-9 {
		t.Errorf("area = %v ha", got)
	}
}

func TestPlayerFieldCrossingTwoFarmlandsIsSplit(t *testing.T) {
	types, farmland := groundWorld()
	// Move the strip so it crosses the farmland 2 | 3 boundary (ground x 768).
	for y := 0; y < 1024; y++ {
		for x := 600; x < 720; x++ {
			types[y*1024+x] = 0
		}
		for x := 720; x < 820; x++ {
			types[y*1024+x] = 14
		}
	}
	a := playerFieldStats(types, 1024, farmland, 256, 2)
	b := playerFieldStats(types, 1024, farmland, 256, 3)
	if a.Pixels != 48*1024 || b.Pixels != 52*1024 {
		t.Errorf("split = %d + %d pixels, want 49152 + 53248", a.Pixels, b.Pixels)
	}
	layer := buildFieldLayer(types, 1024, farmland, 256, 64)
	if layer.BBox["2"] == ([4]int{}) || layer.BBox["3"] == ([4]int{}) {
		t.Errorf("field layer bboxes = %v, want one field per farmland", layer.BBox)
	}
}

func TestFieldLayerMarksFieldGroundByFarmland(t *testing.T) {
	types, farmland := groundWorld()
	l := buildFieldLayer(types, 1024, farmland, 256, 64) // 16 ground px per cell
	cell := func(c, r int) int { return l.Data[r*64+c] }
	// Ground columns 40-199: cells 3-11 are fully inside (cell 2 is 8/16).
	if cell(5, 10) != 1 || cell(20, 10) != pfNoData || cell(1, 10) != pfNoData {
		t.Errorf("cells = %d %d %d, want 1, no data, no data", cell(5, 10), cell(20, 10), cell(1, 10))
	}
	if bb := l.BBox["1"]; bb[0] < 2 || bb[2] > 12 || bb[1] != 0 || bb[3] != 63 {
		t.Errorf("farmland 1 field bbox = %v", bb)
	}
	if _, ok := l.BBox["3"]; ok {
		t.Error("farmland 3 has no field ground but got a bbox")
	}
}

func TestPFSummaryOverFieldGround(t *testing.T) {
	types, farmland := groundWorld()
	// PF maps at the farmland resolution (256), all sampled at pH 9.
	in := pfInput{W: 256, Farmland: farmland, Soil: make([]byte, 256*256), PH: make([]byte, 256*256), N: make([]byte, 256*256)}
	for i := range in.Soil {
		in.Soil[i] = 4 // sampled, soil type 1
		in.PH[i] = 9
		in.N[i] = 9
	}
	got := summarizeFarmlandFields(in, types, 1024, 256, []int{1, 3})
	if len(got) != 1 || got[0].FarmlandID != 1 {
		t.Fatalf("summaries = %+v, want farmland 1 only (3 has no field ground)", got)
	}
	s := got[0]
	if math.Abs(s.AreaHa-groundAreaHa(160*1024, 1024, 256)) > 0.005 || s.SampledPct != 100 || s.PHMean == nil || *s.PHMean != 5.5 {
		t.Errorf("summary = %+v", s)
	}
}

// Real oracles: savegame2's ground map and the Alps farmland layer (local).
func TestPlayerFieldsOfSavegame2(t *testing.T) {
	fl, err := os.ReadFile(localFixture(t, "infoLayer_farmlands.grle"))
	if err != nil {
		t.Fatal(err)
	}
	_, _, farmland, _ := decodeGRLE(fl)
	gdm, err := os.ReadFile(localFixture(t, "densityMap_ground.gdm"))
	if err != nil {
		t.Fatal(err)
	}
	g, err := decodeGDM(gdm)
	if err != nil {
		t.Fatal(err)
	}
	types := groundTypes(g)
	var fj struct {
		Fields []struct {
			FarmlandID int `json:"farmlandId"`
			Polygon    struct {
				X []float64 `json:"x"`
				Z []float64 `json:"z"`
			} `json:"polygon"`
		} `json:"fields"`
	}
	if err := pfReadJSON(localFixture(t, "fields.json"), &fj); err != nil {
		t.Fatal(err)
	}
	poly := map[int]fieldPolygon{}
	for _, f := range fj.Fields {
		poly[f.FarmlandID] = fieldPolygon{FarmlandID: f.FarmlandID, X: f.Polygon.X, Z: f.Polygon.Z}
	}
	ha := func(px int) float64 { return math.Round(groundAreaHa(px, 4096, 2048)*100) / 100 }
	for _, c := range []struct {
		id                    int
		total, inside, blocks float64
	}{{55, 2.92, -1, 1}, {52, 1.13, 0.79, 0}, {53, 1.53, 1.19, 1}, {51, 0.58, 0.56, 1}, {50, 0, -1, 0}} {
		s := playerFieldStats(types, 4096, farmland, 1024, c.id)
		if ha(s.Pixels) != c.total {
			t.Errorf("farmland %d: %.2f ha of field ground, want %.2f", c.id, ha(s.Pixels), c.total)
		}
		if c.blocks == 1 && (len(s.Blocks) != 1) {
			t.Errorf("farmland %d: %d blocks, want 1", c.id, len(s.Blocks))
		}
		if c.inside >= 0 {
			in := fieldGroundInside(types, 4096, farmland, 1024, c.id, 2048, poly[c.id])
			if ha(in) != c.inside {
				t.Errorf("farmland %d: %.2f ha inside the map polygon, want %.2f", c.id, ha(in), c.inside)
			}
		}
	}
}

// A patch smaller than half a cell does not make the cell a field, and PF
// values outside the field ground of a farmland stay out of its summary.
func TestPlayerFieldThresholds(t *testing.T) {
	types, farmland := groundWorld()
	for y := 500; y < 505; y++ {
		for x := 300; x < 305; x++ {
			types[y*1024+x] = 2 // a 5 × 5 cultivated patch in farmland 1
		}
	}
	l := buildFieldLayer(types, 1024, farmland, 256, 64)
	if v := l.Data[(500/16)*64+300/16]; v != pfNoData {
		t.Errorf("cell with a 25-pixel patch = %d, want no data", v)
	}

	in := pfInput{W: 256, Farmland: farmland, Soil: make([]byte, 256*256), PH: make([]byte, 256*256), N: make([]byte, 256*256)}
	for i := range in.Soil {
		in.Soil[i] = 4
		in.PH[i] = 21 // pH 7.0 off the field ground
		if x := i % 256; x >= 10 && x < 50 {
			in.PH[i] = 9 // pH 5.5 on the field ground (ground columns 40-199)
		}
	}
	s := summarizeFarmlandFields(in, types, 1024, 256, []int{1})[0]
	if s.PHMean == nil || *s.PHMean != 5.5 {
		t.Errorf("pH = %v, want 5.5 from the field ground only", s.PHMean)
	}
}

// encodeGDM writes a "!MDF" file of 4-bit raw blocks (one compression range).
func encodeGDM(size int, types []byte) []byte {
	dimLog2 := 0
	for 1<<(dimLog2+5) < size {
		dimLog2++
	}
	out := []byte{'!', 'M', 'D', 'F', byte(dimLog2), 5, 2, 4, 1}
	per := size / 32
	for c := 0; c < per*per; c++ {
		by, bx := (c/per)*32, (c%per)*32
		vals := make([]uint16, 1024)
		for i := range vals {
			vals[i] = uint16(types[(by+i/32)*size+bx+i%32])
		}
		out = append(out, gdmBlock(4, nil, vals)...)
	}
	return out
}

// pfGroundWorld is pfWorld with a ground map: field ground under field A
// (farmland 1, own) and under field B (farmland 2, for sale).
func pfGroundWorld(t *testing.T, withPF bool) string {
	dir := pfWorld(t, 30, 60, withPF)
	var meta pfMapMeta
	pfReadJSON(filepath.Join(dir, "mapMeta.json"), &meta)
	types := make([]byte, 1024*1024)
	for y := 0; y < 1024; y++ {
		for x := 32; x < 480; x++ { // world x -120 … -8
			types[y*1024+x] = 7
		}
		for x := 552; x < 712; x++ { // world x 10 … 50
			types[y*1024+x] = 14
		}
	}
	os.WriteFile(filepath.Join(meta.SavegameDir, "densityMap_ground.gdm"), encodeGDM(1024, types), 0644)
	return dir
}

func TestPlayerFieldEndpoints(t *testing.T) {
	dir := pfGroundWorld(t, true)
	code, body := pfGet(t, dir, "/api/pf/fields")
	var pf struct {
		Fields []pfFieldSummary `json:"fields"`
	}
	json.Unmarshal(body, &pf)
	// Own farmland 1 only; its area comes from the ground map: 448 × 1024
	// ground pixels of 0.0625 m².
	if code != 200 || len(pf.Fields) != 1 || pf.Fields[0].FarmlandID != 1 || pf.Fields[0].AreaHa != 2.87 {
		t.Errorf("/api/pf/fields = %d %+v", code, pf.Fields)
	}

	code, body = pfGet(t, dir, "/api/map/layer/fields")
	var layer struct {
		Res      int                    `json:"res"`
		BBox     map[string][4]int      `json:"bbox"`
		Outlines map[string][][]float64 `json:"outlines"`
	}
	json.Unmarshal(body, &layer)
	if code != 200 || layer.BBox["1"] == ([4]int{}) || layer.BBox["2"] == ([4]int{}) {
		t.Errorf("/api/map/layer/fields = %d, bbox %v", code, layer.BBox)
	}
	checkOutlines(t, "fields", layer.Outlines, "1", "2")

	// Without Precision Farming the fields still exist.
	noPF := pfGroundWorld(t, false)
	if code, _ := pfGet(t, noPF, "/api/map/layer/fields"); code != 200 {
		t.Errorf("fields layer without PF: status %d", code)
	}
	code, body = pfGet(t, noPF, "/api/fields/player")
	var pl struct {
		Fields []struct {
			FarmlandID  int     `json:"farmlandId"`
			AreaHa      float64 `json:"areaHa"`
			Owned       bool    `json:"owned"`
			HasMapField bool    `json:"hasMapField"`
		} `json:"fields"`
	}
	json.Unmarshal(body, &pl)
	if code != 200 || len(pl.Fields) != 2 || pl.Fields[0].FarmlandID != 1 || !pl.Fields[0].Owned || pl.Fields[1].Owned || !pl.Fields[0].HasMapField {
		t.Errorf("/api/fields/player = %d %+v", code, pl.Fields)
	}
}

// Exact soil shares, for the strategy module (rounded percentages would
// shift its yield by up to half a point per soil type).
func TestPFSummaryExactSoilShares(t *testing.T) {
	types, farmland := groundWorld()
	in := pfInput{W: 256, Farmland: farmland, Soil: make([]byte, 256*256), PH: make([]byte, 256*256), N: make([]byte, 256*256)}
	for i := range in.Soil {
		in.Soil[i] = 4
		if x := i % 256; x >= 10 && x < 20 {
			in.Soil[i] = 4 | 2 // soil type 3 on a quarter of the field ground (columns 10-19 of 10-49)
		}
	}
	s := summarizeFarmlandFields(in, types, 1024, 256, []int{1})[0]
	if len(s.SoilShares) != 4 || math.Abs(s.SoilShares[0]-0.75) > 1e-9 || math.Abs(s.SoilShares[2]-0.25) > 1e-9 {
		t.Errorf("soil shares = %v, want [0.75 0 0.25 0]", s.SoilShares)
	}
}

// A field the player made exists only with at least 0.1 ha of worked
// ground (Lead, 2026-11-28: farmland 50, the farmyard, read as a field). Map
// fields are kept whatever their ground.
func TestPlayerFieldRowsNeedWorkedGround(t *testing.T) {
	types, farmland := groundWorld()
	for y := 0; y < 5; y++ {
		for x := 900; x < 905; x++ {
			types[y*1024+x] = 7 // 25 pixels, 1.6 m², in farmland 3
		}
	}
	owners := map[int]int{1: 1, 2: 1, 3: 1}
	rows := playerFieldRows(types, 1024, farmland, 256, 256, owners, 1, map[int]bool{1: true})
	ids := map[int]bool{}
	for _, r := range rows {
		ids[r.FarmlandID] = true
	}
	if !ids[1] || !ids[2] || ids[3] {
		t.Errorf("rows = %+v, want farmlands 1 (map field) and 2 (0.77 ha), not 3 (1.6 m²)", rows)
	}
	// A map field keeps its row with a patch under the threshold.
	rows = playerFieldRows(types, 1024, farmland, 256, 256, owners, 1, map[int]bool{3: true})
	found := false
	for _, r := range rows {
		found = found || r.FarmlandID == 3
	}
	if !found {
		t.Error("a map field with little worked ground lost its row")
	}
}
