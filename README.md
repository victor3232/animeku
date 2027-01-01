# Animekuy

Web streaming anime sederhana berbahasa Indonesia, siap deploy ke **Vercel** tanpa konfigurasi ribet.

- UI: HTML + CSS + JavaScript murni (tanpa build step / framework)
- Proxy serverless internal: `/api/data` (Vercel Function) untuk menghindari CORS dan menyaring permintaan
- Fitur:
  - Hero slider Trending + sidebar Filter, Trending Top 10, Movie Pilihan
  - Update terbaru, Ongoing, Completed, Movie, Jadwal Rilis
  - Pencarian anime/episode
  - Detail anime + daftar episode + filter nomor episode
  - Download batch
  - Halaman episode dengan player embed, pilihan server/kualitas, link download, prev/next, sidebar daftar episode
  - Responsive (HP & desktop)

## Deploy ke Vercel

1. Import repo ini di [vercel.com/new](https://vercel.com/new)
2. Framework Preset: **Other** (auto terdeteksi)
3. Build Command: kosongkan / default
4. Output Directory: kosongkan / default
5. Klik **Deploy** — tidak perlu environment variable

Struktur yang dibaca Vercel:

```
/                 -> index.html + assets/* (static)
/api/data.js      -> Vercel Serverless Function (Node.js)
```

## Menjalankan lokal

Butuh Node.js 18+.

```bash
npm run dev
# buka http://localhost:3000
```

## API internal

```http
GET /api/data?path=/home
GET /api/data?path=/search&q=one%20piece
GET /api/data?path=/anime/one-piece
GET /api/data?path=/episode/one-piece-episode-1180
GET /api/data?path=/server/<serverId>
GET /api/data?path=/schedule
```

## Catatan

- Beberapa server pihak ketiga membatasi embed di domain lain. Gunakan tombol **Buka di Tab Baru** atau pilih server lain seperti Blogspot/Mega.
- Jika sumber data mengubah struktur/domain, sesuaikan `api/data.js` atau endpoint di `assets/app.js`.

## Lisensi

MIT
