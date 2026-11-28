package main

// Precision Farming map layers and farmland outlines.
// Spec: docs/specs/2026-11-28-map-pf-layers-design.md
//
// The server decodes the PF maps from the savegame and the farmland layer from
// the map, reduces them to grids in the existing layer format, and never sends
// a value read under unsampled soil (decision 8).

import (
	"archive/zip"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	pfNoData       = 255 // cell outside every farmland
	pfUnsampled    = 254 // cell with no sampled pixel, in the hidden layers
	pfLimeCap      = 253
	pfLimeLPerStep = 730 // l/ha to raise pH by one 0.125 step (fs25-farm-advisor)
	pfNPerState    = 5   // kg N/ha per nitrogen state (PrecisionFarming.xml amountPerState)
	pfSampledBit   = 4   // bit 2 of the soil map
)

var pfPHOptimal = [4]float64{6.0, 6.5, 6.75, 7.0}

func pfPH(state int) float64         { return 4.5 + math.Max(0, float64(state-1))*0.125 }
func pfNitrogenKg(state int) float64 { return math.Max(0, float64(state-1)) * pfNPerState }

// pfLimeSteps is the lime need of one pixel, in 0.125 pH steps below the
// optimum of its soil type (index 0-3).
func pfLimeSteps(soilType, phState int) float64 {
	return math.Max(0, (pfPHOptimal[soilType]-pfPH(phState))/0.125)
}

// pfGridRes keeps grid cells about 8 m wide, as a power of two capped at 512
// and at the layer width.
func pfGridRes(terrainSize float64, w int) int {
	target := terrainSize / 8
	res := 1
	for float64(res*2) <= target*math.Sqrt2 && res < 512 {
		res *= 2
	}
	if res > w {
		res = w
	}
	return res
}

type pfInput struct {
	W        int
	Farmland []byte // farmland id per pixel, 0 or 255 meaning none
	Soil     []byte
	PH       []byte
	N        []byte
}

func pfHasFarmland(id byte) bool { return id != 0 && id != 255 }

type pfLayer struct {
	Res  int
	Data []int
	BBox map[string][4]int // categorical layers: [col0, row0, col1, row1] per value
	// Smooth outlines per value, in world coordinates: [x0, z0, x1, z1, …]
	// per ring (outlines.go). Only the fields and farmlands layers have them.
	Outlines map[string][][]float64
	AreaHa   map[string]float64 // farmlands: raster area per farmland
}

// buildPFLayers reduces the maps to res x res grids. PF values are averaged
// over sampled farmland pixels only; soil type and farmland id take the
// majority of farmland pixels.
func buildPFLayers(in pfInput, res int) map[string]pfLayer {
	names := []string{"pf_ph", "pf_lime", "pf_nitrogen", "pf_soil", "farmlands"}
	out := make(map[string]pfLayer, len(names))
	for _, n := range names {
		out[n] = pfLayer{Res: res, Data: make([]int, res*res)}
	}
	k := in.W / res
	hasPF := in.Soil != nil
	for row := 0; row < res; row++ {
		for col := 0; col < res; col++ {
			var flCount [256]int
			var soilCount [4]int
			farm, sampled := 0, 0
			var phSum, limeSum, nSum float64
			for y := row * k; y < (row+1)*k; y++ {
				for x := col * k; x < (col+1)*k; x++ {
					i := y*in.W + x
					id := in.Farmland[i]
					if !pfHasFarmland(id) {
						continue
					}
					farm++
					flCount[id]++
					if !hasPF {
						continue
					}
					soil := int(in.Soil[i] & 3)
					soilCount[soil]++
					if in.Soil[i]&pfSampledBit == 0 {
						continue
					}
					sampled++
					ph := int(in.PH[i] & 31)
					phSum += float64(ph)
					limeSum += pfLimeSteps(soil, ph)
					nSum += float64(in.N[i] & 63)
				}
			}
			c := row*res + col
			if farm == 0 {
				for _, n := range names {
					out[n].Data[c] = pfNoData
				}
				continue
			}
			out["farmlands"].Data[c] = argmax(flCount[:])
			if !hasPF {
				continue
			}
			out["pf_soil"].Data[c] = argmax(soilCount[:]) + 1
			if sampled == 0 {
				out["pf_ph"].Data[c] = pfUnsampled
				out["pf_lime"].Data[c] = pfUnsampled
				out["pf_nitrogen"].Data[c] = pfUnsampled
				continue
			}
			s := float64(sampled)
			out["pf_ph"].Data[c] = int(math.Round(phSum / s))
			out["pf_lime"].Data[c] = int(math.Min(pfLimeCap, math.Round(limeSum/s)))
			out["pf_nitrogen"].Data[c] = int(math.Round(nSum / s))
		}
	}
	for _, n := range []string{"pf_soil", "farmlands"} {
		l := out[n]
		l.BBox = categoryBBoxes(l)
		out[n] = l
	}
	return out
}

