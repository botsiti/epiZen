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
    const APP_COMMANDS: &[&str] = &[
        "assistant_connection",
        "assistant_models",
        "assistant_cancel",
        "assistant_read_note",
        "assistant_apply_note",
        "assistant_apply_calendar",
        "assistant_prepare_cover",
        "export_markdown",
        "assistant_set_key",
        "assistant_respond",
        "assistant_transcribe",
        "voice_connection",
        "voice_set_key",
        "vault_status",
        "pick_vault",
        "recent_vaults",
        "open_recent_vault",
        "create_vault",
        "relocate_vault",
        "list_files",
        "read_note",
        "read_base",
        "read_canvas_text",
        "create_base",
        "write_base",
        "write_note_scoped",
        "read_all_notes",
        "read_notes_batch",
        "bootstrap_workspace",
        "read_vault_nav_index",
        "update_nav_index_entries",
        "read_vault_notes_binary",
        "read_vault_snapshot",
        "read_image",
        "reveal_file",
        "reveal_folder",
        "open_external_url",
        "capture_pick_files",
        "capture_stage_file",
        "capture_discard_batch",
        "capture_commit_attachments",
        "capture_mark_committed",
        "capture_mark_failed",
        "capture_enrich_youtube",
        "save_expense_photo",
        "save_pasted_image",
        "open_vault_image",
        "trash_pasted_image",
        "save_media_cover",
        "create_note",
        "create_folder",
        "list_folders",
        "trash_note",
        "trash_note_with_edits",
        "rename_note",
        "reveal_note",
        "write_note",
        "lookup_json",
        "lookup_image",
        "fetch_image_into_vault",
        "apply_appearance",
        "get_appearance",
        "list_wallpapers",
        "choose_wallpaper",
        "remove_wallpaper",
        "get_settings",
        "update_settings",
        "reward_settings",
        "save_reward_settings",
        "guard_close",
        "close_now",
        "calendar_access",
        "calendar_request_access",
        "calendar_list",
        "calendar_catalog",
        "calendar_connect",
        "calendar_events",
        "calendar_import_events",
        "calendar_create",
        "calendar_update",
        "calendar_delete",
        "calendar_open_settings",
        "control_start",
        "control_reply",
        "control_stop",
        "connector_start",
        "project_catalog",
        "project_change",
        "project_inventory",
        "project_document",
        "project_reveal",
        "project_context",
        "project_transfer",
        "connector_stop",
        "connector_reply",
        "connector_setup_client",
        "prepare_timer_notifications",
        "open_notification_settings",
        "timer_notify",
        "take_break_response",
        "tray_publish",
        "tray_state",
        "tray_recording",
        "tray_command",
        "tray_open_main",
        "tray_hide",
        "tray_quit",
        "tray_test_show",
        "quick_entry_show",
        "quick_entry_hide",
        "quick_entry_state",
        "quick_entry_publish",
        "quick_entry_submit",
        "capture_list_pending",
        "capture_ack_pending",
        "get_global_capture_shortcut",
        "set_global_capture_shortcut",
        "begin_hotkey_capture",
        "end_hotkey_capture",
        "clip_list_pending",
        "clip_ack_pending",
        "clip_read_clipboard",
        "clip_commit_note",
        "platform_info",
        "mobile_vault_locations",
        "open_mobile_vault",
        "ensure_mobile_default_vault",
        "git_sync_status",
        "git_sync_connect",
        "git_sync_disconnect",
        "git_sync_pull",
        "git_sync_push",
        "git_sync_now",
    ];
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
