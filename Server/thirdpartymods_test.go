package main

import (
	"archive/zip"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func writeModZip(t *testing.T, path, modDesc string) {
	t.Helper()
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	if modDesc != "" {
		w, _ := zw.Create("modDesc.xml")
		w.Write([]byte(modDesc))
	}
	zw.Close()
	f.Close()
}

func TestThirdPartyModsInstalledAndVersion(t *testing.T) {
	dir := t.TempDir()
	writeModZip(t, filepath.Join(dir, "FS25_AutoDrive.zip"), `<?xml version="1.0"?><modDesc descVersion="92"><version>3.0.0.6</version></modDesc>`)
	os.MkdirAll(filepath.Join(dir, "FS25_Courseplay"), 0o755)
	os.WriteFile(filepath.Join(dir, "FS25_Courseplay", "modDesc.xml"), []byte(`<modDesc><version> 8.0.1.2 </version></modDesc>`), 0o644)
	os.WriteFile(filepath.Join(dir, "FS25_EnhancedVehicle.zip"), []byte("not a zip"), 0o644)

	mods := thirdPartyMods(dir)
	by := map[string]thirdPartyMod{}
	for _, m := range mods {
		by[m.Key] = m
	}
	if m := by["autoDrive"]; !m.Installed || m.Version != "3.0.0.6" || m.File != "FS25_AutoDrive.zip" {
		t.Errorf("zip: %+v", m)
	}
	if m := by["courseplay"]; !m.Installed || m.Version != "8.0.1.2" {
		t.Errorf("folder: %+v", m)
	}
	if m := by["enhancedVehicle"]; !m.Installed || m.Version != "" {
		t.Errorf("unreadable zip is installed without a version: %+v", m)
	}
	if m := by["psc"]; m.Installed {
		t.Errorf("missing mod: %+v", m)
	}
	if m := by["precisionFarming"]; !m.DLC || m.Installed {
		t.Errorf("Precision Farming is a DLC, not in the mods folder: %+v", m)
	}
	if len(mods) != 6 {
		t.Errorf("want 6 supported mods, got %d", len(mods))
	}
}

func TestThirdPartyModsHandler(t *testing.T) {
	dir := t.TempDir()
	writeModZip(t, filepath.Join(dir, "FS25_AutoDrive.zip"), `<modDesc><version>3.0</version></modDesc>`)
	rec := httptest.NewRecorder()
	handleThirdPartyMods(func() string { return dir })(rec, httptest.NewRequest("GET", "/api/mods/third-party", nil))
	if rec.Code != 200 {
		t.Fatalf("status %d", rec.Code)
	}
	var out struct {
		ModsDir string          `json:"modsDir"`
		Mods    []thirdPartyMod `json:"mods"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.ModsDir != dir || len(out.Mods) != 6 || out.Mods[0].Key != "autoDrive" || !out.Mods[0].Installed {
		t.Errorf("body: %s", rec.Body.String())
	}
}
