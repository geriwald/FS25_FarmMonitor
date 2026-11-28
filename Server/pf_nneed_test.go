package main

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// PF requirements of oat as PrecisionFarming.xml gives them (soil types 1-4).
var oatReq = [4]pfRequirement{{Target: 80, Reduction: 60}, {Target: 100, Reduction: 80}, {Target: 140, Reduction: 120}, {Target: 100, Reduction: 80}}

// One pixel worked out by hand: oat on soil type 3 wants 140 kg N/ha;
// nitrogen state 21 holds (21 − 1) × 5 = 100 kg; the need is 40 kg N/ha.
// Soil holding more than the target needs nothing.
func TestNitrogenNeedKgOfAPixel(t *testing.T) {
	if got := nitrogenNeedKg(oatReq, 2, 21); got != 40 {
		t.Errorf("need = %v, want 40", got)
	}
	if got := nitrogenNeedKg(oatReq, 0, 21); got != 0 {
		t.Errorf("soil type 1 (target 80) at 100 kg: need %v, want 0", got)
	}
}

// A 4 × 4 map reduced to 2 × 2 cells: farmland 1 (top left) has oat on
// sampled soil type 3 at state 21; farmland 2 (top right) has no crop;
// farmland 3 (bottom left) has oat on unsampled soil; bottom right has no
// farmland.
func needWorld() pfInput {
	in := pfInput{W: 4, Farmland: make([]byte, 16), Soil: make([]byte, 16), PH: make([]byte, 16), N: make([]byte, 16)}
	for y := 0; y < 4; y++ {
		for x := 0; x < 4; x++ {
			i := y*4 + x
			switch {
			case y < 2 && x < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 1, 2|pfSampledBit, 21
			case y < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 2, 2|pfSampledBit, 21
			case x < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 3, 2, 21
			}
		}
	}
	return in
}

func TestNitrogenNeedLayer(t *testing.T) {
	crops := map[int][4]pfRequirement{1: oatReq, 3: oatReq}
	l := buildNitrogenNeedLayer(needWorld(), 2, crops)
	want := []int{40, pfNoCrop, pfUnsampled, pfNoData}
	for i, v := range want {
		if l.Data[i] != v {
			t.Errorf("cell %d = %d, want %d", i, l.Data[i], v)
		}
	}
}

// The crop of each own field: the crop in place, none when cut, withered
// or without a PF requirement; the planned crop only on fields without one.
func TestNitrogenNeedCrops(t *testing.T) {
	fields := []byte(`{"fields":[
		{"farmlandId":51,"owned":true,"fruitType":"GRASS","cut":true},
		{"farmlandId":52,"owned":true,"fruitType":"MAIZE"},
		{"farmlandId":53,"owned":true,"fruitType":"OAT","harvestReady":true},
		{"farmlandId":54,"owned":true,"fruitType":"OAT","withered":true},
		{"farmlandId":56,"owned":true,"fruitType":"GRASS"},
		{"farmlandId":60,"owned":false,"fruitType":"OAT"}],
		"playerMadeFields":[{"farmlandId":55,"fruitType":"","growthStage":0}]}`)
	rows := []playerFieldRow{{55, 2.92, true, false}}
	reqs := map[string][4]pfRequirement{"OAT": oatReq, "MAIZE": oatReq, "WHEAT": oatReq}
	got := nitrogenNeedCrops(fields, rows, reqs, "")
	if len(got) != 2 || got[52] != oatReq || got[53] != oatReq {
		t.Errorf("crops = %v, want 52 and 53 only", keys(got))
	}
	got = nitrogenNeedCrops(fields, rows, reqs, "WHEAT")
	for _, id := range []int{51, 52, 53, 54, 55} {
		if _, ok := got[id]; !ok {
			t.Errorf("planned WHEAT: farmland %d has no requirement", id)
		}
	}
	if _, ok := got[56]; ok {
		t.Error("a field with a crop in place keeps it, even without a requirement")
	}
	if _, ok := got[60]; ok {
		t.Error("another farm's field")
	}
}

func keys(m map[int][4]pfRequirement) []int {
	var out []int
	for k := range m {
		out = append(out, k)
	}
	return out
}

// The field's need over its sampled field ground: mean in kg N/ha and total
// in kg N. groundWorld's farmland 1 has field ground in its ground columns
// 40-199, that is farmland columns 10-49, on a 256 m terrain (1 m pixels).
func TestFieldNitrogenNeed(t *testing.T) {
	types, farmland := groundWorld()
	in := pfInput{W: 256, Farmland: farmland, Soil: make([]byte, 256*256), PH: make([]byte, 256*256), N: make([]byte, 256*256)}
	for i := range in.Soil {
		in.Soil[i], in.N[i] = 2|pfSampledBit, 21 // 40 kg N/ha missing for oat
		if x := i % 256; x >= 10 && x < 30 {
			in.N[i] = 29 // 140 kg: nothing missing on half of the field ground
		}
	}
	got := fieldNitrogenNeeds(in, types, 1024, 256, map[int][4]pfRequirement{1: oatReq})
	n, ok := got[1]
	if !ok || n.KgHa != 20 {
		t.Fatalf("farmland 1 = %+v, want 20 kg N/ha", n)
	}
	// 40 columns × 256 rows of 1 m² = 1.024 ha at 20 kg/ha.
	if math.Abs(n.Kg-20.48) > 0.01 {
		t.Errorf("total = %v kg, want 20.48", n.Kg)
	}
	if _, ok := got[2]; ok {
		t.Error("farmland 2 has no crop: no need")
	}
}

