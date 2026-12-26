//! The on-device calendar and the user's selection of macOS calendars share one app-owned
//! document. System events stay in EventKit. Each change locks, rereads and atomically replaces
//! the document, including when two Epizen processes use the same settings directory.
use std::{collections::{BTreeMap, BTreeSet}, fs, io::Write, path::PathBuf, sync::Mutex};

use crate::calendar::*;
use crate::settings::FileStamp;
use serde::{Deserialize, Serialize};

pub const LOCAL: &str = "epizen:personal";
const PREFIX: &str = "epizen:plan:";

pub fn personal() -> CalendarInfo {
    CalendarInfo {
        id: LOCAL.into(),
        title: "Personal".into(),
        source: "Epizen".into(),
        source_id: LOCAL.into(),
        color: "#8fbcaa".into(),
        writable: true,
        default: false,
    }
}

#[derive(Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
struct Document {
    /// None preserves the calendars available to users of earlier versions.
    connected: Option<BTreeSet<String>>,
    next: u64,
    events: Vec<Event>,
    /// Identity aliases only. Completion, minutes and steps remain in daily Markdown.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    origins: BTreeMap<String, EventOrigin>,
}

impl Document {
    fn attach_origins(&self, events: &mut [Event]) {
        if self.origins.is_empty() { return; }
        for event in events {
            event.origin = self.origins.get(&event.occurrence_key()).cloned();
        }
    }

    fn includes(&self, calendar: &str) -> bool {
        calendar == LOCAL
            || self
                .connected
                .as_ref()
                .is_none_or(|ids| ids.contains(calendar))
    }

    fn occurrence(&self, at: &Occurrence) -> Result<usize, String> {
        self.events
            .iter()
            .position(|event| at.matches(event) && event.start == at.start && !at.future)
            .ok_or_else(|| "This plan changed. Reopen it and try again.".into())
    }
}

pub struct CalendarWorkspace {
    system: Box<dyn Calendars>,
    dir: PathBuf,
    cache: Mutex<Option<(Option<FileStamp>, Document)>>,
}

impl CalendarWorkspace {
    pub fn new(system: Box<dyn Calendars>, dir: PathBuf) -> Self {
        Self { system, dir, cache: Mutex::new(None) }
    }

