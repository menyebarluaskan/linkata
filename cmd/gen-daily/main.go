package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"html"
	"log"
	"math/rand/v2"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/linkata/linkata/internal/game"
	"github.com/linkata/linkata/internal/vectors"
)

const (
	wibEpochYear  = 2026
	wibEpochMonth = 12
	wibEpochDay   = 1

	dynamicRawLinkCutoff    = float32(0.41)
	dynamicMinNeighbors     = 25
	dynamicMaxDirectCosine  = float32(0.22)
	curatedMaxDirectCosine  = float32(0.25)
)

// DailyEntry represents one generated daily puzzle in history and feeds.
type DailyEntry struct {
	ID          int    `json:"id"`
	Number      int    `json:"number"`
	Date        string `json:"date"`
	Start       string `json:"start"`
	End         string `json:"end"`
	Theme       string `json:"theme,omitempty"`
	Source      string `json:"source,omitempty"`
	GeneratedAt string `json:"generatedAt"`
}

// ScheduleFeed is published to schedule.json on GitHub Pages.
type ScheduleFeed struct {
	UpdatedAt string       `json:"updatedAt"`
	Timezone  string       `json:"timezone"`
	Puzzles   []DailyEntry `json:"puzzles"`
}

func wibLocation() *time.Location {
	loc, err := time.LoadLocation("Asia/Jakarta")
	if err != nil {
		return time.FixedZone("WIB", 7*3600)
	}
	return loc
}

func puzzleNumberForDate(date time.Time, loc *time.Location) int {
	epoch := time.Date(wibEpochYear, wibEpochMonth, wibEpochDay, 0, 0, 0, 0, loc)
	day := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, loc)
	days := int(day.Sub(epoch).Hours() / 24)
	if days < 0 {
		days = 0
	}
	return days + 1
}

func loadCuratedPuzzles(path string) ([]game.Puzzle, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var puzzles []game.Puzzle
	if err := json.Unmarshal(raw, &puzzles); err != nil {
		return nil, err
	}
	return puzzles, nil
}

func loadHistory(path string) ([]DailyEntry, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return nil, nil
	}
	var entries []DailyEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, err
	}
	return entries, nil
}

func pairKey(a, b string) string {
	if a > b {
		a, b = b, a
	}
	return a + "::" + b
}

func deterministicSeed(dateStr string) [32]byte {
	return sha256.Sum256([]byte("linkata-daily-seed:" + dateStr))
}

func isGoodDynamicWord(w string) bool {
	if len(w) < 4 || len(w) > 10 {
		return false
	}
	for i := 0; i < len(w); i++ {
		if w[i] < 'a' || w[i] > 'z' {
			return false
		}
	}
	return true
}

func pickDynamicPair(
	store *vectors.Store,
	dateStr string,
	usedPairs map[string]bool,
	minNeighbors int,
) (string, string, error) {
	n := store.Count()
	if n < 2 {
		return "", "", errors.New("vector store too small for dynamic puzzle")
	}

	seedBytes := deterministicSeed(dateStr)
	s1 := binary.LittleEndian.Uint64(seedBytes[0:8])
	s2 := binary.LittleEndian.Uint64(seedBytes[8:16])
	rng := rand.New(rand.NewPCG(s1, s2))

	neighborCache := make(map[string]int)
	hasEnoughNeighbors := func(w string) bool {
		if c, ok := neighborCache[w]; ok {
			return c >= minNeighbors
		}
		c := store.CountNeighborsAbove(w, dynamicRawLinkCutoff)
		neighborCache[w] = c
		return c >= minNeighbors
	}

	// Lazily sample words from the store so dynamic generation finishes in <100ms.
	var candidates []string
	maxSampleAttempts := 1200
	for attempt := 0; attempt < maxSampleAttempts && len(candidates) < 36; attempt++ {
		idx := uint32(rng.IntN(n))
		w := store.WordAt(idx)
		if !isGoodDynamicWord(w) {
			continue
		}
		if _, seen := neighborCache[w]; seen {
			continue
		}
		if hasEnoughNeighbors(w) {
			candidates = append(candidates, w)
		}
	}

	if len(candidates) < 2 {
		return "", "", fmt.Errorf("failed to find enough well-connected Indonesian words for %s", dateStr)
	}

	for i := 0; i < len(candidates); i++ {
		for j := i + 1; j < len(candidates); j++ {
			a, b := candidates[i], candidates[j]
			if usedPairs[pairKey(a, b)] {
				continue
			}
			cos, ok := store.Cosine(a, b)
			if ok && cos < dynamicMaxDirectCosine {
				return a, b, nil
			}
		}
	}

	return "", "", fmt.Errorf("could not find unrelated dynamic pair for %s", dateStr)
}

