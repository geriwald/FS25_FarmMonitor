package main

import (
	"bufio"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The reference hashes were computed from the output of the Python decoder
// (fs25-farm-advisor/advisor/precision/grle.py) on the same files.
func TestGRLEDecodesLikeThePythonReference(t *testing.T) {
	f, err := os.Open(filepath.Join("testdata", "pf", "python_decode.sha256"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	n := 0
	for sc.Scan() {
		parts := strings.Fields(sc.Text())
		want, name, size := parts[0], parts[1], parts[2]
		data, err := os.ReadFile(filepath.Join("testdata", "pf", name))
		if err != nil {
			t.Fatal(err)
		}
		w, h, pix, err := decodeGRLE(data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := fmt.Sprintf("%dx%d", w, h); got != size {
			t.Errorf("%s: size %s, want %s", name, got, size)
		}
		if got := fmt.Sprintf("%x", sha256.Sum256(pix)); got != want {
			t.Errorf("%s: decoded bytes differ from the Python reference", name)
		}
		n++
	}
	if n != 3 {
		t.Fatalf("checked %d files, want 3", n)
	}
}

// grleHeader builds a header for a width x height layer around a stream.
func grleHeader(width, height int, stream []byte) []byte {
	b := make([]byte, 21, 21+len(stream))
	copy(b, "GRLE")
	binary.LittleEndian.PutUint16(b[6:], uint16(width/256))
	binary.LittleEndian.PutUint16(b[10:], uint16(height/256))
	binary.LittleEndian.PutUint32(b[17:], uint32(len(stream)))
	return append(b, stream...)
}

func TestGRLERunLengths(t *testing.T) {
	// 256 x 256 = 65,536 pixels: a run of 7s with a 255-continuation count
	// (2 literal + 255 + 255 + 255 + 3 = 770), then a run of 9s filling the rest.
	rest := 65536 - 770
	stream := []byte{7, 7, 0xFF, 0xFF, 0xFF, 3, 9, 9}
	for left := rest - 2; ; left -= 0xFF {
		if left < 0xFF {
			stream = append(stream, byte(left))
			break
		}
		stream = append(stream, 0xFF)
	}
	w, h, pix, err := decodeGRLE(grleHeader(256, 256, stream))
	if err != nil {
		t.Fatal(err)
	}
	if w != 256 || h != 256 || len(pix) != 65536 {
		t.Fatalf("got %dx%d, %d bytes", w, h, len(pix))
	}
	if pix[0] != 7 || pix[769] != 7 || pix[770] != 9 || pix[65535] != 9 {
		t.Errorf("runs decoded wrongly: %d %d %d %d", pix[0], pix[769], pix[770], pix[65535])
	}
}

func TestGRLERejectsBadInput(t *testing.T) {
	cases := map[string][]byte{
		"not GRLE":     []byte("PNG\x00 not a grle file at all, but long enough"),
		"too short":    []byte("GRLE"),
		"wrong size":   grleHeader(256, 256, []byte{1, 2, 3}),
		"cut in a run": grleHeader(256, 256, []byte{1, 1}),
		"size beyond":  append(grleHeader(256, 256, nil)[:17], 0xFF, 0xFF, 0xFF, 0x00),
	}
	for name, data := range cases {
		if _, _, _, err := decodeGRLE(data); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

// After a run, the next byte is a literal even when it repeats the run's
// value: 5 5 0 5 9 9 n decodes to 5 5 5 9 9..., not to a second count.
func TestGRLEByteAfterRunIsLiteral(t *testing.T) {
	stream := []byte{5, 5, 0, 5, 9, 9}
	for left := 65536 - 5; ; left -= 0xFF {
		if left < 0xFF {
			stream = append(stream, byte(left))
			break
		}
		stream = append(stream, 0xFF)
	}
	_, _, pix, err := decodeGRLE(grleHeader(256, 256, stream))
	if err != nil {
		t.Fatal(err)
	}
	if pix[0] != 5 || pix[2] != 5 || pix[3] != 9 {
		t.Errorf("got %v, want 5 5 5 9", pix[:4])
	}
}

// localFixture returns the path of a third-party file that tests may use but
// the repository must not redistribute, or skips the test when it is absent.
func localFixture(t *testing.T, name string) string {
	t.Helper()
	p := filepath.Join("testdata", "local", name)
	if _, err := os.Stat(p); err != nil {
		t.Skipf("%s is absent: copy maps/data/infoLayer_farmlands.grle from FS25_Alpine.zip into Server/testdata/local/ to run this test", p)
	}
	return p
}

func TestGRLEDecodesAlpineFarmlandsLikeThePythonReference(t *testing.T) {
	data, err := os.ReadFile(localFixture(t, "infoLayer_farmlands.grle"))
	if err != nil {
		t.Fatal(err)
	}
	_, _, pix, err := decodeGRLE(data)
	if err != nil {
		t.Fatal(err)
	}
	const want = "0d3936a2ea87382fa59d728f4e1a8dbab45cbe9ab5e919f47070804e979b6859"
	if got := fmt.Sprintf("%x", sha256.Sum256(pix)); got != want {
		t.Error("decoded farmland layer differs from the Python reference")
	}
}
