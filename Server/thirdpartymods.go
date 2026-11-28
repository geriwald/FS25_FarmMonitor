package main

// Third-party mods FarmMonitor supports, for the "Third-party mods" settings
// page (spec: docs/specs/2026-11-28-settings-autosave-design.md): whether
// each is installed in the mods folder (zip or folder) and its version from
// its modDesc.xml. Whether it is active in the running game comes from the
// mod's own export (modInfo.detectedMods), merged by the dashboard.

import (
	"archive/zip"
	"encoding/json"
	"encoding/xml"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type thirdPartyMod struct {
	Key       string `json:"key"`
	Name      string `json:"name"`
	DLC       bool   `json:"dlc,omitempty"`
	Installed bool   `json:"installed"`
	File      string `json:"file,omitempty"`
	Version   string `json:"version,omitempty"`
}

// Same keys as modInfo.detectedMods in FarmMonitor.lua.
var supportedMods = []struct{ key, name, folder string }{
	{"autoDrive", "AutoDrive", "FS25_AutoDrive"},
	{"courseplay", "Courseplay", "FS25_Courseplay"},
	{"psc", "ProductionStorageControl", "FS25_ProductionStorageControl"},
	{"enhancedVehicle", "EnhancedVehicle", "FS25_EnhancedVehicle"},
	{"vehicleInspector", "VehicleInspector", "FS25_VehicleInspector"},
	{"precisionFarming", "Precision Farming", ""}, // DLC: never in the mods folder
}

func modDescVersion(r io.Reader) string {
	var d struct {
		Version string `xml:"version"`
	}
	if err := xml.NewDecoder(io.LimitReader(r, 1<<20)).Decode(&d); err != nil {
		return ""
	}
	return strings.TrimSpace(d.Version)
}

func thirdPartyMods(modsDir string) []thirdPartyMod {
	out := make([]thirdPartyMod, 0, len(supportedMods))
	for _, s := range supportedMods {
		m := thirdPartyMod{Key: s.key, Name: s.name, DLC: s.folder == ""}
		if s.folder != "" && modsDir != "" {
			if zr, err := zip.OpenReader(filepath.Join(modsDir, s.folder+".zip")); err == nil {
				m.Installed, m.File = true, s.folder+".zip"
				for _, f := range zr.File {
					if strings.EqualFold(f.Name, "modDesc.xml") {
						if rc, err := f.Open(); err == nil {
							m.Version = modDescVersion(rc)
							rc.Close()
						}
					}
				}
				zr.Close()
			} else if _, err := os.Stat(filepath.Join(modsDir, s.folder+".zip")); err == nil {
				m.Installed, m.File = true, s.folder+".zip" // present but unreadable
			} else if f, err := os.Open(filepath.Join(modsDir, s.folder, "modDesc.xml")); err == nil {
				m.Installed, m.File = true, s.folder
				m.Version = modDescVersion(f)
				f.Close()
			}
		}
		out = append(out, m)
	}
	return out
}

func handleThirdPartyMods(modsDir func() string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		dir := modsDir()
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"modsDir": dir, "mods": thirdPartyMods(dir)})
	}
}
