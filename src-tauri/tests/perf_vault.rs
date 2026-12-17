//! Disposable synthetic 5,000-note vault microbenchmark.
//! Run with:
//! `cargo test --manifest-path src-tauri/Cargo.toml --release --locked --test perf_vault -- --ignored --nocapture`

use epizen_lib::{NoteEdit, Settings, Vault};
use serde_json::{Map, Value, json};
use std::fs;
use std::time::Instant;

fn make_5k_vault() -> (tempfile::TempDir, Vault, Vec<NoteEdit>) {
    let dir = tempfile::tempdir().expect("temp vault");
    let body_pad = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. [[Topic]] #tag/focus\n".repeat(45);
    for folder in 0..50 {
        let sub = dir.path().join(format!("Folder-{folder:02}"));
        fs::create_dir_all(&sub).unwrap();
        for item in 0..100 {
            let idx = folder * 100 + item;
            let content = if idx < 50 {
                format!("# Note {idx}\n\nLinks to [[Hub]] in context.\n\n{body_pad}")
            } else {
                format!("# Note {idx}\n\n{body_pad}")
            };
            fs::write(sub.join(format!("Note-{idx:04}.md")), content).unwrap();
        }
    }
    fs::write(dir.path().join("Hub.md"), "# Hub\n\nCentral index note.\n").unwrap();
    let vault = Vault::open(dir.path()).unwrap();
    let edits: Vec<NoteEdit> = (0..50)
        .map(|idx| {
            let folder = idx / 100;
            let path = format!("Folder-{folder:02}/Note-{idx:04}.md");
            let expected = vault.read_note(&path).unwrap();
            let text = expected.replace("[[Hub]]", "[[Hub Renamed]]");
            NoteEdit { path, expected, text }
        })
        .collect();
    (dir, vault, edits)
}

#[test]
#[ignore = "synthetic 5,000-note benchmark; run explicitly in --release"]
fn bench_5k_vault_backend_paths() {
    let (_dir, vault, edits) = make_5k_vault();

    // 1. Snapshot (5,001 notes, ~20 MB)
    let t0 = Instant::now();
    let snap = vault.snapshot().unwrap();
    let snap_cold_ms = t0.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(snap.notes.len(), 5001);

    let t1 = Instant::now();
    let snap2 = vault.snapshot().unwrap();
    let snap_warm_ms = t1.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(snap2.notes.len(), 5001);

    // 2. Single write_note latency (20 saves -> p50 / p99)
    let mut write_samples = Vec::with_capacity(20);
    let mut current = vault.read_note("Folder-01/Note-0100.md").unwrap();
    for i in 0..20 {
        let next = format!("{current}Edit {i}\n");
        let start = Instant::now();
        vault.write_note("Folder-01/Note-0100.md", &next, &current).unwrap();
        write_samples.push(start.elapsed().as_secs_f64() * 1000.0);
        current = next;
    }
    write_samples.sort_by(|a, b| a.total_cmp(b));
    let write_p50 = write_samples[write_samples.len() / 2];
    let write_p99 = *write_samples.last().unwrap();

    // 3. Multi-file rename_note_and_links (50 backlinks)
    let t_rename = Instant::now();
    vault
        .rename_note_and_links("Hub.md", "Hub Renamed.md", "# Hub\n\nCentral index note.\n", &edits)
        .unwrap();
    let rename_50_ms = t_rename.elapsed().as_secs_f64() * 1000.0;

    // 4. Settings::update & Settings::load (20 updates + 1000 cached reads)
    let cfg_dir = tempfile::tempdir().unwrap();
    let settings = Settings::new(cfg_dir.path());
    let mut settings_samples = Vec::with_capacity(20);
    for i in 0..20 {
        let mut patch = Map::new();
        patch.insert("counter".into(), json!(i));
        let start = Instant::now();
        settings.update(patch).unwrap();
        settings_samples.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    settings_samples.sort_by(|a, b| a.total_cmp(b));
    let settings_p50 = settings_samples[settings_samples.len() / 2];
    let settings_p99 = *settings_samples.last().unwrap();

    let t_reads = Instant::now();
    for _ in 0..1000 {
        let loaded = settings.load();
        assert_eq!(loaded.get("counter"), Some(&Value::from(19)));
    }
    let settings_1k_reads_ms = t_reads.elapsed().as_secs_f64() * 1000.0;

    println!("=== 5,000-Note Backend Benchmark (release) ===");
    println!("Vault::snapshot() cold:          {snap_cold_ms:.2} ms (5,001 notes)");
    println!("Vault::snapshot() warm:          {snap_warm_ms:.2} ms (5,001 notes)");
    println!("Vault::write_note() p50 / p99:   {write_p50:.2} ms / {write_p99:.2} ms");
    println!("Vault::rename(50 backlinks):     {rename_50_ms:.2} ms");
    println!("Settings::update() p50 / p99:    {settings_p50:.2} ms / {settings_p99:.2} ms");
    println!("Settings::load() x1000 cached:   {settings_1k_reads_ms:.2} ms ({:.4} ms/read)", settings_1k_reads_ms / 1000.0);
}
