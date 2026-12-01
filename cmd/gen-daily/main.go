package main

import (
	crand "crypto/rand"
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

	"github.com/linkata/linkata/internal/vectors"
)

const (
	wibEpochYear  = 2026
	wibEpochMonth = 12
	wibEpochDay   = 1

	dynamicRawLinkCutoff   = float32(0.41)
	dynamicMinNeighbors    = 25
	dynamicMaxDirectCosine = float32(0.22)

	freqBandStart = 250
	freqBandEnd   = 4500
)

// DailyEntry represents one generated daily puzzle in history and feeds.
type DailyEntry struct {
	ID          int    `json:"id"`
	Number      int    `json:"number"`
	Date        string `json:"date"`
	Start       string `json:"start"`
	End         string `json:"end"`
	Source      string `json:"source"`
	GeneratedAt string `json:"generatedAt"`
}

var dynamicStopwords = map[string]bool{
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
	"resmi": true, "asli": true, "jelas": true, "tepat": true,
}

var badPrefixes = []string{
	"meng", "meny", "mem", "men", "ber", "ter", "per", "pen", "pem", "peng", "peny", "di", "ke", "se",
}

var badSuffixes = []string{
	"nya", "kan", "lah", "kah", "pun",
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

func newRNG(seed int64) (*rand.Rand, error) {
	if seed != 0 {
		u := uint64(seed)
		return rand.New(rand.NewPCG(u, u^0x9e3779b97f4a7c15)), nil
	}
	var buf [16]byte
	if _, err := crand.Read(buf[:]); err != nil {
		return nil, fmt.Errorf("crypto rand: %w", err)
	}
	s1 := binary.LittleEndian.Uint64(buf[0:8])
	s2 := binary.LittleEndian.Uint64(buf[8:16])
	return rand.New(rand.NewPCG(s1, s2)), nil
}

func isGoodDynamicWord(w string) bool {
	if len(w) < 4 || len(w) > 9 {
		return false
	}
	for i := 0; i < len(w); i++ {
		if w[i] < 'a' || w[i] > 'z' {
			return false
		}
	}
	if dynamicStopwords[w] {
		return false
	}
	for _, p := range badPrefixes {
		if strings.HasPrefix(w, p) {
			return false
		}
	}
	for _, s := range badSuffixes {
		if strings.HasSuffix(w, s) {
			return false
		}
	}
	return true
}

func pickDynamicPair(
	store *vectors.Store,
	rng *rand.Rand,
	usedPairs map[string]bool,
	minNeighbors int,
) (string, string, error) {
	n := store.Count()
	if n < 2 {
		return "", "", errors.New("vector store too small for dynamic puzzle")
	}

	bandStart := 0
	bandEnd := n
	if n >= 500 {
		bandStart = freqBandStart
		bandEnd = freqBandEnd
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

	neighborCache := make(map[string]int)
	hasEnoughNeighbors := func(w string) bool {
		if c, ok := neighborCache[w]; ok {
			return c >= minNeighbors
		}
		c := store.CountNeighborsAbove(w, dynamicRawLinkCutoff)
		neighborCache[w] = c
		return c >= minNeighbors
	}

	var candidates []string
	maxSampleAttempts := 1500
	for attempt := 0; attempt < maxSampleAttempts && len(candidates) < 40; attempt++ {
		idx := uint32(bandStart + rng.IntN(bandLen))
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
		return "", "", errors.New("failed to find enough well-connected Indonesian words")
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

	return "", "", errors.New("could not find unrelated dynamic pair")
}

func generateDailySchedule(
	store *vectors.Store,
	history []DailyEntry,
	baseDate time.Time,
	daysAhead int,
	minDynamicNeighbors int,
	seed int64,
	now time.Time,
) ([]DailyEntry, DailyEntry, error) {
	loc := wibLocation()
	rng, err := newRNG(seed)
	if err != nil {
		return nil, DailyEntry{}, err
	}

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

		start, end, err := pickDynamicPair(store, rng, usedPairs, minDynamicNeighbors)
		if err != nil {
			return nil, DailyEntry{}, fmt.Errorf("generate %s: %w", dateStr, err)
		}
		maxID++
		entry := DailyEntry{
			ID:          maxID,
			Number:      puzzleNumberForDate(targetDay, loc),
			Date:        dateStr,
			Start:       start,
			End:         end,
			Source:      "dynamic",
			GeneratedAt: generatedAt,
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

func renderDailyHTML(today DailyEntry, past []DailyEntry) string {
	esc := html.EscapeString
	var historyRows strings.Builder
	for i := len(past) - 1; i >= 0; i-- {
		r := past[i]
		historyRows.WriteString(fmt.Sprintf(
			`<li><span class="num">#%d</span> <span class="dt">%s</span> <span class="pair">%s &harr; %s</span></li>`+"\n",
			r.Number, esc(r.Date), esc(r.Start), esc(r.End),
		))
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
    <a class="cta" href="../">Mainkan Linkata</a>
    <div class="links">
      <a href="../daily.json">daily.json</a>
      <a href="../daily.txt">daily.txt</a>
    </div>
    <h2>Arsip Harian</h2>
    <ul>
      %s
    </ul>
  </main>
</body>
</html>
`, today.Number, esc(today.Start), esc(today.End),
		today.Number, esc(today.Date), esc(today.Start), esc(today.End),
		historyRows.String())
}

func writeArtifacts(outDir string, allEntries []DailyEntry, today DailyEntry, baseDate time.Time, loc *time.Location) error {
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

	txt := fmt.Sprintf("Linkata Harian #%d (%s): %s <-> %s\n", today.Number, today.Date, today.Start, today.End)
	if err := os.WriteFile(filepath.Join(outDir, "daily.txt"), []byte(txt), 0o644); err != nil {
		return err
	}

	// Only display today and past entries in the public HTML archive (never future dates).
	cutoffDate := time.Date(baseDate.Year(), baseDate.Month(), baseDate.Day()-14, 0, 0, 0, 0, loc).Format("2006-01-02")
	var past []DailyEntry
	for _, e := range allEntries {
		if e.Date >= cutoffDate && e.Date <= today.Date {
			past = append(past, e)
		}
	}

	htmlDoc := renderDailyHTML(today, past)
	if err := os.WriteFile(filepath.Join(outDir, "daily", "index.html"), []byte(htmlDoc), 0o644); err != nil {
		return err
	}
	return nil
}

func main() {
	vectorsPath := flag.String("vectors", "data/vectors.lkv", "Path to vectors.lkv")
	historyPath := flag.String("history", "data/daily-history.json", "Path to daily-history.json")
	outDir := flag.String("out-dir", "site", "Output directory for GitHub Pages daily feed files")
	daysAhead := flag.Int("days-ahead", 0, "Number of future days to generate (0 = today only)")
	dateFlag := flag.String("date", "", "Override base WIB date (YYYY-MM-DD)")
	seedFlag := flag.Int64("seed", 0, "Optional deterministic RNG seed (0 = cryptographic random)")
	flag.Parse()

	if *daysAhead < 0 {
		log.Fatal("--days-ahead must be >= 0")
	}

	store, err := vectors.LoadFile(*vectorsPath)
	if err != nil {
		log.Fatalf("load vectors: %v", err)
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
		history,
		baseDate,
		*daysAhead,
		dynamicMinNeighbors,
		*seedFlag,
		now,
	)
	if err != nil {
		log.Fatalf("generate daily puzzle: %v", err)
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

	if err := writeArtifacts(*outDir, allEntries, today, baseDate, loc); err != nil {
		log.Fatalf("write artifacts: %v", err)
	}

	log.Printf("Daily #%d (%s): %s <-> %s | history=%d entries | out=%s",
		today.Number, today.Date, today.Start, today.End, len(allEntries), *outDir)
}
