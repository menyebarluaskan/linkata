# Linkata

**Linkata** adalah permainan teka-teki asosiasi kata berbahasa Indonesia yang terinspirasi dari [linxicon.com](https://linxicon.com). Pemain diberi dua kata sasaran dan harus menghubungkan keduanya dengan menyusun rantai kata bermakna dekat hingga kedua sisi terhubung dalam graf interaktif.

## Arsitektur Dinamis, Bundled & Offline-First (Gratis \$0/bulan)

Linkata dirancang agar seluruh mesin evaluasi game **dibundel langsung ke dalam aplikasi frontend** tanpa perlu server backend dan **tanpa daftar teka-teki statis yang mudah ditebak**:

1. **Mesin Semantik Lokal (`web/src/engine/`)**:
   - Web Worker TypeScript membaca langsung format biner kompak `LKV1` ([`data/vectors.lkv`](data/vectors.lkv), **15.81 MB**, **53.048 kata KBBI**) dengan zero-copy `Int8Array`.
   - Evaluasi papan, penyaringan top-5 tautan, deteksi rantai menang, pencarian kata petunjuk, dan mode Latihan dinamis berjalan **100% lokal di perangkat** dalam ~1 ms dan tetap berfungsi offline (via Service Worker `web/public/sw.js`).
2. **Teka-teki Harian Dinamis via GitHub Actions + GitHub Pages (`.github/workflows/daily-puzzle.yml`)**:
   - Setiap hari pukul **00:05 WIB** (`5 17 * * *`), GitHub Actions menjalankan CLI Go [`cmd/gen-daily`](cmd/gen-daily/main.go) untuk mengacak secara kriptografis pasangan kata baru **hanya untuk hari ini** dari kosakata Bahasa Indonesia berfrekuensi tinggi (memastikan cukup banyak jalur koneksi & tidak pernah mengulang riwayat sebelumnya).
   - Workflow mempublikasikan:
     - `daily.json` (pasangan kata hari ini untuk aplikasi web & mobile)
     - `daily.txt` (ringkasan teks sederhana)
     - `daily/index.html` (halaman web ringan yang menampilkan pasangan kata hari ini & arsip hari yang sudah lewat)
     - Aplikasi PWA lengkap di root GitHub Pages (`./`)
3. **Alat CLI & Server Go Opsional (`cmd/build-vectors`, `cmd/gen-daily`, `cmd/server`)**:
   - `cmd/build-vectors`: Mengompresi embedding fastText (`cc.id.300.vec.gz`) atau ConceptNet Numberbatch dengan daftar kata **KBBI** menjadi `data/vectors.lkv`.
   - `cmd/server`: Tetap tersedia jika ingin menjalankan versi single-binary server Go (`VITE_BACKEND_MODE=http`).

---

## Pengembangan Lokal

### Prasyarat
- Go 1.24+
- Node.js 20+ & `pnpm`

### 1. Generate Teka-Teki Hari Ini & Jalankan Frontend Lokal
```bash
make gen-daily
make dev-frontend
```
Buka `http://localhost:5173`. Dev server Vite otomatis menyajikan `vectors.lkv`, `daily.json`, dan `daily.txt` dari `data/`.

*(Opsional)* Jika ingin menguji mode server HTTP Go (`cmd/server`):
```bash
# Terminal 1:
make dev-backend
# Terminal 2:
cd web && VITE_BACKEND_MODE=http pnpm dev
```

### 2. Build Static App (GitHub Pages / PWA / Capacitor)
```bash
make build-static
```
Hasil build di `web/dist/` sudah berisi aplikasi React, Worker, `vectors.lkv`, `manifest.webmanifest`, `sw.js`, dan feed harian hari ini.

### 3. Uji Coba & Verifikasi Paritas Engine (Go vs TypeScript)
```bash
make test
```

---

## Mengemas Menjadi Aplikasi Android / iOS (Capacitor)

Karena aplikasi sudah berjalan sepenuhnya secara lokal dengan `base: './'`, Anda dapat membungkus `web/dist` menjadi aplikasi mobile menggunakan [Capacitor](https://capacitorjs.com):

1. Siapkan konfigurasi feed harian agar aplikasi mobile mengambil pasangan harian dari GitHub Pages Anda:
   ```bash
   cd web
   VITE_DAILY_FEED_URL="https://<username>.github.io/<repo>/daily.json" pnpm build
   ```
   *(Jika pengguna sedang offline, aplikasi otomatis menghasilkan pasangan harian secara lokal berdasarkan tanggal WIB).*
2. Pasang Capacitor & tambahkan platform target:
   ```bash
   pnpm add @capacitor/core
   pnpm add -D @capacitor/cli
   pnpm add @capacitor/android @capacitor/ios
   npx cap add android
   npx cap add ios
   ```
3. Sinkronkan & buka di Android Studio / Xcode:
   ```bash
   npx cap sync
   npx cap open android   # atau: npx cap open ios
   ```

---

## Membangun Ulang Kamus Vektor (`data/vectors.lkv`)

```bash
./scripts/build-data.sh
```
Atau secara manual dengan **fastText** / **ConceptNet Numberbatch**:
```bash
go run ./cmd/build-vectors \
  --kbbi data/raw/kbbi.txt \
  --fasttext data/raw/cc.id.300.vec.gz \
  --blocklist data/blocklist.txt \
  --out data/vectors.lkv \
  --verify
```

## Variabel Lingkungan Opsional
- **Frontend Build (`web/`)**:
  - `VITE_DAILY_FEED_URL`: URL `daily.json` GitHub Pages (untuk build mobile/Capacitor)
  - `VITE_BACKEND_MODE`: Set `http` untuk menggunakan API server Go alih-alih Web Worker lokal
- **Server Go (`cmd/server`)**: `PORT` (default `8080`), `VECTORS_PATH`, `DAILY_JSON_PATH`, `PUZZLES_PATH` (opsional), `LINK_THRESHOLD`