func argmax(counts []int) int {
	best := 0
	for i, n := range counts {
		if n > counts[best] {
			best = i
		}
	}
	return best
}

func categoryBBoxes(l pfLayer) map[string][4]int {
	boxes := map[string][4]int{}
	for i, v := range l.Data {
		if v == pfNoData || v == pfUnsampled || v == 0 {
			continue
		}
		col, row := i%l.Res, i/l.Res
		key := strconv.Itoa(v)
		b, ok := boxes[key]
		if !ok {
			b = [4]int{col, row, col, row}
		}
		b[0], b[1] = min(b[0], col), min(b[1], row)
		b[2], b[3] = max(b[2], col), max(b[3], row)
		boxes[key] = b
	}
	return boxes
}

// maskForeignFarmlands returns a copy of the farmland layer where every
// farmland that is not the player's farm (farmland.xml) reads as no farmland,
// so no PF value of another farm is ever computed into a response.
func maskForeignFarmlands(farmland []byte, owners map[int]int, myFarm int) []byte {
	out := make([]byte, len(farmland))
	for i, id := range farmland {
		if pfHasFarmland(id) && (myFarm == 0 || owners[int(id)] != myFarm) {
			out[i] = 255
		} else {
			out[i] = id
		}
	}
	return out
}

// ---------------------------------------------------------------------------
// Per-field summaries
// ---------------------------------------------------------------------------

type fieldPolygon struct {
	FarmlandID int
	X, Z       []float64
}

type pfFieldSummary struct {
	FarmlandID int            `json:"farmlandId"`
	AreaHa     float64        `json:"areaHa"`
	SampledPct int            `json:"sampledPct"`
	PHMean     *float64       `json:"phMean"`
	LimeL      *int           `json:"limeL"`
	NMean      *int           `json:"nMean"`
	SoilPct    map[string]int `json:"soilPct"`
	// SoilShares are the exact shares of soil types 1-4, for computations
	// that rounded percentages would shift.
	SoilShares []float64 `json:"soilShares"`
	// NNeed is the nitrogen the field's crop lacks (pf_nneed.go), set per
	// request.
	NNeed *fieldNitrogenNeed `json:"nNeed,omitempty"`
}

