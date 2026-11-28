package main

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// The ground types (channels 0-3) of savegame2's densityMap_ground.gdm,
// hashed from the Python port of the reference decoder
// (Paint-a-Farm/grleconvert, decode_gdm_block / convert_gdm_to_png).
func TestGDMDecodesSavegameGroundLikeTheReference(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("testdata", "pf", "densityMap_ground.gdm"))
	if err != nil {
		t.Fatal(err)
	}
	g, err := decodeGDM(data)
	if err != nil {
		t.Fatal(err)
	}
	if g.Size != 4096 || g.Channels != 11 {
		t.Fatalf("size %d, channels %d, want 4096 and 11", g.Size, g.Channels)
	}
	types := make([]byte, len(g.Values))
	for i, v := range g.Values {
		types[i] = byte(v & 15)
	}
	const want = "ef24924b4416e9ed3cc1f78a5d6e06e48e36d51b665a73740e30c4e9e9fee20a"
	if got := fmt.Sprintf("%x", sha256.Sum256(types)); got != want {
		t.Error("ground types differ from the reference decoder")
	}
}

// gdmBlock encodes one chunk block: bit depth, palette, then the LSB-first
// bitmap of indices (or raw values when there is no palette).
func gdmBlock(depth int, palette []uint16, values []uint16) []byte {
	b := []byte{byte(depth), byte(len(palette))}
	for _, p := range palette {
		b = binary.LittleEndian.AppendUint16(b, p)
	}
	bitmap := make([]byte, depth*128)
	for i, v := range values {
		bit := i * depth
		for k := 0; k < depth; k++ {
			if v&(1<<k) != 0 {
				bitmap[(bit+k)/8] |= 1 << ((bit + k) % 8)
			}
		}
	}
	return append(b, bitmap...)
}

func TestGDMSyntheticBlocks(t *testing.T) {
	// "!MDF" short header: 64 × 64 (dim_log2 1), 32 px chunks, 6 channels in
	// 2 compression ranges split at channel 3, so 4 chunks × 2 blocks.
	head := []byte{'!', 'M', 'D', 'F', 1, 5, 2, 6, 2, 3}
	idx := make([]uint16, 1024)
	raw := make([]uint16, 1024)
	for i := range idx {
		idx[i] = uint16(i % 4)
		raw[i] = uint16(i % 8)
	}
	one := make([]uint16, 1024)
	one[5] = 1
	data := append([]byte{}, head...)
	data = append(data, gdmBlock(0, []uint16{5}, nil)...)          // chunk 0, range 0: all 5
	data = append(data, gdmBlock(0, []uint16{2}, nil)...)          // chunk 0, range 1: all 2
	data = append(data, gdmBlock(1, []uint16{1, 6}, one)...)       // chunk 1, range 0: 1-bit palette
	data = append(data, gdmBlock(0, []uint16{0}, nil)...)          // chunk 1, range 1: 0
	data = append(data, gdmBlock(2, []uint16{0, 3, 5, 7}, idx)...) // chunk 2, range 0: 2-bit palette
	data = append(data, gdmBlock(0, []uint16{1}, nil)...)          // chunk 2, range 1: 1
	data = append(data, gdmBlock(3, nil, raw)...)                  // chunk 3, range 0: raw 3-bit
	data = append(data, gdmBlock(0, []uint16{7}, nil)...)          // chunk 3, range 1: 7

	g, err := decodeGDM(data)
	if err != nil {
		t.Fatal(err)
	}
	at := func(x, y int) uint32 { return g.Values[y*g.Size+x] }
	if g.Size != 64 || g.Channels != 6 {
		t.Fatalf("size %d, channels %d", g.Size, g.Channels)
	}
	// Ranges recombine as range0 | range1 << 3.
	if v := at(0, 0); v != 5|2<<3 {
		t.Errorf("uniform chunk = %d, want %d", v, 5|2<<3)
	}
	if at(32+5, 0) != 6 || at(32+4, 0) != 1 {
		t.Errorf("1-bit palette chunk = %d, %d, want 6 and 1", at(37, 0), at(36, 0))
	}
	// Chunk 2 is the first chunk of the second chunk row (x 0-31, y 32-63).
	for i, want := range []uint32{0, 3, 5, 7} {
		if v := at(i, 32); v != want|1<<3 {
			t.Errorf("2-bit palette pixel %d = %d, want %d", i, v, want|1<<3)
		}
	}
	if v := at(32+6, 32); v != 6|7<<3 {
		t.Errorf("raw 3-bit pixel = %d, want %d", v, 6|7<<3)
	}
}

func TestGDMLongHeaderAndErrors(t *testing.T) {
	// '"MDF' header: version 0, 32 × 32, 1 channel, 1 range.
	long := []byte{'"', 'M', 'D', 'F', 0, 0, 0, 0, 0, 5, 1, 1, 1, 0, 0, 0}
	ok := append(append([]byte{}, long...), gdmBlock(0, []uint16{1}, nil)...)
	if g, err := decodeGDM(ok); err != nil || g.Size != 32 || g.Values[0] != 1 {
		t.Errorf("long header: %v", err)
	}
	bad := map[string][]byte{
		"not GDM":      []byte("GRLE0000000000000000"),
		"version 1":    append([]byte{'"', 'M', 'D', 'F', 1, 0, 0, 0}, long[8:]...),
		"truncated":    append(append([]byte{}, long...), 2, 4, 0),
		"no blocks":    long,
		"palette past": append(append([]byte{}, long...), 0, 200),
	}
	for name, data := range bad {
		if _, err := decodeGDM(data); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