    fn read(&self) -> Result<Document, String> {
        let path = self.dir.join("calendar.json");
        let stamp = FileStamp::of(&path);
        {
            let cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((cached_stamp, cached_doc)) = cache.as_ref()
                && *cached_stamp == stamp
            {
                return Ok(cached_doc.clone());
            }
        }
        let doc = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| format!("The Epizen calendar could not be read. {e}"))?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Document::default(),
            Err(e) => return Err(e.to_string()),
        };
        let fresh_stamp = FileStamp::of(&path);
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((fresh_stamp, doc.clone()));
        Ok(doc)
    }

    fn change<T>(
        &self,
        edit: impl FnOnce(&mut Document) -> Result<T, String>,
    ) -> Result<T, String> {
        let err = |e: std::io::Error| e.to_string();
        fs::create_dir_all(&self.dir).map_err(err)?;
        let lock = fs::File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .read(true)
            .open(self.dir.join("calendar.lock"))
            .map_err(err)?;
        lock.lock().map_err(err)?;
        let mut document = self.read()?;
        let before = document.clone();
        let result = edit(&mut document)?;
        let path = self.dir.join("calendar.json");
        if document != before || !path.exists() {
            let mut file = tempfile::NamedTempFile::new_in(&self.dir).map_err(err)?;
            serde_json::to_writer(&mut file, &document).map_err(|e| e.to_string())?;
            file.flush().map_err(err)?;
            crate::vault::barrier_sync(file.as_file()).map_err(err)?;
            file.persist(&path)
                .map_err(|e| e.to_string())?;
            let fresh_stamp = FileStamp::of(&path);
            *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((fresh_stamp, document));
        }
        Ok(result)
    }

    pub fn catalog(&self) -> Result<Vec<CalendarInfo>, String> {
        let mut calendars = if self.access() == Access::Allowed {
            self.system.calendars()?
        } else {
            Vec::new()
        };
        calendars.push(personal());
        Ok(calendars)
    }

    pub fn connect(&self, id: &str, enabled: bool) -> Result<(), String> {
        let catalog = self.catalog()?;
        if id == LOCAL || !catalog.iter().any(|item| item.id == id) {
            return Err("Choose an available account calendar.".into());
        }
        if enabled { self.system.refresh_sources()?; }
        self.change(|doc| {
            let connected = doc.connected.get_or_insert_with(|| {
                catalog
                    .iter()
                    .filter(|c| c.id != LOCAL)
                    .map(|c| c.id.clone())
                    .collect()
            });
            if enabled {
                connected.insert(id.into());
            } else {
                connected.remove(id);
            }
            Ok(())
        })
    }

    pub fn ask(&self) -> Result<Access, String> {
        let before = self.access();
        let after = self.system.request_access();
        if before == Access::Unknown && after == Access::Allowed {
            self.change(|doc| {
                doc.connected.get_or_insert_with(BTreeSet::new);
                Ok(())
            })?;
        }
        Ok(after)
    }

    pub fn local_events(&self, from: i64, to: i64) -> Result<Vec<Event>, String> {
        Ok(self
            .read()?
            .events
            .into_iter()
            .filter(|e| e.start < to && e.end > from)
            .collect())
    }

    pub fn import_events(
        &self,
        from: i64,
        to: i64,
        ids: Vec<String>,
    ) -> Result<Vec<Event>, String> {
        if to <= from || to.abs_diff(from) > 4 * 86_400_000 {
            return Err("Invalid daily calendar range.".into());
        }
        let doc = self.read()?;
        let mut selected: BTreeSet<_> = ids.into_iter().filter(|id| doc.includes(id)).collect();
        let include_local = selected.remove(LOCAL);
        let mut found = if selected.is_empty() {
            Vec::new()
        } else {
            if self.system.access() != Access::Allowed {
                return Err(
                    "Allow calendar access in macOS or change the daily-note calendar selection."
                        .into(),
                );
            }
            self.system.events_in(from, to, Some(&selected))?
        };
        doc.attach_origins(&mut found);
        if include_local {
            found.extend(
                doc.events
                    .into_iter()
                    .filter(|e| e.start < to && e.end > from),
            );
        }
        Ok(found)
    }

    fn check_occurrence(&self, at: &Occurrence) -> Result<Event, String> {
        let selection = self.read()?;
        let mut events = self.system.events_in(
            at.start.saturating_sub(SAME_START_MS),
            at.start.saturating_add(SAME_START_MS),
            selection.connected.as_ref(),
        )?;
        selection.attach_origins(&mut events);
        let event = events.into_iter().find(|e| at.matches(e) && selection.includes(&e.calendar))
            .ok_or("The event changed or its calendar was disconnected.")?;
        if !event.writable { return Err("This event is read-only.".into()); }
        if at.future && !event.can_edit_future { return Err("Only this occurrence can be changed.".into()); }
        Ok(event)
    }
}

impl Calendars for CalendarWorkspace {
    fn access(&self) -> Access {
        self.system.access()
    }
    fn request_access(&self) -> Access {
        self.system.request_access()
    }

    fn calendars(&self) -> Result<Vec<CalendarInfo>, String> {
        let doc = self.read()?;
        Ok(self
            .catalog()?
            .into_iter()
            .filter(|c| doc.includes(&c.id))
            .collect())
    }

    fn events(&self, from: i64, to: i64) -> Result<Vec<Event>, String> {
        let document = self.read()?;
        let mut found = Vec::new();
        if self.access() == Access::Allowed
            && document
                .connected
                .as_ref()
                .is_none_or(|ids| !ids.is_empty())
        {
            found = self
                .system
                .events_in(from, to, document.connected.as_ref())?;
        }
        document.attach_origins(&mut found);
        found.extend(
            document
                .events
                .into_iter()
                .filter(|e| e.start < to && e.end > from),
        );
        found.sort_by_key(|e| (e.start, e.end));
        Ok(found)
    }

    fn create(&self, new: &NewEvent) -> Result<Event, String> {
        if new.calendar != LOCAL {
            if !self.read()?.includes(&new.calendar) {
                return Err("That calendar is disconnected.".into());
            }
            return self.system.create(new);
        }
        check_times(new.start, new.end)?;
        if new.title.trim().is_empty() {
            return Err("A plan needs a title.".into());
        }
        self.change(|doc| {
            doc.next = doc
                .next
                .checked_add(1)
                .ok_or("The plan identifier is too large.")?;
            let event = Event {
                id: format!("{PREFIX}{}", doc.next),
                calendar: LOCAL.into(),
                title: new.title.clone(),
                start: new.start,
                end: new.end,
                all_day: false,
                recurring: false,
                series_key: None, original_start: None, can_edit_future: false, origin: None,
                notes: new.notes.clone(),
                url: new.url.clone(),
                writable: true,
            };
            doc.events.push(event.clone());
            Ok(event)
        })
    }

