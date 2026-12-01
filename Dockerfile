# Stage 1: Build React/Vite frontend
FROM node:22-alpine AS frontend
WORKDIR /app/web
RUN corepack enable
COPY web/package.json web/pnpm-lock.yaml* ./
RUN pnpm install --frozen-lockfile || pnpm install
COPY web/ ./
RUN pnpm build

# Stage 2: Build static Go binary with embedded SPA
FROM golang:1.24-alpine AS backend
WORKDIR /app
COPY go.mod ./
COPY internal/ ./internal/
COPY cmd/ ./cmd/
COPY web/embed.go ./web/embed.go
COPY --from=frontend /app/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /linkata ./cmd/server

# Stage 3: Minimal runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=backend /linkata /app/linkata
COPY data/vectors.lkv /app/data/vectors.lkv
COPY data/puzzles.json /app/data/puzzles.json

ENV PORT=8080
ENV VECTORS_PATH=/app/data/vectors.lkv
ENV PUZZLES_PATH=/app/data/puzzles.json

EXPOSE 8080
CMD ["/app/linkata"]
