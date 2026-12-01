package vectors

import (
	"math"
	"strings"
	"unsafe"
)

// Store holds int8-quantized unit word vectors in contiguous memory for fast cosine lookup.
type Store struct {
	words    []string
	index    map[string]uint32
	invNorm  []float32
	data     []int8
	dim      int
	sourceID uint32
}

// int8SliceAsBytes converts []int8 to []byte without copying.
// int8 and byte have identical size and alignment in Go.
func int8SliceAsBytes(s []int8) []byte {
	if len(s) == 0 {
		return nil
	}
	return unsafe.Slice((*byte)(unsafe.Pointer(&s[0])), len(s))
}

// Has reports whether word exists in the vocabulary.
func (s *Store) Has(word string) bool {
	_, ok := s.index[word]
	return ok
}

// LookupID returns the internal index for a word if present.
func (s *Store) LookupID(word string) (uint32, bool) {
	id, ok := s.index[word]
	return id, ok
}

// Count returns the vocabulary size.
func (s *Store) Count() int {
	return len(s.words)
}

// Dim returns the vector dimensionality.
func (s *Store) Dim() int {
	return s.dim
}

// SourceID returns the embedding source identifier.
func (s *Store) SourceID() uint32 {
	return s.sourceID
}

// WordAt returns the word at idx.
func (s *Store) WordAt(idx uint32) string {
	if int(idx) >= len(s.words) {
		return ""
	}
	return s.words[idx]
}

// Cosine computes the cosine similarity between two words if both exist.
func (s *Store) Cosine(a, b string) (float32, bool) {
	ia, okA := s.index[a]
	if !okA {
		return 0, false
	}
	ib, okB := s.index[b]
	if !okB {
		return 0, false
	}
	if ia == ib {
		return 1.0, true
	}
	return s.CosineByID(ia, ib), true
}

// CosineByID computes the cosine similarity between two word indices.
func (s *Store) CosineByID(i, j uint32) float32 {
	if i == j {
		return 1.0
	}
	ni := s.invNorm[i]
	nj := s.invNorm[j]
	if ni == 0 || nj == 0 {
		return 0
	}

	d := s.dim
	va := s.data[int(i)*d : int(i)*d+d]
	vb := s.data[int(j)*d : int(j)*d+d]

	var dot int32
	for k := 0; k < d; k++ {
		dot += int32(va[k]) * int32(vb[k])
	}
	return float32(dot) * ni * nj
}

// CountNeighborsAbove counts how many words in the vocabulary have cosine >= minCosine with word.
func (s *Store) CountNeighborsAbove(word string, minCosine float32) int {
	id, ok := s.index[word]
	if !ok {
		return 0
	}
	n := uint32(len(s.words))
	count := 0
	for j := uint32(0); j < n; j++ {
		if j == id {
			continue
		}
		if s.CosineByID(id, j) >= minCosine {
			count++
		}
	}
	return count
}

