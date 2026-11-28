package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// ---------------------------------------------------------------------------
// Synthetic maps
// ---------------------------------------------------------------------------

// encodeGRLE is the inverse of decodeGRLE, for building test files.
func encodeGRLE(w, h int, pix []byte) []byte {
	var s []byte
	for i := 0; i < len(pix); {
		j := i
		for j < len(pix) && pix[j] == pix[i] {
			j++
		}
		n := j - i
		s = append(s, pix[i])
		if n > 1 {
			s = append(s, pix[i])
			for left := n - 2; ; left -= 0xFF {
				if left < 0xFF {
					s = append(s, byte(left))
					break
				}
				s = append(s, 0xFF)
			}
		}
		i = j
	}
	return grleHeader(w, h, s)
}

const sw = 256 // synthetic layers are 256 x 256 pixels

// synthMaps builds a 256 x 256 world: farmland 1 covers columns 0-127 and is
// sampled, farmland 2 covers columns 128-191 and is not sampled, and columns
// 192-255 belong to no farmland. hiddenPH and hiddenN are the values stored
// under farmland 2, which must never reach a response.
func synthMaps(hiddenPH, hiddenN byte) pfInput {
	in := pfInput{W: sw, Farmland: make([]byte, sw*sw), Soil: make([]byte, sw*sw), PH: make([]byte, sw*sw), N: make([]byte, sw*sw)}
	for y := 0; y < sw; y++ {
		for x := 0; x < sw; x++ {
			i := y*sw + x
			switch {
			case x < 128:
				in.Farmland[i] = 1
				soil := byte(0) // soil type 1 in the left half of farmland 1
				if x >= 64 {
					soil = 2 // soil type 3 in its right half
				}
				in.Soil[i] = soil | 4 // sampled
				in.PH[i] = 9          // pH 5.5
				in.N[i] = 9           // 40 kg/ha
			case x < 192:
				in.Farmland[i] = 2
				in.Soil[i] = 1 // soil type 2, not sampled
				in.PH[i] = hiddenPH
				in.N[i] = hiddenN
			default:
				in.Farmland[i] = 255
			}
		}
	}
	return in
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

func TestPFValueTables(t *testing.T) {
	// PrecisionFarming.xml: state 1 -> pH 4.5, 9 -> 5.5, 21 -> 7.0; N 5 kg per state above 1.
	for s, want := range map[int]float64{0: 4.5, 1: 4.5, 9: 5.5, 21: 7.0} {
		if got := pfPH(s); got != want {
			t.Errorf("pfPH(%d) = %v, want %v", s, got, want)
		}
	}
	for s, want := range map[int]float64{0: 0, 1: 0, 9: 40, 45: 220} {
		if got := pfNitrogenKg(s); got != want {
			t.Errorf("pfNitrogenKg(%d) = %v, want %v", s, got, want)
		}
	}
	// Soil type 3 (index 2) has optimum 6.75: pH 5.5 is 10 steps short.
	if got := pfLimeSteps(2, 9); got != 10 {
		t.Errorf("pfLimeSteps(2, 9) = %v, want 10", got)
	}
	if got := pfLimeSteps(0, 21); got != 0 {
		t.Errorf("pfLimeSteps above optimum = %v, want 0", got)
	}
}

func TestPFGridResolution(t *testing.T) {
	for _, c := range []struct {
		terrain float64
		w, want int
	}{{2048, 1024, 256}, {4096, 2048, 512}, {8192, 4096, 512}, {1024, 512, 128}, {2048, 128, 128}} {
		if got := pfGridRes(c.terrain, c.w); got != c.want {
			t.Errorf("pfGridRes(%v, %d) = %d, want %d", c.terrain, c.w, got, c.want)
		}
	}
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

func cell(l pfLayer, col, row int) int { return l.Data[row*l.Res+col] }

func TestPFLayersCropToFarmlandAndHideUnsampledSoil(t *testing.T) {
	layers := buildPFLayers(synthMaps(30, 60), 64) // 4 x 4 pixels per cell

	ph := layers["pf_ph"]
	if got := cell(ph, 0, 0); got != 9 {
		t.Errorf("sampled pH cell = %d, want 9", got)
	}
	if got := cell(ph, 40, 0); got != pfUnsampled {
		t.Errorf("unsampled pH cell = %d, want %d", got, pfUnsampled)
	}
	if got := cell(ph, 60, 0); got != pfNoData {
		t.Errorf("pH cell outside farmland = %d, want %d", got, pfNoData)
	}
	if got := cell(layers["pf_nitrogen"], 40, 0); got != pfUnsampled {
		t.Errorf("unsampled nitrogen cell = %d", got)
	}
	if got := cell(layers["pf_lime"], 40, 0); got != pfUnsampled {
		t.Errorf("unsampled lime cell = %d", got)
	}
	// Lime need: soil type 1 (optimum 6.0) at pH 5.5 is 4 steps, soil type 3 is 10.
	if got := cell(layers["pf_lime"], 0, 0); got != 4 {
		t.Errorf("lime cell on soil type 1 = %d, want 4", got)
	}
	if got := cell(layers["pf_lime"], 20, 0); got != 10 {
		t.Errorf("lime cell on soil type 3 = %d, want 10", got)
	}
	// Soil type is shown whether sampled or not.
	soil := layers["pf_soil"]
	if cell(soil, 0, 0) != 1 || cell(soil, 20, 0) != 3 || cell(soil, 40, 0) != 2 || cell(soil, 60, 0) != pfNoData {
		t.Errorf("soil cells = %d %d %d %d", cell(soil, 0, 0), cell(soil, 20, 0), cell(soil, 40, 0), cell(soil, 60, 0))
	}
	fl := layers["farmlands"]
	if cell(fl, 0, 0) != 1 || cell(fl, 40, 0) != 2 || cell(fl, 60, 0) != pfNoData {
		t.Errorf("farmland cells = %d %d %d", cell(fl, 0, 0), cell(fl, 40, 0), cell(fl, 60, 0))
	}
	if bb := fl.BBox["2"]; bb != [4]int{32, 0, 47, 63} {
		t.Errorf("farmland 2 bbox = %v, want [32 0 47 63]", bb)
	}
	if bb := soil.BBox["3"]; bb != [4]int{16, 0, 31, 63} {
		t.Errorf("soil type 3 bbox = %v, want [16 0 31 63]", bb)
	}
}

func TestPFCellStraddlingTwoFarmlandsTakesTheMajority(t *testing.T) {
	in := synthMaps(13, 20)
	// In cell (0, 0) (pixels 0-3), give 3 of the 16 pixels to farmland 2.
	for _, i := range []int{0, 1, 2} {
		in.Farmland[i] = 2
	}
	if got := cell(buildPFLayers(in, 64)["farmlands"], 0, 0); got != 1 {
		t.Errorf("straddling cell = %d, want majority farmland 1", got)
	}
}

func TestPFPartlySampledCellUsesSampledPixelsOnly(t *testing.T) {
	in := synthMaps(13, 20)
	// Cell (0, 0): unsample 12 of its 16 pixels and give them a high pH.
	for y := 0; y < 4; y++ {
		for x := 1; x < 4; x++ {
			i := y*sw + x
			in.Soil[i] &^= 4
			in.PH[i] = 29
		}
	}
	if got := cell(buildPFLayers(in, 64)["pf_ph"], 0, 0); got != 9 {
		t.Errorf("partly sampled cell = %d, want 9 from the sampled pixels only", got)
	}
}

// ---------------------------------------------------------------------------
// Per-field summaries
// ---------------------------------------------------------------------------

// On a 256 m world with 256 pixels, one pixel is 1 m. Field A covers the
// sampled farmland 1 between x = -120 and -8 m; field B lies on the
// unsampled farmland 2.
var synthFields = []fieldPolygon{
	{FarmlandID: 1, X: []float64{-120, -8, -8, -120}, Z: []float64{-120, -120, 120, 120}},
	{FarmlandID: 2, X: []float64{10, 50, 50, 10}, Z: []float64{-100, -100, 100, 100}},
}

func TestPFFieldSummaries(t *testing.T) {
	got := summarizePFFields(synthMaps(30, 60), 256, synthFields)
	if len(got) != 2 {
		t.Fatalf("want 2 summaries, got %d", len(got))
	}
	a := got[0]
	if a.FarmlandID != 1 || a.SampledPct != 100 {
		t.Errorf("field A = %+v", a)
	}
	if math.Abs(a.AreaHa-112*240/10000.0) > 0.01 {
		t.Errorf("field A area = %v ha, want about 2.69", a.AreaHa)
	}
	if a.PHMean == nil || *a.PHMean != 5.5 || a.NMean == nil || *a.NMean != 40 {
		t.Errorf("field A pH/N = %v / %v", a.PHMean, a.NMean)
	}
	// 56 of the 112 columns are soil type 1 (4 steps), 56 are soil type 3 (10 steps).
	wantLime := (56*4 + 56*10) * 240 * pfLimeLPerStep / 10000.0
	if a.LimeL == nil || math.Abs(float64(*a.LimeL)-wantLime) > 1 {
		t.Errorf("field A lime = %v L, want %.0f", a.LimeL, wantLime)
	}
	if a.SoilPct["1"] != 50 || a.SoilPct["3"] != 50 {
		t.Errorf("field A soil mix = %v", a.SoilPct)
	}

	b := got[1]
	if b.SampledPct != 0 || b.PHMean != nil || b.LimeL != nil || b.NMean != nil {
		t.Errorf("unsampled field B = %+v, want sampledPct 0 and no values", b)
	}
	if b.SoilPct["2"] != 100 {
		t.Errorf("field B soil mix = %v, want type 2 only", b.SoilPct)
	}
}

// ---------------------------------------------------------------------------
// Real data (savegame2)
// ---------------------------------------------------------------------------

func loadSavegamePF(t *testing.T) pfInput {
	t.Helper()
	in := pfInput{}
	for name, dst := range map[string]*[]byte{
		"precisionFarming_soilMap.grle":     &in.Soil,
		"precisionFarming_phMap.grle":       &in.PH,
		"precisionFarming_nitrogenMap.grle": &in.N,
	} {
		data, err := os.ReadFile(localFixture(t, name))
		if err != nil {
			t.Fatal(err)
		}
		w, _, pix, err := decodeGRLE(data)
		if err != nil {
			t.Fatal(err)
		}
		in.W, *dst = w, pix
	}
	return in
}

// The farmland layer belongs to the map's author, so this oracle runs only
// when the file is present locally.
func TestPFFarmland55MatchesTheGame(t *testing.T) {
	data, err := os.ReadFile(localFixture(t, "infoLayer_farmlands.grle"))
	if err != nil {
		t.Fatal(err)
	}
	in := loadSavegamePF(t)
	_, _, in.Farmland, _ = decodeGRLE(data)
	n, mix := 0, [4]int{}
	for i, id := range in.Farmland {
		if id == 55 {
			n++
			mix[in.Soil[i]&3]++
		}
	}
	if n != 11659 {
		t.Errorf("farmland 55 has %d pixels, want 11,659 (4.66 ha in game)", n)
	}
	// In-game soil distribution of farmland 55: 54 % / 26 % / 19 %.
	for k, want := range []float64{54, 26, 19} {
		if got := float64(mix[k]) / float64(n) * 100; math.Abs(got-want) > 5 {
			t.Errorf("soil type %d = %.0f %%, want %v %% within 5 points", k+1, got, want)
		}
	}
	layers := buildPFLayers(in, 256)
	// Python reference: pixels 556-711 x 0-168, so cells 139-177 x 0-42.
	if bb := layers["farmlands"].BBox["55"]; bb != [4]int{139, 0, 177, 42} {
		t.Errorf("farmland 55 bbox = %v, want [139 0 177 42]", bb)
	}
}

// ---------------------------------------------------------------------------
// Map lookup, legend and ownership
// ---------------------------------------------------------------------------

func writeZip(t *testing.T, path string, files map[string]string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(content))
	}
	zw.Close()
	if err := os.WriteFile(path, buf.Bytes(), 0644); err != nil {
		t.Fatal(err)
	}
}