    fn update(&self, at: &Occurrence, change: &EventChange) -> Result<Event, String> {
        if !at.id.starts_with(PREFIX) {
            let before = self.check_occurrence(at)?;
            if at.future && (change.start.is_some() || change.end.is_some()) {
                return Err("Move one occurrence at a time.".into());
            }
            changed(before.start, before.end, &before.title, change)?;
            // Store the old lookup key before changing the provider. A rejected change
            // leaves an identity mapping and no task or event copy.
            let key = before.occurrence_key();
            let origin = before.origin.clone().unwrap_or_else(|| EventOrigin { id: before.id.clone(), start: before.start });
            if before.origin.is_none() && (before.recurring || change.start.is_some()) {
                self.change(|doc| {
                    doc.origins.insert(key.clone(), origin.clone());
                    Ok(())
                })?;
            }
            let narrowed = Occurrence { calendar: at.calendar.clone().or_else(|| Some(before.calendar.clone())), ..at.clone() };
            let mut saved = self.system.update(&narrowed, change)?;
            let new_key = saved.occurrence_key();
            if new_key != key {
                self.change(|doc| {
                    doc.origins.insert(new_key, origin.clone());
                    Ok(())
                }).map_err(|err| format!("Calendar saved the edit, but its note link could not be updated. {err}"))?;
            }
            if before.origin.is_some() || before.recurring || before.start != saved.start || before.id != saved.id {
                saved.origin = Some(origin);
            }
            return Ok(saved);
        }
        self.change(|doc| {
            let index = doc.occurrence(at)?;
            let event = &mut doc.events[index];
            if change.start.is_some() && event.origin.is_none() {
                event.origin = Some(EventOrigin { id: event.id.clone(), start: event.start });
            }
            (event.start, event.end, event.title) =
                changed(event.start, event.end, &event.title, change)?;
            if let Some(notes) = &change.notes {
                event.notes = Some(notes.clone());
            }
            Ok(event.clone())
        })
    }

