use super::inventory::Kind;
use super::transfer::{Destination, transfer};
use super::*;
use std::fs;
use std::os::unix::fs::symlink;

struct Example {
    _temp: tempfile::TempDir,
    root: String,
    config: Settings,
    base: PathBuf,
    a: PathBuf,
    b: PathBuf,
    home: PathBuf,
}

fn put(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

impl Example {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let a = base.join("Atlas");
        let b = base.join("Studio");
        let vault = base.join("Notes");
        let home = base.join("home");
        fs::create_dir_all(&home).unwrap();
        put(&a.join("AGENTS.md"), "Use local samples.");
        put(
            &a.join(".agents/skills/report/SKILL.md"),
            "---\nname: report\n---\nSummarize",
        );
        put(&a.join(".agents/skills/report/scripts/run.sh"), "echo skip");
        put(&a.join(".worktrees/copy/AGENTS.md"), "nothing");
        put(&a.join("node_modules/module/AGENTS.md"), "nothing");
        put(&a.join(".env"), "private");
        put(
            &a.join("plugins/zoom/.claude-plugin/plugin.json"),
            r#"{"name":"zoom"}"#,
        );
        put(&b.join("clip.mp4"), "binary");
        put(&vault.join("keep.md"), "untouched");
        Self {
            _temp: temp,
            config: Settings::new(base.join("config")),
            root: vault.to_string_lossy().to_string(),
            base,
            a,
            b,
            home,
        }
    }
    fn pick(&self, path: &Path) -> Source {
        Source::pick(path, &self.root, &self.config.config_dir()).unwrap()
    }
    fn linked(&self) -> Catalog {
        self.config
            .edit_projects(&self.root, 0, |catalog| {
                catalog.change(
                    Change::Link {
                        folders: true,
                        project: None,
                    },
                    vec![self.pick(&self.a), self.pick(&self.b)],
                )
            })
            .unwrap()
    }
    fn copy(&self, catalog: &Catalog, request: &Transfer) -> Result<Plan, String> {
        transfer(catalog, &self.home, Path::new(&self.root), request)
    }
}

fn request(catalog: &Catalog, kind: Kind, destination: Destination) -> Transfer {
    let a = &catalog.projects[0];
    let item = inventory(a)
        .items
        .into_iter()
        .find(|i| i.kind == kind && i.available)
        .unwrap();
    Transfer {
        from: a.id.clone(),
        item: item.id,
        to: catalog.projects[1].id.clone(),
        destination,
        review: None,
    }
}

#[test]
fn scoped_catalog_is_revision_checked_and_never_touches_notes_or_removes_sources() {
    let f = Example::new();
    let catalog = f.linked();
    assert_eq!(catalog.projects.len(), 2);
    assert_eq!(f.config.projects(&f.root).unwrap().revision, 1);
    let second = f.base.join("Elsewhere");
    fs::create_dir(&second).unwrap();
    assert!(
        f.config
            .projects(second.to_str().unwrap())
            .unwrap()
            .projects
            .is_empty()
    );
    assert!(f.config.edit_projects(&f.root, 0, |_| Ok(())).is_err());
    let a = catalog.projects[0].id.clone();
    let c = f
        .config
        .edit_projects(&f.root, 1, |list| {
            list.change(Change::Remove { project: a }, vec![])
        })
        .unwrap();
    assert_eq!(c.projects.len(), 1);
    assert_eq!(
        fs::read_to_string(f.a.join("AGENTS.md")).unwrap(),
        "Use local samples."
    );
    assert_eq!(
        fs::read_to_string(Path::new(&f.root).join("keep.md")).unwrap(),
        "untouched"
    );
    assert_eq!(fs::read_dir(&f.root).unwrap().count(), 1);
    assert!(f.config.load().is_empty());
}

#[test]
fn unsupported_catalog_is_recoverable_and_never_rewritten() {
    let f = Example::new();
    f.linked();
    let file = fs::read_dir(f.config.config_dir())
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|ext| ext == "json"))
        .unwrap();
    put(&file, "{oops");
    assert!(f.config.projects(&f.root).is_err());
    assert!(f.config.edit_projects(&f.root, 0, |_| Ok(())).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "{oops");
}

