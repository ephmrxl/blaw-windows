# Blaw! v1.1.0 — Perbaikan Build & Rilis

Rilis ini memperbaiki error build frontend dan backend Rust, lalu menyiapkan installer Windows v1.1.0.

## Aset Instalasi

| Berkas | Keterangan |
|---|---|
| `Blaw_1.1.0_x64-setup.exe` | Installer **NSIS** (disarankan untuk pemasangan cepat) |
| `Blaw_1.1.0_x64_en-US.msi` | Installer **MSI** (Windows Installer) |

**Persyaratan:** Windows 10/11 (x64) dengan Microsoft Edge WebView2.

## Perbaikan

- Build frontend kembali lolos: navigasi `/home` yang rusak dihapus, `OnlineSearchView` dipulihkan, dan stage `quality-warning` yang tidak memiliki tampilan diperbaiki.
- Parser hukum kembali bisa dikompilasi: pola running header dipulihkan, pembersihan header/footer OCR digabung ke satu alur, dan parameter tak terpakai dihapus.
- Ekstraksi PDF kini memfilter `TextMarkedContent` sebelum memproses item teks.
- Backend online Rust diperbaiki: sintaks daftar bulan, field `type` JSON, encoding query Pasal.id, tipe tanggal/status, dan test provider.
- Test parser berbasis assertion dipulihkan; seluruh test frontend dan Rust lolos.
- Versi aplikasi dinaikkan ke `1.1.0` pada `package.json`, `Cargo.toml`, dan `tauri.conf.json`.

## Catatan

- Halaman Beranda (`HomePage`) yang belum lengkap dihapus dari navigasi; fitur ini dapat dikerjakan ulang pada rilis berikutnya.
- Provider online bergantung pada ketersediaan portal JDIH/Pasal.id.
