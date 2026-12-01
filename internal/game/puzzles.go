package game

import (
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"time"
	_ "time/tzdata"
)

// Puzzle represents a start/end target pair for Linkata.
type Puzzle struct {
	ID    int    `json:"id"`
	Start string `json:"start"`
	End   string `json:"end"`
	Theme string `json:"theme,omitempty"`
}

// DailyPuzzleInfo includes puzzle metadata along with the WIB date key and daily number.
type DailyPuzzleInfo struct {
	Puzzle
	Number int    `json:"number"`
	Date   string `json:"date"` // YYYY-MM-DD in Asia/Jakarta (WIB)
}

// PuzzleSet manages the curated daily and practice puzzles.
type PuzzleSet struct {
	puzzles []Puzzle
	wibLoc  *time.Location
	epoch   time.Time
}

// LoadPuzzles reads puzzles from a JSON file and initializes WIB daily scheduling.
func LoadPuzzles(path string) (*PuzzleSet, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("puzzles: read %s: %w", path, err)
	}
	var puzzles []Puzzle
	if err := json.Unmarshal(raw, &puzzles); err != nil {
		return nil, fmt.Errorf("puzzles: parse %s: %w", path, err)
	}
	return NewPuzzleSet(puzzles)
}

// NewPuzzleSet creates a PuzzleSet from an in-memory slice (useful for tests).
func NewPuzzleSet(puzzles []Puzzle) (*PuzzleSet, error) {
	if len(puzzles) == 0 {
		return nil, fmt.Errorf("puzzles: empty puzzle list")
	}
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		// Fallback to fixed UTC+7 if tzdata fails unexpectedly
		loc = time.FixedZone("WIB", 7*3600)
	}
	epoch := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	return &PuzzleSet{
		puzzles: puzzles,
		wibLoc:  loc,
		epoch:   epoch,
	}, nil
}

// Count returns the total number of curated puzzles.
func (ps *PuzzleSet) Count() int {
	return len(ps.puzzles)
}

// DailyPuzzle returns the deterministic puzzle for the given instant in WIB (Asia/Jakarta).
func (ps *PuzzleSet) DailyPuzzle(now time.Time) DailyPuzzleInfo {
	wibNow := now.In(ps.wibLoc)
	today := time.Date(wibNow.Year(), wibNow.Month(), wibNow.Day(), 0, 0, 0, 0, ps.wibLoc)
	daysSinceEpoch := int(today.Sub(ps.epoch).Hours() / 24)
	if daysSinceEpoch < 0 {
		daysSinceEpoch = 0
	}
	idx := daysSinceEpoch % len(ps.puzzles)
	return DailyPuzzleInfo{
		Puzzle: ps.puzzles[idx],
		Number: daysSinceEpoch + 1,
		Date:   today.Format("2006-01-02"),
	}
}

// RandomPracticePuzzle returns a randomly selected puzzle from the curated set,
// optionally avoiding the excluded puzzle ID (e.g. today's daily puzzle).
func (ps *PuzzleSet) RandomPracticePuzzle(excludeID int) Puzzle {
	if len(ps.puzzles) == 1 {
		return ps.puzzles[0]
	}
	for i := 0; i < 8; i++ {
		p := ps.puzzles[rand.IntN(len(ps.puzzles))]
		if p.ID != excludeID {
			return p
		}
	}
	return ps.puzzles[rand.IntN(len(ps.puzzles))]
}