// The endpoints: the layer and the field totals follow the crop in
// fields.json, or the planned crop (?crop=) on a field without one.
func TestNitrogenNeedEndpoints(t *testing.T) {
	dir := pfGroundWorld(t, true)
	mods := filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods")
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": strings.Replace(synthPFXML, "</precisionFarming>",
		`<fruitRequirements><fruitRequirement fruitTypeName="OAT"><soil soilTypeIndex="1" targetLevel="300"/><soil soilTypeIndex="2" targetLevel="300"/><soil soilTypeIndex="3" targetLevel="300"/><soil soilTypeIndex="4" targetLevel="300"/></fruitRequirement></fruitRequirements></precisionFarming>`, 1)})
	type layerBody struct {
		Data      []int `json:"data"`
		NoCropVal int   `json:"noCropVal"`
	}
	needCells := func(url string) (int, int) {
		code, body := pfGet(t, dir, url)
		if code != 200 {
			t.Fatalf("%s: status %d", url, code)
		}
		var l layerBody
		json.Unmarshal(body, &l)
		need, noCrop := 0, 0
		for _, v := range l.Data {
			switch {
			case v == l.NoCropVal:
				noCrop++
			case v < pfNNeedCap+1:
				need++
			}
		}
		return need, noCrop
	}
	if need, noCrop := needCells("/api/map/layer/pf_n_need"); need != 0 || noCrop == 0 {
		t.Errorf("no crop in place: %d cells with a need, %d without crop", need, noCrop)
	}
	if need, _ := needCells("/api/map/layer/pf_n_need?crop=OAT"); need == 0 {
		t.Error("planned oat: no cell with a need")
	}
	_, body := pfGet(t, dir, "/api/pf/fields?crop=OAT")
	var pf struct {
		Fields []pfFieldSummary `json:"fields"`
	}
	json.Unmarshal(body, &pf)
	if len(pf.Fields) != 1 || pf.Fields[0].NNeed == nil || pf.Fields[0].NNeed.KgHa <= 0 {
		t.Errorf("/api/pf/fields?crop=OAT = %+v", pf.Fields)
	}
	_, body = pfGet(t, dir, "/api/pf/fields")
	pf.Fields = nil
	json.Unmarshal(body, &pf)
	if pf.Fields[0].NNeed != nil {
		t.Error("no crop: no field need")
	}
}

// Field 53 of the live save with its real crop, oat (savegame fields.xml,
// 2026-11-28), on its real maps: the need is the mean, over the sampled
// field ground, of oat's target on each pixel's soil less its nitrogen,
// counted here pixel by pixel. Its nitrogen reaches 220 kg on some pixels,
// above every oat target, so the floor at 0 matters.
func TestFieldNitrogenNeedOfField53(t *testing.T) {
	read := func(name string) []byte {
		b, err := os.ReadFile(localFixture(t, name))
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	_, _, farmland, _ := decodeGRLE(read("infoLayer_farmlands.grle"))
	_, _, soil, _ := decodeGRLE(read("precisionFarming_soilMap.grle"))
	_, _, ph, _ := decodeGRLE(read("precisionFarming_phMap.grle"))
	_, _, n, _ := decodeGRLE(read("precisionFarming_nitrogenMap.grle"))
	g, err := decodeGDM(read("densityMap_ground.gdm"))
	if err != nil {
		t.Fatal(err)
	}
	types := groundTypes(g)
	in := pfInput{W: 1024, Farmland: farmland, Soil: soil, PH: ph, N: n}
	need := fieldNitrogenNeeds(in, types, g.Size, 2048, map[int][4]pfRequirement{53: oatReq})[53]
	sum, cnt, floored := 0.0, 0, 0
	for i, id := range farmland {
		if id != 53 || soil[i]&4 == 0 || !mostlyWorked(types, g.Size, 1024, i) {
			continue
		}
		kg := 0.0
		if st := int(n[i] & 63); st > 1 {
			kg = float64(st-1) * 5
		}
		d := oatReq[soil[i]&3].Target - kg
		if d < 0 {
			d, floored = 0, floored+1
		}
		sum += d
		cnt++
	}
	if cnt == 0 {
		t.Skip("field 53 not sampled in the fixture")
	}
	if want := math.Round(sum / float64(cnt)); need.KgHa != want {
		t.Errorf("field 53 needs %v kg N/ha, want %v", need.KgHa, want)
	}
	if floored == 0 {
		t.Error("no pixel above oat's target: the floor is not exercised")
	}
	t.Logf("field 53, oat: %v kg N/ha, %v kg N in all (%d of %d pixels need nothing)", need.KgHa, need.Kg, floored, cnt)
}

func mostlyWorked(types []byte, gSize, w, i int) bool {
	k := gSize / w
	y, x := i/w, i%w
	worked := 0
	for dy := 0; dy < k; dy++ {
		for dx := 0; dx < k; dx++ {
			if types[(y*k+dy)*gSize+x*k+dx] != 0 {
				worked++
			}
		}
	}
	return worked*2 >= k*k
}
