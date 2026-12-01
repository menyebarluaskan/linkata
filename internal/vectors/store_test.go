package vectors

import (
	"math"
	"path/filepath"
	"testing"
)

func floatCosine(a, b []float32) float32 {
	var dot, na, nb float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		na += float64(a[i]) * float64(a[i])
		nb += float64(b[i]) * float64(b[i])
	}
	if na == 0 || nb == 0 {
		return 0
	}
	return float32(dot / (math.Sqrt(na) * math.Sqrt(nb)))
}

func makeSyntheticVec(dim int, weights map[int]float32) []float32 {
	v := make([]float32, dim)
	for i := 0; i < dim; i++ {
		// Small deterministic baseline noise to test quantization realism
		v[i] = float32(((i*17)%11)-5) * 0.002
	}
	for idx, w := range weights {
		v[idx] = w
	}
	return v
}

func TestWriteLoadRoundTripAndCosineAccuracy(t *testing.T) {
	dim := uint16(64)
	words := []string{"kopi", "teh", "gelas", "sepeda", "bintang"}
	raw := [][]float32{
		makeSyntheticVec(int(dim), map[int]float32{0: 1.0, 1: 0.7, 2: 0.2}),
		makeSyntheticVec(int(dim), map[int]float32{0: 0.95, 1: 0.72, 3: 0.15}),
		makeSyntheticVec(int(dim), map[int]float32{0: 0.6, 2: 0.85}),
		makeSyntheticVec(int(dim), map[int]float32{10: 1.0, 11: 0.8}),
		makeSyntheticVec(int(dim), map[int]float32{20: 1.0, 21: -0.6}),
	}

	outPath := filepath.Join(t.TempDir(), "test.lkv")
	if err := WriteFile(outPath, dim, SourceFastText, words, raw); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	store, err := LoadFile(outPath)
	if err != nil {
		t.Fatalf("LoadFile failed: %v", err)
	}

	if store.Count() != len(words) {
		t.Fatalf("Count = %d, want %d", store.Count(), len(words))
	}
	if store.SourceID() != SourceFastText {
		t.Fatalf("SourceID = %d, want %d", store.SourceID(), SourceFastText)
	}
	if !store.Has("kopi") || store.Has("tidakada") {
		t.Fatalf("Has check failed")
	}

	for i := range words {
		for j := range words {
			want := floatCosine(raw[i], raw[j])
			got, ok := store.Cosine(words[i], words[j])
			if !ok {
				t.Fatalf("Cosine(%q, %q) returned ok=false", words[i], words[j])
			}
			diff := math.Abs(float64(got - want))
			if diff > 0.01 {
				t.Fatalf("Cosine(%q, %q) = %.4f, want %.4f (diff %.4f > 0.01)", words[i], words[j], got, want, diff)
			}
		}
	}

	if _, ok := store.Cosine("kopi", "tidakada"); ok {
		t.Fatalf("expected ok=false for unknown word")
	}
}

func TestFindBridgeClueAndMultiStore(t *testing.T) {
	dim := uint16(16)
	words := []string{"kopi", "bintang", "malam", "kafe", "kursi"}
	raw := [][]float32{
		makeSyntheticVec(int(dim), map[int]float32{0: 1.0, 1: 0.2}),
		makeSyntheticVec(int(dim), map[int]float32{2: 1.0, 3: 0.2}),
		// "malam" bridges kopi (axis 0) and bintang (axis 2)
		makeSyntheticVec(int(dim), map[int]float32{0: 0.72, 2: 0.72}),
		// "kafe" is close only to kopi
		makeSyntheticVec(int(dim), map[int]float32{0: 0.9, 4: 0.4}),
		// "kursi" is unrelated
		makeSyntheticVec(int(dim), map[int]float32{8: 1.0}),
	}

	outPath := filepath.Join(t.TempDir(), "bridge.lkv")
	if err := WriteFile(outPath, dim, SourceFastText, words, raw); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}
	store, err := LoadFile(outPath)
	if err != nil {
		t.Fatalf("LoadFile failed: %v", err)
	}

	ms := NewMultiStore(store)
	clue, anchor, sim, ok := ms.FindBridgeClue(
		[]string{"kopi"},
		[]string{"bintang"},
		[]string{"kopi", "bintang"},
		0.40,
	)
	if !ok {
		t.Fatalf("FindBridgeClue returned ok=false")
	}
	if clue != "malam" {
		t.Fatalf("FindBridgeClue clue = %q, want %q (anchor=%q sim=%.3f)", clue, "malam", anchor, sim)
	}
	if anchor != "kopi" && anchor != "bintang" {
		t.Fatalf("unexpected anchor %q", anchor)
	}
	if sim < 0.40 {
		t.Fatalf("expected anchorSim >= 0.40, got %.3f", sim)
	}
}
