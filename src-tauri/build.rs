mod build_speech;

use std::{env, fs, path::Path, process::Command};

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=native/TimerNotifications.m");
        cc::Build::new().file("native/TimerNotifications.m").flag("-fobjc-arc").compile("epizen_notifications");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rerun-if-changed=native/ImageThumbs.m");
        cc::Build::new().file("native/ImageThumbs.m").flag("-fobjc-arc").compile("epizen_thumbs");
        println!("cargo:rustc-link-lib=framework=ImageIO");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
        // Link Apple compiler-rt so Objective-C @available checks resolve under ThinLTO.
        if let Ok(output) = Command::new("xcrun").args(["clang", "--print-runtime-dir"]).output()
            && output.status.success()
        {
            let dir = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            if !dir.is_empty() {
                println!("cargo:rustc-link-search=native={dir}");
                println!("cargo:rustc-link-lib=static=clang_rt.osx");
            }
        }
        println!("cargo:rerun-if-changed=native/MacCapture.m");
        cc::Build::new().file("native/MacCapture.m").flag("-fobjc-arc").compile("epizen_mac_capture");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=Carbon");
        let source = "native/LocalSpeech.swift";
        println!("cargo:rerun-if-changed={source}");
        println!("cargo:rerun-if-changed=build_speech.rs");
        println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
        let target = env::var("TARGET").expect("missing Rust target");
        let profile = env::var("PROFILE").unwrap_or_else(|_| "debug".to_owned());
        let developer_dir = env::var("DEVELOPER_DIR").unwrap_or_default();
        let arch = match target.as_str() {
            "aarch64-apple-darwin" => "arm64",
            "x86_64-apple-darwin" => "x86_64",
            _ => panic!("unsupported macOS target {target}"),
        };
        let folder = Path::new("target/speech-helper");
        fs::create_dir_all(folder).expect("create local speech build directory");
        let binary = folder.join(format!("epizen-local-speech-{target}"));
        let stamp_path = folder.join(format!("epizen-local-speech-{target}.stamp"));
        let source_bytes = fs::read(source).expect("read LocalSpeech.swift");
        let expected_stamp = build_speech::speech_helper_stamp(&source_bytes, &profile, arch, &developer_dir);
        if build_speech::needs_speech_rebuild(&binary, &stamp_path, &expected_stamp) {
            let opt_flag = build_speech::swift_opt_flag(&profile);
            let status = Command::new("xcrun")
                .args(["--sdk", "macosx", "swiftc", "-parse-as-library", opt_flag, "-target"])
                .arg(format!("{arch}-apple-macos13.0"))
                .arg(source)
                .arg("-o")
                .arg(&binary)
                .status()
                .expect("run swiftc from the installed macOS SDK");
            assert!(status.success(), "building local speech requires the macOS 26 SDK and Swift 6.2 or newer");
            fs::write(&stamp_path, format!("{expected_stamp}\n")).expect("write local speech stamp");
        }
    }
    tauri_build::build()
}
