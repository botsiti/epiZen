# Releasing Epizen

Every delivered app version has a unique [Semantic Version](https://semver.org/), an immutable
`vMAJOR.MINOR.PATCH` tag and a GitHub Release with human-written notes and its production app.
Development and CI rebuilds do not consume versions. Never replace an already published binary.

While Epizen is in initial development, use a minor increment for a feature release (`0.2.0` →
`0.3.0`) and a patch increment for a compatible fix (`0.2.0` → `0.2.1`). State any breaking behavior
or migration explicitly. Once the product and its compatibility promises are stable, use `1.0.0`.

## Prepare a version

The macOS build uses the macOS 26 SDK and Swift 6.2 or later for the bundled on-device speech helper.
The main application retains its existing deployment target.

1. Run `npm run version:bump -- patch`, `minor`, or an explicit version such as `0.3.0`.
   This keeps npm, both lockfiles, Cargo and Tauri aligned. `npm run version:check` is part of the gate.
2. Write `releases/VERSION.md`: user-visible changes, compatibility, validation actually completed,
   and material known limitations. Update `CHANGELOG.md` and the README when needed.
3. Run the relevant tests, `npm run check:fast`, and the required desktop journeys. For a broad
   release, run `full-check.yml` on the exact pushed revision and inspect its screenshots.
   Build with `npm run tauri -- build --bundles app` and run `npm run smoke:local`. The local
   smoke check restores a demo note without showing a window or asking for permissions.
   The hosted release check launches the extracted archive normally. Never distribute
   the `e2e` feature or a WebDriver plugin.
4. Open a PR using the repository template. Wait for the latest revision's required `check` status,
   fix failures and merge. Tag the merged revision, not an unreviewed local working tree.

### Hosted desktop capacity

The full workflow normally runs on Apple silicon. If GitHub reports that hosted arm64
runners are unavailable, dispatch the full workflow on an Intel Mac with the same macOS
version. The build and all four WebdriverIO jobs must use the same architecture.

```sh
gh workflow run full-check.yml --ref "$(git branch --show-current)" -f macos_runner=macos-26-intel
```

Check the branch SHA, watch the entire run and inspect all four screenshot artifacts.
This choice has no effect on the required PR check or the universal release workflow.

## Publish

```sh
git switch main
git pull --ff-only
VERSION=$(node -p "require('./package.json').version")
git tag -a "v$VERSION" -m "Epizen $VERSION"
git push origin "v$VERSION"
```

The release workflow verifies the tag, version and merged commit, then runs the fast gate.
It builds both macOS architectures with normal production features and combines the Swift
speech helpers into the universal app. Packaging verifies the bundle version, architectures,
entitlements and signatures. The hosted runner checks the checksum, extracts the actual ZIP
and opens a temporary demo-vault copy using the extracted app before publishing.

### Build a universal archive

Install both Rust targets on the build Mac and use the macOS SDK and Swift version listed above.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm run release:build
npm run release:package -- src-tauri/target/universal-apple-darwin/release/bundle/macos/Epizen.app
(cd release-artifacts && shasum -a 256 -c SHA256SUMS)
```

For a single-architecture local build, pass its app path to the same packaging command.
Use `--output` with a fresh project-local folder for repeated packaging checks.

### Developer ID and notarization

The release job accepts these GitHub Actions secrets for Apple notarization outside the
Mac App Store. Keep the signing identity and certificate dedicated to an authorized release.
[Tauri macOS signing](https://v2.tauri.app/distribute/sign/macos/)

- `APPLE_SIGNING_IDENTITY` holds the full Developer ID Application identity.
- `APPLE_CERTIFICATE` holds its base64-encoded PKCS#12 certificate and private key.
  `APPLE_CERTIFICATE_PASSWORD` unlocks the export.
- `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` supply the Apple account,
  app-specific password and developer team for notarization.

When credentials are configured, Tauri signs and notarizes the app. Packaging verifies the
stapled ticket and runs Gatekeeper assessment. It preserves the signature on the bundled app.
With all credentials absent the job produces the existing ad-hoc build and labels the download
accordingly. A partially configured signing job fails before publication. Watch the release
workflow and verify the published ZIP and checksum.

## Branding and rollback

`assets/branding/epizen.png` is the supplied master logo. The macOS icon set, sidebar icon, README
and repository social preview all derive from it. Keep the functional menu-bar timer dial.

Keep the previous installed app until its replacement is verified. Remove that local backup
after verification when the user requests cleanup; published releases remain available for rollback.
Roll back to a previous GitHub Release or
revert the feature PR and build a new patch release. Never overwrite user notes during rollback.