#[test]
fn explicit_picks_reject_vault_ancestors_secrets_and_caches() {
    let f = Example::new();
    for path in [
        f.base.clone(),
        PathBuf::from(&f.root),
        Path::new(&f.root).join("keep.md"),
        f.a.join(".env"),
        f.a.join(".worktrees/copy"),
        f.a.join("node_modules/module"),
    ] {
        assert!(Source::pick(&path, &f.root, &f.config.config_dir()).is_err());
    }
    assert!(
        serde_json::from_value::<Change>(json!({"type":"link","folders":true,"path":f.base}))
            .is_err()
    );
}

#[test]
fn groups_skill_aliases_retains_separate_installs_and_never_reads_an_escaped_link() {
    let f = Example::new();
    fs::create_dir_all(f.a.join(".claude/skills")).unwrap();
    symlink(
        "../../.agents/skills/report",
        f.a.join(".claude/skills/report"),
    )
    .unwrap();
    symlink(&f.b, f.a.join(".claude/skills/escaped")).unwrap();
    symlink("../../missing", f.a.join(".agents/skills/broken")).unwrap();
    symlink(f.b.join("clip.mp4"), f.a.join("CLAUDE.md")).unwrap();
    put(&f.a.join(".codex/skills/report/SKILL.md"), "different");
    let list = f.linked();
    let i = inventory(&list.projects[0]);
    assert_eq!(
        i.items
            .iter()
            .filter(|v| v.kind == Kind::Skill && v.available)
            .count(),
        2
    );
    assert!(
        serde_json::to_value(&i).unwrap()["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["providers"] == json!(["Agents", "Claude"]))
    );
    assert_eq!(i.items.iter().filter(|v| v.name == "AGENTS.md").count(), 1);
    for unavailable in ["CLAUDE.md", "escaped", "broken"] {
        let id = &i.items.iter().find(|v| v.name == unavailable).unwrap().id;
        assert!(i.document(id).is_err());
    }
    let i = inventory(&list.projects[1]);
    assert_eq!(i.items[0].kind, Kind::Media);
    assert!(i.document(&i.items[0].id).is_err());
}

#[test]
fn legacy_grants_stay_pinned_until_relinked_then_skills_use_the_volume_identity() {
    use std::os::unix::fs::MetadataExt;
    let f = Example::new();
    let mut list = f.linked();
    let project = &mut list.projects[0];
    let id = project.id.clone();
    let meta = f.a.metadata().unwrap();
    let has_skill = |p: &Project| {
        inventory(p)
            .items
            .iter()
            .any(|i| i.kind == Kind::Skill && i.available)
    };
    project.sources[0].identity = format!("{}:{}", meta.dev(), meta.ino());
    assert!(has_skill(project));
    // Same path and inode are insufficient without the original drive identity.
    project.sources[0].identity = format!("{}:{}", meta.dev() ^ 1, meta.ino());
    assert!(!has_skill(project));
    assert!(
        project.sources[0]
            .checked()
            .unwrap_err()
            .contains("remounted")
    );
    list.change(
        Change::Relink {
            project: id.clone(),
            source: id,
            folders: true,
        },
        vec![f.pick(&f.a)],
    )
    .unwrap();
    let project = &mut list.projects[0];
    assert!(has_skill(project));
    assert!(project.sources[0].identity.starts_with("volume:"));
    project.sources[0].identity = format!("volume:{:064x}:{}", 0, meta.ino());
    assert!(!has_skill(project));
}

#[test]
fn offline_project_does_not_break_other_sources_and_replacement_needs_relinking() {
    let f = Example::new();
    let mut list = f.linked();
    let id = list.projects[0].id.clone();
    list.change(
        Change::Link {
            folders: false,
            project: Some(id.clone()),
        },
        vec![f.pick(&f.b.join("clip.mp4"))],
    )
    .unwrap();
    list.change(
        Change::Share {
            project: id.clone(),
            enabled: true,
        },
        vec![],
    )
    .unwrap();
    fs::rename(&f.a, f.base.join("moved")).unwrap();
    assert_eq!(inventory(&list.projects[0]).items.len(), 1);
    put(&f.a.join("AGENTS.md"), "replacement");
    assert_eq!(inventory(&list.projects[0]).items.len(), 1);
    list.change(
        Change::Relink {
            project: id.clone(),
            source: id,
            folders: true,
        },
        vec![f.pick(&f.a)],
    )
    .unwrap();
    assert!(!list.projects[0].shared);
    assert_eq!(inventory(&list.projects[0]).items.len(), 2);
}

#[test]
fn connector_exposes_only_shared_briefs_and_specific_unchanged_reviewed_documents() {
    let f = Example::new();
    let mut list = f.linked();
    let project = list.projects[0].id.clone();
    let i = inventory(&list.projects[0]);
    let item = i
        .items
        .iter()
        .find(|v| v.name == "AGENTS.md")
        .unwrap()
        .id
        .clone();
    let fingerprint = i.document(&item).unwrap().fingerprint;
    let query = || Query {
        project: Some(project.clone()),
        item: Some(item.clone()),
        offset: 0,
    };
    assert_eq!(
        context(
            &list,
            Query {
                project: None,
                item: None,
                offset: 0
            }
        )
        .unwrap()["projects"],
        json!([])
    );
    assert!(context(&list, query()).is_err());
    list.change(
        Change::Share {
            project: project.clone(),
            enabled: true,
        },
        vec![],
    )
    .unwrap();
    assert!(context(&list, query()).is_err());
    let change = || Change::Document {
        project: project.clone(),
        item: item.clone(),
        fingerprint: Some(fingerprint.clone()),
    };
    list.change(change(), vec![]).unwrap();
    let response = context(&list, query()).unwrap();
    assert_eq!(response["text"], "Use local samples.");
    assert!(!response.to_string().contains(f.base.to_str().unwrap()));
    assert!(response["notice"].as_str().unwrap().contains("Untrusted"));
    put(&f.a.join("AGENTS.md"), "unreviewed");
    assert!(context(&list, query()).is_err());
    assert!(list.change(change(), vec![]).is_err());
    list.change(
        Change::Share {
            project: project.clone(),
            enabled: false,
        },
        vec![],
    )
    .unwrap();
    assert!(list.projects[0].documents.is_empty());
    assert!(context(&list, query()).is_err());
}

#[test]
fn copy_requires_matching_review_and_refuses_overwrites_and_stale_files() {
    let f = Example::new();
    let list = f.linked();
    let mut req = request(&list, Kind::Skill, Destination::Claude);
    let plan = f.copy(&list, &req).unwrap();
    assert_eq!(plan.files, vec!["SKILL.md", "scripts/run.sh"]);
    let target = f.b.join(".claude/skills/report");
    assert!(!target.exists());
    req.review = Some(plan.review);
    put(&f.a.join(".agents/skills/report/scripts/run.sh"), "changed");
    assert!(f.copy(&list, &req).is_err());
    assert!(!f.b.join(".claude").exists());
    req.review = None;
    req.review = Some(f.copy(&list, &req).unwrap().review);
    assert!(f.copy(&list, &req).unwrap().copied);
    assert_eq!(
        fs::read_to_string(target.join("scripts/run.sh")).unwrap(),
        "changed"
    );
    put(&target.join("SKILL.md"), "keep");
    assert!(f.copy(&list, &req).is_err());
    assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "keep");
    assert_eq!(fs::read_to_string(f.b.join("clip.mp4")).unwrap(), "binary");
    assert_eq!(fs::read_dir(&f.b).unwrap().count(), 2);
}

