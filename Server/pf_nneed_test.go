package main

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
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

// The crop of each own field: the crop sown on it unless cut or withered;
// otherwise its planned crop (settings.json); a crop without PF
// requirement has no need, and a planned crop never replaces a sown one.
var wheatReq = [4]pfRequirement{{Target: 90}, {Target: 110}, {Target: 150}, {Target: 110}}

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
	reqs := map[string][4]pfRequirement{"OAT": oatReq, "MAIZE": oatReq, "WHEAT": wheatReq}
	got := nitrogenNeedCrops(fields, rows, reqs, nil)
	if len(got) != 2 || got[52] != oatReq || got[53] != oatReq {
		t.Errorf("crops = %v, want 52 and 53 only", keys(got))
	}
	all := map[int]string{51: "WHEAT", 52: "WHEAT", 53: "WHEAT", 54: "WHEAT", 55: "WHEAT", 56: "WHEAT", 60: "WHEAT"}
	got = nitrogenNeedCrops(fields, rows, reqs, all)
	for _, id := range []int{51, 54, 55} {
		if got[id] != wheatReq {
			t.Errorf("farmland %d: want the planned wheat", id)
		}
	}
	for _, id := range []int{52, 53} {
		if got[id] != oatReq {
			t.Errorf("farmland %d: the sown crop wins over the planned one", id)
		}
	}
	if _, ok := got[56]; ok {
		t.Error("sown grass (no requirement): the planned crop does not replace it")
	}
	if _, ok := got[60]; ok {
		t.Error("another farm's field")
	}
}

// settings.json plannedCrops[savegameId][farmlandId]; "" and null clear it.
func TestPlannedCropsFromSettings(t *testing.T) {
	raw := []byte(`{"plannedCrops":{"S":{"51":"WHEAT","52":"","53":null},"T":{"51":"OAT"}},"other":1}`)
	got := plannedCrops(raw, "S")
	if len(got) != 1 || got[51] != "WHEAT" {
		t.Errorf("planned = %v, want 51: WHEAT only", got)
	}
	if len(plannedCrops([]byte(`{}`), "S")) != 0 || len(plannedCrops(nil, "S")) != 0 {
		t.Error("no settings: no planned crop")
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
// fields.json, or the field's planned crop (settings.json) when it has none.
func TestNitrogenNeedEndpoints(t *testing.T) {
	dir := pfGroundWorld(t, true)
	mods := filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods")
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": strings.Replace(synthPFXML, "</precisionFarming>",
		`<fruitRequirements><fruitRequirement fruitTypeName="OAT"><soil soilTypeIndex="1" targetLevel="300"/><soil soilTypeIndex="2" targetLevel="300"/><soil soilTypeIndex="3" targetLevel="300"/><soil soilTypeIndex="4" targetLevel="300"/></fruitRequirement></fruitRequirements></precisionFarming>`, 1)})
	settings := filepath.Join(t.TempDir(), "settings.json")
	store := newPFStore(dir, mods)
	store.settingsFile = settings
	mux := http.NewServeMux()
	mux.HandleFunc("/api/map/layer/{name}", handleMapLayerWithPF(dir, store))
	mux.HandleFunc("/api/pf/fields", handlePFFields(store))
	get := func(url string) []byte {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		if w.Code != 200 {
			t.Fatalf("%s: status %d", url, w.Code)
		}
		return w.Body.Bytes()
	}
	needCells := func() (int, int) {
		var l struct {
			Data      []int `json:"data"`
			NoCropVal int   `json:"noCropVal"`
		}
		json.Unmarshal(get("/api/map/layer/pf_n_need"), &l)
		need, noCrop := 0, 0
		for _, v := range l.Data {
			switch {
			case v == l.NoCropVal:
				noCrop++
			case v <= pfNNeedCap:
				need++
			}
		}
		return need, noCrop
	}
	fieldNeed := func() *fieldNitrogenNeed {
		var pf struct {
			Fields []pfFieldSummary `json:"fields"`
		}
		json.Unmarshal(get("/api/pf/fields"), &pf)
		if len(pf.Fields) != 1 {
			t.Fatalf("fields = %+v", pf.Fields)
		}
		return pf.Fields[0].NNeed
	}
	if need, noCrop := needCells(); need != 0 || noCrop == 0 || fieldNeed() != nil {
		t.Errorf("no crop: %d cells with a need, %d without crop", need, noCrop)
	}
	os.WriteFile(settings, []byte(`{"plannedCrops":{"S":{"1":"OAT"}}}`), 0644)
	if need, _ := needCells(); need == 0 {
		t.Error("planned oat on field 1: no cell with a need")
	}
	if n := fieldNeed(); n == nil || n.KgHa <= 0 {
		t.Errorf("planned oat: field need %+v", n)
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
