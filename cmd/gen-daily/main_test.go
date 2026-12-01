package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

func TestGenerateDynamicDailyAndArtifacts(t *testing.T) {
	store := buildTestStore(t)
	loc := wibLocation()
	base := time.Date(2026, 12, 1, 10, 0, 0, 0, loc)

	// Default daysAhead=0 generates today's puzzle only
	all, today, err := generateDailySchedule(store, nil, base, 0, 5, 42, base)
	if err != nil {
		t.Fatalf("generateDailySchedule: %v", err)
	}
	if len(all) != 1 {
		t.Fatalf("expected 1 entry for daysAhead=0, got %d", len(all))
	}
	if today.Date != "2026-12-01" || today.Number != 1 || today.Source != "dynamic" {
		t.Fatalf("unexpected today entry: %+v", today)
	}
	if today.Start == "" || today.End == "" || today.Start == today.End {
		t.Fatalf("invalid dynamic pair: %+v", today)
	}

	// Idempotency: re-running for the same date preserves existing entry
	all2, today2, err := generateDailySchedule(store, all, base, 0, 5, 99, base)
	if err != nil {
		t.Fatalf("second generateDailySchedule: %v", err)
	}
	if len(all2) != 1 || today2.Start != today.Start || today2.End != today.End {
		t.Fatalf("expected idempotent history preservation")
	}

	// Write artifacts and verify outputs (no schedule.json)
	outDir := t.TempDir()
	if err := writeArtifacts(outDir, all, today, base, loc); err != nil {
		t.Fatalf("writeArtifacts: %v", err)
	}

	rawDaily, err := os.ReadFile(filepath.Join(outDir, "daily.json"))
	if err != nil {
		t.Fatalf("read daily.json: %v", err)
	}
	var parsedDaily DailyEntry
	if err := json.Unmarshal(rawDaily, &parsedDaily); err != nil || parsedDaily.Start != today.Start {
		t.Fatalf("invalid daily.json: %v (%s)", err, string(rawDaily))
	}

	if _, err := os.Stat(filepath.Join(outDir, "schedule.json")); !os.IsNotExist(err) {
		t.Fatalf("schedule.json should not be generated")
	}

	rawTxt, err := os.ReadFile(filepath.Join(outDir, "daily.txt"))
	if err != nil {
		t.Fatalf("read daily.txt: %v", err)
	}
	wantPair := fmt.Sprintf("%s <-> %s", today.Start, today.End)
	if !strings.Contains(string(rawTxt), wantPair) {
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