    fn delete(&self, at: &Occurrence) -> Result<(), String> {
        if !at.id.starts_with(PREFIX) {
            let before = self.check_occurrence(at)?;
            let narrowed = Occurrence { calendar: at.calendar.clone().or(Some(before.calendar)), ..at.clone() };
            return self.system.delete(&narrowed);
        }
        self.change(|doc| {
            let index = doc.occurrence(at)?;
            doc.events.remove(index);
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recurring_occurrences_keep_their_provider_and_tracking_after_moves() {
        let dir = tempfile::tempdir().unwrap();
        let calendar = MemoryCalendars::demo().calendars().unwrap().into_iter().find(|item| item.id == "work").unwrap();
        let day = 86_400_000;
        let base = |start| Event {
            id: "routine".into(), calendar: "work".into(), start, end: start + 3_600_000,
            title: "Morning routine".into(), notes: None, url: Some("https://example.test".into()),
            recurring: true, original_start: Some(start), series_key: Some("fixture-series".into()),
            can_edit_future: true, writable: true, all_day: false, origin: None,
        };
        let first = base(day);
        let sibling = base(2 * day);
        let provider = MemoryCalendars::new(Access::Allowed, vec![calendar], vec![first.clone(), sibling.clone()]);
        let workspace = CalendarWorkspace::new(Box::new(provider), dir.path().to_owned());
        let at = Occurrence { id: first.id, start: first.start, calendar: Some(first.calendar),
            original_start: first.original_start, future: false };
        let wrong_source = Occurrence { calendar: Some("home".into()), ..at.clone() };
        assert!(workspace.delete(&wrong_source).is_err());
        assert!(workspace.update(&at, &EventChange { end: Some(1), ..EventChange::default() }).is_err());
        let moved = workspace.update(&at, &EventChange {
            start: Some(3 * day), end: Some(3 * day + 3_600_000), title: Some("Late routine".into()),
            ..EventChange::default()
        }).unwrap();
        let workspace = CalendarWorkspace::new(workspace.system, dir.path().to_owned());
        assert_eq!(workspace.events(0, 4 * day).unwrap(), vec![sibling.clone(), moved.clone()]);
        assert_eq!(moved.calendar, "work");
        assert_eq!(moved.origin, Some(EventOrigin { id: "routine".into(), start: day }));
        assert_eq!(workspace.import_events(3 * day, 4 * day, vec!["work".into()]).unwrap(), vec![moved.clone()]);
        assert_eq!(moved.url.as_deref(), Some("https://example.test"));
        assert!(workspace.local_events(0, 4 * day).unwrap().is_empty());
        assert!(workspace.delete(&at).is_err());
        workspace.delete(&Occurrence { start: moved.start, ..at.clone() }).unwrap();
        assert_eq!(workspace.events(0, 4 * day).unwrap(), vec![sibling.clone()]);
        let future = Occurrence { start: sibling.start, original_start: sibling.original_start, future: true, ..at };
        let changed = workspace.update(&future, &EventChange { notes: Some("New description".into()), ..EventChange::default() }).unwrap();
        assert_eq!(changed.notes.as_deref(), Some("New description"));
        workspace.delete(&future).unwrap();
        assert!(workspace.events(0, 4 * day).unwrap().is_empty());
    }

    fn local(dir: &std::path::Path) -> CalendarWorkspace {
        CalendarWorkspace::new(
            Box::new(MemoryCalendars::new(Access::Denied, vec![], vec![])),
            dir.into(),
        )
    }
    fn plan(calendar: &str) -> NewEvent {
        NewEvent {
            calendar: calendar.into(),
            title: "sport".into(),
            start: 1000,
            end: 3000,
            time_zone: None,
            notes: Some("Walk".into()),
            url: Some("epizen://task?note=a&id=b&vault=c".into()),
        }
    }
    #[test]
    fn personal_plans_survive_restart_and_stale_occurrences_without_permission() {
        let dir = tempfile::tempdir().unwrap();
        let first = local(dir.path());
        assert_eq!(first.calendars().unwrap(), vec![personal()]);
        let made = first.create(&plan(LOCAL)).unwrap();
        let second = local(dir.path());
        assert_eq!(second.events(0, 2000).unwrap(), vec![made.clone()]);
        let at = Occurrence {
            id: made.id.clone(),
            start: made.start,
            ..Occurrence::default()
        };
        second
            .update(
                &at,
                &EventChange {
                    start: Some(1500),
                    ..EventChange::default()
                },
            )
            .unwrap();
        assert!(first.delete(&at).is_err());
        first
            .delete(&Occurrence {
                id: made.id,
                start: 1500,
                ..Occurrence::default()
            })
            .unwrap();
        assert!(second.events(0, 2000).unwrap().is_empty());
    }
    #[test]
    fn selecting_calendars_limits_reads_and_writes_and_preserves_events() {
        let dir = tempfile::tempdir().unwrap();
        let hub = CalendarWorkspace::new(Box::new(MemoryCalendars::demo()), dir.path().into());
        let event = hub.create(&plan("work")).unwrap();
        let at = Occurrence {
            id: event.id.clone(),
            start: event.start,
            ..Occurrence::default()
        };
        hub.connect("work", false).unwrap();
        assert!(hub.events(0, 4000).unwrap().is_empty());
        assert!(hub.create(&plan("work")).is_err());
        assert!(hub.delete(&at).is_err());
        assert!(!hub.calendars().unwrap().iter().any(|c| c.id == "work"));
        assert!(hub.catalog().unwrap().iter().any(|c| c.id == "work"));
        hub.create(&plan(LOCAL)).unwrap();
        hub.connect("work", true).unwrap();
        assert_eq!(hub.events(0, 4000).unwrap().len(), 2);
        assert!(hub.create(&plan("holidays")).is_err());
    }
    #[test]
    fn daily_import_reads_only_selected_connected_sources() {
        let dir = tempfile::tempdir().unwrap();
        let hub = CalendarWorkspace::new(Box::new(MemoryCalendars::demo()), dir.path().into());
        hub.create(&plan("work")).unwrap();
        hub.create(&plan("home")).unwrap();
        hub.create(&plan(LOCAL)).unwrap();
        let found = hub.import_events(0, 4000, vec!["work".into()]).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].calendar, "work");
        hub.connect("work", false).unwrap();
        assert!(
            hub.import_events(0, 4000, vec!["work".into()])
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            hub.import_events(0, 4000, vec![LOCAL.into()])
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn newly_granted_access_requires_calendar_selection_and_corruption_preserves_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let system = MemoryCalendars::new(
            Access::Unknown,
            MemoryCalendars::demo().calendars().unwrap(),
            vec![],
        );
        let hub = CalendarWorkspace::new(Box::new(system), dir.path().into());
        assert_eq!(hub.ask().unwrap(), Access::Allowed);
        assert_eq!(hub.calendars().unwrap(), vec![personal()]);
        hub.connect("home", true).unwrap();
        assert_eq!(hub.calendars().unwrap().len(), 2);
        let path = dir.path().join("calendar.json");
        fs::write(&path, b"damaged").unwrap();
        assert!(hub.create(&plan(LOCAL)).is_err());
        assert_eq!(fs::read(path).unwrap(), b"damaged");
    }

    struct DecliningCalendars(Mutex<Access>);

    impl Calendars for DecliningCalendars {
        fn access(&self) -> Access {
            *self.0.lock().unwrap()
        }
        fn request_access(&self) -> Access {
            let mut access = self.0.lock().unwrap();
            *access = Access::Denied;
            *access
        }
        fn calendars(&self) -> Result<Vec<CalendarInfo>, String> {
            Err("denied".into())
        }
        fn events(&self, _from: i64, _to: i64) -> Result<Vec<Event>, String> {
            Err("denied".into())
        }
        fn create(&self, _event: &NewEvent) -> Result<Event, String> {
            Err("denied".into())
        }
        fn update(&self, _at: &Occurrence, _change: &EventChange) -> Result<Event, String> {
            Err("denied".into())
        }
        fn delete(&self, _at: &Occurrence) -> Result<(), String> {
            Err("denied".into())
        }
    }

    #[test]
    fn denied_ask_does_not_wipe_existing_or_default_calendar_selection() {
        // Default None selection stays None when ask() is called while Denied.
        let default_dir = tempfile::tempdir().unwrap();
        let denied_default = CalendarWorkspace::new(
            Box::new(MemoryCalendars::new(
                Access::Denied,
                MemoryCalendars::demo().calendars().unwrap(),
                vec![],
            )),
            default_dir.path().into(),
        );
        assert_eq!(denied_default.ask().unwrap(), Access::Denied);
        assert_eq!(denied_default.read().unwrap().connected, None);
        let reopened_default = CalendarWorkspace::new(
            Box::new(MemoryCalendars::demo()),
            default_dir.path().into(),
        );
        assert!(reopened_default.calendars().unwrap().iter().any(|c| c.id == "work"));

        // Existing explicit selection stays intact across Denied ask() and subsequent re-grant.
        let selected_dir = tempfile::tempdir().unwrap();
        let allowed = CalendarWorkspace::new(
            Box::new(MemoryCalendars::demo()),
            selected_dir.path().into(),
        );
        allowed.connect("home", false).unwrap();
        allowed.connect("holidays", false).unwrap();
        assert_eq!(
            allowed.read().unwrap().connected,
            Some(BTreeSet::from(["work".to_owned()]))
        );

        let denied = CalendarWorkspace::new(
            Box::new(MemoryCalendars::new(
                Access::Denied,
                MemoryCalendars::demo().calendars().unwrap(),
                vec![],
            )),
            selected_dir.path().into(),
        );
        assert_eq!(denied.ask().unwrap(), Access::Denied);
        assert_eq!(
            denied.read().unwrap().connected,
            Some(BTreeSet::from(["work".to_owned()]))
        );

        let regranted = CalendarWorkspace::new(
            Box::new(MemoryCalendars::demo()),
            selected_dir.path().into(),
        );
        let ids: BTreeSet<_> = regranted
            .calendars()
            .unwrap()
            .into_iter()
            .map(|c| c.id)
            .collect();
        assert_eq!(ids, BTreeSet::from([LOCAL.to_owned(), "work".to_owned()]));
    }

    #[test]
    fn declined_unknown_ask_does_not_overwrite_connected() {
        // Declining an initial prompt leaves default None untouched.
        let default_dir = tempfile::tempdir().unwrap();
        let hub_default = CalendarWorkspace::new(
            Box::new(DecliningCalendars(Mutex::new(Access::Unknown))),
            default_dir.path().into(),
        );
        assert_eq!(hub_default.ask().unwrap(), Access::Denied);
        assert_eq!(hub_default.read().unwrap().connected, None);

        // Declining a prompt also leaves an existing explicit selection untouched.
        let selected_dir = tempfile::tempdir().unwrap();
        let seed = CalendarWorkspace::new(
            Box::new(MemoryCalendars::demo()),
            selected_dir.path().into(),
        );
        seed.connect("home", false).unwrap();
        seed.connect("holidays", false).unwrap();
        let hub_selected = CalendarWorkspace::new(
            Box::new(DecliningCalendars(Mutex::new(Access::Unknown))),
            selected_dir.path().into(),
        );
        assert_eq!(hub_selected.ask().unwrap(), Access::Denied);
        assert_eq!(
            hub_selected.read().unwrap().connected,
            Some(BTreeSet::from(["work".to_owned()]))
        );
    }
}
