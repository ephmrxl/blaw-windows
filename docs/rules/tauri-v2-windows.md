\# Rule: Tauri v2 \& Windows Desktop



1\. Use Tauri v2 plugins only (`@tauri-apps/plugin-sql`, `@tauri-apps/plugin-fs`, `@tauri-apps/plugin-http`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`). Never use Tauri v1 `@tauri-apps/api/fs` or v1 `tauri.conf.json`.

2\. Register every required file, HTTP, dialog, SQL, and window permission explicitly in `src-tauri/capabilities/default.json`.

3\. Put Windows-only crates (such as `window-vibrancy`) in `src-tauri/Cargo.toml` under `\[target.'cfg(windows)'.dependencies]` and gate usage with `#\[cfg(target\_os = "windows")]`.

4\. Provide a clean fallback when Mica is unavailable on Windows 10 (Acrylic or solid blue-tinted surface).

5\. When using a custom titlebar (`decorations: false`), keep `data-tauri-drag-region` working and wire minimize, maximize, and close buttons cleanly.

6\. Run PDF downloads, hashing, and parsing off the UI thread so animations remain smooth.

