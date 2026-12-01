package game

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/linkata/linkata/internal/vectors"
)

func buildTestEngine(t *testing.T) *Engine {
	t.Helper()
	dim := uint16(16)

	vec := func(weights map[int]float32) []float32 {
		v := make([]float32, dim)
		for idx, w := range weights {
			v[idx] = w
		}
		return v
	}

	words := []string{
		"kopi",    // 0: start
		"bintang", // 1: end
		"kafe",    // 2: close to kopi
		"malam",   // 3: bridges kafe and bintang
		"langit",  // 4: close to bintang & malam
		"kursi",   // 5: isolated
		"n1", "n2", "n3", "n4", "n5", "n6", // 6..11: test top-5 pruning around kopi
	}

	raw := [][]float32{
		vec(map[int]float32{0: 1.0, 1: 0.2}),
		vec(map[int]float32{2: 1.0, 3: 0.2}),
		vec(map[int]float32{0: 0.90, 1: 0.2, 4: 0.45}),
		vec(map[int]float32{0: 0.45, 2: 0.65, 4: 0.65}),
		vec(map[int]float32{2: 0.90, 3: 0.2, 4: 0.35}),
		vec(map[int]float32{10: 1.0}),
		vec(map[int]float32{0: 0.99, 1: 0.2}),
		vec(map[int]float32{0: 0.97, 1: 0.2}),
		vec(map[int]float32{0: 0.95, 1: 0.2}),
		vec(map[int]float32{0: 0.93, 1: 0.2}),
		vec(map[int]float32{0: 0.91, 1: 0.2}),
		vec(map[int]float32{0: 0.60, 1: 0.2, 12: 0.78}), // weaker 6th neighbor to kopi
	}

	p := filepath.Join(t.TempDir(), "test.lkv")
	if err := vectors.WriteFile(p, dim, vectors.SourceFastText, words, raw); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	st, err := vectors.LoadFile(p)
	if err != nil {
		t.Fatalf("LoadFile: %v", err)
	}

	pz, err := NewPuzzleSet([]Puzzle{
		{ID: 1, Start: "kopi", End: "bintang", Theme: "Test 1"},
		{ID: 2, Start: "kafe", End: "kursi", Theme: "Test 2"},
	})
	if err != nil {
		t.Fatalf("NewPuzzleSet: %v", err)
	}

	return NewEngine(vectors.NewMultiStore(st), pz, 0.40)
}

func TestValidateWord(t *testing.T) {
	eng := buildTestEngine(t)

	cases := []struct {
		in      string
		wantErr string
	}{
		{"", "EMPTY_WORD"},
		{"ab", "INVALID_LENGTH"},
		{"abcdefghijklmnop", "INVALID_LENGTH"},
		{"kata-satu", "INVALID_CHARS"},
		{"kopi1", "INVALID_CHARS"},
		{"kopi", "DUPLICATE_WORD"},
		{"tidakada", "UNKNOWN_WORD"},
		{" Malam ", ""},
	}

	for _, tc := range cases {
		norm, code, _ := eng.ValidateWord(tc.in, []string{"kopi", "bintang"})
		if code != tc.wantErr {
			t.Errorf("ValidateWord(%q) code=%q, want %q", tc.in, code, tc.wantErr)
		}
		if tc.wantErr == "" && norm != "malam" {
			t.Errorf("ValidateWord(%q) norm=%q, want %q", tc.in, norm, "malam")
		}
	}
}

func TestEvaluateBoardClustersAndWinPath(t *testing.T) {
	eng := buildTestEngine(t)

	// Step 1: unconnected + start cluster node
	state, err := eng.EvaluateBoard("kopi", "bintang", []string{"kafe", "kursi"})
	if err != nil {
		t.Fatalf("EvaluateBoard: %v", err)
	}
	if state.Won || state.Lost {
		t.Fatalf("expected active board, got won=%v lost=%v", state.Won, state.Lost)
	}

	clusterMap := make(map[string]string)
	for _, n := range state.Nodes {
		clusterMap[n.Word] = n.Cluster
	}
	if clusterMap["kafe"] != "start" {
		t.Errorf("expected kafe in start cluster, got %q", clusterMap["kafe"])
	}
	if clusterMap["kursi"] != "none" {
		t.Errorf("expected kursi in none cluster, got %q", clusterMap["kursi"])
	}

	// Step 2: add bridge word "malam" -> connects kopi -> kafe -> malam -> bintang
	state, err = eng.EvaluateBoard("kopi", "bintang", []string{"kafe", "kursi", "malam"})
	if err != nil {
		t.Fatalf("EvaluateBoard win: %v", err)
	}
	if !state.Won {
		t.Fatalf("expected Won=true, edges=%+v", state.Edges)
	}
	if len(state.ShortestPath) < 3 {
		t.Fatalf("unexpected short path %+v", state.ShortestPath)
	}
	if state.ShortestPath[0] != "kopi" || state.ShortestPath[len(state.ShortestPath)-1] != "bintang" {
		t.Fatalf("invalid path endpoints: %+v", state.ShortestPath)
	}
	if state.AvgPathStrength < 0.40 {
		t.Fatalf("expected AvgPathStrength >= 0.40, got %.3f", state.AvgPathStrength)
	}
}

func TestDailyPuzzleWIBDeterminism(t *testing.T) {
	pz, err := NewPuzzleSet([]Puzzle{
		{ID: 1, Start: "kopi", End: "bintang"},
		{ID: 2, Start: "hujan", End: "algoritma"},
	})
	if err != nil {
		t.Fatalf("NewPuzzleSet: %v", err)
	}

	// 2026-12-01 23:30 UTC is 2026-12-02 06:30 WIB -> Puzzle #2
	utcLate := time.Date(2026, 12, 1, 23, 30, 0, 0, time.UTC)
	d := pz.DailyPuzzle(utcLate)
	if d.Date != "2026-12-02" || d.Number != 2 || d.ID != 2 {
		t.Fatalf("unexpected WIB daily puzzle: %+v", d)
	}

	// 2026-12-01 16:30 UTC is 2026-12-01 23:30 WIB -> Puzzle #1
	utcSameWIB := time.Date(2026, 12, 1, 16, 30, 0, 0, time.UTC)
	d1 := pz.DailyPuzzle(utcSameWIB)
	if d1.Date != "2026-12-01" || d1.Number != 1 || d1.ID != 1 {
		t.Fatalf("unexpected WIB day 1 puzzle: %+v", d1)
	}
}

func TestDynamicPuzzleSetGeneration(t *testing.T) {
	eng := buildTestEngine(t)
	dyn := NewDynamicPuzzleSet(eng.store.Primary(), "")
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	d := dyn.DailyPuzzle(now)
	if d.Start == "" || d.End == "" || d.Start == d.End {
		t.Fatalf("invalid dynamic daily puzzle: %+v", d)
	}
	p := dyn.RandomPracticePuzzle(0)
	if p.Start == "" || p.End == "" || p.Start == p.End {
		t.Fatalf("invalid dynamic practice puzzle: %+v", p)
	}
}
