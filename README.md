<div align="center">
  <img src="src-tauri/app-icon.svg" alt="Blaw! Logo" width="88" height="88" />
  <h1>Blaw!</h1>
  <p><strong>Aplikasi Desktop Studi Hukum Indonesia — Local-First, Cepat, &amp; 100% Offline</strong></p>

  <p>
    <img src="https://img.shields.io/badge/version-0.1.0-2563EB?style=flat-square" alt="Version 0.1.0" />
    <img src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/React-TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="React & TypeScript" />
    <img src="https://img.shields.io/badge/SQLite-FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite FTS5" />
    <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" />
    <img src="https://img.shields.io/badge/offline--first-100%25-16A34A?style=flat-square" alt="100% Offline" />
  </p>

  <p>
    <a href="#fitur-utama">Fitur Utama</a> •
    <a href="#tech-stack">Tech Stack</a> •
    <a href="#instalasi--pengembangan">Pengembangan</a> •
    <a href="#build-produksi">Build Produksi</a> •
    <a href="#struktur-proyek">Struktur Proyek</a> •
    <a href="#roadmap">Roadmap</a>
  </p>
</div>

---

**Blaw!** adalah aplikasi desktop Windows pribadi untuk mahasiswa hukum Indonesia: membaca peraturan perundang-undangan, melacak perubahan pasal dengan *Diff Viewer*, mengelola naskah PDF resmi, mencatat kuliah, hingga membangun bank putusan & yurisprudensi — semuanya **lokal-first** dan dapat berjalan tanpa internet.

Dibangun dengan **Tauri v2 + React + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui + motion/react + pdfjs-dist + SQLite/FTS5**.

---

## Unduh & Pasang (v1.0.0)

Unduh installer dari halaman rilis:  
**https://github.com/ephmrxl/blaw-windows/releases/tag/v1.0.0**

- **Installer NSIS (`.exe`)**: `Blaw_1.0.0_x64-setup.exe` — disarankan untuk pemasangan cepat.
- **Installer MSI (`.msi`)**: `Blaw_1.0.0_x64_en-US.msi` — untuk pemasangan berbasis Windows Installer.

Persyaratan: **Windows 10/11 (x64)** dengan Microsoft Edge WebView2 (sudah tersedia di Windows 11; di Windows 10 dapat dipasang otomatis oleh installer).

> Aplikasi ini berbahasa Indonesia dan sepenuhnya dapat dipakai offline. Fitur pencarian peraturan online bersifat opsional dan memerlukan internet.

---

## Fitur Utama

- **Perpustakaan UU & Pencarian FTS5 (`Ctrl+K`)**: peraturan, pasal, penjelasan, kamus hukum, dan putusan dengan pencarian instan.
- **Legal Reader + Split-View**: outline BAB/Pasal, skala teks bacaan terpisah, panel relasi, PDF Viewer, Diff Viewer, catatan kuliah, rujukan pasal interaktif (hover preview), dan Kronologi & Pohon Relasi.
- **Diff Viewer**: perbandingan pasal lama/baru dengan `diff-match-patch` (`diff_cleanupSemantic`) mode berdampingan/sebaris.
- **PDF Vault & PDF Viewer offline**: unduh PDF on-demand via backend Rust, impor drag-and-drop, viewer `pdfjs-dist` dengan worker lokal (zoom, pencarian teks, text layer), statistik penyimpanan, hapus per folder/peraturan tanpa menghapus teks pasal & catatan.
- **Import & Parse PDF ke Pasal**: parser struktur hukum Indonesia (`BAB`, `Bagian`, `Paragraf`, `Pasal` termasuk `27A`, `Ayat`, `Huruf`, `Angka`, pemisahan `BATANG TUBUH`/`PENJELASAN`), pratinjau & edit sebelum simpan.
  - **Detektor "Pasal Bolong"**: peringatan lompatan nomor pasal, duplikat, teks kosong/terpotong, dan penjelasan yatim sebelum disimpan.
  - **Fallback OCR offline** untuk PDF hasil scan: render halaman via pdfjs + `tesseract.js` dengan model bahasa Indonesia yang diunduh sekali ke `BlawData/tessdata/ind.traineddata`; pilih rentang halaman, progres, dan tombol batal.
