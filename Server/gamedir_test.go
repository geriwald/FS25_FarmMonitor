package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestParseLibraryFolders(t *testing.T) {
	vdf := `"libraryfolders"
{
	"0"
	{
		"path"		"/home/u/.local/share/Steam"
		"label"		""
		"apps"
		{
			"2300320"		"42378207725"
		}
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
	}
}`
	got := parseLibraryFolders(vdf)
	if len(got) != 2 || got[0] != "/home/u/.local/share/Steam" || got[1] != `D:\SteamLibrary` {
		t.Errorf("libraries = %q", got)
	}
}

// fakeGame creates <root>/data/maps/mapAS with an i3d that declares the
// farmland layer through $data, and the layer itself.
func fakeGame(t *testing.T, root string) {
	t.Helper()
	mapDir := filepath.Join(root, "data", "maps", "mapAS")
	os.MkdirAll(filepath.Join(mapDir, "data"), 0755)
	os.WriteFile(filepath.Join(mapDir, "mapAS.i3d"), []byte(`<i3D><Files><File fileId="5" filename="$data/maps/mapAS/data/infoLayer_farmlands.png"/></Files><Scene><Layers><InfoLayer name="farmlands" fileId="5" numChannels="8"/></Layers></Scene></i3D>`), 0644)
	os.WriteFile(filepath.Join(mapDir, "data", "infoLayer_farmlands.grle"), []byte(synthFarmlandGRLE()), 0644)
}

func TestFindGameDirOrder(t *testing.T) {
	home := t.TempDir()
	flag := filepath.Join(home, "flaggame")
	fakeGame(t, flag)

	// 1. The flag wins.
	if got := findGameDir(flag, "", home, "linux", nil); got != flag {
		t.Errorf("flag: got %q", got)
	}
	// An invalid flag is ignored.
	if got := findGameDir(filepath.Join(home, "nope"), "", home, "linux", nil); got != "" {
		t.Errorf("invalid flag: got %q, want none", got)
	}

	// 2. The game folder above data/maps in the overview path.
	overview := filepath.Join(flag, "data", "maps", "mapAS", "overview.dds")
	if got := findGameDir("", overview, home, "linux", nil); got != flag {
		t.Errorf("overview path: got %q", got)
	}

	// 3. A Steam library listed in the Flatpak root's libraryfolders.vdf.
	lib := filepath.Join(home, "games")
	game := filepath.Join(lib, "steamapps", "common", "Farming Simulator 25")
	fakeGame(t, game)
	flatpak := filepath.Join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam", "steamapps")
	os.MkdirAll(flatpak, 0755)
	os.WriteFile(filepath.Join(flatpak, "libraryfolders.vdf"), []byte(`"libraryfolders" { "0" { "path" "`+lib+`" } }`), 0644)
	if got := findGameDir("", "", home, "linux", nil); got != game {
		t.Errorf("flatpak library: got %q, want %q", got, game)
	}

	// Nothing anywhere.
	if got := findGameDir("", "", t.TempDir(), "linux", nil); got != "" {
		t.Errorf("empty home: got %q", got)
	}
}

func TestFindGameDirNativeLinuxSteam(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, ".local", "share", "Steam")
	game := filepath.Join(root, "steamapps", "common", "Farming Simulator 25")
	fakeGame(t, game)
	os.WriteFile(filepath.Join(root, "steamapps", "libraryfolders.vdf"), []byte(`"libraryfolders" { "0" { "path" "`+root+`" } }`), 0644)
	if got := findGameDir("", "", home, "linux", nil); got != game {
		t.Errorf("native steam: got %q, want %q", got, game)
	}
}

func TestSteamRootsPerOS(t *testing.T) {
	env := map[string]string{"ProgramFiles(x86)": `C:\Program Files (x86)`, "ProgramFiles": `C:\Program Files`}
	win := strings.Join(steamRoots("windows", `C:\Users\u`, env), "|")
	if !strings.Contains(win, `Program Files (x86)`) {
		t.Errorf("windows roots = %s", win)
	}
	if got := standaloneGameDirs("windows", env); len(got) != 1 || !strings.Contains(got[0], "Farming Simulator 2025") {
		t.Errorf("windows standalone = %q", got)
	}
	mac := strings.Join(steamRoots("darwin", "/Users/u", nil), "|")
	if !strings.Contains(mac, "Library/Application Support/Steam") {
		t.Errorf("darwin roots = %s", mac)
	}
}

