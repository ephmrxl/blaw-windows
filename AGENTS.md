# AGENTS.md — Blaw! (Windows Desktop Legal Study App)

## Project Overview
**Blaw!** is a personal, 100% local-first (offline-capable) Windows desktop application designed to help an Indonesian law student study, search statutory regulations (peraturan perundang-undangan), track repealed/amended articles with visual diffs, read/download official PDFs, and speed up legal coursework.
- **Target OS:** Windows 10/11 (x64)
- **App UI Language:** Bahasa Indonesia
- **App Identity:** Name `Blaw!`, icon `B!` (bold geometric white text on electric blue squircle)

## Mandatory Rule Files
Before modifying any module, read the corresponding rule file first:
- Rust / Tauri config / Windows window / file access -> `docs/rules/tauri-v2-windows.md`
- React UI / Sidebar / Blue theme / Scaling / Motion -> `docs/rules/blaw-ui-motion.md`
- Indonesian law parsing / Diff Viewer / Citations -> `docs/rules/indo-legal-parser.md`
- SQLite schema / FTS5 queries / Migrations -> `docs/rules/sqlite-fts5.md`

## Tech Stack (Locked)
- **Desktop Shell:** Tauri v2 (Rust backend)
- **Frontend:** React + TypeScript + Vite
- **Styling & Components:** Tailwind CSS v4 + `shadcn/ui` + `lucide-react`
- **Motion / Animations:** `motion` (formerly Framer Motion — use `motion/react`)
- **PDF Viewing:** `pdfjs-dist` (PDF.js)
- **Legal Text Diffing:** `diff-match-patch`
- **Local Database & Search:** SQLite + FTS5 via `@tauri-apps/plugin-sql`
- **File & Network Access:** `@tauri-apps/plugin-fs`, `@tauri-apps/plugin-http`, `@tauri-apps/plugin-dialog`
- **Windows Visuals:** `window-vibrancy` (Mica/Acrylic — Windows only)

## Local-First Windows Rules
1. **Verify APIs before coding:** Always follow Tauri v2, Tailwind v4, `shadcn/ui`, and `motion/react` APIs; never use deprecated Tauri v1 calls or legacy config schemas.
2. **Windows-safe Rust compilation:** Wrap Windows-only crates and calls (e.g., `window-vibrancy`, Win32 APIs) under `[target.'cfg(windows)'.dependencies]` and `#[cfg(target_os = "windows")]` with safe fallbacks for Windows 10.
3. **Local Data Paths:** Use `./BlawData/blaw.db` and `./BlawData/pdfs/` in dev/local testing, and support changing the storage root at runtime. Keep `BlawData/pdfs/` in `.gitignore`. Include a deterministic seed script for sample Indonesian regulations.

## Core Functional Requirements
- **Fast Search & Command Palette (`Ctrl+K`):** Instant FTS5 search across regulation titles, numbers, years, article numbers, article text, explanations, and legal Latin/Dutch glossary.
- **Regulation Status Badges:**
  - `Berlaku` (Green)
  - `Diubah Sebagian` (Amber/Orange)
  - `Dicabut` (Red)
  - `Terdampak Putusan MK` (Purple)
- **Legal Diff Viewer:** Side-by-side and inline diff using `diff-match-patch` showing removed text (red strikethrough) vs added text (green highlight) with direct links to amending regulations.
- **On-Demand PDF Vault & Viewer:** Download official PDFs on demand into the local folder, drag-and-drop import, in-app PDF.js viewer with zoom/search, plus storage usage indicator and per-semester PDF cleanup (deleting PDFs keeps parsed text and notes intact).
- **Split-View Workspace:** Resizable dual-pane view (e.g., PDF Viewer on left + Diff Viewer or Study Notes on right).
- **Coursework Helpers:** 1-click copy article with Indonesian legal citation (footnote + bibliography), multi-color article highlights, personal notes per regulation/article, course folders (folder mata kuliah), and quick legal glossary popup.

## UI/UX Non-Negotiables
- **Blue Palette:** Primary `#2563EB`, Accent `#38BDF8`, Light Surface `#F8FAFC`, Light Sidebar `#EFF6FF`, Dark Surface `#0B1120`, Dark Card `#1E293B`.
- **Collapsible Left Navbar (`Ctrl+B`):** Smoothly expands (`15rem`) and collapses (`4rem` icon-only with tooltips).
- **Dynamic UI Scaling:** Global UI scale slider (`80%`–`130%`) + shortcuts (`Ctrl++`, `Ctrl+-`, `Ctrl+0`) using root `rem` scaling, plus a separate reading font-size control for legal articles.
- **Fluid Non-Stiff Motion:** Spring physics transitions (`180–250ms`), smooth micro-interactions, never linear/janky.

## Verification Checklist
Before finishing any task, verify:
1. `npx tsc --noEmit` (or `npm run typecheck`) and lint pass with zero errors.
2. Unit tests for parser, diff, citation, and DB logic pass.
3. `cargo check --manifest-path src-tauri/Cargo.toml` passes without errors.