package game

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/linkata/linkata/internal/vectors"
)

const (
	MaxPlayerWords       = 50
	LinkThreshold        = float32(0.40)
	MaxLinksPerWord      = 5
	DailyClueUnlockAt    = 25
	PracticeClueUnlockAt = 15
)

// ValidationError represents a user-facing validation failure with a machine code
// and localized Indonesian error message.
type ValidationError struct {
	Code    string
	Message string
}

func (e *ValidationError) Error() string {
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// BoardNode represents a single word node in the Linkata graph.
type BoardNode struct {
	Word    string `json:"word"`
	Role    string `json:"role"`    // "start" | "end" | "player"
	Cluster string `json:"cluster"` // "start" | "end" | "both" | "none"
	Degree  int    `json:"degree"`
	OnPath  bool   `json:"onPath"`
}

// BoardEdge represents an active semantic link between two words on the board.
type BoardEdge struct {
	Source string  `json:"source"`
	Target string  `json:"target"`
	Score  float32 `json:"score"`
	OnPath bool    `json:"onPath"`
}

// BoardState captures the full evaluated state of a Linkata board.
type BoardState struct {
	StartWord       string      `json:"startWord"`
	EndWord         string      `json:"endWord"`
	Nodes           []BoardNode `json:"nodes"`
	Edges           []BoardEdge `json:"edges"`
	Won             bool        `json:"won"`
	Lost            bool        `json:"lost"`
	PlayerWordCount int         `json:"playerWordCount"`
	MaxPlayerWords  int         `json:"maxPlayerWords"`
	LinkThreshold   float32     `json:"linkThreshold"`
	ShortestPath    []string    `json:"shortestPath"`
	AvgPathStrength float32     `json:"avgPathStrength"`
	TotalEdges      int         `json:"totalEdges"`
}

// ClueResult describes an automatically suggested bridge word.
type ClueResult struct {
	Word       string  `json:"word"`
	ConnectsTo string  `json:"connectsTo"`
	Score      float32 `json:"score"`
}

// Engine evaluates Linkata boards against a loaded semantic vector store.
type Engine struct {
	store         *vectors.MultiStore
	puzzles       *PuzzleSet
	linkThreshold float32
}

// NewEngine creates a game engine using the given vector store and puzzle set.
func NewEngine(store *vectors.MultiStore, puzzles *PuzzleSet, linkThreshold float32) *Engine {
	if linkThreshold <= 0 || linkThreshold >= 1 {
		linkThreshold = LinkThreshold
	}
	return &Engine{
		store:         store,
		puzzles:       puzzles,
		linkThreshold: linkThreshold,
	}
}

// VocabSize returns the active vocabulary size.
func (e *Engine) VocabSize() int {
	return e.store.Count()
}

// PuzzleCount returns the number of curated puzzles.
func (e *Engine) PuzzleCount() int {
	return e.puzzles.Count()
}

// LinkThreshold returns the calibrated similarity threshold required to form a link.
func (e *Engine) LinkThreshold() float32 {
	return e.linkThreshold
}

// DailyPuzzle returns today's WIB daily puzzle.
func (e *Engine) DailyPuzzle() DailyPuzzleInfo {
	return e.puzzles.DailyPuzzle(time.Now())
}

// RandomPracticePuzzle returns a random practice puzzle avoiding excludeID.
func (e *Engine) RandomPracticePuzzle(excludeID int) Puzzle {
	return e.puzzles.RandomPracticePuzzle(excludeID)
}

// CalibrateScore maps raw fastText cosine similarity into [0.0, 1.0].
//
// Calibrated against 53,048 KBBI words from cc.id.300.vec.gz:
//   - Measured unrelated Indonesian pairs: avg=0.2558, max=0.3552
//     (awan/meja=0.1894, guru/garam=0.2451, kopi/sepeda=0.3021, api/kertas=0.3552)
//   - Measured related Indonesian pairs: avg=0.5236
//     (kopi/gelas=0.4269, dapur/pisau=0.4307, dokter/obat=0.4612,
//      hujan/payung=0.4654, api/panas=0.4887, laut/ikan=0.5458,
//      sekolah/guru=0.6308, kopi/teh=0.6850, kucing/anjing=0.6996)
//
// Mapping:
//   - raw <= 0.12 -> 0.00
//   - raw 0.12..0.41 -> 0.00..0.40 (places link threshold 0.40 at raw=0.41)
//   - raw 0.41..0.80 -> 0.40..0.95
//   - raw 0.80..0.95 -> 0.95..1.00
func CalibrateScore(rawCosine float32) float32 {
	switch {
	case rawCosine <= 0.12:
		return 0
	case rawCosine < 0.41:
		return (rawCosine - 0.12) / (0.41 - 0.12) * 0.40
	case rawCosine < 0.80:
		return 0.40 + (rawCosine-0.41)/(0.80-0.41)*0.55
	case rawCosine < 0.95:
		return 0.95 + (rawCosine-0.80)/(0.95-0.80)*0.05
	default:
		return 1.0
	}
}

// rawCutoffForCalibrated inverts CalibrateScore for clue pre-filtering.
func rawCutoffForCalibrated(cal float32) float32 {
	if cal <= 0 {
		return 0.12
	}
	if cal <= 0.40 {
		return 0.12 + (cal/0.40)*(0.41-0.12)
	}
	if cal <= 0.95 {
		return 0.41 + ((cal-0.40)/0.55)*(0.80-0.41)
	}
	return 0.80
}

// ValidateWord checks formatting, duplicates, board capacity, and dictionary membership.
func (e *Engine) ValidateWord(word string, existing []string) (string, string, string) {
	norm := strings.ToLower(strings.TrimSpace(word))
	if norm == "" {
		return "", "EMPTY_WORD", "Masukkan kata terlebih dahulu."
	}
	if len(norm) < 3 || len(norm) > 15 {
		return "", "INVALID_LENGTH", "Kata harus terdiri dari 3–15 huruf."
	}
	for i := 0; i < len(norm); i++ {
		if norm[i] < 'a' || norm[i] > 'z' {
			return "", "INVALID_CHARS", "Gunakan huruf a–z saja (tanpa spasi, angka, atau tanda hubung)."
		}
	}
	for _, ex := range existing {
		if norm == ex {
			return "", "DUPLICATE_WORD", "Kata tersebut sudah ada di papan."
		}
	}
	if !e.store.Has(norm) {
		return "", "UNKNOWN_WORD", "Kata tidak ditemukan dalam kamus Linkata."
	}
	return norm, "", ""
}

type neighborScore struct {
	idx   int
	score float32
}

// EvaluateBoard validates all words, computes top-5 semantic edges above threshold,
// determines clusters, and finds the shortest strongest winning path if connected.
func (e *Engine) EvaluateBoard(startWord, endWord string, playerWords []string) (*BoardState, error) {
	start := strings.ToLower(strings.TrimSpace(startWord))
	end := strings.ToLower(strings.TrimSpace(endWord))
	if start == "" || end == "" || start == end {
		return nil, &ValidationError{
			Code:    "INVALID_PUZZLE",
			Message: "Pasangan kata sasaran tidak valid.",
		}
	}
	if !e.store.Has(start) || !e.store.Has(end) {
		return nil, &ValidationError{
			Code:    "INVALID_PUZZLE",
			Message: "Kata sasaran tidak tersedia di kamus.",
		}
	}
	if len(playerWords) > MaxPlayerWords {
		return nil, &ValidationError{
			Code:    "BOARD_FULL",
			Message: fmt.Sprintf("Papan sudah mencapai batas maksimal %d kata.", MaxPlayerWords),
		}
	}

	allWords := make([]string, 0, 2+len(playerWords))
	allWords = append(allWords, start, end)

	validPlayers := make([]string, 0, len(playerWords))
	for _, pw := range playerWords {
		norm, code, msg := e.ValidateWord(pw, allWords)
		if code != "" {
			return nil, &ValidationError{Code: code, Message: msg}
		}
		allWords = append(allWords, norm)
		validPlayers = append(validPlayers, norm)
	}

	n := len(allWords)
	qualifying := make([][]neighborScore, n)
	pairScores := make([][]float32, n)
	for i := 0; i < n; i++ {
		pairScores[i] = make([]float32, n)
	}

	for i := 0; i < n; i++ {
		for j := i + 1; j < n; j++ {
			raw, ok := e.store.Cosine(allWords[i], allWords[j])
			if !ok {
				continue
			}
			cal := CalibrateScore(raw)
			if cal >= e.linkThreshold {
				pairScores[i][j] = cal
				pairScores[j][i] = cal
				qualifying[i] = append(qualifying[i], neighborScore{idx: j, score: cal})
				qualifying[j] = append(qualifying[j], neighborScore{idx: i, score: cal})
			}
		}
	}

	// Retain each node's top 5 strongest qualifying neighbors.
	topSelected := make([]map[int]bool, n)
	for i := 0; i < n; i++ {
		sort.Slice(qualifying[i], func(a, b int) bool {
			if qualifying[i][a].score != qualifying[i][b].score {
				return qualifying[i][a].score > qualifying[i][b].score
			}
			return qualifying[i][a].idx < qualifying[i][b].idx
		})
		limit := MaxLinksPerWord
		if len(qualifying[i]) < limit {
			limit = len(qualifying[i])
		}
		topSelected[i] = make(map[int]bool, limit)
		for k := 0; k < limit; k++ {
			topSelected[i][qualifying[i][k].idx] = true
		}
	}

	// Build undirected adjacency list: edge {i, j} exists if j in top5(i) OR i in top5(j).
	adj := make([][]neighborScore, n)
	type rawEdge struct {
		u, v  int
		score float32
	}
	var rawEdges []rawEdge
	for i := 0; i < n; i++ {
		for j := i + 1; j < n; j++ {
			if topSelected[i][j] || topSelected[j][i] {
				sc := pairScores[i][j]
				adj[i] = append(adj[i], neighborScore{idx: j, score: sc})
				adj[j] = append(adj[j], neighborScore{idx: i, score: sc})
				rawEdges = append(rawEdges, rawEdge{u: i, v: j, score: sc})
			}
		}
	}

	reachStart := bfsReachable(0, adj)
	reachEnd := bfsReachable(1, adj)

	shortestIdx, avgStrength := bestShortestPath(0, 1, adj)
	won := len(shortestIdx) >= 2
	lost := !won && len(validPlayers) >= MaxPlayerWords

	onPathNode := make([]bool, n)
	shortestWords := make([]string, 0, len(shortestIdx))
	onPathEdge := make(map[[2]int]bool)
	for pos, idx := range shortestIdx {
		onPathNode[idx] = true
		shortestWords = append(shortestWords, allWords[idx])
		if pos > 0 {
			a, b := shortestIdx[pos-1], idx
			if a > b {
				a, b = b, a
			}
			onPathEdge[[2]int{a, b}] = true
		}
	}

	nodes := make([]BoardNode, n)
	for i := 0; i < n; i++ {
		role := "player"
		if i == 0 {
			role = "start"
		} else if i == 1 {
			role = "end"
		}

		cluster := "none"
		switch {
		case reachStart[i] && reachEnd[i]:
			cluster = "both"
		case reachStart[i]:
			cluster = "start"
		case reachEnd[i]:
			cluster = "end"
		}

		nodes[i] = BoardNode{
			Word:    allWords[i],
			Role:    role,
			Cluster: cluster,
			Degree:  len(adj[i]),
			OnPath:  onPathNode[i],
		}
	}

	edges := make([]BoardEdge, 0, len(rawEdges))
	for _, re := range rawEdges {
		a, b := re.u, re.v
		if a > b {
			a, b = b, a
		}
		edges = append(edges, BoardEdge{
			Source: allWords[re.u],
			Target: allWords[re.v],
			Score:  re.score,
			OnPath: onPathEdge[[2]int{a, b}],
		})
	}

	return &BoardState{
		StartWord:       start,
		EndWord:         end,
		Nodes:           nodes,
		Edges:           edges,
		Won:             won,
		Lost:            lost,
		PlayerWordCount: len(validPlayers),
		MaxPlayerWords:  MaxPlayerWords,
		LinkThreshold:   e.linkThreshold,
		ShortestPath:    shortestWords,
		AvgPathStrength: avgStrength,
		TotalEdges:      len(edges),
	}, nil
}

// ComputeClue suggests an unused Indonesian bridge word once the clue unlock threshold is met.
func (e *Engine) ComputeClue(startWord, endWord string, playerWords []string, mode string) (*ClueResult, error) {
	state, err := e.EvaluateBoard(startWord, endWord, playerWords)
	if err != nil {
		return nil, err
	}
	if state.Won {
		return nil, &ValidationError{
			Code:    "ALREADY_WON",
			Message: "Papan ini sudah terhubung!",
		}
	}
	if state.Lost {
		return nil, &ValidationError{
			Code:    "BOARD_FULL",
			Message: "Batas kata pada papan ini sudah habis.",
		}
	}

	unlockAt := DailyClueUnlockAt
	if mode == "practice" {
		unlockAt = PracticeClueUnlockAt
	}
	if state.PlayerWordCount < unlockAt {
		return nil, &ValidationError{
			Code:    "CLUE_LOCKED",
			Message: fmt.Sprintf("Petunjuk terbuka setelah %d kata ditambahkan.", unlockAt),
		}
	}

	startCluster := make([]string, 0)
	endCluster := make([]string, 0)
	exclude := make([]string, 0, len(state.Nodes))
	for _, node := range state.Nodes {
		exclude = append(exclude, node.Word)
		switch node.Cluster {
		case "start":
			startCluster = append(startCluster, node.Word)
		case "end":
			endCluster = append(endCluster, node.Word)
		}
	}
	if len(startCluster) == 0 {
		startCluster = []string{state.StartWord}
	}
	if len(endCluster) == 0 {
		endCluster = []string{state.EndWord}
	}

	rawMin := rawCutoffForCalibrated(e.linkThreshold)
	word, anchor, rawSim, ok := e.store.FindBridgeClue(startCluster, endCluster, exclude, rawMin)
	if !ok {
		return nil, &ValidationError{
			Code:    "NO_CLUE_FOUND",
			Message: "Tidak dapat menemukan kata petunjuk yang cocok saat ini.",
		}
	}

	return &ClueResult{
		Word:       word,
		ConnectsTo: anchor,
		Score:      CalibrateScore(rawSim),
	}, nil
}

func bfsReachable(start int, adj [][]neighborScore) []bool {
	visited := make([]bool, len(adj))
	queue := []int{start}
	visited[start] = true
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		for _, nb := range adj[cur] {
			if !visited[nb.idx] {
				visited[nb.idx] = true
				queue = append(queue, nb.idx)
			}
		}
	}
	return visited
}

