//! Reads the whole demo vault through the code the app uses, on a copy, and checks
//! that nothing on disk changed. Tests never open demo-vault/ itself.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use epizen_lib::{FileKind, NoteEdit, Settings, Vault, store_image};
use tempfile::TempDir;

fn copy_of_demo_vault() -> (TempDir, PathBuf) {
    let original = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
    let dir = tempfile::tempdir().unwrap();
    let copy = dir.path().join("demo-vault");
    copy_dir(&original, &copy);
    (dir, copy)
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// Every file under `root`, hidden ones included, with its bytes.
fn snapshot(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut files = BTreeMap::new();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
            } else {
                let bytes = fs::read(&path).unwrap();
                files.insert(path.strip_prefix(root).unwrap().to_path_buf(), bytes);
            }
        }
    }
    files
}

#[test]
fn reading_every_note_and_image_changes_nothing() {
    let (_dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);

    let vault = Vault::open(&copy).unwrap();
    fs::create_dir(copy.join("Empty folder")).unwrap();
    let loaded = vault.snapshot().unwrap();
    assert_eq!(loaded.files, vault.list_files().unwrap());
    assert_eq!(loaded.folders, vault.list_folders().unwrap());
    assert!(loaded.folders.contains(&"Empty folder".to_owned()));
    assert_eq!(loaded.notes, vault.read_all_notes().unwrap());
    for file in loaded.files {
        match file.kind {
            FileKind::Note => assert!(!vault.read_note(&file.path).unwrap().is_empty()),
            FileKind::Image => assert!(!vault.read_image(&file.path).unwrap().is_empty()),
            FileKind::Base => assert!(!vault.read_base(&file.path).unwrap().is_empty()),
            FileKind::Attachment => assert!(vault.file_path(&file.path).unwrap().is_file()),
        }
    }

    assert_eq!(snapshot(&copy), before, "reading the vault changed a file");
}

#[test]
fn saving_and_retrying_xp_settings_never_changes_the_demo_vault() {
    let (dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);
    let root = copy.canonicalize().unwrap().to_string_lossy().into_owned();
    let settings = Settings::new(dir.path().join("isolated-config"));
    let value = serde_json::json!({"version":1,"id":"demo","policies":[{"id":"initial"}]});
    assert_eq!(settings.save_reward_settings(&root, 0, &value).unwrap(), 1);
    assert_eq!(settings.save_reward_settings(&root, 0, &value).unwrap(), 1);
    assert_eq!(snapshot(&copy), before);
}

#[test]
fn lists_the_demo_vault() {
    let (_dir, copy) = copy_of_demo_vault();
    let files = Vault::open(&copy).unwrap().list_files().unwrap();
    let count = |prefix: &str, kind: FileKind| {
        files
            .iter()
            .filter(|file| file.kind == kind && file.path.starts_with(prefix))
            .filter(|file| !file.path.rsplit('/').next().unwrap().starts_with("00."))
            .count()
    };

    assert_eq!(count("Calendar/2026/days 2026/", FileKind::Note), 60);
    assert_eq!(count("Rating/music/", FileKind::Note), 20);
    assert_eq!(count("Rating/music/_attachments/", FileKind::Image), 20);
    assert_eq!(count("Rating/books/", FileKind::Note), 6);
    assert_eq!(count("Rating/books/_attachments/", FileKind::Image), 6);
    assert_eq!(count("Rating/podcasts/", FileKind::Note), 4);
}

#[test]
fn creating_and_editing_a_base_changes_only_that_file_in_a_demo_copy() {
    let (_dir, copy) = copy_of_demo_vault();
    let mut expected = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();
    let path = "Rating/music/Albums.base";
    let source = "# Obsidian base\r\nfilters: 'file.ext == \"md\"'\r\nviews:\r\n  - type: table\r\n    name: Albums\r\n    order: [file.name, Artist, rating]\r\n";
    vault.create_base(path, source).unwrap();
    expected.insert(PathBuf::from(path), source.as_bytes().to_vec());
    assert_eq!(snapshot(&copy), expected);
    vault.write_base(path, source, source).unwrap();
    assert_eq!(snapshot(&copy), expected);
    let cards = source.replace("type: table", "type: cards");
    vault.write_base(path, &cards, source).unwrap();
    expected.insert(PathBuf::from(path), cards.as_bytes().to_vec());
    assert_eq!(snapshot(&copy), expected);
    assert!(vault.write_base(path, "stale", source).is_err());
    assert!(vault.create_base(path, "replacement").is_err());
    assert_eq!(snapshot(&copy), expected);
}

