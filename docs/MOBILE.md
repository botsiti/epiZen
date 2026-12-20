# Epizen Mobile (iOS & Android)

Epizen Mobile shares the same audited Rust vault backend (`src-tauri`) and React + CodeMirror frontend (`src`) as Epizen Desktop, paired with a touch-first mobile shell (`src/components/mobile/`) and pure-Rust GitHub Git sync (`src-tauri/src/git_sync.rs`).

## Architecture Overview

- **Shared Rust Core (`src-tauri`):** Compiles as `staticlib` / `cdylib` / `rlib` with `#[cfg_attr(mobile, tauri::mobile_entry_point)]`. Desktop-only modules (`tray`, `quick_entry`, `local_socket`, `connector`, `control`, `window_display`, `menu`, `eventkit`) are compiled out on mobile and replaced with mobile-safe IPC stubs.
- **Vault Sync & Storage:**
  - **GitHub Git Sync:** Pure-Rust HTTPS client (`reqwest` + `rustls` + `sha2`, zero C `libgit2` / OpenSSL cross-compile dependencies) strictly allowlisted to `api.github.com`. Personal Access Tokens are stored outside the vault directory, and concurrent edits are always preserved as `Note (conflict YYYY-MM-DD-HHmm).md`.
  - **Local Folder & iCloud Drive:** Mobile launches with an on-device Documents vault (`Epizen Vault`) and supports switching to discovered local or iCloud Drive folders via **More -> Vault Sync & Storage**.
- **Touch-First Mobile Shell:** Automatically active on iOS/Android targets and narrow touch viewports (`< 768px`), featuring a 5-tab bottom bar (`Today`, `Periodic`, `+`, `Notes`, `More`), horizontal swipe navigation for Daily/Weekly/Monthly periodic notes, and a `visualViewport`-aware sticky Markdown formatting toolbar. Desktop viewports (`>= 768px`) remain unchanged.

## Prerequisites

### iOS (macOS host)
- Xcode with iOS Simulator runtime installed
- `xcodegen` (`brew install xcodegen`) and `cocoapods` (`brew install cocoapods`)
- Rust targets:
  ```sh
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim
  ```

### Android (Linux or macOS host)
- JDK 21 (`JAVA_HOME`)
- Android SDK (`ANDROID_HOME`) with Platform 36, Build-Tools 36, and NDK 28+ (`NDK_HOME`)
- Rust targets:
  ```sh
  rustup target add aarch64-linux-android x86_64-linux-android
  ```

## Building & Verifying

### iOS Simulator
```sh
npm run mobile:ios:sim
```
This initializes `src-tauri/gen/apple` if absent, applies `src-tauri/mobile/ios/Info.plist.overlay.json` (`LSSupportsOpeningDocumentsInPlace`, `UIFileSharingEnabled`, iCloud Drive container metadata, `epizen://` URL scheme, dark UI) and dark `LaunchScreen.storyboard` (`#121416`), builds `libepizen_lib.a` for `aarch64-apple-ios-sim`, and produces `src-tauri/target/ios-sim-derived/Build/Products/debug-iphonesimulator/Epizen.app`.

To install and launch on a booted iOS Simulator:
```sh
xcrun simctl boot "iPhone 17"
xcrun simctl install booted src-tauri/target/ios-sim-derived/Build/Products/debug-iphonesimulator/Epizen.app
xcrun simctl launch booted dev.epizen.desktop
```

### Android Debug APK
```sh
export JAVA_HOME=/path/to/jdk-21
export ANDROID_HOME=/path/to/Android/Sdk
export NDK_HOME="$ANDROID_HOME/ndk/<ndk-version>"
npm run mobile:android:apk
```
This initializes `src-tauri/gen/android` if absent, applies `src-tauri/mobile/android/` (`epizen://` deep-link intent filter, edge-to-edge dark theme `#121416`, launcher icons), and produces a debug APK under `src-tauri/gen/android/app/build/outputs/apk/`.

Install on a connected device or emulator:
```sh
adb install -r src-tauri/gen/android/app/build/outputs/apk/arm64/debug/app-arm64-debug.apk
```

## Distribution Follow-Up (Signing & Stores)
- **iOS Device / TestFlight / App Store:** Set `APPLE_DEVELOPMENT_TEAM` in your local environment (never commit personal team IDs), configure an iCloud container entitlement in Xcode Signing & Capabilities, and run `npx tauri ios build`.
- **Android Release / Play Store:** Configure a release keystore via `key.properties` (outside git) and build an AAB with `npx tauri android build --aab`.