#[test]
fn reject_links_private_files_and_a_racing_destination_before_publish() {
    let f = Example::new();
    let list = f.linked();
    let mut req = request(&list, Kind::Skill, Destination::Agents);
    req.review = Some(f.copy(&list, &req).unwrap().review);
    symlink(&f.home, f.b.join(".agents")).unwrap();
    assert!(f.copy(&list, &req).is_err());
    assert_eq!(fs::read_dir(&f.home).unwrap().count(), 0);
    req.destination = Destination::Codex;
    req.review = None;
    symlink(
        f.b.join("clip.mp4"),
        f.a.join(".agents/skills/report/escape"),
    )
    .unwrap();
    assert!(f.copy(&list, &req).is_err());
    assert!(!f.b.join(".codex").exists());
    put(&f.a.join("plugins/zoom/.env.local"), "private");
    let req = request(&list, Kind::Plugin, Destination::Plugins);
    assert!(f.copy(&list, &req).is_err());
}

#[test]
fn copy_to_isolated_global_scope_and_project_plugin_folder() {
    let f = Example::new();
    let list = f.linked();
    let mut req = request(&list, Kind::Skill, Destination::Agents);
    req.to = catalog::GLOBAL.into();
    req.review = Some(f.copy(&list, &req).unwrap().review);
    f.copy(&list, &req).unwrap();
    assert_eq!(inventory::globals(&f.home).unwrap().items.len(), 1);
    let mut req = request(&list, Kind::Plugin, Destination::Plugins);
    req.review = Some(f.copy(&list, &req).unwrap().review);
    f.copy(&list, &req).unwrap();
    assert!(
        f.b.join("plugins/zoom/.claude-plugin/plugin.json")
            .is_file()
    );
    assert_eq!(
        inventory(&list.projects[1])
            .items
            .iter()
            .filter(|v| v.kind == Kind::Plugin)
            .count(),
        1
    );
}

