package main

// Locating the game installation, which base-game maps need: their i3d
// declares the farmland layer under $data, the installation's data folder.
// Spec: docs/specs/2026-11-28-map-pf-layers-design.md, decision 4b.

import (
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

const fs25SteamFolder = "Farming Simulator 25"

func isGameDir(dir string) bool {
	if dir == "" {
		return false
	}
	info, err := os.Stat(filepath.Join(dir, "data", "maps"))
	return err == nil && info.IsDir()
}

var vdfPathRe = regexp.MustCompile(`"path"\s+"((?:[^"\\]|\\.)*)"`)

// parseLibraryFolders returns the library paths of a Steam
// libraryfolders.vdf, with VDF escapes ("\\") undone.
func parseLibraryFolders(vdf string) []string {
	var out []string
	for _, m := range vdfPathRe.FindAllStringSubmatch(vdf, -1) {
		out = append(out, strings.ReplaceAll(m[1], `\\`, `\`))
	}
	return out
}

func steamRoots(goos, home string, env map[string]string) []string {
	switch goos {
	case "windows":
		var roots []string
		for _, k := range []string{"ProgramFiles(x86)", "ProgramFiles"} {
			if v := env[k]; v != "" {
				roots = append(roots, filepath.Join(v, "Steam"))
			}
		}
		return roots
	case "darwin":
		return []string{filepath.Join(home, "Library", "Application Support", "Steam")}
	default:
		return []string{
			filepath.Join(home, ".steam", "steam"),
			filepath.Join(home, ".local", "share", "Steam"),
			filepath.Join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
		}
	}
}

// standaloneGameDirs lists the default folders of the non-Steam versions.
func standaloneGameDirs(goos string, env map[string]string) []string {
	if goos == "windows" && env["ProgramFiles"] != "" {
		return []string{filepath.Join(env["ProgramFiles"], "Farming Simulator 2025")}
	}
	return nil
}

// gameDirFromPath returns the folder above "data/maps" in a path that lies
// inside the game installation, when it exists.
func gameDirFromPath(p string) string {
	slashed := filepath.ToSlash(p)
	i := strings.Index(strings.ToLower(slashed), "/data/maps/")
	if i < 0 {
		return ""
	}
	dir := filepath.FromSlash(slashed[:i])
	if isGameDir(dir) {
		return dir
	}
	return ""
}

// findGameDir returns the first game installation found, in the order of
// the spec: the -game flag, the overview path, the Steam libraries, then the
// standalone default folders. It returns "" when none is found.
func findGameDir(flagDir, overviewPath, home, goos string, env map[string]string) string {
	if isGameDir(flagDir) {
		return flagDir
	}
	if d := gameDirFromPath(overviewPath); d != "" {
		return d
	}
	for _, root := range steamRoots(goos, home, env) {
		raw, err := os.ReadFile(filepath.Join(root, "steamapps", "libraryfolders.vdf"))
		if err != nil {
			continue
		}
		for _, lib := range parseLibraryFolders(string(raw)) {
			d := filepath.Join(lib, "steamapps", "common", fs25SteamFolder)
			if isGameDir(d) {
				return d
			}
		}
	}
	for _, d := range standaloneGameDirs(goos, env) {
		if isGameDir(d) {
			return d
		}
	}
	return ""
}

// readBaseMapFarmlandLayer reads the farmland layer of a base-game map from
// the game installation. mapId is the savegame's (MapUS, MapEU, MapAS).
func readBaseMapFarmlandLayer(gameDir, mapID string) ([]byte, error) {
	if !isGameDir(gameDir) {
		return nil, fmt.Errorf("base map %s: game folder not found, start with -game <install folder>", mapID)
	}
	maps := filepath.Join(gameDir, "data", "maps")
	entries, err := os.ReadDir(maps)
	if err != nil {
		return nil, err
	}
	mapDir := ""
	for _, e := range entries {
		if e.IsDir() && strings.EqualFold(e.Name(), mapID) {
			mapDir = filepath.Join(maps, e.Name())
		}
	}
	if mapDir == "" {
		return nil, fmt.Errorf("base map %s not found in %s", mapID, maps)
	}

	var candidates []string
	i3ds, _ := filepath.Glob(filepath.Join(mapDir, "*.i3d"))
	for _, i3d := range i3ds {
		raw, err := os.ReadFile(i3d)
		if err != nil {
			continue
		}
		name := i3dFarmlandFile(raw)
		if name == "" {
			continue
		}
		name = strings.TrimSuffix(name, path.Ext(name)) + ".grle"
		if rest, ok := strings.CutPrefix(name, "$data/"); ok {
			candidates = append(candidates, filepath.Join(gameDir, "data", filepath.FromSlash(rest)))
		} else {
			candidates = append(candidates, filepath.Join(mapDir, filepath.FromSlash(name)))
		}
	}
	candidates = append(candidates, filepath.Join(mapDir, "data", "infoLayer_farmlands.grle"))
	for _, c := range candidates {
		if data, err := os.ReadFile(c); err == nil {
			return data, nil
		}
	}
	return nil, fmt.Errorf("farmland layer of base map %s not found in %s", mapID, mapDir)
}

// savegameMapID reads <settings><mapId> from careerSavegame.xml.
func savegameMapID(savegameDir string) (string, error) {
	raw, err := os.ReadFile(filepath.Join(savegameDir, "careerSavegame.xml"))
	if err != nil {
		return "", err
	}
	var doc struct {
		MapID string `xml:"settings>mapId"`
	}
	if err := xml.Unmarshal(raw, &doc); err != nil {
		return "", err
	}
	if doc.MapID == "" {
		return "", errors.New("careerSavegame.xml has no mapId")
	}
	return doc.MapID, nil
}

// envMap returns the environment variables findGameDir looks at.
func envMap() map[string]string {
	return map[string]string{
		"ProgramFiles(x86)": os.Getenv("ProgramFiles(x86)"),
		"ProgramFiles":      os.Getenv("ProgramFiles"),
	}
}
