# ADR-0001: Tauri 2 Shared-Core Mobile Architecture and Pure-Rust Git Sync

## Status
Accepted

## Context
Epizen is built with a Rust backend (`src-tauri`) that owns vault confinement, atomic Markdown writes, frontmatter/media safety, and settings, paired with a React + CodeMirror frontend (`src`). Extending Epizen to iOS and Android requires:
- Keeping desktop macOS behavior and verification gates completely intact.
- Reusing the audited Rust vault and domain logic instead of maintaining separate Swift/Kotlin ports.
- Supporting mobile vault storage across local Documents, iCloud Drive containers, and Git repositories without fragile native C cross-compilation.

## Decision
1. **Single Tauri 2 codebase for desktop and mobile:**
   - Enable `crate-type = ["staticlib", "cdylib", "rlib"]` in `src-tauri/Cargo.toml` and `#[cfg_attr(mobile, tauri::mobile_entry_point)]` in `src-tauri/src/lib.rs`.
   - Gate desktop-only crates (`tray-icon`, `xattr`) and desktop-only modules (`tray`, `quick_entry`, `local_socket`, `connector`, `control`, `window_display`, `menu`, `eventkit`) behind desktop `cfg` predicates while registering mobile-safe IPC stubs so the shared frontend invokes one consistent command contract.
2. **Pure-Rust GitHub Git sync (`src-tauri/src/git_sync.rs`):**
   - Implement GitHub repository connect, pull, and push over HTTPS (`api.github.com` allowlist) using the existing `reqwest` + `rustls` + `sha2` stack rather than linking C `libgit2` + OpenSSL across iOS/Android ABIs.
   - Preserve user prose unconditionally by writing conflict copies (`Note (conflict YYYY-MM-DD-HHmm).md`) whenever local and remote versions diverge.
   - Store credentials outside the vault directory (never inside Markdown files or vault config).
3. **Touch-first Mobile Shell (`src/components/mobile/`):**
   - Render a dedicated touch-first mobile shell on mobile targets (`isMobile`) or narrow touch viewports (`< 768px`) with safe-area insets, 44pt+ touch targets, a 5-tab bottom navigation bar (`Today`, `Periodic`, `+`, `Notes`, `More`), and a `visualViewport`-aware sticky Markdown formatting toolbar, leaving desktop viewports (`>= 768px`) unchanged.

## Consequences
- One repository and one test suite verify vault safety across desktop, iOS, and Android.
- Zero C/OpenSSL cross-compilation friction for `aarch64-apple-ios`, `aarch64-apple-ios-sim`, `aarch64-linux-android`, and `x86_64-linux-android`.
- Native platform features (iOS App Store signing/TestFlight, Android Play Store release signing, native iOS/Android share sheets) can layer incrementally without re-architecting the core.