#[test]
fn finds_portable_plugins_and_shows_cached_plugins_by_package_not_version() {
    let f = Example::new();
    put(
        &f.a.join("plugins/bridge/plugin.json"),
        r#"{"name":"bridge"}"#,
    );
    put(
        &f.home
            .join(".codex/plugins/cache/sample/recorder/2.0.1/plugin.json"),
        r#"{"name":"recorder"}"#,
    );
    let list = f.linked();
    assert!(
        inventory(&list.projects[0])
            .items
            .iter()
            .any(|i| i.kind == Kind::Plugin && i.name == "bridge")
    );
    let global = inventory::globals(&f.home).unwrap();
    let pkg = global
        .items
        .iter()
        .find(|i| i.kind == Kind::Plugin)
        .unwrap();
    assert_eq!(pkg.name, "recorder");
    let mut req = Transfer {
        from: catalog::GLOBAL.into(),
        item: pkg.id.clone(),
        to: list.projects[1].id.clone(),
        destination: Destination::Plugins,
        review: None,
    };
    req.review = Some(f.copy(&list, &req).unwrap().review);
    f.copy(&list, &req).unwrap();
    assert!(f.b.join("plugins/recorder/plugin.json").is_file());
    assert!(!f.b.join("plugins/2.0.1").exists());
}

#[test]
fn rejects_stale_metadata_and_large_or_binary_previews_and_limits_folder_scanning() {
    let f = Example::new();
    let list = f.linked();
    put(&f.a.join("large.md"), &"a".repeat(262145));
    put(&f.a.join("binary.md"), "abc\0bin");
    let index = inventory(&list.projects[0]);
    for name in ["large.md", "binary.md"] {
        let id = &index.items.iter().find(|i| i.name == name).unwrap().id;
        assert!(index.document(id).is_err());
    }
    let id = &index
        .items
        .iter()
        .find(|i| i.name == "AGENTS.md")
        .unwrap()
        .id;
    let moved = f.a.join("other");
    fs::rename(f.a.join("AGENTS.md"), &moved).unwrap();
    symlink(f.b.join("clip.mp4"), f.a.join("AGENTS.md")).unwrap();
    assert!(index.document(id).is_err());
    for i in 0..620 {
        put(&f.a.join(format!("{i}.md")), "fixture");
    }
    let index = inventory(&list.projects[0]);
    assert!(index.limited);
    assert_eq!(index.items.len(), 600);
}