/// What the library's Add does, through the same calls: the cover first, then the note. On a
/// copy of the demo vault it adds exactly those two files and changes nothing else.
#[test]
fn adding_an_album_writes_its_cover_and_its_note_and_nothing_else() {
    let (_dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();

    // The lookup's cover is a PNG, though asked for as .jpg: it is saved as what it is.
    let png = include_bytes!("../../test/fixtures/lookup/cover-1.png");
    let cover = store_image(&vault, "Rating/music/_attachments/dog-man-star.jpg", png).unwrap();
    assert_eq!(cover, "Rating/music/_attachments/dog-man-star.png");
    let note = "---\nArtist: Suede\nYear: 1994\nlistened: 2026-10-07\ngenre:\n  - britpop\n  - glam rock\n  - art rock\nrating: 86\nfavorite tracks:\n---\n[[00. Music 2026 MOC|music 2026]]\n\n![[dog-man-star.png|240]]\n";
    let path = "Rating/music/Dog Man Star.md";
    vault.create_note(path, note).unwrap();

    let mut after = snapshot(&copy);
    assert_eq!(after.remove(Path::new(&cover)).unwrap(), png);
    assert_eq!(after.remove(Path::new(path)).unwrap(), note.as_bytes());
    assert_eq!(after, before, "only the new note and its cover may differ");

    // Adding it again replaces neither.
    assert!(vault.create_note(path, "again").is_err());
    assert!(store_image(&vault, &cover, png).is_err());
    assert_eq!(fs::read(copy.join(path)).unwrap(), note.as_bytes());
}

/// A podcast episode, added as the library's Add writes one (the text is the one
/// `src/lib/library.test.ts` builds from the recorded iTunes episodes): its cover in the podcasts'
/// `_attachments`, its note named after the episode, and nothing else in the vault changed.
#[test]
fn adding_a_podcast_episode_writes_its_cover_and_its_note_and_nothing_else() {
    let (_dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();

    let png = include_bytes!("../../test/fixtures/lookup/cover-2.png");
    let cover = store_image(
        &vault,
        "Rating/podcasts/_attachments/jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.jpg",
        png,
    )
    .unwrap();
    assert_eq!(
        cover,
        "Rating/podcasts/_attachments/jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.png"
    );
    let note = "---\nAuthor: Lex Fridman Podcast\nRating: 77\nYear: 2026\nGenre:\n  - technology\nListened: 2026-09-21\n---\n[[00. Podcast 2026]]\n\n![[jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.png|240]]\n";
    let path =
        "Rating/podcasts/Jensen Huang - NVIDIA – The $4 Trillion Company & the AI Revolution.md";
    vault.create_note(path, note).unwrap();

    let mut after = snapshot(&copy);
    assert_eq!(after.remove(Path::new(&cover)).unwrap(), png);
    assert_eq!(after.remove(Path::new(path)).unwrap(), note.as_bytes());
    assert_eq!(
        after, before,
        "only the new episode and its cover may differ"
    );
    assert!(vault.create_note(path, "again").is_err());
}

#[test]
fn deleting_a_library_note_moves_only_its_markdown_file_to_recoverable_trash() {
    let (_dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();
    let path = "Rating/music/Monastery Wi-Fi.md";
    let text = vault.read_note(path).unwrap();
    let trashed = vault.trash_note(path, &text).unwrap();
    let mut expected = before;
    let bytes = expected.remove(&PathBuf::from(path)).unwrap();
    expected.insert(PathBuf::from(trashed), bytes);
    assert_eq!(snapshot(&copy), expected);
}

#[test]
fn renaming_and_duplicating_a_note_changes_only_the_requested_paths() {
    let (_dir, copy) = copy_of_demo_vault();
    let before = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();
    let source = "Rating/music/Glasshouse Weather.md";
    let renamed = "Rating/music/Glasshouse renamed.md";
    let duplicate = "Rating/music/Glasshouse copy.md";
    let text = vault.read_note(source).unwrap();
    let edits: Vec<NoteEdit> = vault.read_all_notes().unwrap().into_iter().filter_map(|note| {
        let next = note.text.replace("[[Glasshouse Weather", "[[Glasshouse renamed");
        if next == note.text { None } else { Some(NoteEdit { path: note.path, expected: note.text, text: next }) }
    }).collect();
    assert!(!edits.is_empty());
    vault.rename_note_and_links(source, renamed, &text, &edits).unwrap();
    vault.create_note(duplicate, &text).unwrap();
    let mut expected = before;
    for edit in edits { expected.insert(PathBuf::from(edit.path), edit.text.into_bytes()); }
    let bytes = expected.remove(Path::new(source)).unwrap();
    expected.insert(PathBuf::from(renamed), bytes.clone());
    expected.insert(PathBuf::from(duplicate), bytes);
    assert_eq!(snapshot(&copy), expected);
}

#[test]
fn moving_a_note_changes_only_the_requested_paths_and_links() {
    let (_dir, copy) = copy_of_demo_vault();
    let vault = Vault::open(&copy).unwrap();
    let source = "Rating/music/Glasshouse Weather.md";
    let destination = "Review/Glasshouse Weather.md";
    let text = vault.read_note(source).unwrap();
    vault.create_folder("Review").unwrap();
    vault.create_note(destination, "Existing").unwrap();
    let conflict = snapshot(&copy);
    assert!(vault.rename_note_and_links(source, destination, &text, &[]).is_err());
    assert_eq!(snapshot(&copy), conflict);
    let other_destination = "Review/Archive/Glasshouse Weather.md";
    vault.create_folder("Review/Archive").unwrap();
    let before = snapshot(&copy);
    let edits: Vec<NoteEdit> = vault.read_all_notes().unwrap().into_iter().filter_map(|note| {
        let next = note.text.replace("[[Glasshouse Weather", "[[Review/Archive/Glasshouse Weather");
        (next != note.text).then_some(NoteEdit { path: note.path, expected: note.text, text: next })
    }).collect();
    assert!(!edits.is_empty());
    vault.rename_note_and_links(source, other_destination, &text, &edits).unwrap();
    let mut expected = before;
    for edit in edits { expected.insert(PathBuf::from(edit.path), edit.text.into_bytes()); }
    let bytes = expected.remove(Path::new(source)).unwrap();
    expected.insert(PathBuf::from(other_destination), bytes);
    assert_eq!(snapshot(&copy), expected);
}

#[test]
fn deleting_a_habit_changes_only_its_checkins_and_moves_its_definition() {
    let (_dir, copy) = copy_of_demo_vault();
    let vault = Vault::open(&copy).unwrap();
    let definition = "Habits/Walk.md";
    let source = "---\ntype: habit\nhabit_id: habit-walk-001\n---\n# Walk\n";
    vault.create_note(definition, source).unwrap();
    let day = "Calendar/2026/days 2026/19.09.2026.md";
    let before = vault.read_note(day).unwrap();
    let checkin = "> - [x] Walk [habit::habit-walk-001]\n";
    let recorded = format!("{before}\n\n> [!habits]\n{checkin}");
    vault.write_note(day, &recorded, &before).unwrap();
    let mut expected = snapshot(&copy);
    let edit = NoteEdit { path: day.into(), expected: recorded.clone(), text: recorded.replace(checkin, "") };
    let trashed = vault.trash_note_with_edits(definition, source, std::slice::from_ref(&edit)).unwrap();
    expected.remove(Path::new(definition));
    expected.insert(PathBuf::from(trashed), source.as_bytes().to_vec());
    expected.insert(PathBuf::from(day), edit.text.into_bytes());
    assert_eq!(snapshot(&copy), expected);
}

#[test]
fn reads_obsidian_daily_naming_and_creates_only_the_new_calendar_note() {
    let (_dir, copy) = copy_of_demo_vault();
    let config = copy.join(".obsidian/daily-notes.json");
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    fs::write(&config, r#"{"folder":"Calendar","format":"YYYY/[days ]YYYY/DD.MM.YYYY","template":"Templates/Daily"}"#).unwrap();
    let mut expected = snapshot(&copy);
    let vault = Vault::open(&copy).unwrap();
    let naming = vault.daily_naming().unwrap();
    assert_eq!(naming.folder, "Calendar");
    assert_eq!(naming.format, "YYYY/[days ]YYYY/DD.MM.YYYY");
    let path = "Calendar/2027/days 2027/01.01.2027.md";
    let text = "---\nperiod: day\ndate: 2027-01-01\n---\n";
    vault.create_note(path, text).unwrap();
    assert!(vault.create_note(path, "replacement").is_err());
    expected.insert(PathBuf::from(path), text.as_bytes().to_vec());
    assert_eq!(snapshot(&copy), expected);
}
