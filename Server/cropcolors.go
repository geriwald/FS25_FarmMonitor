package main

// Crop colours for the Crops map layer: the colour the game uses for each
// crop on its own map, read from the player's installation
// (data/foliage/<crop>/<crop>.xml, listed by data/maps/maps_fruitTypes.xml).
// The game's crop icons sit in dataS.gar, which FarmMonitor does not unpack.
// Spec: docs/specs/2026-11-28-map-crop-layer-design.md

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type cropColor struct {
	Default    string `json:"default"`
	ColorBlind string `json:"colorBlind"`
}

// linearToSRGBHex converts a linear RGB colour (0-1) to #rrggbb.
func linearToSRGBHex(c [3]float64) string {
	var out [3]int
	for i, v := range c {
		v = math.Min(1, math.Max(0, v))
		if v <= 0.0031308 {
			v *= 12.92
		} else {
			v = 1.055*math.Pow(v, 1/2.4) - 0.055
		}
		out[i] = int(math.Round(v * 255))
	}
	return fmt.Sprintf("#%02x%02x%02x", out[0], out[1], out[2])
}

func parseLinearColor(s string) (string, bool) {
	f := strings.Fields(s)
	if len(f) < 3 {
		return "", false
	}
	var c [3]float64
	for i := range c {
		v, err := strconv.ParseFloat(f[i], 64)
		if err != nil {
			return "", false
		}
		c[i] = v
	}
	return linearToSRGBHex(c), true
}

func unmarshalGameXML(raw []byte, v any) error {
	return xml.Unmarshal(bytes.TrimPrefix(raw, []byte("\ufeff")), v)
}

// fruitTypeFiles lists the foliage XMLs of a maps_fruitTypes-style file.
func fruitTypeFiles(raw []byte) ([]string, error) {
	var list struct {
		FruitTypes []struct {
			Filename string `xml:"filename,attr"`
		} `xml:"fruitTypes>fruitType"`
	}
	if err := unmarshalGameXML(raw, &list); err != nil {
		return nil, err
	}
	var out []string
	for _, ft := range list.FruitTypes {
		out = append(out, ft.Filename)
	}
	return out, nil
}

// mapFruitTypeFiles follows a map mod's modDesc.xml -> map XML ->
// <fruitTypes filename>. A map without its own list gives none.
func mapFruitTypeFiles(mod *modFS) []string {
	var desc struct {
		Maps []struct {
			Config string `xml:"configFilename,attr"`
		} `xml:"maps>map"`
	}
	raw, err := mod.read("modDesc.xml")
	if err != nil || unmarshalGameXML(raw, &desc) != nil || len(desc.Maps) == 0 {
		return nil
	}
	var mapXML struct {
		FruitTypes struct {
			Filename string `xml:"filename,attr"`
		} `xml:"fruitTypes"`
	}
	if raw, err = mod.read(desc.Maps[0].Config); err != nil || unmarshalGameXML(raw, &mapXML) != nil || mapXML.FruitTypes.Filename == "" {
		return nil
	}
	if raw, err = mod.read(mapXML.FruitTypes.Filename); err != nil {
		return nil
	}
	files, _ := fruitTypeFiles(raw)
	return files
}

// readCropColors reads the map colours of the base game's crops, then of
// the crops the map mod declares (mod may be nil), whose colours win. A
// "$data/" file comes from the game folder, any other from the mod. A crop
// whose foliage XML is missing or has no colours is left out.
func readCropColors(gameDir string, mod *modFS) (map[string]cropColor, error) {
	if !isGameDir(gameDir) {
		return nil, errors.New("crop colours need the game folder (start with -game <install folder>)")
	}
	raw, err := os.ReadFile(filepath.Join(gameDir, "data", "maps", "maps_fruitTypes.xml"))
	if err != nil {
		return nil, err
	}
	files, err := fruitTypeFiles(raw)
	if err != nil {
		return nil, err
	}
	if mod != nil {
		files = append(files, mapFruitTypeFiles(mod)...)
	}
	out := map[string]cropColor{}
	for _, f := range files {
		var raw []byte
		if rel, ok := strings.CutPrefix(f, "$"); ok {
			raw, err = os.ReadFile(filepath.Join(gameDir, filepath.FromSlash(rel)))
		} else if mod != nil {
			raw, err = mod.read(f)
		} else {
			continue
		}
		if err != nil {
			continue
		}
		var doc struct {
			FruitType struct {
				Name      string `xml:"name,attr"`
				MapColors struct {
					Default    string `xml:"default,attr"`
					ColorBlind string `xml:"colorBlind,attr"`
				} `xml:"mapColors"`
			} `xml:"fruitType"`
		}
		if unmarshalGameXML(raw, &doc) != nil || doc.FruitType.Name == "" {
			continue
		}
		def, ok1 := parseLinearColor(doc.FruitType.MapColors.Default)
		blind, ok2 := parseLinearColor(doc.FruitType.MapColors.ColorBlind)
		if !ok1 {
			continue
		}
		if !ok2 {
			blind = def
		}
		out[strings.ToLower(doc.FruitType.Name)] = cropColor{Default: def, ColorBlind: blind}
	}
	return out, nil
}

// handleCropColors serves the crop colours; mapMod opens the current map
// mod, or returns nil for a base-game map.
func handleCropColors(gameDir func() string, mapMod func() *modFS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		mod := mapMod()
		if mod != nil {
			defer mod.close()
		}
		colors, err := readCropColors(gameDir(), mod)
		if err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, map[string]any{"crops": colors})
	}
}
