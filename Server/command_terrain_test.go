package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// terrain.paintRects (TerrainPaint.lua) needs layer, rects, margin and dryRun
// to reach commands.xml.
func TestCommandPassesTerrainPaintAttributes(t *testing.T) {
	dir := t.TempDir()
	body := `{"cmd":"terrain.paintRects","layer":"asphalt","rects":"1,2,3,4;5,6,7,8","margin":"1","dryRun":"1"}`
	if rec := serve(handleCommand(dir), "POST", "/api/command", body, nil); rec.Code != 200 {
		t.Fatalf("code %d", rec.Code)
	}
	b, err := os.ReadFile(filepath.Join(dir, "commands.xml"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`layer="asphalt"`, `rects="1,2,3,4;5,6,7,8"`, `margin="1"`, `dryRun="1"`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("commands.xml lacks %s:\n%s", want, b)
		}
	}
}

// terrain.paintPath (TerrainPaint.lua) needs points, width and noFieldClear
// to reach commands.xml.
func TestCommandPassesTerrainPaintPathAttributes(t *testing.T) {
	dir := t.TempDir()
	body := `{"cmd":"terrain.paintPath","layer":"concrete01","points":"1,2;3,4;5,6","width":"0.6","noFieldClear":"1","dryRun":"1"}`
	if rec := serve(handleCommand(dir), "POST", "/api/command", body, nil); rec.Code != 200 {
		t.Fatalf("code %d", rec.Code)
	}
	b, err := os.ReadFile(filepath.Join(dir, "commands.xml"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`cmd="terrain.paintPath"`, `layer="concrete01"`, `points="1,2;3,4;5,6"`, `width="0.6"`, `noFieldClear="1"`, `dryRun="1"`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("commands.xml lacks %s:\n%s", want, b)
		}
	}
}
