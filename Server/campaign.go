package main

// AD test campaign status written by the mod (FS25_FarmMonitor/CampaignOps.lua)
// into campaign/: ops.json holds the last 50 campaign commands with their
// state and pose error. The runner (tools/ad_campaign/) polls it.
// Spec: docs/specs/2026-12-02-ad-test-campaign-design.md, section 5.

import (
	"net/http"
	"os"
	"path/filepath"
)

const (
	campaignOpsFile  = "campaign/ops.json"
	terrainPaintFile = "terrainPaint.json" // TerrainPaint.lua job status
)

// registerCampaign adds GET /api/campaign/ops and GET /api/terrain/paint
// (polled by tools/ad_campaign/paint_lanes.py). Read-only, so guardWrites is
// not involved.
func registerCampaign(mux *http.ServeMux, dataDir string) {
	mux.HandleFunc("GET /api/campaign/ops", serveJSONFile(filepath.Join(dataDir, campaignOpsFile)))
	mux.HandleFunc("GET /api/terrain/paint", serveJSONFile(filepath.Join(dataDir, terrainPaintFile)))
}

func serveJSONFile(path string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := os.ReadFile(path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(data)
	}
}
