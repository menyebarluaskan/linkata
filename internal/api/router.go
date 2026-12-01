package api

import (
	"io/fs"
	"net/http"

	"github.com/linkata/linkata/internal/game"
)

// NewRouter builds the HTTP router for the Linkata API and embedded frontend.
func NewRouter(engine *game.Engine, spaFS fs.FS) http.Handler {
	h := NewHandler(engine, spaFS)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/health", h.handleHealth)
	mux.HandleFunc("GET /api/puzzle/daily", h.handleDailyPuzzle)
	mux.HandleFunc("GET /api/puzzle/practice", h.handlePracticePuzzle)
	mux.HandleFunc("POST /api/board/evaluate", h.handleEvaluateBoard)
	mux.HandleFunc("POST /api/board/clue", h.handleClue)
	mux.HandleFunc("/", h.handleSPA)

	return withMiddleware(mux)
}