- **Bank Putusan & Yurisprudensi**: simpan putusan MK/MA/PT/PN dengan fakta singkat, *ratio decidendi*, amar putusan, tag, tautan ke peraturan/pasal, dan pencarian FTS5.
- **Cari Online (opsional)**: pencarian & ambil metadata/status/relasi/PDF dari JDIH BPK dan peraturan.go.id melalui backend Rust (bebas CORS, CSP tetap ketat).
- **Sitasi 1-Klik**: salin teks pasal, Pasal + Footnote, Footnote saja, atau Daftar Pustaka standar penulisan hukum Indonesia.
- **Highlight Multi-Warna & Catatan Kuliah Markdown**: kuning/biru/hijau/merah muda; catatan per pasal/peraturan dengan filter, pencarian, dan lompat ke pasal.
- **Folder Mata Kuliah**: kelompokkan peraturan per mata kuliah/semester dan bersihkan PDF per folder.
- **Kamus Istilah Hukum**: popup cepat (`Ctrl+Shift+K`) dengan pencarian FTS5 + CRUD istilah pribadi.
- **Backup & Restore `.zip`**: backup database (setelah checkpoint WAL) + opsional PDF; restore aman via staging + backup pengaman otomatis saat startup.
- **Tampilan**: palet biru Blaw!, mode Terang/Gelap, skala UI 80%–130% (`Ctrl+=`/`Ctrl+-`/`Ctrl+0`), sidebar ciut (`Ctrl+B`), animasi spring yang menghormati `prefers-reduced-motion`.

---

## Lokasi Data

| Mode | Lokasi default |
|---|---|
| Pengembangan (`npm run tauri dev`) | `<root proyek>/BlawData/` |
| Terinstal (release) | `%LOCALAPPDATA%\com.blaw.app\BlawData\` |

Isi folder data:

- `blaw.db` (+ `blaw.db-wal`, `blaw.db-shm`) — database SQLite + indeks FTS5.
- `pdfs/` — naskah PDF yang diunduh/diimpor.
- `tessdata/ind.traineddata` — model bahasa OCR (diunduh sekali; setelah itu OCR 100% offline).
- `restore-pending/` — staging restore (dibersihkan otomatis saat aplikasi dibuka ulang).
- `pre-restore-backup/` — backup pengaman data lama sebelum restore diterapkan.

Lokasi penyimpanan kustom (mis. ke drive `D:`, OneDrive, Google Drive) dapat dipilih di **Pengaturan → Penyimpanan Data & PDF** dan berlaku setelah restart.

> Menghapus file PDF hanya menghapus file fisik di `pdfs/` dan mereset kolom file di SQLite; teks pasal, relasi, catatan, highlight, dan putusan tetap utuh.

---

## Backup & Restore

1. Buka **Pengaturan → Backup & Restore Data**.
2. Centang/tidak *Sertakan file PDF* lalu klik **Backup Sekarang (.zip)** — arsip berisi `blaw.db`, `manifest.json`, dan opsional `pdfs/**`.
3. Untuk memulihkan: **Pulihkan dari Backup (.zip)** → periksa ringkasan arsip → **Jadwalkan Restore** → tutup & buka ulang aplikasi.
4. Saat startup, Blaw! membuat backup pengaman ke `pre-restore-backup/`, menghapus sisa `-wal`/`-shm` lama, lalu memulihkan database (dan PDF bila ada di arsip).

---

## Pengembangan

Prasyarat: **Node.js 20+** (proyek diuji dengan Node 26), **Rust 1.89+** (diuji dengan 1.100), toolchain C++ Build Tools untuk Windows, dan WebView2.

```powershell
npm install
npm run tauri dev      # jalankan aplikasi dalam mode pengembangan
npm run test           # unit test db, diff, pdf, citation, parser, refs, relations
npm run typecheck      # tsc --noEmit
npm run build          # build frontend (Vite)
npm run tauri build    # build installer NSIS + MSI (v1.0.0)
cargo test --manifest-path src-tauri/Cargo.toml
```

Hasil build installer berada di `src-tauri/target/release/bundle/nsis/` dan `src-tauri/target/release/bundle/msi/`.

Aturan pengembangan & arsitektur ada di [`AGENTS.md`](AGENTS.md) dan [`docs/rules/`](docs/rules/). Catatan rilis v1.0.0: [`docs/release-v1.0.0.md`](docs/release-v1.0.0.md).

---

## Struktur Singkat

```
src/
  lib/           helper murni & lapisan data (db, parser, motion?, citation, pdf, backup, ocr, online, graph)
  components/    UI React (pages, LegalReader, PDF viewer/parse, Bank Putusan, dialog shadcn)
  App.tsx        shell aplikasi, sidebar, pengaturan, backup/restore
src-tauri/
  src/lib.rs     command Tauri, protokol OCR lokal, setup restore, vibrancy
  src/online/    provider JDIH BPK & peraturan.go.id (reqwest)
  src/backup.rs  backup/restore zip + validasi Zip Slip
  src/ocr.rs     pengelolaan model bahasa OCR
  capabilities/  izin Tauri v2 eksplisit
scripts/         unit test & validasi database
docs/            aturan proyek & catatan rilis
```

---

## Privasi

Semua data belajar tersimpan lokal di komputer Anda; tidak ada telemetri. Blaw! hanya mengakses jaringan saat Anda memakai fitur **Cari Online**, mengunduh PDF resmi, atau mengunduh paket bahasa OCR — semuanya melalui backend Rust aplikasi.
