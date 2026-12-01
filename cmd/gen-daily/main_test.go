package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/linkata/linkata/internal/game"
	"github.com/linkata/linkata/internal/vectors"
)

func buildTestStore(t *testing.T) *vectors.Store {
	t.Helper()
	dim := uint16(16)
	var words []string
	var raw [][]float32

	// Create 30 distinct words across 3 orthogonal clusters so dynamic sampling
	// can find unrelated well-connected pairs cleanly.
	for c := 0; c < 3; c++ {
		for k := 0; k < 10; k++ {
			words = append(words, fmt.Sprintf("kata%c%c", 'a'+c, 'a'+k))
			v := make([]float32, dim)
			v[c*4] = 1.0
			v[c*4+1] = float32(k) * 0.02
			raw = append(raw, v)
		}
	}

	p := filepath.Join(t.TempDir(), "test.lkv")
	if err := vectors.WriteFile(p, dim, vectors.SourceFastText, words, raw); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	st, err := vectors.LoadFile(p)
	if err != nil {
		t.Fatalf("LoadFile: %v", err)
	}
	return st
}

func TestGenerateDailyScheduleCuratedDynamicAndArtifacts(t *testing.T) {
	store := buildTestStore(t)
	loc := wibLocation()
	base := time.Date(2026, 12, 1, 10, 0, 0, 0, loc)

	curated := []game.Puzzle{
		{ID: 1, Start: "kataaa", End: "kataba", Theme: "Curated 1"},
	}

	all, today, err := generateDailySchedule(store, curated, nil, base, 2, false, 5, base)
	if err != nil {
		t.Fatalf("generateDailySchedule: %v", err)
	}
	if len(all) != 3 {
		t.Fatalf("expected 3 schedule entries, got %d", len(all))
	}
	if today.Date != "2026-12-01" || today.Number != 1 || today.Start != "kataaa" || today.End != "kataba" {
		t.Fatalf("unexpected today entry: %+v", today)
	}
	if all[1].Source != "dynamic" || all[2].Source != "dynamic" {
		t.Fatalf("expected day 2 and 3 to fall back to dynamic, got %+v", all)
	}
	if all[1].Start == "" || all[1].End == "" || all[1].Start == all[1].End {
		t.Fatalf("invalid dynamic pair: %+v", all[1])
	}

	// Idempotency: re-running with existing history preserves exact same entries
	all2, today2, err := generateDailySchedule(store, curated, all, base, 2, false, 5, base)
	if err != nil {
		t.Fatalf("second generateDailySchedule: %v", err)
	}
	if len(all2) != 3 || today2.Start != today.Start || all2[1].Start != all[1].Start {
		t.Fatalf("expected idempotent history preservation")
	}

	// Write artifacts and verify outputs
	outDir := t.TempDir()
	if err := writeArtifacts(outDir, all, today, base, loc, base); err != nil {
		t.Fatalf("writeArtifacts: %v", err)
	}

	rawDaily, err := os.ReadFile(filepath.Join(outDir, "daily.json"))
	if err != nil {
		t.Fatalf("read daily.json: %v", err)
	}
	var parsedDaily DailyEntry
	if err := json.Unmarshal(rawDaily, &parsedDaily); err != nil || parsedDaily.Start != "kataaa" {
		t.Fatalf("invalid daily.json: %v (%s)", err, string(rawDaily))
	}

	rawSched, err := os.ReadFile(filepath.Join(outDir, "schedule.json"))
	if err != nil {
		t.Fatalf("read schedule.json: %v", err)
	}
	var parsedSched ScheduleFeed
	if err := json.Unmarshal(rawSched, &parsedSched); err != nil || len(parsedSched.Puzzles) != 3 {
		t.Fatalf("invalid schedule.json: %v (%s)", err, string(rawSched))
	}

	rawTxt, err := os.ReadFile(filepath.Join(outDir, "daily.txt"))
	if err != nil {
		t.Fatalf("read daily.txt: %v", err)
	}
	if !strings.Contains(string(rawTxt), "kataaa <-> kataba") {
		t.Fatalf("unexpected daily.txt: %s", string(rawTxt))
	}

	rawHTML, err := os.ReadFile(filepath.Join(outDir, "daily", "index.html"))
	if err != nil {
		t.Fatalf("read daily/index.html: %v", err)
	}
	if !strings.Contains(string(rawHTML), "Linkata Harian #1") {
		t.Fatalf("unexpected daily/index.html")
	}
}
