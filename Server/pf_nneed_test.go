package main

import (
	"math"
	"testing"
)

// PF requirements of oat as PrecisionFarming.xml gives them (soil types 1-4).
var oatReq = [4]pfRequirement{{Target: 80, Reduction: 60}, {Target: 100, Reduction: 80}, {Target: 140, Reduction: 120}, {Target: 100, Reduction: 80}}

// One pixel worked out by hand: oat on soil type 3 wants 140 kg N/ha;
// nitrogen state 21 holds (21 − 1) × 5 = 100 kg; the need is 40 kg N/ha.
// Soil holding more than the target needs nothing.
func TestNitrogenNeedKgOfAPixel(t *testing.T) {
	if got := nitrogenNeedKg(oatReq, 2, 21); got != 40 {
		t.Errorf("need = %v, want 40", got)
	}
	if got := nitrogenNeedKg(oatReq, 0, 21); got != 0 {
		t.Errorf("soil type 1 (target 80) at 100 kg: need %v, want 0", got)
	}
}

// A 4 × 4 map reduced to 2 × 2 cells: farmland 1 (top left) has oat on
// sampled soil type 3 at state 21; farmland 2 (top right) has no crop;
// farmland 3 (bottom left) has oat on unsampled soil; bottom right has no
// farmland.
func needWorld() pfInput {
	in := pfInput{W: 4, Farmland: make([]byte, 16), Soil: make([]byte, 16), PH: make([]byte, 16), N: make([]byte, 16)}
	for y := 0; y < 4; y++ {
		for x := 0; x < 4; x++ {
			i := y*4 + x
			switch {
			case y < 2 && x < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 1, 2|pfSampledBit, 21
			case y < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 2, 2|pfSampledBit, 21
			case x < 2:
				in.Farmland[i], in.Soil[i], in.N[i] = 3, 2, 21
			}
		}
	}
	return in
}

func TestNitrogenNeedLayer(t *testing.T) {
	crops := map[int][4]pfRequirement{1: oatReq, 3: oatReq}
	l := buildNitrogenNeedLayer(needWorld(), 2, crops)
	want := []int{40, pfNoCrop, pfUnsampled, pfNoData}
	for i, v := range want {
		if l.Data[i] != v {
			t.Errorf("cell %d = %d, want %d", i, l.Data[i], v)
		}
	}
}

// The crop of each own field: the crop in place, none when cut, withered
// or without a PF requirement; the planned crop only on fields without one.
func TestNitrogenNeedCrops(t *testing.T) {
	fields := []byte(`{"fields":[
		{"farmlandId":51,"owned":true,"fruitType":"GRASS","cut":true},
		{"farmlandId":52,"owned":true,"fruitType":"MAIZE"},
		{"farmlandId":53,"owned":true,"fruitType":"OAT","harvestReady":true},
		{"farmlandId":54,"owned":true,"fruitType":"OAT","withered":true},
		{"farmlandId":56,"owned":true,"fruitType":"GRASS"},
		{"farmlandId":60,"owned":false,"fruitType":"OAT"}],
		"playerMadeFields":[{"farmlandId":55,"fruitType":"","growthStage":0}]}`)
	rows := []playerFieldRow{{55, 2.92, true, false}}
	reqs := map[string][4]pfRequirement{"OAT": oatReq, "MAIZE": oatReq, "WHEAT": oatReq}
	got := nitrogenNeedCrops(fields, rows, reqs, "")
	if len(got) != 2 || got[52] != oatReq || got[53] != oatReq {
		t.Errorf("crops = %v, want 52 and 53 only", keys(got))
	}
	got = nitrogenNeedCrops(fields, rows, reqs, "WHEAT")
	for _, id := range []int{51, 52, 53, 54, 55} {
		if _, ok := got[id]; !ok {
			t.Errorf("planned WHEAT: farmland %d has no requirement", id)
		}
	}
	if _, ok := got[56]; ok {
		t.Error("a field with a crop in place keeps it, even without a requirement")
	}
	if _, ok := got[60]; ok {
		t.Error("another farm's field")
	}
}

func keys(m map[int][4]pfRequirement) []int {
	var out []int
	for k := range m {
		out = append(out, k)
	}
	return out
}

// The field's need over its sampled field ground: mean in kg N/ha and total
// in kg N. groundWorld's farmland 1 has field ground in its ground columns
// 40-199, that is farmland columns 10-49, on a 256 m terrain (1 m pixels).
func TestFieldNitrogenNeed(t *testing.T) {
	types, farmland := groundWorld()
	in := pfInput{W: 256, Farmland: farmland, Soil: make([]byte, 256*256), PH: make([]byte, 256*256), N: make([]byte, 256*256)}
	for i := range in.Soil {
		in.Soil[i], in.N[i] = 2|pfSampledBit, 21 // 40 kg N/ha missing for oat
		if x := i % 256; x >= 10 && x < 30 {
			in.N[i] = 29 // 140 kg: nothing missing on half of the field ground
		}
	}
	got := fieldNitrogenNeeds(in, types, 1024, 256, map[int][4]pfRequirement{1: oatReq})
	n, ok := got[1]
	if !ok || n.KgHa != 20 {
		t.Fatalf("farmland 1 = %+v, want 20 kg N/ha", n)
	}
	// 40 columns × 256 rows of 1 m² = 1.024 ha at 20 kg/ha.
	if math.Abs(n.Kg-20.48) > 0.01 {
		t.Errorf("total = %v kg, want 20.48", n.Kg)
	}
	if _, ok := got[2]; ok {
		t.Error("farmland 2 has no crop: no need")
	}
}
