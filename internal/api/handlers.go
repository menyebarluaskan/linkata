package api

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"strings"

	"github.com/linkata/linkata/internal/game"
)

// Handler holds dependencies for HTTP API and SPA routes.
type Handler struct {
	engine *game.Engine
	spaFS  fs.FS
}

// NewHandler creates a new API handler.
func NewHandler(engine *game.Engine, spaFS fs.FS) *Handler {
	return &Handler{
		engine: engine,
		spaFS:  spaFS,
	}
}

type errorResponse struct {
	Error string `json:"error"`
	Code  string `json:"code"`
}

type puzzleResponse struct {
	ID            int     `json:"id"`
	Start         string  `json:"start"`
	End           string  `json:"end"`
	Theme         string  `json:"theme,omitempty"`
	Mode          string  `json:"mode"`
	Number        int     `json:"number,omitempty"`
	Date          string  `json:"date,omitempty"`
	MaxWords      int     `json:"maxWords"`
	LinkThreshold float32 `json:"linkThreshold"`
	ClueUnlockAt  int     `json:"clueUnlockAt"`
}

type evaluateRequest struct {
	StartWord   string   `json:"startWord"`
	EndWord     string   `json:"endWord"`
	PlayerWords []string `json:"playerWords"`
}

type clueRequest struct {
	StartWord   string   `json:"startWord"`
	EndWord     string   `json:"endWord"`
	PlayerWords []string `json:"playerWords"`
	Mode        string   `json:"mode"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, errorResponse{
		Error: msg,
		Code:  code,
	})
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return err
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return errors.New("multiple JSON objects in request body")
	}
	return nil
}

func (h *Handler) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":      "ok",
		"vocabSize":   h.engine.VocabSize(),
		"puzzleCount": h.engine.PuzzleCount(),
	})
}

func (h *Handler) handleDailyPuzzle(w http.ResponseWriter, r *http.Request) {
	daily := h.engine.DailyPuzzle()
	writeJSON(w, http.StatusOK, puzzleResponse{
		ID:            daily.ID,
		Start:         daily.Start,
		End:           daily.End,
		Theme:         daily.Theme,
		Mode:          "daily",
		Number:        daily.Number,
		Date:          daily.Date,
		MaxWords:      game.MaxPlayerWords,
		LinkThreshold: h.engine.LinkThreshold(),
		ClueUnlockAt:  game.DailyClueUnlockAt,
	})
}

func (h *Handler) handlePracticePuzzle(w http.ResponseWriter, r *http.Request) {
	excludeID := 0
	if raw := r.URL.Query().Get("exclude"); raw != "" {
		if v, err := strconv.Atoi(raw); err == nil {
			excludeID = v
		}
	}
	pz := h.engine.RandomPracticePuzzle(excludeID)
	writeJSON(w, http.StatusOK, puzzleResponse{
		ID:            pz.ID,
		Start:         pz.Start,
		End:           pz.End,
		Theme:         pz.Theme,
		Mode:          "practice",
		MaxWords:      game.MaxPlayerWords,
		LinkThreshold: h.engine.LinkThreshold(),
		ClueUnlockAt:  game.PracticeClueUnlockAt,
	})
}

func (h *Handler) handleEvaluateBoard(w http.ResponseWriter, r *http.Request) {
	var req evaluateRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "Format permintaan tidak valid.")
		return
	}

	state, err := h.engine.EvaluateBoard(req.StartWord, req.EndWord, req.PlayerWords)
	if err != nil {
		var valErr *game.ValidationError
		if errors.As(err, &valErr) {
			writeError(w, http.StatusBadRequest, valErr.Code, valErr.Message)
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Terjadi kesalahan saat mengevaluasi papan.")
		return
	}

	writeJSON(w, http.StatusOK, state)
}

func (h *Handler) handleClue(w http.ResponseWriter, r *http.Request) {
	var req clueRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "INVALID_JSON", "Format permintaan tidak valid.")
		return
	}

	clue, err := h.engine.ComputeClue(req.StartWord, req.EndWord, req.PlayerWords, req.Mode)
	if err != nil {
		var valErr *game.ValidationError
		if errors.As(err, &valErr) {
			writeError(w, http.StatusBadRequest, valErr.Code, valErr.Message)
			return
		}
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Gagal menghasilkan petunjuk.")
		return
	}

	writeJSON(w, http.StatusOK, clue)
}

func (h *Handler) handleSPA(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "Endpoint tidak ditemukan.")
		return
	}
	if h.spaFS == nil {
		http.NotFound(w, r)
		return
	}

	cleanPath := strings.TrimPrefix(r.URL.Path, "/")
	if cleanPath == "" {
		cleanPath = "index.html"
	}

	// Serve exact static file if it exists and is not a directory
	if info, err := fs.Stat(h.spaFS, cleanPath); err == nil && !info.IsDir() {
		if strings.HasPrefix(cleanPath, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		http.FileServer(http.FS(h.spaFS)).ServeHTTP(w, r)
		return
	}

	// Fallback to index.html for SPA client routes
	indexBytes, err := fs.ReadFile(h.spaFS, "index.html")
	if err != nil {
		http.Error(w, "Frontend build not found. Run `pnpm build` in web/.", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(indexBytes)
}

type gzipResponseWriter struct {
	http.ResponseWriter
	gz *gzip.Writer
}

func (g *gzipResponseWriter) Write(b []byte) (int, error) {
	return g.gz.Write(b)
}

func withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "http://localhost:5173" || origin == "http://127.0.0.1:5173" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}

		if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			w.Header().Add("Vary", "Accept-Encoding")
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Del("Content-Length")
			gz := gzip.NewWriter(w)
			defer gz.Close()
			next.ServeHTTP(&gzipResponseWriter{ResponseWriter: w, gz: gz}, r)
			return
		}

		next.ServeHTTP(w, r)
	})
}
