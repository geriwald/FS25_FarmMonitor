package main

import (
	"bytes"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// exportIntervals.cropLive#seconds is optional and has no Settings row: it
// is read when present and kept when Settings rewrite config.xml.
func TestModConfigKeepsTheOptionalCropLiveInterval(t *testing.T) {
	dir := t.TempDir()
	if got := readModConfig(dir).ExportIntervals.CropLive; got != 0 {
		t.Fatalf("no config.xml: cropLive = %d, want 0 (absent)", got)
	}
	cfg := modConfigDefaults
	if err := writeModConfig(dir, cfg); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "config.xml"))
	if strings.Contains(string(raw), "cropLive") {
		t.Fatal("a config without the entry gained one")
	}
	cfg.ExportIntervals.CropLive = 5
	if err := writeModConfig(dir, cfg); err != nil {
		t.Fatal(err)
	}
	if got := readModConfig(dir).ExportIntervals.CropLive; got != 5 {
		t.Fatalf("cropLive = %d after writing 5", got)
	}
	// The Settings form does not send it; a save keeps the file's value.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("PUT", "/api/mod-config", bytes.NewBufferString(`{"exportIntervals":{"mainSeconds":10,"vehicleSeconds":2,"fieldSeconds":90,"weatherSeconds":30,"commandSeconds":1},"soilMap":{"resolution":128,"rowsPerTick":2}}`))
	req.Header.Set("Content-Type", "application/json")
	handleModConfig(dir)(rec, req)
	if rec.Code != 200 {
		t.Fatalf("PUT status %d: %s", rec.Code, rec.Body.String())
	}
	got := readModConfig(dir)
	if got.ExportIntervals.Fields != 90 || got.ExportIntervals.CropLive != 5 {
		t.Fatalf("after a Settings save: fields %d cropLive %d, want 90 and 5", got.ExportIntervals.Fields, got.ExportIntervals.CropLive)
	}
}

// exportIntervals.soilDump#seconds is optional like cropLive.
func TestModConfigKeepsTheOptionalSoilDumpInterval(t *testing.T) {
	dir := t.TempDir()
	cfg := modConfigDefaults
	writeModConfig(dir, cfg)
	raw, _ := os.ReadFile(filepath.Join(dir, "config.xml"))
	if strings.Contains(string(raw), "soilDump") {
		t.Fatal("a config without the entry gained one")
	}
	cfg.ExportIntervals.SoilDump = 20
	writeModConfig(dir, cfg)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("PUT", "/api/mod-config", bytes.NewBufferString(`{"exportIntervals":{"mainSeconds":10,"vehicleSeconds":2,"fieldSeconds":60,"weatherSeconds":30,"commandSeconds":1},"soilMap":{"resolution":128,"rowsPerTick":2}}`))
	req.Header.Set("Content-Type", "application/json")
	handleModConfig(dir)(rec, req)
	if got := readModConfig(dir).ExportIntervals.SoilDump; rec.Code != 200 || got != 20 {
		t.Fatalf("after a Settings save: %d, soilDump %d, want 20", rec.Code, got)
	}
}
