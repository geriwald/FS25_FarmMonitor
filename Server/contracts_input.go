package main

// Inputs of the contracts module: missions.json (the open contracts, with the
// game's own reward) and vehicleMeta.json (the farm's machines).
// Spec: docs/specs/2026-11-28-contracts-module-design.md

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

var errNoMissions = errors.New("missions.json not exported by this mod version")

// jsonList decodes a JSON array, and also Lua's "{}" for an empty array.
type jsonList[T any] []T

func (l *jsonList[T]) UnmarshalJSON(b []byte) error {
	if bytes.Equal(bytes.TrimSpace(b), []byte("{}")) {
		*l = nil
		return nil
	}
	var v []T
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*l = v
	return nil
}

// contractTool is a machine able to work a field: one of the farm's, or one
// a contract offers to lease.
type contractTool struct {
	Name          string           `json:"name"`
	Category      string           `json:"category,omitempty"`
	WorkWidth     *float64         `json:"workWidth"`     // m
	WorkSpeed     *float64         `json:"workSpeed"`     // km/h, the tool's working speed limit
	WorkAreaTypes jsonList[string] `json:"workAreaTypes"` // WorkAreaType names of its working areas
	// SprayFillTypes are the products a sprayer or spreader accepts.
	SprayFillTypes jsonList[string] `json:"sprayFillTypes,omitempty"`
}

type contractMission struct {
	UniqueID      string                 `json:"uniqueId"`
	Type          string                 `json:"type"`
	FarmlandID    int                    `json:"farmlandId"`
	AreaHa        float64                `json:"areaHa"`
	Reward        float64                `json:"reward"`    // the game's getReward()
	LeaseCost     float64                `json:"leaseCost"` // the game's getVehicleCosts()
	EndDay        int                    `json:"endDay"`
	EndDayTime    int64                  `json:"endDayTime"` // ms in the day
	WorkAreaTypes jsonList[string]       `json:"workAreaTypes"`
	LeaseVehicles jsonList[contractTool] `json:"leaseVehicles"`
}

type contractInputs struct {
	SavegameID string
	GameDay    int
	DayTime    int64 // ms in the current day
	Missions   []contractMission
	Vehicles   []contractTool
}

func loadContractInputs(dataDir string) (contractInputs, error) {
	var in contractInputs
	var missions struct {
		SavegameID string                    `json:"savegameId"`
		GameDay    int                       `json:"gameDay"`
		DayTime    int64                     `json:"dayTime"`
		Missions   jsonList[contractMission] `json:"missions"`
	}
	raw, err := os.ReadFile(filepath.Join(dataDir, "missions.json"))
	if errors.Is(err, os.ErrNotExist) {
		return in, errNoMissions
	}
	if err != nil {
		return in, err
	}
	if err := json.Unmarshal(raw, &missions); err != nil {
		return in, err
	}
	in.SavegameID, in.GameDay, in.DayTime, in.Missions = missions.SavegameID, missions.GameDay, missions.DayTime, missions.Missions

	var meta struct {
		Vehicles jsonList[contractTool] `json:"vehicles"`
	}
	if raw, err := os.ReadFile(filepath.Join(dataDir, "vehicleMeta.json")); err == nil {
		if err := json.Unmarshal(raw, &meta); err != nil {
			return in, err
		}
	}
	in.Vehicles = meta.Vehicles
	return in, nil
}