func generateDailySchedule(
	store *vectors.Store,
	curated []game.Puzzle,
	history []DailyEntry,
	baseDate time.Time,
	daysAhead int,
	forceDynamic bool,
	minDynamicNeighbors int,
	now time.Time,
) ([]DailyEntry, DailyEntry, error) {
	loc := wibLocation()
	byDate := make(map[string]DailyEntry, len(history))
	usedPairs := make(map[string]bool, len(history))
	maxID := 0

	for _, entry := range history {
		byDate[entry.Date] = entry
		usedPairs[pairKey(entry.Start, entry.End)] = true
		if entry.ID > maxID {
			maxID = entry.ID
		}
	}
	for _, pz := range curated {
		if pz.ID > maxID {
			maxID = pz.ID
		}
	}

	nextCurated := func() (game.Puzzle, bool) {
		for _, pz := range curated {
			if usedPairs[pairKey(pz.Start, pz.End)] {
				continue
			}
			cos, ok := store.Cosine(pz.Start, pz.End)
			if !ok || cos >= curatedMaxDirectCosine {
				continue
			}
			return pz, true
		}
		return game.Puzzle{}, false
	}

	generatedAt := now.UTC().Format(time.RFC3339)
	var todayEntry DailyEntry
	todayStr := time.Date(baseDate.Year(), baseDate.Month(), baseDate.Day(), 0, 0, 0, 0, loc).Format("2006-01-02")

	for offset := 0; offset <= daysAhead; offset++ {
		targetDay := time.Date(baseDate.Year(), baseDate.Month(), baseDate.Day()+offset, 0, 0, 0, 0, loc)
		dateStr := targetDay.Format("2006-01-02")

		if existing, exists := byDate[dateStr]; exists {
			if dateStr == todayStr {
				todayEntry = existing
			}
			continue
		}

		var entry DailyEntry
		num := puzzleNumberForDate(targetDay, loc)

		if !forceDynamic {
			if pz, ok := nextCurated(); ok {
				entry = DailyEntry{
					ID:          pz.ID,
					Number:      num,
					Date:        dateStr,
					Start:       pz.Start,
					End:         pz.End,
					Theme:       pz.Theme,
					Source:      "curated",
					GeneratedAt: generatedAt,
				}
			}
		}

		if entry.Start == "" {
			start, end, err := pickDynamicPair(store, dateStr, usedPairs, minDynamicNeighbors)
			if err != nil {
				return nil, DailyEntry{}, err
			}
			maxID++
			entry = DailyEntry{
				ID:          maxID,
				Number:      num,
				Date:        dateStr,
				Start:       start,
				End:         end,
				Theme:       "Pasangan Harian Otomatis",
				Source:      "dynamic",
				GeneratedAt: generatedAt,
			}
		}

		byDate[dateStr] = entry
		usedPairs[pairKey(entry.Start, entry.End)] = true
		if dateStr == todayStr {
			todayEntry = entry
		}
	}

	allEntries := make([]DailyEntry, 0, len(byDate))
	for _, e := range byDate {
		allEntries = append(allEntries, e)
	}
	sort.Slice(allEntries, func(i, j int) bool {
		return allEntries[i].Date < allEntries[j].Date
	})

	return allEntries, todayEntry, nil
}

