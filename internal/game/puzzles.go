package game

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math/rand/v2"
	"os"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/linkata/linkata/internal/vectors"
)

const (
	dynRawLinkCutoff   = float32(0.41)
	dynMaxDirectCosine = float32(0.22)
	dynMinNeighbors    = 20
	dynFreqBandStart   = 250
	dynFreqBandEnd     = 4500
)

var dynStopwords = map[string]bool{
	"bila": true, "nyaris": true, "betul": true, "beda": true, "ikut": true,
	"harus": true, "masih": true, "sangat": true, "semua": true, "setiap": true,
	"antara": true, "tanpa": true, "namun": true, "tetapi": true, "karena": true,
	"dengan": true, "untuk": true, "dalam": true, "tidak": true, "bukan": true,
	"sudah": true, "belum": true, "hanya": true, "lebih": true, "paling": true,
	"sendiri": true, "lainnya": true, "sejak": true, "selama": true, "hingga": true,
	"sampai": true, "yaitu": true, "yakni": true, "bahwa": true, "kalau": true,
	"ketika": true, "seperti": true, "adalah": true, "sebagai": true, "tersebut": true,
	"melalui": true, "menurut": true, "terhadap": true, "bahkan": true, "justru": true,
	"saja": true, "agar": true, "supaya": true, "walau": true, "meski": true,
	"cukup": true, "sering": true, "hampir": true, "terus": true, "langsung": true,
	"besar": true, "kecil": true, "tinggi": true, "rendah": true, "lama": true,
	"cepat": true, "dekat": true, "jauh": true, "baik": true, "buruk": true,
	"benar": true, "salah": true, "baru": true, "lain": true, "sama": true,
	"banyak": true, "sedikit": true, "utama": true, "umum": true, "khusus": true,
	"resmi": true, "asli": true, "jelas": true, "tepat": true, "beliau": true,
	"engkau": true, "kalian": true, "siapa": true, "kapan": true, "dimana": true,
	"kemana": true, "kenapa": true, "berapa": true,
}

var dynBadPrefixes = []string{
	"meng", "meny", "mem", "men", "ber", "ter", "per", "pen", "pem", "peng", "peny", "di", "ke", "se",
}

var dynBadSuffixes = []string{
	"nya", "kan", "lah", "kah", "pun",
}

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

// PuzzleSet manages daily and practice puzzles (either dynamic from Store or in-memory slice).
type PuzzleSet struct {
	puzzles       []Puzzle
	store         *vectors.Store
	dailyJSONPath string
	wibLoc        *time.Location
	epoch         time.Time
}

func loadWIB() (*time.Location, time.Time) {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		loc = time.FixedZone("WIB", 7*3600)
	}
	epoch := time.Date(2026, 12, 1, 0, 0, 0, 0, loc)
	return loc, epoch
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
	loc, epoch := loadWIB()
	return &PuzzleSet{
		puzzles: puzzles,
		wibLoc:  loc,
		epoch:   epoch,
	}, nil
}

// NewDynamicPuzzleSet creates a PuzzleSet that generates daily and practice pairs
// dynamically from store, optionally reading today's daily.json if available.
func NewDynamicPuzzleSet(store *vectors.Store, dailyJSONPath string) *PuzzleSet {
	loc, epoch := loadWIB()
	return &PuzzleSet{
		store:         store,
		dailyJSONPath: dailyJSONPath,
		wibLoc:        loc,
		epoch:         epoch,
	}
}

// Count returns the total number of static puzzles (0 in dynamic mode).
func (ps *PuzzleSet) Count() int {
	return len(ps.puzzles)
}

func isGoodDynWord(w string) bool {
	if len(w) < 4 || len(w) > 9 {
		return false
	}
	for i := 0; i < len(w); i++ {
		if w[i] < 'a' || w[i] > 'z' {
			return false
		}
	}
	if dynStopwords[w] {
		return false
	}
	for _, p := range dynBadPrefixes {
		if strings.HasPrefix(w, p) {
			return false
		}
	}
	for _, s := range dynBadSuffixes {
		if strings.HasSuffix(w, s) {
			return false
		}
	}
	return true
}

