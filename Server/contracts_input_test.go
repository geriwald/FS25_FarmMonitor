package main

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestContractInputsFromFixtures(t *testing.T) {
	in, err := loadContractInputs(filepath.Join("testdata", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	if in.SavegameID != "FS25_Alpine.LS25_Alpine_2026-11-26" || in.GameDay != 7 || in.DayTime != 45000000 {
		t.Errorf("header = %q day %d time %d", in.SavegameID, in.GameDay, in.DayTime)
	}
	if len(in.Missions) != 17 {
		t.Fatalf("want 17 missions (as in the real missions.xml), got %d", len(in.Missions))
	}
	byType := map[string]int{}
	for _, m := range in.Missions {
		byType[m.Type]++
	}
	// Counts from the real missions.xml of savegame2.
	for typ, want := range map[string]int{"cultivateMission": 3, "fertilizeMission": 3, "harvestMission": 4, "plowMission": 1, "treeTransportMission": 1} {
		if byType[typ] != want {
			t.Errorf("%s: %d missions, want %d", typ, byType[typ], want)
		}
	}

	var plow, tree contractMission
	for _, m := range in.Missions {
		switch m.Type {
		case "plowMission":
			plow = m
		case "treeTransportMission":
			tree = m
		}
	}
	if plow.FarmlandID != 58 || plow.EndDay != 8 || len(plow.WorkAreaTypes) != 1 || plow.WorkAreaTypes[0] != "PLOW" {
		t.Errorf("plough mission = %+v", plow)
	}
	// From the in-game dump: a tractor, a plough and a weight, given by file
	// name only, without working width or speed.
	if len(plow.LeaseVehicles) != 3 || plow.LeaseVehicles[1].Name != "pov5xl" || plow.LeaseVehicles[1].WorkWidth != nil {
		t.Errorf("plough lease vehicles = %+v", plow.LeaseVehicles)
	}
	if plow.AreaHa < 1.03 || plow.AreaHa > 1.04 || plow.LeaseCost != 600 {
		t.Errorf("plough area %v ha, lease %v; want the field's 1.03 ha and 3 × 200 €", plow.AreaHa, plow.LeaseCost)
	}
	// Real reward; no field and no work area type ({} in Lua), but two
	// leased machines.
	if tree.Reward != 2295 || tree.FarmlandID != 0 || len(tree.WorkAreaTypes) != 0 || len(tree.LeaseVehicles) != 2 {
		t.Errorf("tree transport mission = %+v", tree)
	}

	if len(in.Vehicles) != 28 {
		t.Fatalf("want the farm's 28 machines, got %d", len(in.Vehicles))
	}
	var finer *contractTool
	for i := range in.Vehicles {
		if in.Vehicles[i].Name == "Finer 6 SL" {
			finer = &in.Vehicles[i]
		}
	}
	if finer == nil || *finer.WorkWidth != 6 || *finer.WorkSpeed != 15 || finer.WorkAreaTypes[0] != "CULTIVATOR" {
		t.Errorf("Finer 6 SL = %+v", finer)
	}
}

func TestContractInputsWithoutMissionsExport(t *testing.T) {
	dir := t.TempDir()
	data, _ := os.ReadFile(filepath.Join("testdata", "contracts", "vehicleMeta.json"))
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), data, 0644)
	if _, err := loadContractInputs(dir); !errors.Is(err, errNoMissions) {
		t.Errorf("err = %v, want errNoMissions", err)
	}
}

func TestContractInputsAcceptLuaEmptyObjects(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "missions.json"), []byte(`{"savegameId":"S","gameDay":1,"dayTime":0,"missions":{}}`), 0644)
	os.WriteFile(filepath.Join(dir, "vehicleMeta.json"), []byte(`{"vehicles":{}}`), 0644)
	in, err := loadContractInputs(dir)
	if err != nil || len(in.Missions) != 0 || len(in.Vehicles) != 0 {
		t.Errorf("in = %+v, err = %v", in, err)
	}
}