// bestShortestPath finds a shortest path from src to dst by hop count,
// breaking ties by highest sum of edge scores along the path.
func bestShortestPath(src, dst int, adj [][]neighborScore) ([]int, float32) {
	n := len(adj)
	dist := make([]int, n)
	bestSum := make([]float32, n)
	parent := make([]int, n)
	for i := 0; i < n; i++ {
		dist[i] = -1
		parent[i] = -1
	}

	dist[src] = 0
	queue := []int{src}

	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if dist[dst] != -1 && dist[cur] >= dist[dst] {
			continue
		}
		for _, nb := range adj[cur] {
			candDist := dist[cur] + 1
			candSum := bestSum[cur] + nb.score
			if dist[nb.idx] == -1 {
				dist[nb.idx] = candDist
				bestSum[nb.idx] = candSum
				parent[nb.idx] = cur
				queue = append(queue, nb.idx)
			} else if dist[nb.idx] == candDist && candSum > bestSum[nb.idx] {
				bestSum[nb.idx] = candSum
				parent[nb.idx] = cur
			}
		}
	}

	if dist[dst] == -1 {
		return nil, 0
	}

	path := make([]int, 0, dist[dst]+1)
	for cur := dst; cur != -1; cur = parent[cur] {
		path = append(path, cur)
	}
	for l, r := 0, len(path)-1; l < r; l, r = l+1, r-1 {
		path[l], path[r] = path[r], path[l]
	}

	hops := len(path) - 1
	if hops <= 0 {
		return path, 0
	}
	return path, bestSum[dst] / float32(hops)
}
