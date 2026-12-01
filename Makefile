.PHONY: dev-backend dev-frontend build-data build test docker-build

dev-backend:
	go run ./cmd/server

dev-frontend:
	cd web && pnpm dev

build-data:
	./scripts/build-data.sh

build:
	cd web && pnpm build
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/linkata ./cmd/server

test:
	CGO_ENABLED=0 go test -v ./...
	cd web && pnpm typecheck

docker-build:
	docker build -t linkata:latest .
