# AGENTS.md

Guidance for coding agents working on **Linkata** (`/home/kenapa/projects/web/linkata`).

## Project Overview

- **Linkata** is an Indonesian (`id`) word-association puzzle game inspired by Linxicon. Players connect two target words by building a semantic chain of words.
- **Offline-first PWA/SPA (`web/`)**: Runs a TypeScript semantic engine inside a Web Worker against `data/vectors.lkv` (`LKV1` int8-quantized format, ~15.8 MB, 53,048 KBBI words, 300 dims).
- **Go 1.24 CLI & optional server (`cmd/`, `internal/`)**: Pure Go stdlib (`go.mod` has zero external dependencies) for daily puzzle generation (`cmd/gen-daily`), vector compilation (`cmd/build-vectors`), and an optional HTTP backend (`cmd/server`).
- **Language**: All user-facing UI strings, labels, and validation error messages must remain in natural Indonesian.

## Repository Map

- `cmd/gen-daily/`: Dynamic daily puzzle generator (WIB timezone, idempotent per date, writes `daily.json`, `daily.txt`, `daily/index.html`, updates `data/daily-history.json`).
- `cmd/build-vectors/`: Compiles `data/vectors.lkv` from KBBI wordlists and fastText / ConceptNet Numberbatch embeddings.
- `cmd/server/`: Optional standalone Go HTTP server (`VITE_BACKEND_MODE=http`).
- `internal/vectors/`, `internal/game/`, `internal/api/`: Go `LKV1` vector store, game rules/board evaluator, and HTTP handlers.
- `web/src/engine/`: TypeScript `LKV1` parser (`vectorStore.ts`), game engine (`gameEngine.ts`), and Web Worker (`worker.ts`).
- `web/src/components/`, `web/src/hooks/`, `web/src/api/`: React 19 + Tailwind CSS v4 frontend (`GraphBoard.tsx` uses `d3-force`).
- `web/public/sw.js`: Service Worker (cache-first for `vectors.lkv` and `/assets/`, network-first for navigation and `daily.json` / `daily.txt`).
- `web/scripts/verify-engine.ts`: Go ↔ TypeScript numeric parity verification script.
- `.github/workflows/daily-puzzle.yml`: Daily puzzle generation and GitHub Pages deployment workflow.

## Commands

Use `pnpm` (never `npm` or `yarn`) inside `web/`.

- `make test` — Runs `verify-ts-engine`, `CGO_ENABLED=0 go test -v ./...`, and `cd web && pnpm typecheck`. Always run before finishing changes.
- `make gen-daily` — Generates today's WIB daily feed into `data/daily-site/` (also updates `data/daily-history.json`).
- `make dev-frontend` — Starts Vite dev server on `http://localhost:5173` (serves `vectors.lkv`, `daily.json`, and `daily.txt` from `data/`).
- `make build-static` — Runs `gen-daily`, `pnpm typecheck`, and `pnpm build` into `web/dist/`.
- `cd web && pnpm build` — Typechecks and builds the frontend bundle without regenerating daily puzzle data.
- `make dev-backend` / `make build` — Optional Go HTTP server development and binary build (`bin/linkata`).

## Core Invariants & Rules

- **Go ↔ TS Engine Parity**: Keep `internal/game/engine.go` + `internal/vectors/` strictly in sync with `web/src/engine/gameEngine.ts` + `web/src/engine/vectorStore.ts` (`calibrateScore`, `LINK_THRESHOLD = 0.4`, `MAX_LINKS_PER_WORD = 5`, `MAX_PLAYER_WORDS = 50`, BFS shortest-path tie-breaking, validation error codes/messages, clue calculation, and `LKV1` binary format). Verify parity with `make test`.
- **WIB Timezone**: Daily dates, puzzle numbers, and the epoch (`2026-12-01`) are anchored to WIB (`Asia/Jakarta`, UTC+7) in both `cmd/gen-daily/main.go` and `web/src/engine/gameEngine.ts`.
- **Relative Asset Paths (`base: './'`)**: Vite builds with `base: './'` for GitHub Pages subpaths and Capacitor compatibility; avoid root-absolute asset paths in `web/`.
- **Data Hygiene**: Do not commit accidental edits to `data/daily-history.json` or rebuild `data/vectors.lkv` unless explicitly requested.
- **Mobile-First Graph Board**: `web/src/components/GraphBoard.tsx` uses a responsive SVG `viewBox` (portrait layout and larger pills on viewports `< 640px`, landscape on wider viewports) so text bubbles remain readable and tappable on mobile. Keep coordinate math (`getSvgMetrics`, `clientToBoardCoords`, and pan scaling) aligned with the responsive `viewBox`.
- **GitHub Pages Deployment Policy**: `.github/workflows/daily-puzzle.yml` is triggered **only** by daily cron (`5 17 * * *`, 00:05 WIB) and manual `workflow_dispatch`. Never add a `push` trigger on `main`, so feature commits do not trigger deployments or disrupt daily puzzle generation.

## Code Conventions

- **Go**: Standard library only (`go.mod` has no external deps), `gofmt`-formatted, idiomatic Go 1.24.
- **Frontend**: React 19, strict TypeScript (`pnpm typecheck`), Tailwind CSS v4 with class-based dark mode (`.dark`).