func TestBaseMapFarmlandLayer(t *testing.T) {
	game := t.TempDir()
	fakeGame(t, game)
	data, err := readBaseMapFarmlandLayer(game, "MapAS")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, pix, err := decodeGRLE(data); err != nil || pix[0] != 1 {
		t.Errorf("decoded base-map farmland layer: %v", err)
	}
	if _, err := readBaseMapFarmlandLayer(game, "MapUS"); err == nil {
		t.Error("unknown base map accepted")
	}
	if _, err := readBaseMapFarmlandLayer("", "MapAS"); err == nil || !strings.Contains(err.Error(), "-game") {
		t.Errorf("missing game folder: err = %v, want a hint about -game", err)
	}
}

func TestPFBaseMapWithoutGameFolderIs404(t *testing.T) {
	dir := pfWorld(t, 30, 60, true)
	var meta pfMapMeta
	pfReadJSON(filepath.Join(dir, "mapMeta.json"), &meta)
	// A base map: the overview lies in no mod, and the savegame names MapAS.
	meta.OverviewDdsPath = filepath.Join(t.TempDir(), "data", "maps", "mapAS", "overview.dds")
	raw, _ := json.Marshal(meta)
	os.WriteFile(filepath.Join(dir, "mapMeta.json"), raw, 0644)
	os.WriteFile(filepath.Join(meta.SavegameDir, "careerSavegame.xml"), []byte(`<careerSavegame><settings><mapId>MapAS</mapId></settings></careerSavegame>`), 0644)
	if code, _ := pfGet(t, dir, "/api/map/layer/farmlands"); code != 404 {
		t.Errorf("base map without game folder: status %d, want 404", code)
	}

	// With the game folder, the same world works.
	game := t.TempDir()
	fakeGame(t, game)
	store := newPFStore(dir, filepath.Join(filepath.Dir(filepath.Dir(dir)), "mods"))
	store.gameDir = game
	if _, err := store.get(); err != nil {
		t.Errorf("base map with game folder: %v", err)
	}
}

// Runs only on a machine where the game is installed: reads the real farmland
// layer of each base map through the auto-detected game folder.
func TestBaseMapsOfTheInstalledGame(t *testing.T) {
	home, _ := os.UserHomeDir()
	game := findGameDir("", "", home, runtime.GOOS, envMap())
	if game == "" {
		t.Skip("no Farming Simulator 25 installation found")
	}
	for _, id := range []string{"MapUS", "MapEU", "MapAS"} {
		data, err := readBaseMapFarmlandLayer(game, id)
		if err != nil {
			t.Errorf("%s: %v", id, err)
			continue
		}
		w, h, _, err := decodeGRLE(data)
		if err != nil || w != h || w < 1024 {
			t.Errorf("%s: %dx%d, %v", id, w, h, err)
		}
	}
}

// The base map's i3d declares a .png file name while the game ships .grle,
// and no data/infoLayer_farmlands.grle fallback exists: only the .png to
// .grle replacement finds the layer.
func TestBaseMapPngDeclarationResolvesToGrle(t *testing.T) {
	game := t.TempDir()
	mapDir := filepath.Join(game, "data", "maps", "mapEU")
	os.MkdirAll(filepath.Join(mapDir, "layers"), 0755)
	os.WriteFile(filepath.Join(mapDir, "mapEU.i3d"), []byte(`<i3D><Files><File fileId="9" filename="$data/maps/mapEU/layers/farmland_ids.png"/></Files><Scene><InfoLayer name="farmlands" fileId="9" numChannels="8"/></Scene></i3D>`), 0644)
	os.WriteFile(filepath.Join(mapDir, "layers", "farmland_ids.grle"), []byte(synthFarmlandGRLE()), 0644)
	if _, err := readBaseMapFarmlandLayer(game, "MapEU"); err != nil {
		t.Errorf("declared .png not resolved to .grle: %v", err)
	}
}
