#[path = "../build_speech.rs"]
mod build_speech;

use std::fs;
use tempfile::tempdir;

#[test]
fn sha256_matches_standard_vectors() {
    assert_eq!(
        build_speech::sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        build_speech::sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn skips_recompilation_only_when_binary_and_stamp_match_inputs() {
    let dir = tempdir().expect("tempdir");
    let binary = dir.path().join("epizen-local-speech-aarch64-apple-darwin");
    let stamp = dir.path().join("epizen-local-speech-aarch64-apple-darwin.stamp");
    let source = b"import Speech\n";

    let debug_arm64 = build_speech::speech_helper_stamp(source, "debug", "arm64", "");
    assert_eq!(build_speech::swift_opt_flag("debug"), "-Onone");
    assert_eq!(build_speech::swift_opt_flag("release"), "-O");

    // Missing binary always rebuilds, even if a stamp file exists.
    fs::write(&stamp, format!("{debug_arm64}\n")).expect("write stamp");
    assert!(build_speech::needs_speech_rebuild(&binary, &stamp, &debug_arm64));

    // Existing binary + matching stamp skips swiftc.
    fs::write(&binary, b"fake-macho").expect("write binary");
    assert!(!build_speech::needs_speech_rebuild(&binary, &stamp, &debug_arm64));

    // Modifying LocalSpeech.swift invalidates the stamp and triggers rebuild.
    let modified_source = build_speech::speech_helper_stamp(b"import Speech\n// edit\n", "debug", "arm64", "");
    assert_ne!(modified_source, debug_arm64);
    assert!(build_speech::needs_speech_rebuild(&binary, &stamp, &modified_source));

    // Switching from debug to release invalidates the stamp so release uses -O.
    let release_arm64 = build_speech::speech_helper_stamp(source, "release", "arm64", "");
    assert_ne!(release_arm64, debug_arm64);
    assert!(build_speech::needs_speech_rebuild(&binary, &stamp, &release_arm64));

    // Switching target architecture or DEVELOPER_DIR also triggers rebuild.
    let debug_x86 = build_speech::speech_helper_stamp(source, "debug", "x86_64", "");
    assert_ne!(debug_x86, debug_arm64);
    assert!(build_speech::needs_speech_rebuild(&binary, &stamp, &debug_x86));

    let custom_sdk = build_speech::speech_helper_stamp(source, "debug", "arm64", "/Applications/Xcode.app/Contents/Developer");
    assert_ne!(custom_sdk, debug_arm64);
    assert!(build_speech::needs_speech_rebuild(&binary, &stamp, &custom_sdk));
}