// summarizePFFields rasterises each field polygon onto the PF maps. pH, lime
// need and nitrogen come from sampled pixels only, and are nil without any.
func summarizePFFields(in pfInput, terrainSize float64, fields []fieldPolygon) []pfFieldSummary {
	px := terrainSize / float64(in.W) // metres per pixel
	pxHa := px * px / 10000
	out := make([]pfFieldSummary, 0, len(fields))
	for _, f := range fields {
		minX, maxX, minZ, maxZ := bounds(f.X), bounds2(f.X), bounds(f.Z), bounds2(f.Z)
		x0 := max(0, int((minX+terrainSize/2)/px))
		x1 := min(in.W-1, int((maxX+terrainSize/2)/px))
		y0 := max(0, int((minZ+terrainSize/2)/px))
		y1 := min(in.W-1, int((maxZ+terrainSize/2)/px))
		var soil [4]int
		n, sampled := 0, 0
		var phSum, limeL, nSum float64
		for y := y0; y <= y1; y++ {
			wz := (float64(y)+0.5)*px - terrainSize/2
			for x := x0; x <= x1; x++ {
				wx := (float64(x)+0.5)*px - terrainSize/2
				if !pointInPolygon(wx, wz, f.X, f.Z) {
					continue
				}
				i := y*in.W + x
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
		}
		s := pfFieldSummary{FarmlandID: f.FarmlandID, AreaHa: math.Round(float64(n)*pxHa*100) / 100, SoilPct: map[string]int{}}
		if n > 0 {
			s.SampledPct = int(math.Round(float64(sampled) / float64(n) * 100))
			for t, c := range soil {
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

func bounds(v []float64) float64 {
	m := math.Inf(1)
	for _, x := range v {
		m = math.Min(m, x)
	}
	return m
}

func bounds2(v []float64) float64 {
	m := math.Inf(-1)
	for _, x := range v {
		m = math.Max(m, x)
	}
	return m
}

func pointInPolygon(x, z float64, px, pz []float64) bool {
	inside := false
	for i, j := 0, len(px)-1; i < len(px); j, i = i, i+1 {
		if (pz[i] > z) != (pz[j] > z) && x < (px[j]-px[i])*(z-pz[i])/(pz[j]-pz[i])+px[i] {
			inside = !inside
		}
	}
	return inside
}

// ---------------------------------------------------------------------------
// Map lookup
// ---------------------------------------------------------------------------

// modFS reads files relative to a mod root, in a folder or a zip.
type modFS struct {
	dir string
	zip *zip.ReadCloser
}

func (m *modFS) read(rel string) ([]byte, error) {
	rel = path.Clean(strings.ReplaceAll(rel, `\`, "/"))
	if m.zip == nil {
		return os.ReadFile(filepath.Join(m.dir, filepath.FromSlash(rel)))
	}
	for _, f := range m.zip.File {
		if strings.EqualFold(f.Name, rel) {
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			defer rc.Close()
			return io.ReadAll(rc)
		}
	}
	return nil, fmt.Errorf("%s not in %s", rel, m.dir)
}

func (m *modFS) close() {
	if m.zip != nil {
		m.zip.Close()
	}
}

// openModRoot walks up from a file inside a map mod (its overview image) to
// the folder or zip that holds modDesc.xml.
func openModRoot(inside string) (*modFS, error) {
	for dir := filepath.Dir(inside); ; dir = filepath.Dir(dir) {
		if _, err := os.Stat(filepath.Join(dir, "modDesc.xml")); err == nil {
			return &modFS{dir: dir}, nil
		}
		if zr, err := zip.OpenReader(dir + ".zip"); err == nil {
			m := &modFS{dir: dir + ".zip", zip: zr}
			if _, err := m.read("modDesc.xml"); err == nil {
				return m, nil
			}
			zr.Close()
		}
		if filepath.Dir(dir) == dir {
			return nil, fmt.Errorf("no modDesc.xml above %s", inside)
		}
	}
}

// readMapFarmlandLayer follows modDesc.xml -> map XML -> map i3d ->
// InfoLayer "farmlands" -> File, and falls back to
// data/infoLayer_farmlands.grle next to the i3d.
func readMapFarmlandLayer(overviewPath string) ([]byte, error) {
	m, err := openModRoot(overviewPath)
	if err != nil {
		return nil, err
	}
	defer m.close()

	var desc struct {
		Maps []struct {
			Config string `xml:"configFilename,attr"`
		} `xml:"maps>map"`
	}
	raw, err := m.read("modDesc.xml")
	if err != nil {
		return nil, err
	}
	if err := xml.Unmarshal(raw, &desc); err != nil || len(desc.Maps) == 0 {
		return nil, errors.New("modDesc.xml declares no map")
	}
	var mapXML struct {
		Filename string `xml:"filename"`
	}
	if raw, err = m.read(desc.Maps[0].Config); err != nil {
		return nil, err
	}
	if err := xml.Unmarshal(raw, &mapXML); err != nil || mapXML.Filename == "" {
		return nil, errors.New("map XML has no i3d filename")
	}
	i3dDir := path.Dir(strings.ReplaceAll(mapXML.Filename, `\`, "/"))

	candidates := []string{}
	if raw, err := m.read(mapXML.Filename); err == nil {
		if name := i3dFarmlandFile(raw); name != "" && !strings.HasPrefix(name, "$") {
			name = strings.TrimSuffix(name, path.Ext(name)) + ".grle"
			candidates = append(candidates, path.Join(i3dDir, name))
		}
	}
	candidates = append(candidates, path.Join(i3dDir, "data", "infoLayer_farmlands.grle"))
	for _, c := range candidates {
		if data, err := m.read(c); err == nil {
			return data, nil
		}
	}
	return nil, fmt.Errorf("farmland layer not found in %s", m.dir)
}

// i3dFarmlandFile returns the file declared for the "farmlands" info layer.
func i3dFarmlandFile(raw []byte) string {
	var doc struct {
		Files []struct {
			ID   string `xml:"fileId,attr"`
			Name string `xml:"filename,attr"`
		} `xml:"Files>File"`
	}
	xml.Unmarshal(raw, &doc)
	dec := xml.NewDecoder(strings.NewReader(string(raw)))
	fileID := ""
	for fileID == "" {
		tok, err := dec.Token()
		if err != nil {
			return ""
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "InfoLayer" {
			name, id := "", ""
			for _, a := range se.Attr {
				switch a.Name.Local {
				case "name":
					name = a.Value
				case "fileId":
					id = a.Value
				}
			}
			if name == "farmlands" {
				fileID = id
			}
		}
	}
	for _, f := range doc.Files {
		if f.ID == fileID {
			return f.Name
		}
	}
	return ""
}

// ---------------------------------------------------------------------------
// Legend and ownership
// ---------------------------------------------------------------------------

type pfLegendEntry struct {
	Value      int    `json:"value"`
	Label      string `json:"label"`
	Color      string `json:"color"`
	ColorBlind string `json:"colorBlind,omitempty"` // PF's colour-blind palette
}

type pfLegend struct {
	Soil     []pfLegendEntry
	PH       []pfLegendEntry
	Nitrogen []pfLegendEntry
}

type pfXMLValue struct {
	Name       string `xml:"name,attr"`
	Value      string `xml:"value,attr"`
	RealValue  string `xml:"realValue,attr"`
	Color      string `xml:"color,attr"`
	ColorBlind string `xml:"colorBlind,attr"`
	ShowOnHud  string `xml:"showOnHud,attr"`
}

func parsePFLegend(raw []byte) (pfLegend, error) {
	var doc struct {
		Soil     []pfXMLValue `xml:"soilMap>soilTypes>soilType"`
		PH       []pfXMLValue `xml:"pHMap>pHValues>pHValue"`
		Nitrogen []pfXMLValue `xml:"nitrogenMap>nitrogenValues>nitrogenValue"`
	}
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return pfLegend{}, err
	}
	var lg pfLegend
	for i, s := range doc.Soil {
		lg.Soil = append(lg.Soil, pfLegendEntry{Value: i + 1, Label: s.Name, Color: rgbHex(s.Color), ColorBlind: rgbHex(s.ColorBlind)})
	}
	conv := func(vs []pfXMLValue) []pfLegendEntry {
		var out []pfLegendEntry
		for _, v := range vs {
			if v.ShowOnHud == "false" || v.Color == "" {
				continue
			}
			n, err := strconv.Atoi(v.Value)
			if err != nil {
				continue
			}
			out = append(out, pfLegendEntry{Value: n, Label: v.RealValue, Color: rgbHex(v.Color), ColorBlind: rgbHex(v.ColorBlind)})
		}
		return out
	}
	lg.PH, lg.Nitrogen = conv(doc.PH), conv(doc.Nitrogen)
	return lg, nil
}

// rgbHex turns "r g b" in 0-1 into "#rrggbb".
func rgbHex(s string) string {
	f := strings.Fields(s)
	if len(f) < 3 {
		return ""
	}
	out := "#"
	for _, c := range f[:3] {
		v, _ := strconv.ParseFloat(c, 64)
		out += fmt.Sprintf("%02x", int(math.Round(math.Max(0, math.Min(1, v))*255)))
	}
	return out
}

func parseFarmlandOwners(raw []byte) (map[int]int, error) {
	var doc struct {
		Farmlands []struct {
			ID     int `xml:"id,attr"`
			FarmID int `xml:"farmId,attr"`
		} `xml:"farmland"`
	}
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := make(map[int]int, len(doc.Farmlands))
	for _, f := range doc.Farmlands {
		out[f.ID] = f.FarmID
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Store: loads the files, rebuilds when they change
// ---------------------------------------------------------------------------

type pfSnapshot struct {
	savegameID  string
	terrainSize float64
	hasPF       bool
	live        bool      // PF maps read from the mod's live export
	liveAt      time.Time // newest live map's time
	savedAt     time.Time
	layers      map[string]pfLayer
	fields      []pfFieldSummary
	hasGround   bool
	players     []playerFieldRow
	legend      pfLegend
	owners      map[string]string
	// Kept for the nitrogen need, computed on request (pf_nneed.go).
	own   pfInput
	res   int
	types []byte
	gSize int
	reqs  map[string][4]pfRequirement
}

type pfStore struct {
	dataDir string
	modsDir string
	gameDir string // game installation, needed by base-game maps
	// settingsFile is settings.json, for the fields' planned crops; empty
	// in tests unless set.
	settingsFile string
	// livePresent tells whether a browser claims the live PF export
	// (presence union); nil when unknown.
	livePresent func() bool

	warnedBaseMap bool

	mu   sync.Mutex
	key  string
	snap *pfSnapshot
}

func newPFStore(dataDir, modsDir string) *pfStore {
	return &pfStore{dataDir: dataDir, modsDir: modsDir}
}

// pfLiveDir holds the live PF maps the mod writes while a browser shows PF
// data, under the savegame's file names.
const pfLiveDir = "pfLive"

// pfLiveMaxAge: live maps count as live for two export intervals (60 s).
const pfLiveMaxAge = 2 * time.Minute

// isLive says whether the PF data shown is live: read from the live maps,
// those under two export intervals old, and a browser claiming the export.
func (s *pfStore) isLive(snap *pfSnapshot) bool {
	return snap.live && time.Since(snap.liveAt) < pfLiveMaxAge && s.livePresent != nil && s.livePresent()
}

var pfSaveFiles = []string{"precisionFarming_soilMap.grle", "precisionFarming_phMap.grle", "precisionFarming_nitrogenMap.grle"}

type pfMapMeta struct {
	SavegameID      string  `json:"savegameId"`
	TerrainSize     float64 `json:"terrainSize"`
	SavegameDir     string  `json:"savegameDir"`
	OverviewDdsPath string  `json:"overviewDdsPath"`
}

// mapMod opens the current map's mod (folder or zip), or returns nil for a
// base-game map or when mapMeta.json is not there yet.
func (s *pfStore) mapMod() *modFS {
	var meta pfMapMeta
	if pfReadJSON(filepath.Join(s.dataDir, "mapMeta.json"), &meta) != nil {
		return nil
	}
	m, err := openModRoot(s.hostPath(meta.OverviewDdsPath))
	if err != nil {
		return nil
	}
	return m
}

// savegameDir is the current savegame's folder on this host, or "".
func (s *pfStore) savegameDir() string {
	var meta pfMapMeta
	if pfReadJSON(filepath.Join(s.dataDir, "mapMeta.json"), &meta) != nil {
		return ""
	}
	return s.hostPath(meta.SavegameDir)
}

func (s *pfStore) hostPath(p string) string {
	if h := wineToHostPath(p, s.dataDir); h != "" {
		return h
	}
	return p
}

// get returns the current snapshot, rebuilt when mapMeta.json, the PF files,
// farmland.xml or fields.json changed since the last call.
func (s *pfStore) get() (*pfSnapshot, error) {
	var meta pfMapMeta
	if err := pfReadJSON(filepath.Join(s.dataDir, "mapMeta.json"), &meta); err != nil {
		return nil, err
	}
	save := s.hostPath(meta.SavegameDir)
	watched := []string{filepath.Join(s.dataDir, "mapMeta.json"), filepath.Join(s.dataDir, "fields.json"), filepath.Join(save, "farmland.xml"), filepath.Join(save, "densityMap_ground.gdm")}
	for _, f := range pfSaveFiles {
		watched = append(watched, filepath.Join(save, f), filepath.Join(s.dataDir, pfLiveDir, f))
	}
	var key strings.Builder
	for _, f := range watched {
		if info, err := os.Stat(f); err == nil {
			fmt.Fprintf(&key, "%s=%d;", f, info.ModTime().UnixNano())
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.snap != nil && s.key == key.String() {
		return s.snap, nil
	}
	snap, err := s.build(meta, save)
	if err != nil {
		return nil, err
	}
	s.snap, s.key = snap, key.String()
	return snap, nil
}

// readPFMap reads one PF map, from the live copy when it is newer than the
// savegame's and decodes at the farmland layer's width, else from the
// savegame. It returns the pixels, their file time and whether they are live.
func readPFMap(savePath, livePath string, w int) ([]byte, time.Time, bool, bool) {
	read := func(p string) ([]byte, time.Time, bool) {
		info, err := os.Stat(p)
		if err != nil {
			return nil, time.Time{}, false
		}
		data, err := os.ReadFile(p)
		if err != nil {
			return nil, time.Time{}, false
		}
		fw, _, pix, err := decodeGRLE(data)
		if err != nil || fw != w {
			return nil, time.Time{}, false
		}
		return pix, info.ModTime(), true
	}
	savePix, saveAt, saveOK := read(savePath)
	livePix, liveAt, liveOK := read(livePath)
	if liveOK && (!saveOK || liveAt.After(saveAt)) {
		return livePix, liveAt, true, true
	}
	return savePix, saveAt, false, saveOK
}

func (s *pfStore) build(meta pfMapMeta, save string) (*pfSnapshot, error) {
	overview := s.hostPath(meta.OverviewDdsPath)
	raw, err := readMapFarmlandLayer(overview)
	if err != nil {
		// A base-game map lives in the game installation, not in a mod.
		mapID, idErr := savegameMapID(save)
		if idErr != nil || strings.Contains(mapID, ".") {
			return nil, err
		}
		gameDir := s.gameDir
		if gameDir == "" {
			gameDir = gameDirFromPath(overview)
		}
		if raw, err = readBaseMapFarmlandLayer(gameDir, mapID); err != nil {
			if !s.warnedBaseMap {
				log.Printf("[pf] %v", err)
				s.warnedBaseMap = true
			}
			return nil, err
		}
	}
	w, _, farmland, err := decodeGRLE(raw)
	if err != nil {
		return nil, err
	}
	in := pfInput{W: w, Farmland: farmland}
	snap := &pfSnapshot{savegameID: meta.SavegameID, terrainSize: meta.TerrainSize, owners: map[string]string{}}

	maps := make([][]byte, len(pfSaveFiles))
	snap.hasPF = true
	for i, f := range pfSaveFiles {
		pix, at, live, ok := readPFMap(filepath.Join(save, f), filepath.Join(s.dataDir, pfLiveDir, f), w)
		if !ok {
			snap.hasPF = false
			break
		}
		maps[i] = pix
		snap.live = snap.live || live
		if live && at.After(snap.liveAt) {
			snap.liveAt = at
		}
		if at.After(snap.savedAt) {
			snap.savedAt = at
		}
	}
	if snap.hasPF {
		in.Soil, in.PH, in.N = maps[0], maps[1], maps[2]
		if zr, err := zip.OpenReader(filepath.Join(s.modsDir, "FS25_precisionFarming.zip")); err == nil {
			m := &modFS{dir: "FS25_precisionFarming.zip", zip: zr}
			if raw, err := m.read("PrecisionFarming.xml"); err == nil {
				snap.legend, _ = parsePFLegend(raw)
				if d, err := parsePFStrategy(raw); err == nil {
					snap.reqs = d.Requirements
				}
			}
			m.close()
		}
	}
	var myFarm struct {
		FarmID int `json:"farmId"`
	}
	pfReadJSON(filepath.Join(s.dataDir, "silos.json"), &myFarm)
	owners := map[int]int{}
	if raw, err := os.ReadFile(filepath.Join(save, "farmland.xml")); err == nil {
		owners, _ = parseFarmlandOwners(raw)
	}
	for id, farm := range owners {
		switch {
		case farm == 0:
			snap.owners[strconv.Itoa(id)] = "forSale"
		case farm == myFarm.FarmID:
			snap.owners[strconv.Itoa(id)] = "own"
		default:
			snap.owners[strconv.Itoa(id)] = "other"
		}
	}

	// The outlines show every farmland; PF values only the player's own.
	res := pfGridRes(meta.TerrainSize, w)
	outlines := buildPFLayers(pfInput{W: w, Farmland: farmland}, res)
	own := in
	own.Farmland = maskForeignFarmlands(farmland, owners, myFarm.FarmID)
	snap.layers = buildPFLayers(own, res)
	snap.own, snap.res = own, res
	snap.layers["farmlands"] = outlines["farmlands"]
	fl := snap.layers["farmlands"]
	fl.Outlines = outlinesJSON(buildFarmlandOutlines(farmland, w, meta.TerrainSize, func(id int) bool {
		return myFarm.FarmID != 0 && owners[id] == myFarm.FarmID
	}))
	fl.AreaHa = farmlandAreas(farmland, meta.TerrainSize/float64(w))
	snap.layers["farmlands"] = fl

	// Player fields: the worked ground of each farmland (densityMap_ground.gdm).
	var types []byte
	gSize := 0
	if raw, err := os.ReadFile(filepath.Join(save, "densityMap_ground.gdm")); err == nil {
		if g, err := decodeGDM(raw); err == nil && g.Size%w == 0 {
			types, gSize, snap.hasGround = groundTypes(g), g.Size, true
			snap.types, snap.gSize = types, gSize
			l := buildFieldLayer(types, gSize, farmland, w, res)
			l.Outlines = outlinesJSON(buildFieldOutlines(types, gSize, farmland, w, meta.TerrainSize))
			snap.layers["fields"] = l
		}
	}

	if snap.hasPF {
		var fj struct {
			Fields []struct {
				FarmlandID int `json:"farmlandId"`
				Polygon    struct {
					X []float64 `json:"x"`
					Z []float64 `json:"z"`
				} `json:"polygon"`
			} `json:"fields"`
		}
		var polys []fieldPolygon
		if pfReadJSON(filepath.Join(s.dataDir, "fields.json"), &fj) == nil {
			for _, f := range fj.Fields {
				if myFarm.FarmID == 0 || owners[f.FarmlandID] != myFarm.FarmID {
					continue
				}
				if len(f.Polygon.X) >= 3 && len(f.Polygon.X) == len(f.Polygon.Z) {
					polys = append(polys, fieldPolygon{FarmlandID: f.FarmlandID, X: f.Polygon.X, Z: f.Polygon.Z})
				}
			}
		}
		sort.Slice(polys, func(i, j int) bool { return polys[i].FarmlandID < polys[j].FarmlandID })
		if snap.hasGround {
			snap.fields = summarizeFarmlandFields(own, types, gSize, meta.TerrainSize, ownedFarmlands(owners, myFarm.FarmID))
		} else {
			snap.fields = summarizePFFields(own, meta.TerrainSize, polys)
		}
	}
	if snap.hasGround {
		snap.players = playerFieldRows(types, gSize, farmland, w, meta.TerrainSize, owners, myFarm.FarmID, mapFieldIDs(s.dataDir))
	}
	return snap, nil
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

func isPFLayer(name string) bool {
	switch name {
	case "pf_ph", "pf_lime", "pf_nitrogen", "pf_n_need", "pf_soil", "farmlands", "fields":
		return true
	}
	return false
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-cache")
	json.NewEncoder(w).Encode(v)
}

// handleMapLayerWithPF serves the PF and farmland layers, and hands every
// other name to the existing base-game layer handler.
func handleMapLayerWithPF(dataDir string, store *pfStore) http.HandlerFunc {
	base := handleMapLayer(dataDir)
	return func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !isPFLayer(name) {
			base(w, r)
			return
		}
		snap, err := store.get()
		if err != nil {
			http.Error(w, "layer not available: "+err.Error(), http.StatusNotFound)
			return
		}
		if name == "fields" && !snap.hasGround {
			http.Error(w, "ground map not available", http.StatusNotFound)
			return
		}
		if name != "farmlands" && name != "fields" && !snap.hasPF {
			http.Error(w, "Precision Farming data not available", http.StatusNotFound)
			return
		}
		l := snap.layers[name]
		if name == "pf_n_need" {
			l = buildNitrogenNeedLayer(snap.own, snap.res, store.nitrogenCrops(snap))
		}
		resp := map[string]any{
			"savegameId": snap.savegameID, "layer": name,
			"noDataVal": pfNoData, "unsampledVal": pfUnsampled,
		}
		// Outlined layers are drawn from their outlines; their grid is sent
		// only on request (?grid=1).
		if l.Outlines == nil || r.URL.Query().Get("grid") == "1" {
			resp["res"], resp["data"] = l.Res, l.Data
		}
		if l.AreaHa != nil {
			resp["areaHa"] = l.AreaHa
		}
		resp["live"] = store.isLive(snap)
		if !snap.savedAt.IsZero() {
			resp["savedAt"] = snap.savedAt.Format(time.RFC3339)
		} else {
			resp["savedAt"] = time.Now().Format(time.RFC3339)
		}
		if l.BBox != nil {
			resp["bbox"] = l.BBox
		}
		if l.Outlines != nil {
			resp["outlines"] = l.Outlines
		}
		switch name {
		case "farmlands", "fields":
			resp["owners"] = snap.owners
		case "pf_soil":
			resp["legend"] = snap.legend.Soil
		case "pf_ph":
			resp["legend"] = snap.legend.PH
		case "pf_nitrogen":
			resp["legend"] = snap.legend.Nitrogen
		case "pf_lime":
			resp["limeLPerHaPerStep"] = pfLimeLPerStep
		case "pf_n_need":
			resp["noCropVal"] = pfNoCrop
		}
		writeJSON(w, resp)
	}
}

func handlePFFields(store *pfStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		snap, err := store.get()
		if err != nil || !snap.hasPF {
			http.Error(w, "Precision Farming data not available", http.StatusNotFound)
			return
		}
		fields := snap.fields
		if snap.hasGround {
			needs := fieldNitrogenNeeds(snap.own, snap.types, snap.gSize, snap.terrainSize, store.nitrogenCrops(snap))
			fields = make([]pfFieldSummary, len(snap.fields))
			for i, f := range snap.fields {
				if n, ok := needs[f.FarmlandID]; ok {
					f.NNeed = &n
				}
				fields[i] = f
			}
		}
		writeJSON(w, map[string]any{
			"savegameId": snap.savegameID,
			"savedAt":    snap.savedAt.Format(time.RFC3339),
			"live":       store.isLive(snap),
			"fields":     fields,
		})
	}
}

func pfReadJSON(path string, v any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

func ownedFarmlands(owners map[int]int, myFarm int) []int {
	var ids []int
	for id, farm := range owners {
		if myFarm != 0 && farm == myFarm {
			ids = append(ids, id)
		}
	}
	sort.Ints(ids)
	return ids
}

// mapFieldIDs lists the farmlands that hold a map Field (fields.json).
func mapFieldIDs(dataDir string) map[int]bool {
	var fj struct {
		Fields []struct {
			FarmlandID int `json:"farmlandId"`
		} `json:"fields"`
	}
	ids := map[int]bool{}
	if pfReadJSON(filepath.Join(dataDir, "fields.json"), &fj) == nil {
		for _, f := range fj.Fields {
			ids[f.FarmlandID] = true
		}
	}
	return ids
}

type playerFieldRow struct {
	FarmlandID  int     `json:"farmlandId"`
	AreaHa      float64 `json:"areaHa"`
	Owned       bool    `json:"owned"`
	HasMapField bool    `json:"hasMapField"`
}

// minPlayerFieldHa is the worked ground a farmland without a map field
// needs to count as a field the player made (Lead, 2026-11-28).
const minPlayerFieldHa = 0.1

func playerFieldRows(types []byte, gSize int, farmland []byte, fSize int, terrainSize float64, owners map[int]int, myFarm int, mapFields map[int]bool) []playerFieldRow {
	area := fieldGroundByFarmland(types, gSize, farmland, fSize)
	rows := []playerFieldRow{}
	for id, px := range area {
		ha := groundAreaHa(px, gSize, terrainSize)
		if !mapFields[id] && ha < minPlayerFieldHa {
			continue
		}
		rows = append(rows, playerFieldRow{
			FarmlandID:  id,
			AreaHa:      math.Round(ha*100) / 100,
			Owned:       myFarm != 0 && owners[id] == myFarm,
			HasMapField: mapFields[id],
		})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].FarmlandID < rows[j].FarmlandID })
	return rows
}

// handlePlayerFields serves GET /api/fields/player: every farmland with field
// ground, its area, owner and whether a map Field exists there. It does not
// need Precision Farming.
func handlePlayerFields(store *pfStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		snap, err := store.get()
		if err != nil || !snap.hasGround {
			http.Error(w, "ground map not available", http.StatusNotFound)
			return
		}
		writeJSON(w, map[string]any{"savegameId": snap.savegameID, "fields": snap.players})
	}
}

// farmlandAreas gives each farmland's area in hectares, from its pixels.
func farmlandAreas(farmland []byte, metresPerPixel float64) map[string]float64 {
	counts := map[byte]int{}
	for _, id := range farmland {
		if pfHasFarmland(id) {
			counts[id]++
		}
	}
	out := make(map[string]float64, len(counts))
	for id, n := range counts {
		out[strconv.Itoa(int(id))] = math.Round(float64(n)*metresPerPixel*metresPerPixel/100) / 100
	}
	return out
}
