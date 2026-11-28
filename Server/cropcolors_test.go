package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// A synthetic game folder: maps_fruitTypes.xml lists two crops, each with a
// foliage XML declaring its map colours (linear values, as the game does).
func cropGameDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(rel, body string) {
		p := filepath.Join(dir, rel)
		os.MkdirAll(filepath.Dir(p), 0755)
		os.WriteFile(p, []byte(body), 0644)
	}
	write("data/maps/maps_fruitTypes.xml", `<map><fruitTypes>
		<fruitType filename="$data/foliage/wheat/wheat.xml"/>
		<fruitType filename="$data/foliage/grass/grass.xml"/>
		<fruitType filename="$data/foliage/missing/missing.xml"/>
	</fruitTypes></map>`)
	write("data/foliage/wheat/wheat.xml", "\ufeff"+`<?xml version="1.0" encoding="utf-8"?>
<foliageType><fruitType name="wheat"><mapColors default="0.6172 0.4072 0.0782 1" colorBlind="0.2918 0.3564 0.7011 1"/></fruitType></foliageType>`)
	write("data/foliage/meadow/meadowUS/meadowUS.xml", `<foliageType><fruitType name="meadow"><mapColors default="0 0 1 1" colorBlind="1 0 0 1"/></fruitType></foliageType>`)
	write("data/foliage/grass/grass.xml", `<foliageType><fruitType name="grass"><mapColors default="0 1 0.0031308 1" colorBlind="1 1 1 1"/></fruitType></foliageType>`)
	return dir
}

func TestLinearToSRGBHex(t *testing.T) {
	for _, c := range []struct {
		in   [3]float64
		want string
	}{
		{[3]float64{0, 1, 0.0031308}, "#00ff0a"},
		{[3]float64{0.6172, 0.4072, 0.0782}, "#ceab4f"},
		{[3]float64{-1, 2, 0.5}, "#00ffbc"},
	} {
		if got := linearToSRGBHex(c.in); got != c.want {
			t.Errorf("linearToSRGBHex(%v) = %s, want %s", c.in, got, c.want)
		}
	}
}

func TestCropColorsFromTheGameFolder(t *testing.T) {
	colors, err := readCropColors(cropGameDir(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(colors) != 2 {
		t.Fatalf("colors = %v, want wheat and grass (missing XML skipped)", colors)
	}
	if c := colors["wheat"]; c.Default != "#ceab4f" || c.ColorBlind != "#93a1da" {
		t.Errorf("wheat = %+v", c)
	}
	if c := colors["grass"]; c.Default != "#00ff0a" || c.ColorBlind != "#ffffff" {
		t.Errorf("grass = %+v", c)
	}
	if _, err := readCropColors(t.TempDir(), nil); err == nil {
		t.Error("a folder that is not the game's must fail")
	}
}

func TestCropColorsEndpoint(t *testing.T) {
	rec := httptest.NewRecorder()
	handleCropColors(func() string { return cropGameDir(t) }, func() *modFS { return nil })(rec, httptest.NewRequest("GET", "/api/crops/colors", nil))
	var body struct {
		Crops map[string]cropColor `json:"crops"`
	}
	json.Unmarshal(rec.Body.Bytes(), &body)
	if rec.Code != http.StatusOK || body.Crops["wheat"].Default != "#ceab4f" {
		t.Errorf("status %d, body %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	handleCropColors(func() string { return "" }, func() *modFS { return nil })(rec, httptest.NewRequest("GET", "/api/crops/colors", nil))
	if rec.Code != http.StatusNotFound {
		t.Errorf("without the game folder: status %d, want 404", rec.Code)
	}
}

// A map mod declares its own fruit types: one from the base game that the
// base list does not hold (meadow), one shipped in the mod, and wheat again
// with the mod's own colours, which win.
func TestCropColorsOfAMapMod(t *testing.T) {
	mod := t.TempDir()
	write := func(rel, body string) {
		p := filepath.Join(mod, rel)
		os.MkdirAll(filepath.Dir(p), 0755)
		os.WriteFile(p, []byte(body), 0644)
	}
	write("modDesc.xml", `<modDesc><maps><map configFilename="maps/map.xml"/></maps></modDesc>`)
	write("maps/map.xml", `<map><filename>maps/map.i3d</filename><fruitTypes filename="maps/config/fruitTypes.xml"/></map>`)
	write("maps/config/fruitTypes.xml", `<map><fruitTypes>
		<fruitType filename="$data/foliage/meadow/meadowUS/meadowUS.xml"/>
		<fruitType filename="maps/foliage/herb/herb.xml"/>
		<fruitType filename="maps/foliage/wheat/wheat.xml"/>
	</fruitTypes></map>`)
	write("maps/foliage/herb/herb.xml", `<foliageType><fruitType name="alpineHerb"><mapColors default="1 1 1 1" colorBlind="0 0 0 1"/></fruitType></foliageType>`)
	write("maps/foliage/wheat/wheat.xml", `<foliageType><fruitType name="wheat"><mapColors default="0 0 0 1" colorBlind="0 0 0 1"/></fruitType></foliageType>`)

	colors, err := readCropColors(cropGameDir(t), &modFS{dir: mod})
	if err != nil {
		t.Fatal(err)
	}
	if c := colors["meadow"]; c.Default != "#0000ff" {
		t.Errorf("meadow (base file listed by the map) = %+v", c)
	}
	if c := colors["alpineherb"]; c.Default != "#ffffff" || c.ColorBlind != "#000000" {
		t.Errorf("alpineherb (shipped in the mod) = %+v", c)
	}
	if c := colors["wheat"]; c.Default != "#000000" {
		t.Errorf("wheat: the map's colours must win, got %+v", c)
	}
	if c := colors["grass"]; c.Default != "#00ff0a" {
		t.Errorf("grass from the base list must stay, got %+v", c)
	}
}