// FindBridgeClue finds a high-value Indonesian word that bridges the closest nodes
// between the start component (startIDs) and end component (endIDs), excluding any IDs in exclude.
// It prioritizes a word whose minimum similarity to either side is high and balanced,
// preferring words that exceed minSim with at least one anchor.
func (s *Store) FindBridgeClue(startIDs, endIDs []uint32, exclude map[uint32]bool, minSim float32) (word string, bestAnchor string, anchorSim float32, ok bool) {
	if len(startIDs) == 0 || len(endIDs) == 0 || len(s.words) == 0 {
		return "", "", 0, false
	}

	// Find the closest pair (a in startIDs, b in endIDs) across the two components.
	bestA := startIDs[0]
	bestB := endIDs[0]
	bestPairSim := float32(-2.0)
	for _, a := range startIDs {
		for _, b := range endIDs {
			sim := s.CosineByID(a, b)
			if sim > bestPairSim {
				bestPairSim = sim
				bestA = a
				bestB = b
			}
		}
	}

	d := s.dim
	va := s.data[int(bestA)*d : int(bestA)*d+d]
	vb := s.data[int(bestB)*d : int(bestB)*d+d]
	na := s.invNorm[bestA]
	nb := s.invNorm[bestB]

	// Form normalized midpoint vector between bestA and bestB.
	mid := make([]float32, d)
	var midNormSq float64
	for k := 0; k < d; k++ {
		v := float32(va[k])*na + float32(vb[k])*nb
		mid[k] = v
		midNormSq += float64(v) * float64(v)
	}
	if midNormSq == 0 {
		return "", "", 0, false
	}
	midInvNorm := float32(1.0 / math.Sqrt(midNormSq))
	for k := 0; k < d; k++ {
		mid[k] *= midInvNorm
	}

	// Scan vocabulary to find the best bridge candidate.
	// Score rewards high midpoint similarity and strong connection to at least one anchor.
	var bestWordID uint32
	bestScore := float32(-2.0)
	bestMidAnchorSim := float32(-2.0)
	var bestAnchorID uint32
	found := false

	n := uint32(len(s.words))
	wordA := s.words[bestA]
	wordB := s.words[bestB]
	for idx := uint32(0); idx < n; idx++ {
		if exclude != nil && exclude[idx] {
			continue
		}
		cand := s.words[idx]
		if strings.Contains(cand, wordA) || strings.Contains(wordA, cand) ||
			strings.Contains(cand, wordB) || strings.Contains(wordB, cand) {
			continue
		}
		ni := s.invNorm[idx]
		if ni == 0 {
			continue
		}
		vc := s.data[int(idx)*d : int(idx)*d+d]
		var dotMid float32
		for k := 0; k < d; k++ {
			dotMid += float32(vc[k]) * mid[k]
		}
		midSim := dotMid * ni

		// Fast pre-filter: a strong bridge should align reasonably with the midpoint.
		if found && midSim < bestScore-0.25 {
			continue
		}

		simA := s.CosineByID(idx, bestA)
		simB := s.CosineByID(idx, bestB)

		// Find strongest connection across all board anchors in start/end components
		// when evaluating promising candidates.
		maxAnchorSim := simA
		anchorID := bestA
		if simB > maxAnchorSim {
			maxAnchorSim = simB
			anchorID = bestB
		}

		// Encourage a bridge that actually connects (maxAnchorSim >= minSim)
		// and pulls closer to the opposite side (min(simA, simB)).
		minSide := simA
		if simB < minSide {
			minSide = simB
		}
		score := midSim*0.65 + minSide*0.35
		if maxAnchorSim >= minSim {
			score += 0.20
		}

		if !found || score > bestScore {
			found = true
			bestScore = score
			bestWordID = idx
			bestAnchorID = anchorID
			bestMidAnchorSim = maxAnchorSim
		}
	}

	if !found {
		return "", "", 0, false
	}

	// Refine bestAnchor across all startIDs and endIDs for the chosen word.
	finalAnchorID := bestAnchorID
	finalAnchorSim := bestMidAnchorSim
	for _, a := range startIDs {
		if sim := s.CosineByID(bestWordID, a); sim > finalAnchorSim {
			finalAnchorSim = sim
			finalAnchorID = a
		}
	}
	for _, b := range endIDs {
		if sim := s.CosineByID(bestWordID, b); sim > finalAnchorSim {
			finalAnchorSim = sim
			finalAnchorID = b
		}
	}

	return s.words[bestWordID], s.words[finalAnchorID], finalAnchorSim, true
}

// MultiStore combines one or more Stores, taking the maximum cosine similarity
// across loaded vector spaces (for example fastText + ConceptNet Numberbatch).
type MultiStore struct {
	stores []*Store
}

// NewMultiStore constructs a MultiStore from one or more non-nil stores.
func NewMultiStore(stores ...*Store) *MultiStore {
	valid := make([]*Store, 0, len(stores))
	for _, st := range stores {
		if st != nil {
			valid = append(valid, st)
		}
	}
	return &MultiStore{stores: valid}
}

// Primary returns the primary store (the first store in the MultiStore).
func (m *MultiStore) Primary() *Store {
	if len(m.stores) == 0 {
		return nil
	}
	return m.stores[0]
}

// Has reports whether word exists in the primary vocabulary (or any store if no primary).
func (m *MultiStore) Has(word string) bool {
	if len(m.stores) == 0 {
		return false
	}
	return m.stores[0].Has(word)
}

// Count returns the primary store's vocabulary size.
func (m *MultiStore) Count() int {
	if len(m.stores) == 0 {
		return 0
	}
	return m.stores[0].Count()
}

// Cosine returns the maximum cosine similarity across all stores that contain both words.
func (m *MultiStore) Cosine(a, b string) (float32, bool) {
	var best float32
	found := false
	for _, st := range m.stores {
		if sim, ok := st.Cosine(a, b); ok {
			if !found || sim > best {
				best = sim
				found = true
			}
		}
	}
	return best, found
}

// FindBridgeClue delegates bridge clue discovery to the primary store.
func (m *MultiStore) FindBridgeClue(startWords, endWords, excludeWords []string, minSim float32) (word string, bestAnchor string, anchorSim float32, ok bool) {
	primary := m.Primary()
	if primary == nil {
		return "", "", 0, false
	}

	startIDs := make([]uint32, 0, len(startWords))
	for _, w := range startWords {
		if id, exists := primary.LookupID(w); exists {
			startIDs = append(startIDs, id)
		}
	}
	endIDs := make([]uint32, 0, len(endWords))
	for _, w := range endWords {
		if id, exists := primary.LookupID(w); exists {
			endIDs = append(endIDs, id)
		}
	}
	exclude := make(map[uint32]bool, len(excludeWords))
	for _, w := range excludeWords {
		if id, exists := primary.LookupID(w); exists {
			exclude[id] = true
		}
	}
	return primary.FindBridgeClue(startIDs, endIDs, exclude, minSim)
}
