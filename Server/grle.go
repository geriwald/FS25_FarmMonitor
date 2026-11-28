package main

// Decoder for GIANTS .grle info layers (one byte per pixel, run-length
// encoded), ported from fs25-farm-advisor/advisor/precision/grle.py.
//
// Layout: "GRLE", u16 version, u16 width/256, u16 ?, u16 height/256, 5 bytes ?,
// u32 compressed size, then the stream. In the stream, two equal bytes in a
// row start a run: the following bytes give the extra repeat count, 0xFF
// meaning "add 255 and read another byte".

import (
	"encoding/binary"
	"errors"
	"fmt"
)

const grleHeaderSize = 21

func decodeGRLE(data []byte) (width, height int, pix []byte, err error) {
	if len(data) < grleHeaderSize || string(data[:4]) != "GRLE" {
		return 0, 0, nil, errors.New("not a GRLE file")
	}
	width = int(binary.LittleEndian.Uint16(data[6:])) * 256
	height = int(binary.LittleEndian.Uint16(data[10:])) * 256
	size := int(binary.LittleEndian.Uint32(data[17:]))
	if size > len(data)-grleHeaderSize {
		return 0, 0, nil, fmt.Errorf("GRLE stream size %d exceeds file", size)
	}
	src := data[grleHeaderSize : grleHeaderSize+size]
	want := width * height

	out := make([]byte, 0, want)
	prev := -1
	for i := 0; i < len(src); {
		v := src[i]
		i++
		out = append(out, v)
		if int(v) != prev {
			prev = int(v)
			continue
		}
		count := 0
		for {
			if i >= len(src) {
				return 0, 0, nil, errors.New("GRLE stream ends inside a run")
			}
			c := src[i]
			i++
			count += int(c)
			if c != 0xFF {
				break
			}
		}
		if len(out)+count > want {
			return 0, 0, nil, errors.New("GRLE run exceeds the layer size")
		}
		for k := 0; k < count; k++ {
			out = append(out, v)
		}
		prev = -1
	}
	if len(out) != want {
		return 0, 0, nil, fmt.Errorf("GRLE decoded %d bytes, expected %d", len(out), want)
	}
	return width, height, out, nil
}
