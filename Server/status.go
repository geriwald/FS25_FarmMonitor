package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// gameHeartbeatFiles are the exports the mod rewrites unconditionally while a
// savegame runs: vehicles.json every 2 s, silos.json every 10 s (default
// intervals, see FarmMonitor.lua). Taking the newest of both keeps the signal
// alive even if a player slows the vehicle export down in modConfig.xml.
var gameHeartbeatFiles = []string{"vehicles.json", "silos.json"}

// gameDataUpdatedAt returns the newest mtime of the heartbeat files, or the
// zero time when none exists.
func gameDataUpdatedAt(dataDir string) time.Time {
	var newest time.Time
	for _, name := range gameHeartbeatFiles {
		if info, err := os.Stat(filepath.Join(dataDir, name)); err == nil && info.ModTime().After(newest) {
			newest = info.ModTime()
		}
	}
	return newest
}

// pauseMarkerFile is written by the mod's pause listener on each pause change,
// because a paused game stops calling update() and so stops every export.
const pauseMarkerFile = "status.json"

// gamePaused reports whether the mod's last pause marker says paused and is
// not older than the newest export. Exports written after the marker prove the
// game runs again, even if the resume marker was lost.
func gamePaused(dataDir string, dataAt time.Time) bool {
	p := filepath.Join(dataDir, pauseMarkerFile)
	info, err := os.Stat(p)
	if err != nil || info.ModTime().Before(dataAt) {
		return false
	}
	body, err := os.ReadFile(p)
	if err != nil {
		return false
	}
	var marker struct {
		Paused bool `json:"paused"`
	}
	if json.Unmarshal(body, &marker) != nil {
		return false
	}
	return marker.Paused
}

// handleStatus tells the dashboard how old the game's last export is and
// whether the game is paused. The age
// is computed here so a phone or tablet with a skewed clock reads it right.
func handleStatus(dataDir string, now func() time.Time) http.HandlerFunc {
	type payload struct {
		DataUpdatedAt *int64 `json:"dataUpdatedAt"`
		DataAgeMs     *int64 `json:"dataAgeMs"`
		Paused        bool   `json:"paused"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		var p payload
		at := gameDataUpdatedAt(dataDir)
		p.Paused = gamePaused(dataDir, at)
		if !at.IsZero() {
			ms := at.UnixMilli()
			age := now().Sub(at).Milliseconds()
			if age < 0 {
				age = 0
			}
			p.DataUpdatedAt, p.DataAgeMs = &ms, &age
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(p)
	}
}
