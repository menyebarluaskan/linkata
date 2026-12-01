package vectors

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
)

const (
	// MagicHeader identifies the Linkata compact vector binary format (version 1).
	MagicHeader = "LKV1"
	// FormatVersion is the binary format version supported by this package.
	FormatVersion uint16 = 1

	// SourceFastText identifies fastText pre-trained embeddings.
	SourceFastText uint32 = 1
	// SourceNumberbatch identifies ConceptNet Numberbatch embeddings.
	SourceNumberbatch uint32 = 2
)

// WriteFile quantizes raw float32 vectors to int8 and writes them in the LKV1 binary format.
func WriteFile(path string, dim uint16, sourceID uint32, words []string, rawVectors [][]float32) error {
	if dim == 0 {
		return errors.New("vectors: dimension must be > 0")
	}
	if len(words) != len(rawVectors) {
		return fmt.Errorf("vectors: word count (%d) != vector count (%d)", len(words), len(rawVectors))
	}
	n := len(words)
	if n == 0 {
		return errors.New("vectors: cannot write empty vector store")
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("vectors: mkdir: %w", err)
	}

	tmpPath := path + ".tmp"
	f, err := os.Create(tmpPath)
	if err != nil {
		return fmt.Errorf("vectors: create file: %w", err)
	}
	defer func() {
		if f != nil {
			_ = f.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	bw := bufio.NewWriterSize(f, 1<<20)

	// Header: Magic (4) + Version (2) + Dim (2) + WordCount (4) + SourceID (4) = 16 bytes
	if _, err := bw.WriteString(MagicHeader); err != nil {
		return err
	}
	if err := binary.Write(bw, binary.LittleEndian, FormatVersion); err != nil {
		return err
	}
	if err := binary.Write(bw, binary.LittleEndian, dim); err != nil {
		return err
	}
	if err := binary.Write(bw, binary.LittleEndian, uint32(n)); err != nil {
		return err
	}
	if err := binary.Write(bw, binary.LittleEndian, sourceID); err != nil {
		return err
	}

	// Words table: uint8(len) + UTF-8 bytes
	for i, w := range words {
		if len(w) == 0 || len(w) > 255 {
			return fmt.Errorf("vectors: word at index %d has invalid length %d", i, len(w))
		}
		if err := bw.WriteByte(byte(len(w))); err != nil {
			return err
		}
		if _, err := bw.WriteString(w); err != nil {
			return err
		}
	}

	d := int(dim)
	quantized := make([]int8, n*d)
	invNorm := make([]float32, n)
	unitBuf := make([]float64, d)

	for i, vec := range rawVectors {
		if len(vec) != d {
			return fmt.Errorf("vectors: vector %d (%q) has dim %d, want %d", i, words[i], len(vec), d)
		}

		var normSq float64
		for _, v := range vec {
			fv := float64(v)
			normSq += fv * fv
		}
		if normSq == 0 {
			invNorm[i] = 0
			continue
		}

		inv := 1.0 / math.Sqrt(normSq)
		var maxAbs float64
		for j, v := range vec {
			u := float64(v) * inv
			unitBuf[j] = u
			if abs := math.Abs(u); abs > maxAbs {
				maxAbs = abs
			}
		}

		scale := 127.0 / maxAbs
		var qNormSq int64
		row := quantized[i*d : (i+1)*d]
		for j := 0; j < d; j++ {
			q := int(math.Round(unitBuf[j] * scale))
			if q > 127 {
				q = 127
			} else if q < -127 {
				q = -127
			}
			row[j] = int8(q)
			qNormSq += int64(q) * int64(q)
		}

		if qNormSq > 0 {
			invNorm[i] = float32(1.0 / math.Sqrt(float64(qNormSq)))
		}
	}

	// InvNorm table
	if err := binary.Write(bw, binary.LittleEndian, invNorm); err != nil {
		return err
	}

	// Matrix: contiguous N * Dim int8 bytes
	rawBytes := int8SliceAsBytes(quantized)
	if _, err := bw.Write(rawBytes); err != nil {
		return err
	}

	if err := bw.Flush(); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	f = nil

	if err := os.Rename(tmpPath, path); err != nil {
		_ = os.Remove(tmpPath)
		return fmt.Errorf("vectors: rename: %w", err)
	}
	return nil
}

// LoadFile reads an LKV1 compact vector store file into memory.
func LoadFile(path string) (*Store, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("vectors: open %s: %w", path, err)
	}
	defer f.Close()

	br := bufio.NewReaderSize(f, 1<<20)

	var magic [4]byte
	if _, err := io.ReadFull(br, magic[:]); err != nil {
		return nil, fmt.Errorf("vectors: read magic: %w", err)
	}
	if string(magic[:]) != MagicHeader {
		return nil, fmt.Errorf("vectors: invalid magic %q", string(magic[:]))
	}

	var version, dim uint16
	var count, sourceID uint32
	if err := binary.Read(br, binary.LittleEndian, &version); err != nil {
		return nil, fmt.Errorf("vectors: read version: %w", err)
	}
	if version != FormatVersion {
		return nil, fmt.Errorf("vectors: unsupported version %d", version)
	}
	if err := binary.Read(br, binary.LittleEndian, &dim); err != nil {
		return nil, fmt.Errorf("vectors: read dim: %w", err)
	}
	if dim == 0 {
		return nil, errors.New("vectors: invalid dim 0")
	}
	if err := binary.Read(br, binary.LittleEndian, &count); err != nil {
		return nil, fmt.Errorf("vectors: read count: %w", err)
	}
	if err := binary.Read(br, binary.LittleEndian, &sourceID); err != nil {
		return nil, fmt.Errorf("vectors: read sourceID: %w", err)
	}

	n := int(count)
	d := int(dim)
	words := make([]string, n)
	index := make(map[string]uint32, n)
	var wordBuf [256]byte

	for i := 0; i < n; i++ {
		lb, err := br.ReadByte()
		if err != nil {
			return nil, fmt.Errorf("vectors: read word len %d: %w", i, err)
		}
		l := int(lb)
		if l == 0 {
			return nil, fmt.Errorf("vectors: empty word at index %d", i)
		}
		if _, err := io.ReadFull(br, wordBuf[:l]); err != nil {
			return nil, fmt.Errorf("vectors: read word %d: %w", i, err)
		}
		w := string(wordBuf[:l])
		words[i] = w
		index[w] = uint32(i)
	}

	invNorm := make([]float32, n)
	if err := binary.Read(br, binary.LittleEndian, invNorm); err != nil {
		return nil, fmt.Errorf("vectors: read invNorm: %w", err)
	}

	data := make([]int8, n*d)
	if _, err := io.ReadFull(br, int8SliceAsBytes(data)); err != nil {
		return nil, fmt.Errorf("vectors: read matrix: %w", err)
	}

	return &Store{
		words:    words,
		index:    index,
		invNorm:  invNorm,
		data:     data,
		dim:      d,
		sourceID: sourceID,
	}, nil
}
