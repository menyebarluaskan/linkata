#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RAW_DIR="$ROOT_DIR/data/raw"
mkdir -p "$RAW_DIR"

KBBI_FILE="$RAW_DIR/kbbi.txt"
FT_FILE="$RAW_DIR/cc.id.300.vec.gz"

if [[ ! -s "$KBBI_FILE" ]]; then
  echo "Downloading Indonesian KBBI wordlist..."
  curl -fsSL "https://raw.githubusercontent.com/damzaky/kumpulan-kata-bahasa-indonesia-KBBI/master/list_1.0.0.txt" -o "$KBBI_FILE" || {
    echo "Fallback: cloning damzaky/kumpulan-kata-bahasa-indonesia-KBBI..."
    TMP_KBBI="$(mktemp -d)"
    git clone --depth 1 https://github.com/damzaky/kumpulan-kata-bahasa-indonesia-KBBI.git "$TMP_KBBI"
    FIRST_LIST="$(ls "$TMP_KBBI"/list_*.txt | sort -V | tail -n 1)"
    cp "$FIRST_LIST" "$KBBI_FILE"
    rm -rf "$TMP_KBBI"
  }
fi

if [[ ! -s "$FT_FILE" ]]; then
  echo "Downloading Indonesian fastText vectors (cc.id.300.vec.gz)..."
  curl -L --fail -C - "https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.id.300.vec.gz" -o "$FT_FILE"
fi

echo "Building compact LKV1 vector store..."
cd "$ROOT_DIR"
go run ./cmd/build-vectors \
  --kbbi "$KBBI_FILE" \
  --fasttext "$FT_FILE" \
  --blocklist "$ROOT_DIR/data/blocklist.txt" \
  --puzzles "$ROOT_DIR/data/puzzles.json" \
  --out "$ROOT_DIR/data/vectors.lkv" \
  --verify
