package main

// Roofs found in game by the roof probe (FS25_FarmMonitor/RoofProbe.lua),
// spec: docs/specs/2026-11-28-map-building-roofs-design.md. The probe writes
// one roofs/<uniqueId>.json per building, then roofs/status.json; the
// dashboard fits the shapes itself (lib/roofshapes.js).

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type roofsResponse struct {
	Stamp     string            `json:"stamp"`
	Buildings []json.RawMessage `json:"buildings"`
}

// roofsStamp changes whenever the probe finishes or updates a scan, since it
// writes status.json after the buildings; empty before any scan.
func roofsStamp(dataDir string) string {
	info, err := os.Stat(filepath.Join(dataDir, "roofs", "status.json"))
	if err != nil {
		return ""
	}
	return strconv.FormatInt(info.ModTime().UnixMilli(), 10)
}

func handleRoofs(dataDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		dir := filepath.Join(dataDir, "roofs")
		entries, err := os.ReadDir(dir)
		if err != nil {
			http.Error(w, "roofs not scanned yet", http.StatusNotFound)
			return
		}
		names := []string{}
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") && e.Name() != "status.json" {
				names = append(names, e.Name())
			}
		}
		sort.Strings(names)
		out := roofsResponse{Stamp: roofsStamp(dataDir), Buildings: []json.RawMessage{}}
		for _, n := range names {
			data, err := os.ReadFile(filepath.Join(dir, n))
			if err != nil || !json.Valid(data) {
				continue // a file being written, or cut short: skipped until the next scan
			}
			out.Buildings = append(out.Buildings, json.RawMessage(data))
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(out)
	}
}
