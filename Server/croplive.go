package main

// The live crop grid the mod writes while a dashboard shows the crop state
// layer: cropLive/crop.json, owned farmland cells packed as the savegame's
// crop map (plane | state << 7), run-length coded rows over a box
// (spec: docs/specs/2026-11-30-map-crop-state-live-design.md).

import (
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const cropLiveFile = "cropLive/crop.json"

// cropLiveStatusFile is written right after crop.json at the end of each
// full scan; its change is announced on /api/events as "cropLive".
const cropLiveStatusFile = "cropLive/status.json"

// decodeCropLive gives the grid as a size×size image (cells not scanned
// read 0, no crop) and the savegame it was scanned on.
func decodeCropLive(raw []byte) (gdmImage, string, error) {
	var f struct {
		SavegameID string   `json:"savegameId"`
		Size       int      `json:"size"`
		X0         int      `json:"x0"`
		Z0         int      `json:"z0"`
		W          int      `json:"w"`
		H          int      `json:"h"`
		Rows       []string `json:"rows"`
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return gdmImage{}, "", err
	}
	if f.Size <= 0 || f.X0 < 0 || f.Z0 < 0 || f.X0+f.W > f.Size || f.Z0+f.H > f.Size || len(f.Rows) != f.H {
		return gdmImage{}, "", fmt.Errorf("crop live: box %d,%d %d×%d with %d rows off a %d grid", f.X0, f.Z0, f.W, f.H, len(f.Rows), f.Size)
	}
	img := gdmImage{Size: f.Size, Values: make([]uint32, f.Size*f.Size)}
	for j, row := range f.Rows {
		x := 0
		for _, tok := range strings.Split(row, ",") {
			v, n := tok, 1
			if k := strings.IndexByte(tok, '*'); k >= 0 {
				c, err := strconv.Atoi(tok[k+1:])
				if err != nil || c <= 0 {
					return gdmImage{}, "", fmt.Errorf("crop live: bad run %q", tok)
				}
				v, n = tok[:k], c
			}
			var val uint64
			if v != "-" {
				var err error
				if val, err = strconv.ParseUint(v, 10, 32); err != nil {
					return gdmImage{}, "", fmt.Errorf("crop live: bad value %q", tok)
				}
			}
			if x+n > f.W {
				return gdmImage{}, "", fmt.Errorf("crop live: row %d longer than %d", j, f.W)
			}
			base := (f.Z0+j)*f.Size + f.X0 + x
			for i := 0; i < n; i++ {
				img.Values[base+i] = uint32(val)
			}
			x += n
		}
		if x != f.W {
			return gdmImage{}, "", fmt.Errorf("crop live: row %d has %d cells, want %d", j, x, f.W)
		}
	}
	return img, f.SavegameID, nil
}

// cropLiveCache decodes the live file once per modification time.
type cropLiveCache struct {
	mu    sync.Mutex
	path  string
	mtime time.Time
	img   gdmImage
	sg    string
}

func (c *cropLiveCache) read(path string) (gdmImage, string, time.Time, error) {
	info, err := os.Stat(path)
	if err != nil {
		return gdmImage{}, "", time.Time{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.path == path && c.mtime.Equal(info.ModTime()) {
		return c.img, c.sg, c.mtime, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return gdmImage{}, "", time.Time{}, err
	}
	img, sg, err := decodeCropLive(raw)
	if err != nil {
		return gdmImage{}, "", time.Time{}, err
	}
	c.path, c.mtime, c.img, c.sg = path, info.ModTime(), img, sg
	return img, sg, c.mtime, nil
}
