//! The on-device calendar and the user's selection of macOS calendars share one app-owned
//! document. System events stay in EventKit. Each change locks, rereads and atomically replaces
//! the document, including when two Epizen processes use the same settings directory.
use std::{collections::BTreeSet, fs, io::Write, path::PathBuf};

use crate::calendar::*;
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

#[derive(Default, Deserialize, Serialize)]
struct Document {
    /// None preserves the calendars available to users of earlier versions.
    connected: Option<BTreeSet<String>>,
    next: u64,
    events: Vec<Event>,
}

impl Document {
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
            .position(|event| event.id == at.id && event.start == at.start)
            .ok_or_else(|| "This plan changed. Reopen it and try again.".into())
    }
}

pub struct CalendarWorkspace {
    system: Box<dyn Calendars>,
    dir: PathBuf,
}

impl CalendarWorkspace {
    pub fn new(system: Box<dyn Calendars>, dir: PathBuf) -> Self {
        Self { system, dir }
    }

    fn read(&self) -> Result<Document, String> {
        match fs::read(self.dir.join("calendar.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|e| format!("The Epizen calendar could not be read. {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Document::default()),
            Err(e) => Err(e.to_string()),
        }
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
        let result = edit(&mut document)?;
        let mut file = tempfile::NamedTempFile::new_in(&self.dir).map_err(err)?;
        serde_json::to_writer(&mut file, &document).map_err(|e| e.to_string())?;
        file.flush().map_err(err)?;
        file.as_file().sync_all().map_err(err)?;
        file.persist(self.dir.join("calendar.json"))
            .map_err(|e| e.to_string())?;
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
        if self.access() != Access::Allowed {
            self.change(|doc| {
                doc.connected.get_or_insert_with(BTreeSet::new);
                Ok(())
            })?;
        }
        Ok(self.system.request_access())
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
        if include_local {
            found.extend(
                doc.events
                    .into_iter()
                    .filter(|e| e.start < to && e.end > from),
            );
        }
        Ok(found)
    }

    fn check_occurrence(&self, at: &Occurrence) -> Result<(), String> {
        let selection = self.read()?;
        if selection.connected.is_none() {
            return Ok(());
        }
        let events = self.system.events_in(
            at.start.saturating_sub(SAME_START_MS),
            at.start.saturating_add(SAME_START_MS),
            selection.connected.as_ref(),
        )?;
        if events.iter().any(|e| {
            e.id == at.id
                && e.start.abs_diff(at.start) < SAME_START_MS as u64
                && selection.includes(&e.calendar)
        }) {
            Ok(())
        } else {
            Err("The event changed or its calendar was disconnected.".into())
        }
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
            self.check_occurrence(at)?;
            return self.system.update(at, change);
        }
        self.change(|doc| {
            let index = doc.occurrence(at)?;
            let event = &mut doc.events[index];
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
            self.check_occurrence(at)?;
            return self.system.delete(at);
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
}
