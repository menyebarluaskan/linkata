package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/linkata/linkata/internal/game"
	"github.com/linkata/linkata/internal/vectors"
)

func setupTestRouter(t *testing.T) http.Handler {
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
		"kopi", "bintang", "kafe", "malam", "langit", "kursi",
		"teh", "gelas", "awan", "bulan", "cangkir", "senja",
		"roti", "meja", "lampu", "sinar", "sore", "pagi",
	}
	raw := [][]float32{
		vec(map[int]float32{0: 1.0, 1: 0.2}),          // kopi
		vec(map[int]float32{2: 1.0, 3: 0.2}),          // bintang
		vec(map[int]float32{0: 0.88, 4: 0.45}),        // kafe
		vec(map[int]float32{0: 0.48, 2: 0.62, 4: 0.6}), // malam (bridges kafe/kopi -> bintang)
		vec(map[int]float32{2: 0.9, 4: 0.35}),         // langit
		vec(map[int]float32{10: 1.0}),                 // kursi
		vec(map[int]float32{0: 0.95}),                 // teh
		vec(map[int]float32{0: 0.82}),                 // gelas
		vec(map[int]float32{2: 0.8}),                  // awan
		vec(map[int]float32{2: 0.86}),                 // bulan
		vec(map[int]float32{0: 0.84}),                 // cangkir
		vec(map[int]float32{12: 1.0}),                 // senja (isolated in synthetic test)
		vec(map[int]float32{0: 0.72}),                 // roti
		vec(map[int]float32{10: 0.9}),                 // meja
		vec(map[int]float32{11: 1.0}),                 // lampu
		vec(map[int]float32{2: 0.78}),                 // sinar
		vec(map[int]float32{13: 1.0}),                 // sore (isolated in synthetic test)
		vec(map[int]float32{14: 1.0}),                 // pagi (isolated in synthetic test)
	}

	lkvPath := filepath.Join(t.TempDir(), "api.lkv")
	if err := vectors.WriteFile(lkvPath, dim, vectors.SourceFastText, words, raw); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	st, err := vectors.LoadFile(lkvPath)
	if err != nil {
		t.Fatalf("LoadFile: %v", err)
	}

	pz, err := game.NewPuzzleSet([]game.Puzzle{
		{ID: 1, Start: "kopi", End: "bintang", Theme: "Test"},
	})
	if err != nil {
		t.Fatalf("NewPuzzleSet: %v", err)
	}

	eng := game.NewEngine(vectors.NewMultiStore(st), pz, 0.40)
	spaFS := fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html><html><body>Linkata</body></html>")},
	}
	return NewRouter(eng, spaFS)
}

func TestAPIRoutesEndToEnd(t *testing.T) {
	router := setupTestRouter(t)

	// 1. Health
	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/health status=%d body=%s", rec.Code, rec.Body.String())
	}
	var health struct {
		Status      string `json:"status"`
		VocabSize   int    `json:"vocabSize"`
		PuzzleCount int    `json:"puzzleCount"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &health); err != nil {
		t.Fatalf("decode health: %v", err)
	}
	if health.Status != "ok" || health.VocabSize != 18 || health.PuzzleCount != 1 {
		t.Fatalf("unexpected health payload: %+v", health)
	}

	// 2. Daily & Practice
	for _, path := range []string{"/api/puzzle/daily", "/api/puzzle/practice"} {
		req = httptest.NewRequest(http.MethodGet, path, nil)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status=%d", path, rec.Code)
		}
	}

	// 3. Evaluate invalid word -> 400 with Indonesian message
	badBody := `{"startWord":"kopi","endWord":"bintang","playerWords":["zzzzz"]}`
	req = httptest.NewRequest(http.MethodPost, "/api/board/evaluate", strings.NewReader(badBody))
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unknown word, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 4. Evaluate winning chain
	winBody, _ := json.Marshal(map[string]any{
		"startWord":   "kopi",
		"endWord":     "bintang",
		"playerWords": []string{"kafe", "malam"},
	})
	req = httptest.NewRequest(http.MethodPost, "/api/board/evaluate", bytes.NewReader(winBody))
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/board/evaluate status=%d body=%s", rec.Code, rec.Body.String())
	}
	var board game.BoardState
	if err := json.Unmarshal(rec.Body.Bytes(), &board); err != nil {
		t.Fatalf("decode board: %v", err)
	}
	if !board.Won || len(board.ShortestPath) < 3 {
		t.Fatalf("expected won board with path, got %+v", board)
	}

	// 5. Clue locked before 15 words in practice
	clueLockedBody := `{"startWord":"kopi","endWord":"bintang","playerWords":["kafe"],"mode":"practice"}`
	req = httptest.NewRequest(http.MethodPost, "/api/board/clue", strings.NewReader(clueLockedBody))
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for locked clue, got %d", rec.Code)
	}

	// 6. Clue unlocked at 15 words in practice
	fifteen := []string{
		"kafe", "kursi", "teh", "gelas", "awan",
		"bulan", "cangkir", "senja", "roti", "meja",
		"lampu", "sinar", "sore", "pagi", "langit",
	}
	clueReqBody, _ := json.Marshal(map[string]any{
		"startWord":   "kopi",
		"endWord":     "bintang",
		"playerWords": fifteen,
		"mode":        "practice",
	})
	req = httptest.NewRequest(http.MethodPost, "/api/board/clue", bytes.NewReader(clueReqBody))
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/board/clue status=%d body=%s", rec.Code, rec.Body.String())
	}
	var clue game.ClueResult
	if err := json.Unmarshal(rec.Body.Bytes(), &clue); err != nil {
		t.Fatalf("decode clue: %v", err)
	}
	if clue.Word != "malam" {
		t.Fatalf("expected clue word 'malam', got %+v", clue)
	}

	// 7. SPA fallback
	req = httptest.NewRequest(http.MethodGet, "/latihan", nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Linkata") {
		t.Fatalf("SPA fallback failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
}