func synthFarmlandGRLE() string {
	return string(encodeGRLE(sw, sw, synthMaps(13, 20).Farmland))
}

func TestPFFindsTheFarmlandLayerThroughTheMapDeclaration(t *testing.T) {
	mods := t.TempDir()
	writeZip(t, filepath.Join(mods, "FS25_Test.zip"), map[string]string{
		"modDesc.xml":                     `<modDesc><maps><map id="T" configFilename="maps/map.xml"/></maps></modDesc>`,
		"maps/map.xml":                    `<map><filename>maps/map.i3d</filename></map>`,
		"maps/map.i3d":                    `<i3D><Files><File fileId="7" filename="data/custom_farmlands.png"/></Files><Scene><TerrainTransformGroup><Layers><InfoLayer name="farmlands" fileId="7" numChannels="8"/></Layers></TerrainTransformGroup></Scene></i3D>`,
		"maps/data/custom_farmlands.grle": synthFarmlandGRLE(),
	})
	// overview.dds lies in a subfolder of the (zipped) mod.
	overview := filepath.Join(mods, "FS25_Test", "maps", "textures", "ui", "overview.dds")
	data, err := readMapFarmlandLayer(overview)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, pix, err := decodeGRLE(data); err != nil || pix[0] != 1 {
		t.Errorf("decoded farmland layer: err %v", err)
	}
}

