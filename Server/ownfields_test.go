package main

import (
	"encoding/json"
	"testing"
)

// The assistant's "my fields": the dashboard's CropLayer.ownFields join,
// on the live save of 2026-11-28 (farmland 50 has no worked ground).
func TestOwnFieldsJoin(t *testing.T) {
	fields := []byte(`{"fields":[{"id":"1","farmlandId":1,"owned":false},
		{"id":"51","farmlandId":51,"owned":true,"fruitType":"GRASS"},
		{"id":"52","farmlandId":52,"owned":true,"fruitType":"MAIZE"},
		{"id":"53","farmlandId":53,"owned":true,"fruitType":"OAT","harvestReady":true}],
		"playerMadeFields":[{"id":"50","farmlandId":50,"owned":true,"playerMade":true,"fruitType":"MEADOW","area":3.15},
		{"id":"55","farmlandId":55,"owned":true,"playerMade":true,"fruitType":"GRASS","area":4.66}]}`)
	rows := []playerFieldRow{{1, 1.47, false, true}, {51, 0.58, true, true}, {52, 1.15, true, true}, {53, 1.53, true, true}, {55, 2.92, true, false}}
	out, err := ownFields(fields, rows)
	if err != nil {
		t.Fatal(err)
	}
	var got []map[string]any
	json.Unmarshal(out, &got)
	ids := []string{}
	for _, f := range got {
		ids = append(ids, f["id"].(string))
	}
	if len(ids) != 4 || ids[0] != "51" || ids[1] != "52" || ids[2] != "53" || ids[3] != "55" {
		t.Fatalf("ids = %v, want [51 52 53 55]", ids)
	}
	if f := got[3]; f["fruitType"] != "GRASS" || f["area"] != 2.92 || f["playerMade"] != true {
		t.Errorf("field 55 = %v, want GRASS, worked area 2.92, playerMade", f)
	}
	if out, _ := ownFields(fields, nil); len(out) == 0 {
		t.Error("no rows: want the map fields still")
	}
}

func TestAssistantReadsMyFields(t *testing.T) {
	if assistantEndpoints["myFields"] != "/api/fields/mine" {
		t.Error("myFields not offered to the assistant")
	}
}
