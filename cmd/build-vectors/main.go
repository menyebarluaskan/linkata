package main

import (
	"bufio"
	"compress/gzip"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"strconv"
	"strings"

	"github.com/linkata/linkata/internal/vectors"
)

type puzzleEntry struct {
	ID    int    `json:"id"`
	Start string `json:"start"`
	End   string `json:"end"`
	Theme string `json:"theme,omitempty"`
}

func isValidWord(w string) bool {
	if len(w) < 3 || len(w) > 15 {
		return false
	}
	for i := 0; i < len(w); i++ {
		if w[i] < 'a' || w[i] > 'z' {
			return false
		}
	}
	return true
}

func loadWordList(path string) (map[string]bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	words := make(map[string]bool)
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		// Handle files that may have annotations after whitespace/tab/slash
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		w := strings.ToLower(strings.TrimSpace(fields[0]))
		if isValidWord(w) {
			words[w] = true
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return words, nil
}

func openMaybeGzip(path string) (io.ReadCloser, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	if strings.HasSuffix(path, ".gz") {
		gz, err := gzip.NewReader(f)
		if err != nil {
			_ = f.Close()
			return nil, err
		}
		return &gzipReadCloser{f: f, gz: gz}, nil
	}
	return f, nil
}

type gzipReadCloser struct {
	f  *os.File
	gz *gzip.Reader
}

func (g *gzipReadCloser) Read(p []byte) (int, error) {
	return g.gz.Read(p)
}

func (g *gzipReadCloser) Close() error {
	err1 := g.gz.Close()
	err2 := g.f.Close()
	if err1 != nil {
		return err1
	}
	return err2
}

func parseVecLine(fields []string, expectedDim int) ([]float32, error) {
	if expectedDim > 0 && len(fields) != expectedDim {
		return nil, fmt.Errorf("unexpected dim %d, want %d", len(fields), expectedDim)
	}
	vec := make([]float32, len(fields))
	for i, s := range fields {
		v, err := strconv.ParseFloat(s, 32)
		if err != nil {
			return nil, err
		}
		vec[i] = float32(v)
	}
	return vec, nil
}

func loadFastText(path string, allowed map[string]bool) (uint16, []string, [][]float32, error) {
	rc, err := openMaybeGzip(path)
	if err != nil {
		return 0, nil, nil, err
	}
	defer rc.Close()

	sc := bufio.NewScanner(rc)
	buf := make([]byte, 64*1024)
	sc.Buffer(buf, 1024*1024)

	var dim int
	words := make([]string, 0, len(allowed))
	vecs := make([][]float32, 0, len(allowed))
	seen := make(map[string]bool, len(allowed))

	lineNo := 0
	for sc.Scan() {
		lineNo++
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		// Skip header line "<vocab> <dim>"
		if lineNo == 1 && len(fields) == 2 {
			d, err := strconv.Atoi(fields[1])
			if err == nil && d > 0 {
				dim = d
				continue
			}
		}
		if len(fields) < 10 {
			continue
		}
		rawWord := strings.ToLower(fields[0])
		if !allowed[rawWord] || seen[rawWord] {
			continue
		}
		if dim == 0 {
			dim = len(fields) - 1
		}
		vec, err := parseVecLine(fields[1:], dim)
		if err != nil {
			continue
		}
		seen[rawWord] = true
		words = append(words, rawWord)
		vecs = append(vecs, vec)
	}
	if err := sc.Err(); err != nil {
		return 0, nil, nil, err
	}
	return uint16(dim), words, vecs, nil
}

func loadNumberbatch(path string, allowed map[string]bool) (uint16, []string, [][]float32, error) {
	rc, err := openMaybeGzip(path)
	if err != nil {
		return 0, nil, nil, err
	}
	defer rc.Close()

	sc := bufio.NewScanner(rc)
	buf := make([]byte, 64*1024)
	sc.Buffer(buf, 1024*1024)

	var dim int
	idVecs := make(map[string][]float32)
	msVecs := make(map[string][]float32)

	lineNo := 0
	for sc.Scan() {
		lineNo++
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if lineNo == 1 && len(fields) == 2 {
			d, err := strconv.Atoi(fields[1])
			if err == nil && d > 0 {
				dim = d
				continue
			}
		}
		if len(fields) < 10 {
			continue
		}
		tok := fields[0]
		var isID, isMS bool
		var word string
		switch {
		case strings.HasPrefix(tok, "/c/id/"):
			isID = true
			word = strings.TrimPrefix(tok, "/c/id/")
		case strings.HasPrefix(tok, "/c/ms/"):
			isMS = true
			word = strings.TrimPrefix(tok, "/c/ms/")
		default:
			continue
		}
		// Ignore POS-tagged sub-URIs like /c/id/kopi/n
		if strings.Contains(word, "/") || strings.Contains(word, "_") {
			continue
		}
		word = strings.ToLower(word)
		if !allowed[word] {
			continue
		}
		if dim == 0 {
			dim = len(fields) - 1
		}
		vec, err := parseVecLine(fields[1:], dim)
		if err != nil {
			continue
		}
		if isID {
			if _, exists := idVecs[word]; !exists {
				idVecs[word] = vec
			}
		} else if isMS {
			if _, exists := msVecs[word]; !exists {
				msVecs[word] = vec
			}
		}
	}
	if err := sc.Err(); err != nil {
		return 0, nil, nil, err
	}

	words := make([]string, 0, len(idVecs)+len(msVecs))
	vecs := make([][]float32, 0, len(idVecs)+len(msVecs))
	seen := make(map[string]bool)
	for w, v := range idVecs {
		seen[w] = true
		words = append(words, w)
		vecs = append(vecs, v)
	}
	for w, v := range msVecs {
		if seen[w] {
			continue
		}
		seen[w] = true
		words = append(words, w)
		vecs = append(vecs, v)
	}
	return uint16(dim), words, vecs, nil
}

func runVerify(outPath, puzzlesPath string) error {
	st, err := vectors.LoadFile(outPath)
	if err != nil {
		return err
	}
	info, err := os.Stat(outPath)
	if err != nil {
		return err
	}
	fmt.Printf("\n=== Vector Store Verification ===\n")
	fmt.Printf("File: %s (%.2f MB)\n", outPath, float64(info.Size())/(1024*1024))
	fmt.Printf("Vocab: %d words, Dim: %d, SourceID: %d\n\n", st.Count(), st.Dim(), st.SourceID())

	relatedPairs := [][2]string{
		{"kopi", "teh"},
		{"kopi", "gelas"},
		{"kopi", "pagi"},
		{"hujan", "payung"},
		{"hujan", "awan"},
		{"laut", "ikan"},
		{"laut", "kapal"},
		{"api", "asap"},
		{"api", "panas"},
		{"buku", "perpustakaan"},
		{"sekolah", "guru"},
		{"dokter", "obat"},
		{"sepatu", "kaki"},
		{"matahari", "siang"},
		{"kucing", "anjing"},
		{"dapur", "pisau"},
		{"musik", "gitar"},
	}

	unrelatedPairs := [][2]string{
		{"kopi", "sepeda"},
		{"ikan", "pajak"},
		{"awan", "meja"},
		{"guru", "garam"},
		{"sepatu", "awan"},
		{"api", "kertas"},
	}

	fmt.Println("Related pairs (raw cosine):")
	var minRel float32 = 1.0
	var sumRel float32
	var cntRel int
	for _, p := range relatedPairs {
		sim, ok := st.Cosine(p[0], p[1])
		if !ok {
			fmt.Printf("  %-14s <-> %-14s : MISSING\n", p[0], p[1])
			continue
		}
		fmt.Printf("  %-14s <-> %-14s : %.4f\n", p[0], p[1], sim)
		if sim < minRel {
			minRel = sim
		}
		sumRel += sim
		cntRel++
	}

	fmt.Println("\nUnrelated pairs (raw cosine):")
	var maxUnrel float32 = -1.0
	var sumUnrel float32
	var cntUnrel int
	for _, p := range unrelatedPairs {
		sim, ok := st.Cosine(p[0], p[1])
		if !ok {
			fmt.Printf("  %-14s <-> %-14s : MISSING\n", p[0], p[1])
			continue
		}
		fmt.Printf("  %-14s <-> %-14s : %.4f\n", p[0], p[1], sim)
		if sim > maxUnrel {
			maxUnrel = sim
		}
		sumUnrel += sim
		cntUnrel++
	}

	if cntRel > 0 && cntUnrel > 0 {
		fmt.Printf("\nSummary: related avg=%.4f min=%.4f | unrelated avg=%.4f max=%.4f\n",
			sumRel/float32(cntRel), minRel, sumUnrel/float32(cntUnrel), maxUnrel)
	}

	if puzzlesPath == "" {
		return nil
	}

	rawJSON, err := os.ReadFile(puzzlesPath)
	if err != nil {
		return fmt.Errorf("read puzzles: %w", err)
	}
	var puzzles []puzzleEntry
	if err := json.Unmarshal(rawJSON, &puzzles); err != nil {
		return fmt.Errorf("parse puzzles: %w", err)
	}

	fmt.Printf("\nValidating %d puzzles in %s:\n", len(puzzles), puzzlesPath)
	failures := 0
	const neighborThreshold float32 = 0.25
	for _, pz := range puzzles {
		if !st.Has(pz.Start) || !st.Has(pz.End) {
			fmt.Printf("  FAIL #%d (%s -> %s): missing from vocab (start=%v end=%v)\n",
				pz.ID, pz.Start, pz.End, st.Has(pz.Start), st.Has(pz.End))
			failures++
			continue
		}
		direct, _ := st.Cosine(pz.Start, pz.End)
		if direct >= 0.25 {
			fmt.Printf("  FAIL #%d (%s -> %s): direct cosine %.4f >= 0.25 (too close)\n",
				pz.ID, pz.Start, pz.End, direct)
			failures++
			continue
		}
		nStart := st.CountNeighborsAbove(pz.Start, neighborThreshold)
		nEnd := st.CountNeighborsAbove(pz.End, neighborThreshold)
		if nStart < 10 || nEnd < 10 {
			fmt.Printf("  FAIL #%d (%s -> %s): too few neighbors above %.2f (start=%d end=%d)\n",
				pz.ID, pz.Start, pz.End, neighborThreshold, nStart, nEnd)
			failures++
		}
	}
	if failures == 0 {
		fmt.Printf("  All %d puzzles passed validation!\n", len(puzzles))
	} else {
		fmt.Printf("  %d puzzle(s) failed validation.\n", failures)
		return fmt.Errorf("%d puzzle(s) failed validation", failures)
	}
	return nil
}

func main() {
	kbbiPath := flag.String("kbbi", "", "Path to KBBI wordlist text file")
	fasttextPath := flag.String("fasttext", "", "Path to Indonesian fastText .vec or .vec.gz")
	numberbatchPath := flag.String("numberbatch", "", "Path to ConceptNet Numberbatch .txt or .txt.gz")
	blocklistPath := flag.String("blocklist", "data/blocklist.txt", "Path to profanity/blocklist file")
	puzzlesPath := flag.String("puzzles", "data/puzzles.json", "Path to puzzles.json for validation")
	outPath := flag.String("out", "data/vectors.lkv", "Output LKV1 binary path")
	verify := flag.Bool("verify", false, "Verify the generated vector store and puzzles")
	verifyOnly := flag.Bool("verify-only", false, "Verify an existing LKV1 vector store and puzzles without rebuilding")
	flag.Parse()

	if *verifyOnly {
		if err := runVerify(*outPath, *puzzlesPath); err != nil {
			log.Fatalf("verification failed: %v", err)
		}
		return
	}

	if *kbbiPath == "" {
		log.Fatal("--kbbi is required")
	}
	if (*fasttextPath == "" && *numberbatchPath == "") || (*fasttextPath != "" && *numberbatchPath != "") {
		log.Fatal("specify exactly one of --fasttext or --numberbatch")
	}

	log.Printf("Loading KBBI wordlist from %s...", *kbbiPath)
	allowed, err := loadWordList(*kbbiPath)
	if err != nil {
		log.Fatalf("load KBBI: %v", err)
	}
	log.Printf("Loaded %d valid 3-15 letter KBBI candidate words", len(allowed))

	if *blocklistPath != "" {
		if blocked, err := loadWordList(*blocklistPath); err == nil {
			removed := 0
			for w := range blocked {
				if allowed[w] {
					delete(allowed, w)
					removed++
				}
			}
			log.Printf("Filtered %d blocklisted words (%d remaining)", removed, len(allowed))
		}
	}

	// Always ensure puzzle endpoint words exist in allowed list if they meet rules
	if *puzzlesPath != "" {
		if raw, err := os.ReadFile(*puzzlesPath); err == nil {
			var puzzles []puzzleEntry
			if json.Unmarshal(raw, &puzzles) == nil {
				for _, pz := range puzzles {
					if isValidWord(pz.Start) {
						allowed[pz.Start] = true
					}
					if isValidWord(pz.End) {
						allowed[pz.End] = true
					}
				}
			}
		}
	}

	var dim uint16
	var sourceID uint32
	var words []string
	var vecs [][]float32

	if *fasttextPath != "" {
		log.Printf("Streaming fastText vectors from %s...", *fasttextPath)
		dim, words, vecs, err = loadFastText(*fasttextPath, allowed)
		if err != nil {
			log.Fatalf("load fastText: %v", err)
		}
		sourceID = vectors.SourceFastText
	} else {
		log.Printf("Streaming Numberbatch vectors from %s...", *numberbatchPath)
		dim, words, vecs, err = loadNumberbatch(*numberbatchPath, allowed)
		if err != nil {
			log.Fatalf("load Numberbatch: %v", err)
		}
		sourceID = vectors.SourceNumberbatch
	}

	log.Printf("Matched %d Indonesian words (dim=%d). Writing %s...", len(words), dim, *outPath)
	if err := vectors.WriteFile(*outPath, dim, sourceID, words, vecs); err != nil {
		log.Fatalf("write vectors: %v", err)
	}
	log.Printf("Wrote %s successfully.", *outPath)

	if *verify {
		if err := runVerify(*outPath, *puzzlesPath); err != nil {
			log.Fatalf("verification failed: %v", err)
		}
	}
}