func TestPFFarmlandLayerFallsBackNextToTheI3D(t *testing.T) {
	root := filepath.Join(t.TempDir(), "FS25_Folder")
	for name, content := range map[string]string{
		"modDesc.xml":                        `<modDesc><maps><map configFilename="maps/map.xml"/></maps></modDesc>`,
		"maps/map.xml":                       `<map><filename>maps/map.i3d</filename></map>`,
		"maps/map.i3d":                       `<i3D/>`,
		"maps/data/infoLayer_farmlands.grle": synthFarmlandGRLE(),
	} {
		p := filepath.Join(root, filepath.FromSlash(name))
		os.MkdirAll(filepath.Dir(p), 0755)
		os.WriteFile(p, []byte(content), 0644)
	}
	if _, err := readMapFarmlandLayer(filepath.Join(root, "maps", "overview.dds")); err != nil {
		t.Fatal(err)
	}
}

const synthPFXML = `<precisionFarming>
  <soilMap><soilTypes>
    <soilType name="$l10n_ui_soilType_1" color="1.0 0.5 0.0" colorBlind="0.0 0.0 1.0"/>
    <soilType name="$l10n_ui_soilType_2" color="0.0 1.0 0.0"/>
  </soilTypes></soilMap>
  <pHMap><pHValues>
    <pHValue value="9" realValue="5.500" color="1.0 0.0 0.0"/>
    <pHValue value="13" realValue="6.000" color="0.0 0.0 1.0" colorBlind="1.0 1.0 0.0"/>
    <pHValue value="31" realValue="8.250" color="0.0 0.0 0.0" showOnHud="false"/>
  </pHValues></pHMap>
  <nitrogenMap><nitrogenValues amountPerState="5">
    <nitrogenValue value="0" realValue="0" color="1.0 0.0 0.0"/>
    <nitrogenValue value="1" realValue="0" showOnHud="false"/>
    <nitrogenValue value="9" realValue="40" color="0.0 1.0 0.0"/>
  </nitrogenValues></nitrogenMap>
</precisionFarming>`

