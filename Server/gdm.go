package main

// Decoder for GIANTS density maps (.gdm), ported from Paint-a-Farm/grleconvert
// (MIT): decode_gdm_block and convert_gdm_to_png in src/main.rs, format in
// docs/GDM_FORMAT.md (reverse-engineered from GIANTS' grleConverter.exe).
//
// The image is cut into square chunks. Its channels are split into
// compression ranges; each chunk stores one block per range. A block is
// bit depth (u8), palette count (u8), the palette (u16 each), then a bitmap
// of depth × 128 bytes, LSB-first. Depth 0 means the whole chunk is the first
// palette value; depth 1 or 2 with a palette stores palette indices; any
// other block stores raw values. Ranges recombine as r0 | r1 << bits(r0) | …

import (
	"encoding/binary"
	"errors"
	"fmt"
)

type gdmImage struct {
	Size     int // width = height
	Channels int
	Values   []uint32
}

func decodeGDM(data []byte) (gdmImage, error) {
	if len(data) < 9 {
		return gdmImage{}, errors.New("GDM file too short")
	}
	var dimLog2, chunkLog2, channels, ranges, header int
	switch string(data[:4]) {
	case "\"MDF":
		if len(data) < 16 {
			return gdmImage{}, errors.New("GDM header too short")
		}
		if v := binary.LittleEndian.Uint32(data[4:]); v != 0 {
			return gdmImage{}, fmt.Errorf("unsupported GDM version %d", v)
		}
		dimLog2, chunkLog2, channels, ranges, header = int(data[8]), int(data[9]), int(data[11]), int(data[12]), 16
	case "!MDF":
		dimLog2, chunkLog2, channels, ranges, header = int(data[4]), int(data[5]), int(data[7]), int(data[8]), 9
	default:
		return gdmImage{}, errors.New("not a GDM file")
	}
	if ranges < 1 || dimLog2 > 10 || chunkLog2 > 10 {
		return gdmImage{}, errors.New("invalid GDM header")
	}
	size, chunk := 1<<(dimLog2+5), 1<<chunkLog2
	if chunk > size {
		return gdmImage{}, errors.New("GDM chunk larger than the image")
	}

	pos := header + ranges - 1
	if pos > len(data) {
		return gdmImage{}, errors.New("GDM header truncated")
	}
	bounds := []int{0}
	for i := 0; i < ranges-1; i++ {
		bounds = append(bounds, int(data[header+i]))
	}
	bounds = append(bounds, channels)

	img := gdmImage{Size: size, Channels: channels, Values: make([]uint32, size*size)}
	perRow := size / chunk
	block := make([]uint16, chunk*chunk)
	for c := 0; c < perRow*perRow; c++ {
		baseY, baseX := (c/perRow)*chunk, (c%perRow)*chunk
		for r := 0; r < ranges; r++ {
			n, err := decodeGDMBlock(data, pos, block)
			if err != nil {
				return gdmImage{}, fmt.Errorf("chunk %d, range %d: %w", c, r, err)
			}
			pos += n
			shift := bounds[r]
			for i, v := range block {
				img.Values[(baseY+i/chunk)*size+baseX+i%chunk] |= uint32(v) << shift
			}
		}
	}
	return img, nil
}

// decodeGDMBlock fills out with one block's pixels and returns its length.
func decodeGDMBlock(data []byte, pos int, out []uint16) (int, error) {
	if pos+2 > len(data) {
		return 0, errors.New("block header past the end")
	}
	depth, count := int(data[pos]), int(data[pos+1])
	bitmapLen := depth * 128
	end := pos + 2 + 2*count + bitmapLen
	if end > len(data) {
		return 0, errors.New("block past the end")
	}
	palette := make([]uint16, count)
	for i := range palette {
		palette[i] = binary.LittleEndian.Uint16(data[pos+2+2*i:])
	}
	if depth == 0 {
		v := uint16(0)
		if count > 0 {
			v = palette[0]
		}
		for i := range out {
			out[i] = v
		}
		return end - pos, nil
	}
	bitmap := data[pos+2+2*count : end]
	mask := uint16(1)<<depth - 1
	usePalette := depth <= 2 && count > 0
	for i := range out {
		bit := i * depth
		b := bit / 8
		raw := uint16(bitmap[b])
		if b+1 < len(bitmap) {
			raw |= uint16(bitmap[b+1]) << 8
		}
		v := raw >> (bit % 8) & mask
		if usePalette {
			if int(v) < count {
				v = palette[v]
			} else {
				v = 0
			}
		}
		out[i] = v
	}
	return end - pos, nil
}
