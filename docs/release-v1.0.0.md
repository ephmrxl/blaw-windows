# Blaw! v1.0.0 — Rilis Pertama

**Blaw!** adalah aplikasi desktop Windows **offline-first** untuk mahasiswa hukum Indonesia: membaca peraturan perundang-undangan, melacak perubahan pasal dengan Diff Viewer, mengelola PDF resmi, mencatat kuliah, dan membangun bank putusan & yurisprudensi pribadi.

## Aset Instalasi

| Berkas | Keterangan |
|---|---|
| `Blaw_1.0.0_x64-setup.exe` | Installer **NSIS** (disarankan untuk pemasangan cepat) |
| `Blaw_1.0.0_x64_en-US.msi` | Installer **MSI** (Windows Installer) |

**Persyaratan:** Windows 10/11 (x64) dengan Microsoft Edge WebView2. Aplikasi berbahasa Indonesia dan dapat dipakai tanpa internet (kecuali fitur pencarian online opsional dan unduhan pertama paket bahasa OCR).

---

## Sorotan v1.0.0

### Membaca & Meneliti
- **Perpustakaan UU** dengan filter hierarki, status, pengurutan, dan pencarian cepat **FTS5** melalui Command Palette (`Ctrl+K`) serta Command Palette untuk putusan.
- **Legal Reader + Split-View**: outline BAB/Pasal, skala teks bacaan terpisah, panel relasi, rujukan pasal otomatis (*auto-link + hover preview*), **Kronologi Perubahan & Pohon Peraturan Pelaksana** dengan peringatan induk dicabut.
- **Legal Diff Viewer** (berdampingan/sebaris) menggunakan `diff-match-patch` dengan `diff_cleanupSemantic`.
- **PDF Vault & PDF Viewer offline**: unduh PDF on-demand, drag-and-drop impor, viewer `pdfjs-dist` v6 dengan worker lokal, zoom, pencarian teks, text layer, dan statistik penyimpanan.
- **Import & Parse PDF ke Pasal**: parser struktur hukum Indonesia (`BAB`/`Bagian`/`Paragraf`/`Pasal` termasuk `27A`/`Ayat`/`Huruf`/`Angka`, pemisahan `BATANG TUBUH`/`PENJELASAN`), pratinjau & edit sebelum simpan ke SQLite + FTS5.
  - **Detektor "Pasal Bolong"**: peringatan lompatan nomor pasal, duplikasi, teks kosong/terpotong, dan penjelasan yatim yang dapat diklik untuk menyorot item.
  - **OCR offline untuk PDF hasil scan**: render halaman via pdfjs + `tesseract.js` dengan worker/core lokal dan model bahasa Indonesia di `BlawData/tessdata/ind.traineddata`. Mendukung pilihan rentang halaman, progres `Halaman X dari Y`, dan tombol Batal.

### Fitur Kuliah
- **Sitasi 1-Klik**: Teks Pasal saja, Pasal + Footnote, Footnote saja, dan Daftar Pustaka sesuai kaidah penulisan hukum Indonesia.
- **Highlight Multi-Warna & Catatan Kuliah Markdown** per pasal/peraturan, halaman Catatan Kuliah dengan filter warna/peraturan/folder dan lompat ke pasal.
- **Folder Mata Kuliah** + **Hapus PDF Folder Ini** tanpa menghapus teks pasal, relasi, catatan, atau highlight.
- **Kamus Istilah Hukum** dengan popup cepat (`Ctrl+Shift+K`) dan CRUD istilah pribadi.
- **Bank Putusan & Yurisprudensi**: identitas putusan MK/MA/PT/PN, fakta singkat, *ratio decidendi*, amar putusan, tag, tautan ke peraturan/pasal, FTS5, serta badge "N putusan terkait" di Legal Reader.

### Data, Keamanan & Rilis
- **Cari Online (opsional)** ke JDIH BPK dan peraturan.go.id melalui backend Rust `reqwest` (bebas CORS, CSP tetap ketat), dengan pratinjau metadata/status/relasi, simpan 1-klik, unduh PDF sekaligus, dan "Cek Status Online".
- **Backup & Restore `.zip`** di Pengaturan: checkpoint WAL SQLite, `manifest.json`, opsi menyertakan PDF, inspeksi arsip, staging restore anti-Zip Slip, backup pengaman otomatis ke `pre-restore-backup/`, dan penerapan saat aplikasi dibuka ulang.
- **Path data aman**: mode dev memakai `<proyek>/BlawData`; mode terinstal memakai `%LOCALAPPDATA%\com.blaw.app\BlawData` (tidak menulis ke Program Files), dengan dukungan folder penyimpanan kustom.
- **Ikon `B!`** baru (squircle biru elektrik), metadata Windows, CSP produksi untuk worker PDF & OCR lokal, serta code-splitting (chunk utama < 500 kB).
- **Pembersihan orphan rows** eksplisit untuk integritas SQLite meski `PRAGMA foreign_keys` tidak terkunci pada setiap koneksi pool.

---

## Catatan Penting

- **Lokasi data:** `%LOCALAPPDATA%\com.blaw.app\BlawData\` untuk versi terinstal. Semua data belajar tersimpan lokal; tidak ada telemetri.
- **OCR:** unduh **Paket Bahasa OCR Indonesia** sekali melalui tombol di dialog Parse PDF bila belum tersedia (± 1,1 MB). Setelah tersimpan di `tessdata/ind.traineddata`, OCR berjalan 100% offline. Kualitas OCR bergantung pada kejernihan hasil pindaian.
- **Restore:** setelah **Jadwalkan Restore**, tutup lalu buka ulang aplikasi agar database & PDF dipulihkan. Backup pengaman data lama otomatis dibuat di `pre-restore-backup/`.
- **Fitur online** bergantung pada ketersediaan dan markup portal JDIH; bila portal berubah, aplikasi menampilkan pesan Bahasa Indonesia yang jelas dan opsi **Buka di Browser**.
- Menghapus PDF hanya menghapus file fisik di `pdfs/` dan mereset kolom file di SQLite; teks pasal, relasi, catatan, highlight, dan putusan tetap utuh.

## Verifikasi Rilis

- `npx tsc --noEmit` — lolos
- `npm run build` — lolos, chunk utama `index` tetap di bawah 500 kB (OCR & PDF Viewer dimuat malas)
- `npm run test` — seluruh suite lolos: db, diff, pdf, citation, parser (termasuk Detektor Pasal Bolong), refs, relations
- `cargo test --manifest-path src-tauri/Cargo.toml` — 9 pengujian lolos (provider online, backup/restore & Zip Slip, OCR)
- `cargo check --manifest-path src-tauri/Cargo.toml` — lolos
- Installer **NSIS** dan **MSI** dibangun dengan `npm run tauri build`

Selamat belajar hukum! 🎓