func TestPFLegendFromPrecisionFarmingXML(t *testing.T) {
	lg, err := parsePFLegend([]byte(synthPFXML))
	if err != nil {
		t.Fatal(err)
	}
	if len(lg.Soil) != 2 || lg.Soil[0].Value != 1 || lg.Soil[0].Color != "#ff8000" {
		t.Errorf("soil legend = %+v", lg.Soil)
	}
	if len(lg.PH) != 2 || lg.PH[1].Value != 13 || lg.PH[1].Label != "6.000" || lg.PH[1].Color != "#0000ff" {
		t.Errorf("pH legend = %+v (entries hidden from the HUD must be dropped)", lg.PH)
	}
	if len(lg.Nitrogen) != 2 || lg.Nitrogen[1].Label != "40" {
		t.Errorf("nitrogen legend = %+v", lg.Nitrogen)
	}
	// PF's colour-blind palette, for the global colour-blind setting; empty
	// where the XML gives none.
	if lg.Soil[0].ColorBlind != "#0000ff" || lg.PH[1].ColorBlind != "#ffff00" || lg.Soil[1].ColorBlind != "" {
		t.Errorf("colour-blind colours: soil %q / %q, pH %q", lg.Soil[0].ColorBlind, lg.Soil[1].ColorBlind, lg.PH[1].ColorBlind)
	}
}

func TestPFFarmlandOwners(t *testing.T) {
	got, err := parseFarmlandOwners([]byte(`<farmlands><farmland id="50" farmId="1"/><farmland id="3" farmId="0"/><farmland id="7" farmId="2"/></farmlands>`))
	if err != nil {
		t.Fatal(err)
	}
	if got[50] != 1 || got[3] != 0 || got[7] != 2 || len(got) != 3 {
		t.Errorf("owners = %v", got)
	}
}

// ---------------------------------------------------------------------------
// HTTP: unsampled values never leave the server
// ---------------------------------------------------------------------------