func renderDailyHTML(today DailyEntry, recent []DailyEntry) string {
	esc := html.EscapeString
	var historyRows strings.Builder
	for i := len(recent) - 1; i >= 0; i-- {
		r := recent[i]
		historyRows.WriteString(fmt.Sprintf(
			`<li><span class="num">#%d</span> <span class="dt">%s</span> <span class="pair">%s &harr; %s</span></li>`+"\n",
			r.Number, esc(r.Date), esc(r.Start), esc(r.End),
		))
	}

	themeHTML := ""
	if today.Theme != "" {
		themeHTML = fmt.Sprintf(`<p class="theme">Tema: %s</p>`, esc(today.Theme))
	}

	return fmt.Sprintf(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Linkata Harian #%d — %s ↔ %s</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; font-family: system-ui, -apple-system, sans-serif;
      background: #FAF8F4; color: #1C1917;
      display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 20px;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #121216; color: #F4F4F5; }
      .card { background: #18181B !important; border-color: #27272A !important; }
      .meta, .links a { color: #A1A1AA !important; }
      li { border-color: #27272A !important; }
    }
    .card {
      width: 100%%; max-width: 560px; background: #FFFFFF; border: 1px solid #E7E5E4;
      border-radius: 20px; padding: 28px; box-shadow: 0 8px 30px rgba(0,0,0,0.06);
    }
    .meta { font-size: 13px; font-weight: 600; color: #78716C; text-transform: uppercase; letter-spacing: 0.05em; }
    .words { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 18px 0 8px; }
    .pill {
      padding: 10px 20px; border-radius: 999px; font-size: 24px; font-weight: 800;
      text-transform: capitalize; color: #FFFFFF;
    }
    .start { background: #0D9488; }
    .end { background: #EA580C; }
    .arrow { font-size: 22px; color: #A8A29E; font-weight: 700; }
    .theme { margin: 6px 0 0; font-size: 14px; color: #78716C; }
    .cta {
      display: inline-block; margin-top: 20px; padding: 12px 22px; border-radius: 12px;
      background: #1C1917; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 15px;
    }
    .links { margin-top: 18px; font-size: 13px; display: flex; gap: 14px; flex-wrap: wrap; }
    .links a { color: #57534E; }
    h2 { margin: 26px 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #78716C; }
    ul { list-style: none; padding: 0; margin: 0; }
    li {
      display: flex; justify-content: space-between; gap: 8px; padding: 8px 0;
      border-top: 1px solid #F5F5F4; font-size: 14px;
    }
    .pair { font-weight: 600; text-transform: capitalize; }
    .num, .dt { color: #78716C; font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
  <main class="card">
    <div class="meta">Linkata Harian #%d &middot; %s (WIB)</div>
    <div class="words">
      <span class="pill start">%s</span>
      <span class="arrow">&rarr;</span>
      <span class="pill end">%s</span>
    </div>
    %s
    <a class="cta" href="../">Mainkan Linkata</a>
    <div class="links">
      <a href="../daily.json">daily.json</a>
      <a href="../schedule.json">schedule.json</a>
      <a href="../daily.txt">daily.txt</a>
    </div>
    <h2>Jadwal &amp; Riwayat</h2>
    <ul>
      %s
    </ul>
  </main>
</body>
</html>
`, today.Number, esc(today.Start), esc(today.End),
		today.Number, esc(today.Date), esc(today.Start), esc(today.End),
		themeHTML, historyRows.String())
}

func writeArtifacts(outDir string, allEntries []DailyEntry, today DailyEntry, baseDate time.Time, loc *time.Location, now time.Time) error {
	if err := os.MkdirAll(filepath.Join(outDir, "daily"), 0o755); err != nil {
		return err
	}

	dailyBytes, err := json.MarshalIndent(today, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(outDir, "daily.json"), append(dailyBytes, '\n'), 0o644); err != nil {
		return err
	}

	// Keep last 7 days + today + upcoming days in schedule.json
	cutoffDate := time.Date(baseDate.Year(), baseDate.Month(), baseDate.Day()-7, 0, 0, 0, 0, loc).Format("2006-01-02")
	var window []DailyEntry
	for _, e := range allEntries {
		if e.Date >= cutoffDate {
			window = append(window, e)
		}
	}

	feed := ScheduleFeed{
		UpdatedAt: now.UTC().Format(time.RFC3339),
		Timezone:  "Asia/Jakarta",
		Puzzles:   window,
	}
	schedBytes, err := json.MarshalIndent(feed, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(outDir, "schedule.json"), append(schedBytes, '\n'), 0o644); err != nil {
		return err
	}

	txt := fmt.Sprintf("Linkata Harian #%d (%s): %s <-> %s\n", today.Number, today.Date, today.Start, today.End)
	if err := os.WriteFile(filepath.Join(outDir, "daily.txt"), []byte(txt), 0o644); err != nil {
		return err
	}

	htmlDoc := renderDailyHTML(today, window)
	if err := os.WriteFile(filepath.Join(outDir, "daily", "index.html"), []byte(htmlDoc), 0o644); err != nil {
		return err
	}
	return nil
}

func main() {
	vectorsPath := flag.String("vectors", "data/vectors.lkv", "Path to vectors.lkv")
	puzzlesPath := flag.String("puzzles", "data/puzzles.json", "Path to curated puzzles.json")
	historyPath := flag.String("history", "data/daily-history.json", "Path to daily-history.json")
	outDir := flag.String("out-dir", "site", "Output directory for GitHub Pages daily feed files")
	daysAhead := flag.Int("days-ahead", 3, "Number of future days to pre-generate")
	dateFlag := flag.String("date", "", "Override base WIB date (YYYY-MM-DD)")
	forceDynamic := flag.Bool("dynamic", false, "Use dynamic sampling instead of curated puzzles")
	flag.Parse()

	if *daysAhead < 0 {
		log.Fatal("--days-ahead must be >= 0")
	}

	store, err := vectors.LoadFile(*vectorsPath)
	if err != nil {
		log.Fatalf("load vectors: %v", err)
	}
	curated, err := loadCuratedPuzzles(*puzzlesPath)
	if err != nil {
		log.Fatalf("load curated puzzles: %v", err)
	}
	history, err := loadHistory(*historyPath)
	if err != nil {
		log.Fatalf("load history: %v", err)
	}

	loc := wibLocation()
	now := time.Now()
	baseDate := now.In(loc)
	if *dateFlag != "" {
		parsed, err := time.ParseInLocation("2006-01-02", *dateFlag, loc)
		if err != nil {
			log.Fatalf("invalid --date %q (want YYYY-MM-DD): %v", *dateFlag, err)
		}
		baseDate = parsed
	}

	allEntries, today, err := generateDailySchedule(
		store,
		curated,
		history,
		baseDate,
		*daysAhead,
		*forceDynamic,
		dynamicMinNeighbors,
		now,
	)
	if err != nil {
		log.Fatalf("generate daily schedule: %v", err)
	}

	if err := os.MkdirAll(filepath.Dir(*historyPath), 0o755); err != nil {
		log.Fatalf("mkdir history dir: %v", err)
	}
	histBytes, err := json.MarshalIndent(allEntries, "", "  ")
	if err != nil {
		log.Fatalf("marshal history: %v", err)
	}
	if err := os.WriteFile(*historyPath, append(histBytes, '\n'), 0o644); err != nil {
		log.Fatalf("write history: %v", err)
	}

	if err := writeArtifacts(*outDir, allEntries, today, baseDate, loc, now); err != nil {
		log.Fatalf("write artifacts: %v", err)
	}

	log.Printf("Daily #%d (%s): %s <-> %s | history=%d entries | out=%s",
		today.Number, today.Date, today.Start, today.End, len(allEntries), *outDir)
}
