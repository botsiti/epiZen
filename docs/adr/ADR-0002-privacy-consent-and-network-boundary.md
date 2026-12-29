# ADR-0002: Pre-Send AI & Cloud Audio Consent, Local-First Defaults, Privacy Manifest, and Single-Boundary Network Routing

## Status
Accepted

## Context
Epizen is built around local-first, Obsidian-compatible Markdown vaults with zero Epizen-managed accounts, hosted cloud, or telemetry. As optional capabilities grew to include Inline Synthesis, cloud speech transcription, YouTube capture enrichment, and pure-Rust GitHub vault sync (introduced in [ADR-0001](ADR-0001-tauri-mobile-architecture.md)), runtime defaults, user disclosures, and network routing boundaries needed to stay strictly aligned and verifiable:
- Inline Synthesis can gather multi-note vault context before contacting OpenAI API or consumer ChatGPT via Codex CLI.
- Voice dictation could previously fall back to cloud transcription for OpenAI accounts when no explicit voice provider was saved, and cloud audio uploads lacked recipient/model-scoped first-use consent.
- Apple platforms require accurate usage descriptions (`Info.plist`) and a bundled `PrivacyInfo.xcprivacy` manifest.
- `src-tauri/src/git_sync.rs` constructed its own `reqwest::Client` rather than routing through `src-tauri/src/net.rs`.
- YouTube capture enrichment (`fetchYoutubeMetadata`) defaulted on rather than opt-in.

## Decision
1. **Pre-send consent gate for Inline Synthesis (`src/lib/synthesisSettings.ts`, `src/components/editor/InlineSynthesisBar.tsx`, `src/components/settings/SynthesisSettings.tsx`, `src/components/settings/SettingsScreen.tsx`, `src/App.tsx`):**
   - Gate every Inline Synthesis send trigger (presets, `Synthesize` button, `Enter` submit) on first use and on provider switches behind an explicit opt-in modal before invoking `assistant_connection` or `assistant_respond`.
   - Clearly distinguish **OpenAI API** (`api.openai.com`, `store: false`, separately billed API key) from **Consumer ChatGPT via Codex CLI** (`codex exec --ephemeral`, where Epizen cannot enforce OpenAI API `store: false` and consumer ChatGPT privacy/training settings apply), and link official privacy policies.
   - Disclose the actual period-specific multi-note scope before sending: the active note (including journal/daily fields), periodic Daily notes (**up to 7 Daily notes** for Daily/Weekly notes or Distill, or **Daily notes across the entire active month** up to 31 days within the token budget for Monthly notes), and linked neighborhood notes, alongside the concrete source/token summary for the current request.
   - Keep synthesis consent strictly owned by immediate consent/provider actions (`saveSynthesisConsent`, `resetSynthesisConsent`, `saveReviewSettings`) so debounced `SettingsScreen` autosaves can never resurrect revoked consent across disable, provider switch, switch back, reset, or reload.
2. **Local-first voice dictation default & recipient/model-scoped cloud audio consent (`src-tauri/src/assistant.rs`, `src-tauri/src/assistant/voice.rs`, `src/lib/assistant/voice.ts`, `src/lib/assistant/types.ts`, `src/components/useVoice.ts`, `src/components/language/PracticeStudio.tsx`, `src/components/language/VoicePreferences.tsx`):**
   - Missing or omitted voice preferences always fall back to `VoiceProvider::Local` (on-device macOS Speech Recognition), even when text review/synthesis uses OpenAI API; explicit user choices are retained.
   - Gate cloud audio uploads (up to 20 MB per recording) in both UI and native Rust (`resolve_transcription_route` / `require_cloud_consent`) behind explicit first-use consent naming the actual recipient.
   - Bind OpenRouter cloud audio consent to the exact selected transcription model (upstream provider) in both TypeScript and Rust, invalidating unscoped or stale-model grants and re-prompting before upload whenever the OpenRouter model changes.
3. **Accurate Apple privacy disclosures & bundled `PrivacyInfo.xcprivacy` (`src-tauri/Info.plist`, `src-tauri/PrivacyInfo.xcprivacy`, `src-tauri/tauri.conf.json`, `scripts/mobile-ios-sim.mjs`, `scripts/package-release.mjs`):**
   - `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` accurately state that audio is transcribed on-device by default and only uploaded when the user explicitly selects and consents to OpenAI or OpenRouter.
   - Bundle `src-tauri/PrivacyInfo.xcprivacy` (`NSPrivacyTracking = false`, empty `NSPrivacyCollectedDataTypes`, Required Reason APIs `FileTimestamp`, `SystemBootTime`, and `UserDefaults`) into macOS `Contents/Resources/` via `tauri.conf.json` (verified by `scripts/package-release.mjs`) and stage it into `epizen_iOS/PrivacyInfo.xcprivacy` **before** `xcodegen generate` in `scripts/mobile-ios-sim.mjs` (verifying both `project.pbxproj` resource registration and the built iOS `.app`).
4. **Single network boundary for GitHub vault sync (`src-tauri/src/net.rs`, `src-tauri/src/git_sync.rs`):**
   - Route all GitHub API and single-hop tarball requests through `Net::github_api_send` and `Net::github_tarball_send` in `src-tauri/src/net.rs`, removing direct `reqwest::Client` construction from `git_sync.rs` while preserving HTTPS-only enforcement, 10s connect / 30s request timeouts, `Policy::none()` redirects, strict `api.github.com` / `codeload.github.com` allowlists, `Authorization` stripping on `codeload.github.com` redirects, and refusal of second redirects inside `net.rs`.
5. **Opt-in YouTube capture enrichment default (`src/lib/capturePreferences.ts`, `src-tauri/src/settings.rs`):**
   - Default `fetchYoutubeMetadata` to `false` in both TypeScript and Rust so saving a YouTube link stays offline unless explicitly opted in under Settings → Captures.

## Consequences
- All app-owned HTTPS clients live exclusively in `src-tauri/src/net.rs`.
- New and upgraded vaults stay local/on-device by default without silent cloud note, audio, or YouTube metadata transmission, and user consent cannot be silently restored by debounced settings saves or reused across different recipients/OpenRouter models.
- Storing these cross-cutting privacy and network boundary decisions in `docs/adr/ADR-0002-privacy-consent-and-network-boundary.md` keeps them alongside `ADR-0001` without conflicting with desktop workspace ADRs in `docs/desktop-workspace-decisions.md`.
