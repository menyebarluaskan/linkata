# Linkata

**Linkata** adalah permainan teka-teki asosiasi kata berbahasa Indonesia yang terinspirasi dari [linxicon.com](https://linxicon.com). Pemain diberi dua kata sasaran dan harus menghubungkan keduanya dengan menyusun rantai kata bermakna dekat hingga kedua sisi terhubung dalam graf interaktif.

## Arsitektur

- **Backend (`cmd/server`, `internal/`)**: Server Go (`net/http`) ringan tanpa dependensi eksternal berat. Memuat kamus & vektor kata terkompresi (`data/vectors.lkv`) langsung ke RAM (<25 MB) dan menyajikan frontend SPA melalui `//go:embed`.
- **Pipeline Vektor (`cmd/build-vectors`, `internal/vectors`)**: Mengompresi embedding Bahasa Indonesia (fastText `cc.id.300.vec.gz` atau ConceptNet Numberbatch `/c/id/` + `/c/ms/`) yang disaring dengan daftar kata **KBBI** ke format biner `LKV1` berkuantisasi `int8` (~10–15 MB).
- **Frontend (`web/`)**: React + Vite + TypeScript + Tailwind CSS + `d3-force` (graf SVG interaktif), dengan penyimpanan progres dan statistik lokal di `localStorage`.

## Pengembangan Lokal

### Prasyarat
- Go 1.24+
- Node.js 20+ & `pnpm`

### 1. Siapkan Data Vektor (jika `data/vectors.lkv` belum ada)
```bash
./scripts/build-data.sh
```

Atau bangun ulang secara manual dengan **fastText**:
```bash
go run ./cmd/build-vectors \
  --kbbi data/raw/kbbi.txt \
  --fasttext data/raw/cc.id.300.vec.gz \
  --blocklist data/blocklist.txt \
  --puzzles data/puzzles.json \
  --out data/vectors.lkv \
  --verify
```

Atau dengan **ConceptNet Numberbatch** (`numberbatch-19.08.txt.gz`, mengekstrak `/c/id/` dan `/c/ms/`):
```bash
go run ./cmd/build-vectors \
  --kbbi data/raw/kbbi.txt \
  --numberbatch data/raw/numberbatch-19.08.txt.gz \
  --blocklist data/blocklist.txt \
  --puzzles data/puzzles.json \
  --out data/vectors.lkv \
  --verify
```

### 2. Jalankan Mode Pengembangan
Terminal 1 (Backend Go di port `8080`):
```bash
make dev-backend
```

Terminal 2 (Frontend Vite di port `5173` dengan proxy `/api` ke `:8080`):
```bash
make dev-frontend
```

### 3. Build Binary Tunggal Produksi
```bash
make build
./bin/linkata
```

Buka `http://localhost:8080`.

### 4. Uji Coba
```bash
make test
```

## Variabel Lingkungan
- `PORT`: Port HTTP server (default: `8080`)
- `VECTORS_PATH`: Path ke file `vectors.lkv` (default: `data/vectors.lkv`)
- `PUZZLES_PATH`: Path ke file `puzzles.json` (default: `data/puzzles.json`)
- `LINK_THRESHOLD`: Opsional override ambang batas tautan terkalibrasi (default: `0.40`)

---

## Panduan Deployment Gratis / Hemat

Karena seluruh aplikasi dikemas dalam **satu container ringan (~40 MB)** dengan kebutuhan RAM sangat rendah (<40 MB), Linkata sangat cocok untuk proyek hobi gratis/murah:

### Opsi 1: Google Cloud Run (Gratis hingga 2 juta request/bulan)
```bash
gcloud run deploy linkata \
  --source . \
  --region asia-southeast2 \
  --allow-unauthenticated \
  --memory 256Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 2
```
- **Region `asia-southeast2` (Jakarta)** memberi latensi sangat rendah untuk pemain di Indonesia.
- Cold start binary Go hanya ~200–500 ms.

### Opsi 2: Fly.io (Region Singapura `sin`, ~$0–$3/bulan)
1. Pasang `flyctl` dan login: `fly auth login`
2. Inisialisasi & deploy:
```bash
fly launch --name linkata-id --region sin --no-deploy
fly scale memory 256
fly deploy
```

### Opsi 3: Render (Gratis tanpa kartu kredit)
1. Push repositori ini ke GitHub.
2. Buat **New Web Service** di Render, hubungkan ke repo Anda.
3. Pilih **Runtime: Docker**, paket **Free**.
4. Render akan otomatis membangun `Dockerfile` dan menjalankan layanan di port `8080`. *(Catatan: layanan gratis Render tidur setelah 15 menit tanpa trafik).*