// pfWorld writes a data dir, a savegame and a mods dir for the synthetic maps.
func pfWorld(t *testing.T, hiddenPH, hiddenN byte, withPF bool) (dataDir string) {
	t.Helper()
	root := t.TempDir()
	dataDir = filepath.Join(root, "modSettings", "FS25_FarmMonitor")
	save := filepath.Join(root, "savegame1")
	mods := filepath.Join(root, "mods")
	for _, d := range []string{dataDir, save, mods} {
		os.MkdirAll(d, 0755)
	}
	in := synthMaps(hiddenPH, hiddenN)
	if withPF {
		os.WriteFile(filepath.Join(save, "precisionFarming_soilMap.grle"), encodeGRLE(sw, sw, in.Soil), 0644)
		os.WriteFile(filepath.Join(save, "precisionFarming_phMap.grle"), encodeGRLE(sw, sw, in.PH), 0644)
		os.WriteFile(filepath.Join(save, "precisionFarming_nitrogenMap.grle"), encodeGRLE(sw, sw, in.N), 0644)
	}
	os.WriteFile(filepath.Join(save, "farmland.xml"), []byte(`<farmlands><farmland id="1" farmId="1"/><farmland id="2" farmId="0"/></farmlands>`), 0644)
	writeZip(t, filepath.Join(mods, "FS25_Test.zip"), map[string]string{
		"modDesc.xml":                        `<modDesc><maps><map configFilename="maps/map.xml"/></maps></modDesc>`,
		"maps/map.xml":                       `<map><filename>maps/map.i3d</filename></map>`,
		"maps/map.i3d":                       `<i3D/>`,
		"maps/data/infoLayer_farmlands.grle": synthFarmlandGRLE(),
	})
	writeZip(t, filepath.Join(mods, "FS25_precisionFarming.zip"), map[string]string{"PrecisionFarming.xml": synthPFXML})
	meta, _ := json.Marshal(map[string]any{
		"savegameId": "S", "terrainSize": 256, "savegameDir": save,
		"overviewDdsPath": filepath.Join(mods, "FS25_Test", "maps", "overview.dds"),
	})
	os.WriteFile(filepath.Join(dataDir, "mapMeta.json"), meta, 0644)
	fields, _ := json.Marshal(map[string]any{"savegameId": "S", "fields": []any{
		map[string]any{"id": "1", "farmlandId": 1, "owned": true, "polygon": map[string]any{"x": synthFields[0].X, "z": synthFields[0].Z}},
		map[string]any{"id": "2", "farmlandId": 2, "owned": false, "polygon": map[string]any{"x": synthFields[1].X, "z": synthFields[1].Z}},
	}})
	os.WriteFile(filepath.Join(dataDir, "fields.json"), fields, 0644)
	os.WriteFile(filepath.Join(dataDir, "silos.json"), []byte(`{"farmId":1,"silos":[]}`), 0644)
	return dataDir
}

func pfGet(t *testing.T, dataDir, url string) (int, []byte) {
	t.Helper()
	return pfGetWith(t, dataDir, url, false)
}

// pfGetWith serves with a browser claiming the live PF export (present) or not.
func pfGetWith(t *testing.T, dataDir, url string, present bool) (int, []byte) {
	t.Helper()
	store := newPFStore(dataDir, filepath.Join(filepath.Dir(filepath.Dir(dataDir)), "mods"))
	store.livePresent = func() bool { return present }
	mux := http.NewServeMux()
	mux.HandleFunc("/api/map/layer/{name}", handleMapLayerWithPF(dataDir, store))
	mux.HandleFunc("/api/pf/fields", handlePFFields(store))
	mux.HandleFunc("/api/fields/player", handlePlayerFields(store))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
	return w.Code, w.Body.Bytes()
}

func TestPFResponsesDoNotDependOnUnsampledValues(t *testing.T) {
	a, b := pfWorld(t, 30, 60, true), pfWorld(t, 5, 2, true)
	for _, url := range []string{
		"/api/map/layer/pf_ph", "/api/map/layer/pf_lime", "/api/map/layer/pf_nitrogen",
		"/api/map/layer/pf_soil", "/api/map/layer/farmlands", "/api/pf/fields",
		"/api/map/layer/pf_n_need?crop=OAT", "/api/pf/fields?crop=OAT",
	} {
		codeA, bodyA := pfGet(t, a, url)
		codeB, bodyB := pfGet(t, b, url)
		if codeA != http.StatusOK {
			t.Fatalf("%s: status %d: %s", url, codeA, bodyA)
		}
		// savedAt holds the file time, which differs between the two worlds.
		var ma, mb map[string]any
		json.Unmarshal(bodyA, &ma)
		json.Unmarshal(bodyB, &mb)
		delete(ma, "savedAt")
		delete(mb, "savedAt")
		ja, _ := json.Marshal(ma)
		jb, _ := json.Marshal(mb)
		if codeB != codeA || !bytes.Equal(ja, jb) {
			t.Errorf("%s: the response changes with the values under unsampled soil", url)
		}
	}
}

