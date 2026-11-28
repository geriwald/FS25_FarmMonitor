package main

// The player's fields for the assistant: the same join as the dashboard's
// CropLayer.ownFields (Server/static/lib/croplayer.js). Own map fields of
// fields.json, then the fields the player made, taken from the worked-ground
// rows (playerFieldRows: owned, no map field, at least 0.1 ha) with the crop
// the mod sampled and the worked area.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
)

func ownFields(fieldsJSON []byte, rows []playerFieldRow) (json.RawMessage, error) {
	var doc struct {
		Fields           []map[string]any `json:"fields"`
		PlayerMadeFields []map[string]any `json:"playerMadeFields"`
	}
	if err := json.Unmarshal(fieldsJSON, &doc); err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for _, f := range doc.Fields {
		if f["owned"] == true {
			out = append(out, f)
		}
	}
	sampled := map[int]map[string]any{}
	for _, f := range doc.PlayerMadeFields {
		if id, ok := f["farmlandId"].(float64); ok {
			sampled[int(id)] = f
		}
	}
	for _, r := range rows { // sorted by farmland
		if !r.Owned || r.HasMapField {
			continue
		}
		f := map[string]any{}
		for k, v := range sampled[r.FarmlandID] {
			f[k] = v
		}
		f["id"], f["farmlandId"], f["owned"], f["playerMade"] = strconv.Itoa(r.FarmlandID), r.FarmlandID, true, true
		f["area"], f["areaHa"] = r.AreaHa, r.AreaHa
		out = append(out, f)
	}
	return json.Marshal(out)
}

// handleOwnFields serves GET /api/fields/mine.
func handleOwnFields(dataDir string, store *pfStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw, err := os.ReadFile(filepath.Join(dataDir, "fields.json"))
		if err != nil {
			http.Error(w, "fields not available", http.StatusNotFound)
			return
		}
		var rows []playerFieldRow
		if snap, err := store.get(); err == nil && snap.hasGround {
			rows = snap.players
		}
		out, err := ownFields(raw, rows)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(out)
	}
}