func pickDynPair(store *vectors.Store, rng *rand.Rand) (string, string) {
	if store == nil || store.Count() < 2 {
		return "", ""
	}
	n := store.Count()
	bandStart := 0
	bandEnd := n
	if n >= 500 {
		bandStart = dynFreqBandStart
		bandEnd = dynFreqBandEnd
		if bandEnd > n {
			bandEnd = n
		}
	}
	bandLen := bandEnd - bandStart
	if bandLen < 2 {
		bandStart = 0
		bandEnd = n
		bandLen = n
	}

	seen := make(map[string]bool)
	var candidates []string
	for attempt := 0; attempt < 1500 && len(candidates) < 36; attempt++ {
		idx := uint32(bandStart + rng.IntN(bandLen))
		w := store.WordAt(idx)
		if seen[w] || !isGoodDynWord(w) {
			continue
		}
		seen[w] = true
		if store.CountNeighborsAbove(w, dynRawLinkCutoff) >= dynMinNeighbors {
			candidates = append(candidates, w)
		}
	}

	for i := 0; i < len(candidates); i++ {
		for j := i + 1; j < len(candidates); j++ {
			cos, ok := store.Cosine(candidates[i], candidates[j])
			if ok && cos < dynMaxDirectCosine {
				return candidates[i], candidates[j]
			}
		}
	}

	i := rng.IntN(n)
	j := rng.IntN(n)
	if j == i {
		j = (i + 1) % n
	}
	return store.WordAt(uint32(i)), store.WordAt(uint32(j))
}

// DailyPuzzle returns the puzzle for the given instant in WIB (Asia/Jakarta).
func (ps *PuzzleSet) DailyPuzzle(now time.Time) DailyPuzzleInfo {
	wibNow := now.In(ps.wibLoc)
	today := time.Date(wibNow.Year(), wibNow.Month(), wibNow.Day(), 0, 0, 0, 0, ps.wibLoc)
	dateStr := today.Format("2006-01-02")
	daysSinceEpoch := int(today.Sub(ps.epoch).Hours() / 24)
	if daysSinceEpoch < 0 {
		daysSinceEpoch = 0
	}
	num := daysSinceEpoch + 1

	if ps.dailyJSONPath != "" {
		if raw, err := os.ReadFile(ps.dailyJSONPath); err == nil {
			var info DailyPuzzleInfo
			if json.Unmarshal(raw, &info) == nil && info.Date == dateStr && info.Start != "" && info.End != "" {
				return info
			}
		}
	}

	if len(ps.puzzles) > 0 {
		idx := daysSinceEpoch % len(ps.puzzles)
		return DailyPuzzleInfo{
			Puzzle: ps.puzzles[idx],
			Number: num,
			Date:   dateStr,
		}
	}

	sum := sha256.Sum256([]byte("linkata-dynamic-daily:" + dateStr))
	rng := rand.New(rand.NewPCG(binary.LittleEndian.Uint64(sum[0:8]), binary.LittleEndian.Uint64(sum[8:16])))
	start, end := pickDynPair(ps.store, rng)
	return DailyPuzzleInfo{
		Puzzle: Puzzle{
			ID:    num,
			Start: start,
			End:   end,
		},
		Number: num,
		Date:   dateStr,
	}
}

// RandomPracticePuzzle returns a randomly generated or selected puzzle,
// optionally avoiding the excluded puzzle ID.
func (ps *PuzzleSet) RandomPracticePuzzle(excludeID int) Puzzle {
	if len(ps.puzzles) > 0 {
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

	rng := rand.New(rand.NewPCG(rand.Uint64(), rand.Uint64()))
	start, end := pickDynPair(ps.store, rng)
	id := rand.IntN(999999999) + 1
	if id == excludeID {
		id++
	}
	return Puzzle{
		ID:    id,
		Start: start,
		End:   end,
	}
}