func TestPFLayerResponseFormat(t *testing.T) {
	code, body := pfGet(t, pfWorld(t, 30, 60, true), "/api/map/layer/farmlands")
	if code != http.StatusOK {
		t.Fatalf("status %d: %s", code, body)
	}
	var r struct {
		SavegameID   string                 `json:"savegameId"`
		Layer        string                 `json:"layer"`
		Res          int                    `json:"res"`
		Data         []int                  `json:"data"`
		NoDataVal    int                    `json:"noDataVal"`
		UnsampledVal int                    `json:"unsampledVal"`
		SavedAt      string                 `json:"savedAt"`
		BBox         map[string][4]int      `json:"bbox"`
		Owners       map[string]string      `json:"owners"`
		Outlines     map[string][][]float64 `json:"outlines"`
		AreaHa       map[string]float64     `json:"areaHa"`
	}
	if err := json.Unmarshal(body, &r); err != nil {
		t.Fatal(err)
	}
	checkOutlines(t, "farmlands", r.Outlines, "1", "2")
	if r.SavegameID != "S" || r.Layer != "farmlands" || r.Data != nil || r.SavedAt == "" {
		t.Errorf("response = %+v", r)
	}
	// The outlines replace the grid for drawing; the farmland areas come
	// from the raster, counted by the server.
	_, _, fl, _ := decodeGRLE([]byte(synthFarmlandGRLE()))
	n := 0
	for _, v := range fl {
		if v == 1 {
			n++
		}
	}
	if want := float64(n) * (256.0 / sw) * (256.0 / sw) / 10000; math.Abs(r.AreaHa["1"]-want) > 0.005 || want == 0 {
		t.Errorf("areaHa = %v, want farmland 1 = %.2f", r.AreaHa, want)
	}
	// The grid stays available on request.
	_, body = pfGet(t, pfWorld(t, 30, 60, true), "/api/map/layer/farmlands?grid=1")
	var g struct {
		Res  int   `json:"res"`
		Data []int `json:"data"`
	}
	json.Unmarshal(body, &g)
	if g.Res != 32 || len(g.Data) != 32*32 {
		t.Errorf("?grid=1: res %d, %d cells", g.Res, len(g.Data))
	}
	if r.Owners["1"] != "own" || r.Owners["2"] != "forSale" {
		t.Errorf("owners = %v", r.Owners)
	}
	_, body = pfGet(t, pfWorld(t, 30, 60, true), "/api/map/layer/pf_ph")
	var ph struct {
		Legend []pfLegendEntry `json:"legend"`
	}
	json.Unmarshal(body, &ph)
	if len(ph.Legend) != 2 {
		t.Errorf("pf_ph legend = %+v", ph.Legend)
	}
}

func TestPFLayersAre404WithoutPFFiles(t *testing.T) {
	dir := pfWorld(t, 30, 60, false)
	for _, url := range []string{"/api/map/layer/pf_ph", "/api/pf/fields"} {
		if code, _ := pfGet(t, dir, url); code != http.StatusNotFound {
			t.Errorf("%s without PF files: status %d, want 404", url, code)
		}
	}
	// The farmland outlines do not need Precision Farming.
	if code, body := pfGet(t, dir, "/api/map/layer/farmlands"); code != http.StatusOK {
		t.Errorf("farmlands without PF files: status %d: %s", code, body)
	}
}

// Field 53 of savegame2, against the Python reference's value tables
// (report.py: ph_value, PH_OPTIMAL, LIME_L_PER_STEP, N_PER_STATE) applied to
// the pixels whose centre lies inside the field polygon. The polygon comes
// from the map, so this oracle runs only when testdata/local/fields.json is
// present.
func TestPFField53MatchesThePythonReference(t *testing.T) {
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
	var poly fieldPolygon
	for _, f := range fj.Fields {
		if f.FarmlandID == 53 {
			poly = fieldPolygon{FarmlandID: 53, X: f.Polygon.X, Z: f.Polygon.Z}
		}
	}
	s := summarizePFFields(loadSavegamePF(t), 2048, []fieldPolygon{poly})[0]
	if s.AreaHa != 1.2 || s.SampledPct != 100 {
		t.Errorf("area %v ha, sampled %d %%, want 1.2 ha and 100 %%", s.AreaHa, s.SampledPct)
	}
	if s.PHMean == nil || *s.PHMean != 6.88 || s.LimeL == nil || *s.LimeL != 20 || s.NMean == nil || *s.NMean != 209 {
		t.Errorf("pH %v, lime %v L, N %v kg/ha, want 6.88, 20 and 209", s.PHMean, s.LimeL, s.NMean)
	}
	if s.SoilPct["2"] != 11 || s.SoilPct["3"] != 27 || s.SoilPct["4"] != 62 {
		t.Errorf("soil mix = %v, want 11 / 27 / 62", s.SoilPct)
	}
}

// ---------------------------------------------------------------------------
// Other farms' farmlands (reported by Géraud on 2026-11-28)
// ---------------------------------------------------------------------------

func TestPFMaskForeignFarmlands(t *testing.T) {
	fl := []byte{1, 2, 3, 255, 0}
	got := maskForeignFarmlands(fl, map[int]int{1: 1, 2: 2, 3: 0}, 1)
	if want := []byte{1, 255, 255, 255, 0}; !bytes.Equal(got, want) {
		t.Errorf("masked = %v, want %v", got, want)
	}
	if fl[1] != 2 {
		t.Error("the input layer was modified")
	}
	// Without a known farm, nothing is the player's.
	if got := maskForeignFarmlands(fl, map[int]int{1: 1}, 0); got[0] != 255 {
		t.Errorf("unknown farm: farmland 1 kept (%v)", got)
	}
}

