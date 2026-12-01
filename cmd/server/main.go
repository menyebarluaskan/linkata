package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/linkata/linkata/internal/api"
	"github.com/linkata/linkata/internal/game"
	"github.com/linkata/linkata/internal/vectors"
	"github.com/linkata/linkata/web"
)

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	startTime := time.Now()

	port := envOrDefault("PORT", "8080")
	vectorsPath := envOrDefault("VECTORS_PATH", "data/vectors.lkv")
	puzzlesPath := os.Getenv("PUZZLES_PATH")
	dailyJSONPath := envOrDefault("DAILY_JSON_PATH", "data/daily-site/daily.json")

	var linkThreshold float32
	if raw := os.Getenv("LINK_THRESHOLD"); raw != "" {
		if parsed, err := strconv.ParseFloat(raw, 32); err == nil && parsed > 0 && parsed < 1 {
			linkThreshold = float32(parsed)
		}
	}

	store, err := vectors.LoadFile(vectorsPath)
	if err != nil {
		log.Fatalf("failed to load vectors from %s: %v", vectorsPath, err)
	}
	multi := vectors.NewMultiStore(store)

	var puzzles *game.PuzzleSet
	if puzzlesPath != "" {
		puzzles, err = game.LoadPuzzles(puzzlesPath)
		if err != nil {
			log.Fatalf("failed to load puzzles from %s: %v", puzzlesPath, err)
		}
	} else {
		puzzles = game.NewDynamicPuzzleSet(store, dailyJSONPath)
	}

	engine := game.NewEngine(multi, puzzles, linkThreshold)

	spaFS, err := web.DistFS()
	if err != nil {
		log.Printf("warning: embedded web dist unavailable: %v", err)
	}

	router := api.NewRouter(engine, spaFS)
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	log.Printf("Linkata ready in %s | vocab=%d | puzzles=%d | threshold=%.2f | addr=:%s",
		time.Since(startTime).Round(time.Millisecond),
		engine.VocabSize(),
		engine.PuzzleCount(),
		engine.LinkThreshold(),
		port,
	)

	errCh := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case err := <-errCh:
		if err != nil {
			log.Fatalf("server error: %v", err)
		}
	case sig := <-sigCh:
		log.Printf("received %s, shutting down...", sig)
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(ctx); err != nil {
			log.Printf("graceful shutdown error: %v", err)
		}
	}
}
