.PHONY: dev-backend dev-frontend build-data gen-daily build-static build test verify-ts-engine docker-build

dev-backend:
	go run ./cmd/server

dev-frontend:
	cd web && pnpm dev

build-data:
	./scripts/build-data.sh

gen-daily:
	go run ./cmd/gen-daily --out-dir data/daily-site --days-ahead 3

build-static: gen-daily
	cd web && pnpm typecheck && pnpm build

build:
	cd web && pnpm build
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/linkata ./cmd/server

verify-ts-engine:
	cd web && ./node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild scripts/verify-engine.ts --bundle --platform=node --format=esm --outfile=/tmp/linkata-verify-engine.mjs && node /tmp/linkata-verify-engine.mjs && rm -f /tmp/linkata-verify-engine.mjs

test: verify-ts-engine
	CGO_ENABLED=0 go test -v ./...
	cd web && pnpm typecheck

docker-build:
	docker build -t linkata:latest .