// pfForeignWorld is pfWorld where farmland 2 is sampled and belongs to
// another farm; v is stored under it as pH and nitrogen.
func pfForeignWorld(t *testing.T, v byte) string {
	dir := pfWorld(t, v, v, true)
	var meta pfMapMeta
	pfReadJSON(filepath.Join(dir, "mapMeta.json"), &meta)
	in := synthMaps(v, v)
	for i, id := range in.Farmland {
		if id == 2 {
			in.Soil[i] |= pfSampledBit
		}
	}
	os.WriteFile(filepath.Join(meta.SavegameDir, "precisionFarming_soilMap.grle"), encodeGRLE(sw, sw, in.Soil), 0644)
	os.WriteFile(filepath.Join(meta.SavegameDir, "farmland.xml"), []byte(`<farmlands><farmland id="1" farmId="1"/><farmland id="2" farmId="2"/></farmlands>`), 0644)
	return dir
}

func TestPFDoesNotShowOtherFarmsFarmlands(t *testing.T) {
	a, b := pfForeignWorld(t, 30), pfForeignWorld(t, 5)
	for _, url := range []string{"/api/map/layer/pf_ph", "/api/map/layer/pf_lime", "/api/map/layer/pf_nitrogen", "/api/map/layer/pf_soil", "/api/pf/fields"} {
		_, bodyA := pfGet(t, a, url)
		_, bodyB := pfGet(t, b, url)
		var ma, mb map[string]any
		json.Unmarshal(bodyA, &ma)
		json.Unmarshal(bodyB, &mb)
		delete(ma, "savedAt")
		delete(mb, "savedAt")
		ja, _ := json.Marshal(ma)
		jb, _ := json.Marshal(mb)
		if !bytes.Equal(ja, jb) {
			t.Errorf("%s: the response changes with another farm's soil", url)
		}
	}
	var soil struct {
		Res  int   `json:"res"`
		Data []int `json:"data"`
	}
	_, body := pfGet(t, a, "/api/map/layer/pf_soil")
	json.Unmarshal(body, &soil)
	// Farmland 2 covers columns 128-191 of 256, so grid columns 16-23 of 32.
	if v := soil.Data[0*soil.Res+20]; v != pfNoData {
		t.Errorf("soil cell on another farm's farmland = %d, want %d", v, pfNoData)
	}
	var fields struct {
		Fields []pfFieldSummary `json:"fields"`
	}
	_, body = pfGet(t, a, "/api/pf/fields")
	json.Unmarshal(body, &fields)
	for _, f := range fields.Fields {
		if f.FarmlandID == 2 {
			t.Error("/api/pf/fields lists a field of another farm")
		}
	}
	// The outlines still show every farmland, with its owner.
	var fl struct {
		Outlines map[string][][]float64 `json:"outlines"`
		Owners   map[string]string      `json:"owners"`
	}
	_, body = pfGet(t, a, "/api/map/layer/farmlands")
	json.Unmarshal(body, &fl)
	if len(fl.Outlines["2"]) == 0 || fl.Owners["2"] != "other" {
		t.Errorf("farmland outline of another farm: %d rings, owner %q", len(fl.Outlines["2"]), fl.Owners["2"])
	}
}

// checkOutlines: every listed id has rings of [x0, z0, x1, z1, …] world
// coordinates inside the 256 m test terrain, rounded to 0.1 m.
func checkOutlines(t *testing.T, layer string, o map[string][][]float64, ids ...string) {
	t.Helper()
	for _, id := range ids {
		if len(o[id]) == 0 {
			t.Errorf("%s: no outline for %s (%v)", layer, id, o)
		}
		for _, ring := range o[id] {
			if len(ring) < 6 || len(ring)%2 != 0 {
				t.Errorf("%s %s: ring of %d numbers", layer, id, len(ring))
			}
			for _, v := range ring {
				if v < -128 || v > 128 || math.Abs(v*10-math.Round(v*10)) > 1e-6 {
					t.Errorf("%s %s: coordinate %v", layer, id, v)
					break
				}
			}
		}
	}
}