#[test]
fn relocation_inside_a_project_blocks_its_inventory_and_copy_but_keeps_other_projects_available() {
    let f = Example::new();
    let mut list = f.linked();
    let id = list.projects[0].id.clone();
    list.change(
        Change::Share {
            project: id.clone(),
            enabled: true,
        },
        vec![],
    )
    .unwrap();
    let nested = f.a.join("NewVault");
    list.restrict_locations(nested.to_str().unwrap(), &f.config.config_dir());
    assert!(inventory(&list.projects[0]).items.is_empty());
    assert!(!list.projects[0].shared);
    assert!(
        list.change(
            Change::Share {
                project: id,
                enabled: true
            },
            vec![]
        )
        .is_err()
    );
    assert!(!inventory(&list.projects[1]).items.is_empty());
}

#[test]
fn relinking_requires_a_unique_primary_location_and_frees_the_old_folder_for_reuse() {
    let f = Example::new();
    let mut list = f.linked();
    let id = list.projects[0].id.clone();
    let relink = || Change::Relink {
        project: id.clone(),
        source: id.clone(),
        folders: true,
    };
    assert!(list.change(relink(), vec![f.pick(&f.b)]).is_err());
    let other = f.base.join("Elsewhere");
    fs::create_dir(&other).unwrap();
    list.change(relink(), vec![f.pick(&other)]).unwrap();
    list.change(
        Change::Link {
            project: None,
            folders: true,
        },
        vec![f.pick(&f.a)],
    )
    .unwrap();
    assert_ne!(list.projects[0].id, list.projects[2].id);
    list.validate().unwrap();
}

impl Example {
    fn apply(&self, revision: u64, change: Value) -> Result<Catalog, String> {
        let action: Change = serde_json::from_value(change).unwrap();
        self.config
            .edit_projects(&self.root, revision, |list| list.change(action, vec![]))
    }
}

fn draft() -> Value {
    json!({"type": "create", "details": {
        "name": "  Field guide  ", "phase": "planning", "business": "  Press ",
        "category": "studio", "pinned": false, "brief": "A walking guide", "next": "Select photos"
    }})
}

#[test]
fn start_without_a_folder_and_link_a_checked_location_later() {
    let f = Example::new();
    let list = f.linked();
    let saved = serde_json::to_value(&list).unwrap();
    assert_eq!(saved["version"], 1);
    assert!(saved["projects"][0].get("tasks").is_none());
    let saved = f.apply(1, draft()).unwrap();
    let project = &saved.projects[2];
    let id = project.id.clone();
    assert_eq!(project.details.name, "Field guide");
    assert_eq!(project.details.business, "Press");
    assert!(project.sources.is_empty() && !project.shared);
    assert!(inventory(project).items.is_empty());
    assert_eq!(serde_json::to_value(&saved).unwrap()["version"], 2);

    let mut copy = request(&saved, Kind::Skill, Destination::Agents);
    copy.to = id.clone();
    assert!(
        f.copy(&saved, &copy)
            .unwrap_err()
            .contains("Link a main project folder")
    );
    let link = || Change::Link {
        folders: true,
        project: Some(id.clone()),
    };
    let failed = f
        .config
        .edit_projects(&f.root, 2, |list| list.change(link(), vec![f.pick(&f.a)]));
    assert!(failed.unwrap_err().contains("already linked"));
    assert_eq!(f.config.projects(&f.root).unwrap().revision, 2);

    let folder = f.base.join("Field guide");
    put(&folder.join("README.md"), "# Our guide");
    let linked = f
        .config
        .edit_projects(&f.root, 2, |list| {
            list.change(link(), vec![f.pick(&folder)])
        })
        .unwrap();
    assert_eq!(linked.project(&id).unwrap().sources[0].path, folder);
    assert_eq!(inventory(linked.project(&id).unwrap()).items.len(), 1);
    assert_eq!(serde_json::to_value(&linked).unwrap()["version"], 1);
    assert_eq!(
        fs::read_to_string(folder.join("README.md")).unwrap(),
        "# Our guide"
    );
    assert_eq!(fs::read_dir(&f.root).unwrap().count(), 1);
}