// Live PF maps (pfLive/, written by the mod while a browser shows PF data)
// replace the savegame's when they are newer; the responses say "live".
func TestPFPrefersNewerLiveMaps(t *testing.T) {
	dir := pfWorld(t, 30, 60, true)
	live := filepath.Join(dir, "pfLive")
	os.MkdirAll(live, 0755)
	in := synthMaps(30, 60)
	for i := range in.PH {
		if in.Farmland[i] == 1 {
			in.PH[i] = 17 // pH 6.5 live, 5.5 in the savegame
		}
	}
	files := map[string][]byte{"precisionFarming_soilMap.grle": in.Soil, "precisionFarming_phMap.grle": in.PH, "precisionFarming_nitrogenMap.grle": in.N}
	setTimes := func(t0 time.Time) {
		for name, pix := range files {
			p := filepath.Join(live, name)
			os.WriteFile(p, encodeGRLE(sw, sw, pix), 0644)
			os.Chtimes(p, t0, t0)
		}
	}
	read := func() (float64, bool) {
		_, body := pfGetWith(t, dir, "/api/pf/fields", true)
		var r struct {
			Live   bool             `json:"live"`
			Fields []pfFieldSummary `json:"fields"`
		}
		json.Unmarshal(body, &r)
		if len(r.Fields) == 0 || r.Fields[0].PHMean == nil {
			t.Fatalf("no PF summary: %s", body)
		}
		return *r.Fields[0].PHMean, r.Live
	}

	setTimes(time.Now().Add(time.Hour))
	if ph, live := read(); ph != 6.5 || !live {
		t.Errorf("newer live maps: pH %v live %v, want 6.5 live", ph, live)
	}
	_, body := pfGetWith(t, dir, "/api/map/layer/pf_ph", true)
	var layer struct {
		Live bool `json:"live"`
	}
	json.Unmarshal(body, &layer)
	if !layer.Live {
		t.Error("the PF layer response must say live")
	}

	setTimes(time.Now().Add(-48 * time.Hour))
	if ph, live := read(); ph != 5.5 || live {
		t.Errorf("older live maps: pH %v live %v, want the savegame's 5.5", ph, live)
	}
}

func TestPresenceAcceptsThePFLiveToken(t *testing.T) {
	if !validSoilLayers["pfLive"] {
		t.Error("the presence union must carry pfLive to the mod")
	}
}

// "Live" only while the live maps are fresh (under two export intervals)
// and a browser claims the export; otherwise the label gives the time of
// the newest map, live or savegame (Lead's rule, 2026-11-28).
func TestPFLiveNeedsFreshMapsAndPresence(t *testing.T) {
	dir := pfWorld(t, 30, 60, true)
	var save string
	{
		var meta struct {
			SavegameDir string `json:"savegameDir"`
		}
		raw, _ := os.ReadFile(filepath.Join(dir, "mapMeta.json"))
		json.Unmarshal(raw, &meta)
		save = meta.SavegameDir
	}
	old := time.Now().Add(-time.Hour)
	for _, f := range pfSaveFiles {
		os.Chtimes(filepath.Join(save, f), old, old)
	}
	in := synthMaps(30, 60)
	live := filepath.Join(dir, pfLiveDir)
	os.MkdirAll(live, 0755)
	write := func(at time.Time) {
		for i, f := range pfSaveFiles {
			pix := [][]byte{in.Soil, in.PH, in.N}[i]
			p := filepath.Join(live, f)
			os.WriteFile(p, encodeGRLE(sw, sw, pix), 0644)
			os.Chtimes(p, at, at)
		}
	}
	get := func(present bool) (bool, time.Time) {
		_, body := pfGetWith(t, dir, "/api/pf/fields", present)
		var r struct {
			Live    bool      `json:"live"`
			SavedAt time.Time `json:"savedAt"`
		}
		json.Unmarshal(body, &r)
		return r.Live, r.SavedAt
	}
	now := time.Now().Truncate(time.Second)

	write(now)
	if l, at := get(true); !l || !at.Equal(now) {
		t.Errorf("fresh maps, browser claiming: live %v at %v, want live at %v", l, at, now)
	}
	if l, at := get(false); l || !at.Equal(now) {
		t.Errorf("fresh maps, nobody claiming: live %v at %v, want not live, the maps' time", l, at)
	}
	stale := now.Add(-3 * time.Minute)
	write(stale)
	if l, at := get(true); l || !at.Equal(stale) {
		t.Errorf("maps 3 min old: live %v at %v, want not live, the maps' time %v", l, at, stale)
	}
}

func TestPresenceClaims(t *testing.T) {
	sp := newSoilPresence(t.TempDir())
	if sp.claims("pfLive") {
		t.Fatal("nobody claims anything yet")
	}
	body := strings.NewReader(`{"clientId":"a","layers":["weed","pfLive"]}`)
	w := httptest.NewRecorder()
	sp.handler()(w, httptest.NewRequest(http.MethodPost, "/api/soil/presence", body))
	if !sp.claims("pfLive") || sp.claims("stone") {
		t.Errorf("claims after a presence with weed and pfLive: pfLive %v stone %v", sp.claims("pfLive"), sp.claims("stone"))
	}
}