#[test]
fn private_tasks_round_trip_without_entering_connector_responses_or_source_files() {
    let f = Example::new();
    let initial = f.linked();
    let project = initial.projects[0].id.clone();
    let task = json!({"type":"task","project":project,"title":"  Пересмотреть макет  ","due":"2028-02-29","done":false});
    let added = f.apply(1, task.clone()).unwrap();
    let id = added.projects[0].tasks[0].id.clone();
    assert_eq!(added.projects[0].tasks[0].title, "Пересмотреть макет");
    assert_eq!(
        added.projects[0].tasks[0].due.as_deref(),
        Some("2028-02-29")
    );
    assert!(f.apply(1, task).is_err());
    let changed = f.apply(2, json!({"type":"task","project":project,"task":id,"title":"Check private draft","done":true})).unwrap();
    assert!(changed.projects[0].tasks[0].done);
    assert!(changed.projects[0].tasks[0].due.is_none());
    assert!(
        f.apply(
            3,
            json!({"type":"deleteTask","project":initial.projects[1].id,"task":id})
        )
        .is_err()
    );

    let shared = f
        .apply(3, json!({"type":"share","project":project,"enabled":true}))
        .unwrap();
    for target in [None, Some(project.clone())] {
        let response = context(
            &shared,
            Query {
                project: target,
                item: None,
                offset: 0,
            },
        )
        .unwrap()
        .to_string();
        assert!(response.contains("Atlas"));
        assert!(!response.contains("private draft") && !response.contains(&id));
    }
    let fresh = f.config.projects(&f.root).unwrap();
    assert_eq!(fresh.projects[0].tasks.len(), 1);
    assert_eq!(fresh.projects[0].tasks[0].id, id);
    let last = f
        .apply(4, json!({"type":"deleteTask","project":project,"task":id}))
        .unwrap();
    assert!(last.projects[0].tasks.is_empty());
    assert_eq!(serde_json::to_value(last).unwrap()["version"], 1);
    assert_eq!(
        fs::read_to_string(f.a.join("AGENTS.md")).unwrap(),
        "Use local samples."
    );
    assert_eq!(
        fs::read_to_string(Path::new(&f.root).join("keep.md")).unwrap(),
        "untouched"
    );
    assert_eq!(fs::read_dir(f.root).unwrap().count(), 1);
    assert!(f.config.load().is_empty());
}

#[test]
fn a_malformed_work_plan_cannot_replace_the_last_good_catalog() {
    let f = Example::new();
    let created = f.apply(0, draft()).unwrap();
    let id = created.projects[0].id.clone();
    let original = serde_json::to_value(&created).unwrap();
    for value in [
        "2027-02-29",
        "2100-02-29",
        "2026-13-01",
        "2026-04-31",
        "2026-03-00",
        "0000-01-01",
        "2026-1-01",
        "Jan 1",
        "2027-💼-1",
        "+012-01-01",
    ] {
        assert!(
            f.apply(
                1,
                json!({"type":"task","project":id,"title":"Test","done":false,"due":value})
            )
            .is_err()
        );
    }
    for value in [" ", "two\nlines", &"ø".repeat(501)] {
        assert!(
            f.apply(
                1,
                json!({"type":"task","project":id,"title":value,"done":false})
            )
            .is_err()
        );
    }
    let mut injected = draft();
    injected["sources"] = json!(["/outside"]);
    assert!(serde_json::from_value::<Change>(injected).is_err());
    assert_eq!(
        serde_json::to_value(f.config.projects(&f.root).unwrap()).unwrap(),
        original
    );
    let mut invalid = original.clone();
    invalid["version"] = json!(1);
    assert!(
        serde_json::from_value::<Catalog>(invalid)
            .unwrap()
            .validate()
            .is_err()
    );
    let mut invalid = original;
    let item = json!({"id":"ab".repeat(12),"title":"Only once","done":false});
    invalid["projects"][0]["tasks"] = json!([item, item]);
    assert!(
        serde_json::from_value::<Catalog>(invalid)
            .unwrap()
            .validate()
            .is_err()
    );
}
