//! Apple Calendar: its calendars and events, read and written through EventKit on this Mac.
//! Epizen keeps no copy of them. The calendar view shows the events as they are, and a task
//! planned on it becomes an event, so a plan is only ever in one place.
//!
//! Every backend behind `Calendars` is held to the same rules: times are milliseconds since the
//! epoch, an event is one occurrence (`id` and `start`, as a repeating event shares its id), and
//! only a calendar that allows changes is written to.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// Whether the user lets Epizen use their calendars.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    /// Never asked: asking shows the system's prompt.
    Unknown,
    Allowed,
    /// Refused, restricted, or write-only: only System Settings can change it.
    Denied,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarInfo {
    pub source: String,
    pub source_id: String,
    pub id: String,
    pub title: String,
    /// `#rrggbb`.
    pub color: String,
    pub writable: bool,
    /// Where the system puts a new event.
    pub default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub calendar: String,
    pub title: String,
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
    #[serde(default)]
    pub recurring: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_start: Option<i64>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_edit_future: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<EventOrigin>,
    /// What Senioro and Epizen put the task's words in.
    pub notes: Option<String>,
    pub url: Option<String>,
    /// Its calendar allows changes.
    pub writable: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEvent {
    #[serde(rename = "timeZone")]
    pub time_zone: Option<String>,
    pub calendar: String,
    pub title: String,
    pub start: i64,
    pub end: i64,
    #[serde(default)]
    pub all_day: bool,
    pub notes: Option<String>,
    pub url: Option<String>,
}

/// One occurrence of an event: its id, and where it starts now.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub id: String,
    pub start: i64,
    pub calendar: Option<String>,
    pub original_start: Option<i64>,
    #[serde(default)]
    pub future: bool,
}

impl Occurrence {
    pub fn matches(&self, event: &Event) -> bool {
        self.id == event.id
            && self.calendar.as_ref().is_none_or(|id| *id == event.calendar)
            && self.original_start.is_none_or(|start| Some(start) == event.original_start)
            && if self.calendar.is_some() { self.start == event.start }
               else { self.start.abs_diff(event.start) < SAME_START_MS as u64 }
    }

    /// Strict fallback match for DST/timezone-shifted occurrences within a bounded window:
    /// requires exact `id`, `calendar`, and (when present) `original_start`, plus `start` within `window_ms`.
    pub fn matches_within(&self, event: &Event, window_ms: u64) -> bool {
        self.id == event.id
            && self.calendar.as_ref().is_none_or(|id| *id == event.calendar)
            && self.original_start.is_none_or(|start| Some(start) == event.original_start)
            && self.start.abs_diff(event.start) <= window_ms
    }
}

/// The identity used by an existing Markdown focus ID before a provider move or detachment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventOrigin {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub calendar: Option<String>,
    pub id: String,
    pub start: i64,
}

impl Event {
    pub fn occurrence_key(&self) -> String {
        serde_json::to_string(&(
            &self.calendar,
            self.series_key.as_ref().unwrap_or(&self.id),
            self.original_start.or_else(|| self.recurring.then_some(self.start)),
        )).expect("calendar identity serializes")
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct EventChange {
    pub start: Option<i64>,
    pub end: Option<i64>,
    pub title: Option<String>,
    pub notes: Option<String>,
    #[serde(default)]
    pub calendar: Option<String>,
}

pub trait Calendars: Send + Sync {
    fn access(&self) -> Access;
    /// Asks the user the first time, and waits for the answer.
    fn request_access(&self) -> Access;
    /// Refresh account data when the user connects a source.
    fn refresh_sources(&self) -> Result<(), String> { Ok(()) }
    fn calendars(&self) -> Result<Vec<CalendarInfo>, String>;
    /// Every event that overlaps `from`..`to`, all-day ones too, in every calendar.
    fn events(&self, from: i64, to: i64) -> Result<Vec<Event>, String>;
    fn events_in(&self, from: i64, to: i64, selection: Option<&std::collections::BTreeSet<String>>) -> Result<Vec<Event>, String> {
        Ok(self.events(from, to)?.into_iter().filter(|e| selection.is_none_or(|ids| ids.contains(&e.calendar))).collect())
    }
    fn create(&self, event: &NewEvent) -> Result<Event, String>;
    fn update(&self, at: &Occurrence, change: &EventChange) -> Result<Event, String>;
    fn delete(&self, at: &Occurrence) -> Result<(), String>;
}

/// An occurrence is found within a minute of where the page last saw it start.
pub const SAME_START_MS: i64 = 60_000;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// A start and end an event can take: in order, and at most a week long.
pub fn check_times(start: i64, end: i64) -> Result<(), String> {
    if end <= start {
        return Err("An event ends after it starts.".to_owned());
    }
    if end.abs_diff(start) > (7 * DAY_MS) as u64 {
        return Err("An event from Epizen is at most a week long.".to_owned());
    }
    Ok(())
}

/// The times and title an occurrence will have after `change`, checked.
pub fn changed(start: i64, end: i64, title: &str, change: &EventChange) -> Result<(i64, i64, String), String> {
    let next = (change.start.unwrap_or(start), change.end.unwrap_or(end));
    check_times(next.0, next.1)?;
    let title = change.title.clone().unwrap_or_else(|| title.to_owned());
    if title.trim().is_empty() {
        return Err("An event has a title.".to_owned());
    }
    Ok((next.0, next.1, title))
}

/// Calendars kept in memory: the e2e build's, so a test never reaches the real ones, and the
/// unit tests'.
pub struct MemoryCalendars {
    state: Mutex<Memory>,
}

struct Memory {
    access: Access,
    calendars: Vec<CalendarInfo>,
    events: Vec<Event>,
    next: u64,
}

impl MemoryCalendars {
    pub fn new(access: Access, calendars: Vec<CalendarInfo>, events: Vec<Event>) -> Self {
        Self { state: Mutex::new(Memory { access, calendars, events, next: 1 }) }
    }

    /// What the e2e build starts with: access given, a calendar for home (the default) and for
    /// work, a read-only one for holidays, an appointment on 14 August 2026 (a day of the demo
    /// vault's) and a holiday all that day.
    pub fn demo() -> Self {
        let calendar = |id: &str, title: &str, color: &str, writable: bool, default: bool| CalendarInfo {
            source: if id == "work" { "Google" } else { "iCloud" }.into(),
            source_id: if id == "work" { "demo-google" } else { "demo-icloud" }.into(),
            id: id.to_owned(),
            title: title.to_owned(),
            color: color.to_owned(),
            writable,
            default,
        };
        // Around 12:00 UTC: 14 August wherever the test runs, from UTC−11 to UTC+11. The holiday
        // is all-day but only two hours long, so it stays on the 14th in every time zone too.
        let noon = 1_786_708_800_000;
        let hour = 60 * 60 * 1000;
        Self::new(
            Access::Allowed,
            vec![
                calendar("home", "Home", "#5b8def", true, true),
                calendar("work", "Work", "#e0707f", true, false),
                calendar("holidays", "Holidays", "#86d8ac", false, false),
            ],
            vec![
                Event {
                    id: "dentist".to_owned(),
                    calendar: "home".to_owned(),
                    title: "Dentist".to_owned(),
                    start: noon,
                    end: noon + hour,
                    all_day: false,
                    recurring: false, series_key: None, original_start: None, can_edit_future: false, origin: None,
                    notes: Some("check-up".to_owned()),
                    url: None,
                    writable: true,
                },
                Event {
                    id: "holiday".to_owned(),
                    calendar: "holidays".to_owned(),
                    title: "Summer holiday".to_owned(),
                    start: noon - hour,
                    end: noon + hour,
                    all_day: true,
                    recurring: false, series_key: None, original_start: None, can_edit_future: false, origin: None,
                    notes: None,
                    url: None,
                    writable: false,
                },
            ],
        )
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Memory> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Memory {
    fn future(&self, index: usize) -> Result<Vec<usize>, String> {
        let selected = &self.events[index];
        let Some(key) = selected.series_key.as_ref().filter(|_| selected.can_edit_future) else {
            return Err("Calendar does not allow editing future occurrences from this event.".into());
        };
        Ok(self.events.iter().enumerate().filter(|(_, event)| {
            event.calendar == selected.calendar && event.series_key.as_ref() == Some(key)
                && event.original_start >= selected.original_start
        }).map(|(index, _)| index).collect())
    }

    fn allowed(&self) -> Result<(), String> {
        match self.access {
            Access::Allowed => Ok(()),
            _ => Err("Epizen can't use your calendars.".to_owned()),
        }
    }

    fn writable(&self, calendar: &str) -> Result<(), String> {
        match self.calendars.iter().find(|c| c.id == calendar) {
            None => Err("That calendar is gone.".to_owned()),
            Some(c) if !c.writable => Err(format!("{} can't be changed.", c.title)),
            Some(_) => Ok(()),
        }
    }

    fn find(&self, at: &Occurrence) -> Result<usize, String> {
        self.events
            .iter()
            .position(|e| at.matches(e))
            .ok_or_else(|| "That event has changed in Calendar.".to_owned())
    }
}

impl Calendars for MemoryCalendars {
    fn access(&self) -> Access {
        self.lock().access
    }

    fn request_access(&self) -> Access {
        let mut memory = self.lock();
        if memory.access == Access::Unknown {
            memory.access = Access::Allowed;
        }
        memory.access
    }

    fn calendars(&self) -> Result<Vec<CalendarInfo>, String> {
        let memory = self.lock();
        memory.allowed()?;
        Ok(memory.calendars.clone())
    }

    fn events(&self, from: i64, to: i64) -> Result<Vec<Event>, String> {
        let memory = self.lock();
        memory.allowed()?;
        let mut found: Vec<Event> = memory.events.iter().filter(|e| e.start < to && e.end > from).cloned().collect();
        found.sort_by_key(|e| (e.start, e.end));
        Ok(found)
    }

    fn create(&self, event: &NewEvent) -> Result<Event, String> {
        let mut memory = self.lock();
        memory.allowed()?;
        memory.writable(&event.calendar)?;
        check_times(event.start, event.end)?;
        let made = Event {
            id: format!("memory-{}", memory.next),
            calendar: event.calendar.clone(),
            title: event.title.clone(),
            start: event.start,
            end: event.end,
            all_day: event.all_day,
            recurring: false, series_key: None, original_start: None, can_edit_future: false, origin: None,
            notes: event.notes.clone(),
            url: event.url.clone(),
            writable: true,
        };
        memory.next += 1;
        memory.events.push(made.clone());
        Ok(made)
    }

    fn update(&self, at: &Occurrence, change: &EventChange) -> Result<Event, String> {
        let mut memory = self.lock();
        memory.allowed()?;
        let index = memory.find(at)?;
        let calendar = memory.events[index].calendar.clone();
        memory.writable(&calendar)?;
        let event = memory.events[index].clone();
        if !event.writable { return Err("This event is read-only.".into()); }
        let moving = change.calendar.as_deref().filter(|target| *target != calendar);
        if let Some(target) = moving {
            if event.recurring || at.future {
                return Err("Repeating events stay on their current calendar.".into());
            }
            memory.writable(target)?;
        }
        let (start, end, title) = changed(event.start, event.end, &event.title, change)?;
        let mut next = event.clone();
        (next.start, next.end, next.title) = (start, end, title);
        if let Some(notes) = &change.notes { next.notes = Some(notes.clone()); }
        if let Some(target) = moving {
            let source_id = memory.calendars.iter().find(|c| c.id == calendar).map(|c| c.source_id.as_str());
            let target_source_id = memory.calendars.iter().find(|c| c.id == target).map(|c| c.source_id.as_str());
            next.calendar = target.to_owned();
            if source_id != target_source_id {
                next.id = format!("memory-{}", memory.next);
                memory.next += 1;
            }
        }
        if at.future {
            let mut siblings = memory.future(index)?;
            let start_delta = i128::from(start) - i128::from(event.start);
            let end_delta = i128::from(end) - i128::from(event.end);
            let shift = |time: i64, delta| i64::try_from(i128::from(time) + delta).map_err(|_| "The event time is outside the calendar.");
            let mut updates = Vec::new();
            for sibling in siblings.drain(..) {
                let mut copy = memory.events[sibling].clone();
                copy.start = shift(copy.start, start_delta)?;
                copy.end = shift(copy.end, end_delta)?;
                check_times(copy.start, copy.end)?;
                if change.title.is_some() { copy.title.clone_from(&next.title); }
                if change.notes.is_some() { copy.notes.clone_from(&next.notes); }
                updates.push((sibling, copy));
            }
            for (sibling, copy) in updates { memory.events[sibling] = copy; }
        }
        memory.events[index] = next.clone();
        Ok(next)
    }

    fn delete(&self, at: &Occurrence) -> Result<(), String> {
        let mut memory = self.lock();
        memory.allowed()?;
        let index = memory.find(at)?;
        let calendar = memory.events[index].calendar.clone();
        memory.writable(&calendar)?;
        if !memory.events[index].writable { return Err("This event is read-only.".into()); }
        if at.future {
            for sibling in memory.future(index)?.into_iter().rev() { memory.events.remove(sibling); }
        } else {
            memory.events.remove(index);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * 60 * 1000;

    fn plan(calendar: &str, start: i64) -> NewEvent {
        NewEvent {
            time_zone: None,
            calendar: calendar.to_owned(),
            title: "sport".to_owned(),
            start,
            end: start + HOUR,
            all_day: false,
            notes: Some("evening run".to_owned()),
            url: Some("epizen://task?note=a.md&id=20260814-01".to_owned()),
        }
    }

    #[test]
    fn creates_moves_and_deletes_one_occurrence() {
        let cal = MemoryCalendars::demo();
        // 16 August, two days after the demo's appointment and holiday.
        let start = 1_786_903_200_000;
        let made = cal.create(&plan("home", start)).unwrap();
        assert_eq!(made.url.as_deref(), Some("epizen://task?note=a.md&id=20260814-01"));
        assert_eq!(cal.events(start, start + HOUR).unwrap(), vec![made.clone()]);

        // Found within a minute of where it was seen; the other event is left alone.
        let moved = cal
            .update(&Occurrence { id: made.id.clone(), start: start + 30_000, ..Occurrence::default() }, &EventChange { start: Some(start + HOUR), end: Some(start + 2 * HOUR), ..EventChange::default() })
            .unwrap();
        assert_eq!((moved.start, moved.end, moved.title.as_str(), moved.notes.as_deref()), (start + HOUR, start + 2 * HOUR, "sport", Some("evening run")));
        let renamed = cal.update(&Occurrence { id: made.id.clone(), start: start + HOUR, ..Occurrence::default() }, &EventChange { notes: Some("evening swim".to_owned()), ..EventChange::default() }).unwrap();
        assert_eq!((renamed.title.as_str(), renamed.notes.as_deref()), ("sport", Some("evening swim")));
        assert!(cal.events(start, start + HOUR).unwrap().is_empty());
        assert_eq!(cal.events(0, i64::MAX).unwrap().len(), 3);

        let stale = Occurrence { id: made.id.clone(), start, ..Occurrence::default() };
        assert!(cal.delete(&stale).unwrap_err().contains("changed"));
        cal.delete(&Occurrence { id: made.id, start: start + HOUR, ..Occurrence::default() }).unwrap();
        assert_eq!(cal.events(0, i64::MAX).unwrap().len(), 2);
    }

    #[test]
    fn refuses_a_read_only_calendar_a_gone_one_and_times_out_of_order() {
        let cal = MemoryCalendars::demo();
        let start = 1_786_730_400_000;
        assert!(cal.create(&plan("holidays", start)).unwrap_err().contains("can't be changed"));
        assert!(cal.create(&plan("gone", start)).unwrap_err().contains("gone"));
        let mut backwards = plan("home", start);
        backwards.end = start;
        assert!(cal.create(&backwards).unwrap_err().contains("ends after"));
        let mut long = plan("home", start);
        long.end = start + 8 * DAY_MS;
        assert!(cal.create(&long).unwrap_err().contains("a week"));
        let made = cal.create(&plan("work", start)).unwrap();
        let blank = EventChange { title: Some("  ".to_owned()), ..EventChange::default() };
        assert!(cal.update(&Occurrence { id: made.id, start, ..Occurrence::default() }, &blank).unwrap_err().contains("title"));
    }

    #[test]
    fn reads_nothing_until_access_is_given() {
        let cal = MemoryCalendars::new(Access::Unknown, Vec::new(), Vec::new());
        assert!(cal.events(0, 1).is_err());
        assert_eq!(cal.request_access(), Access::Allowed);
        assert_eq!(cal.events(0, 1).unwrap(), Vec::new());
        let denied = MemoryCalendars::new(Access::Denied, Vec::new(), Vec::new());
        assert_eq!(denied.request_access(), Access::Denied);
        assert!(denied.calendars().is_err());
    }

    #[test]
    fn occurrence_matches_within_supports_dst_and_all_day_shifts_strictly() {
        let base_start = 1_786_730_400_000i64;
        let orig = base_start;
        let timed_event = Event {
            id: "evt-rec".into(),
            calendar: "work".into(),
            title: "Standup".into(),
            start: base_start + 3_600_000, // shifted +1h across DST
            end: base_start + 5_400_000,
            all_day: false,
            recurring: true,
            series_key: Some("series-1".into()),
            original_start: Some(orig),
            can_edit_future: true,
            origin: None,
            notes: None,
            url: None,
            writable: true,
        };
        let at = Occurrence {
            id: "evt-rec".into(),
            start: base_start,
            calendar: Some("work".into()),
            original_start: Some(orig),
            future: false,
        };
        assert!(!at.matches(&timed_event));
        assert!(at.matches_within(&timed_event, 2 * 3_600_000));
        // Wrong original_start must still be rejected.
        let wrong_occ = Occurrence { original_start: Some(orig + 86_400_000), ..at.clone() };
        assert!(!wrong_occ.matches_within(&timed_event, 2 * 3_600_000));
    }

    #[test]
    fn moves_events_within_and_across_sources_and_guards_invalid_targets() {
        let mut calendars = MemoryCalendars::demo().calendars().unwrap();
        calendars.push(CalendarInfo {
            source: "iCloud".into(),
            source_id: "demo-icloud".into(),
            id: "study".into(),
            title: "Study".into(),
            color: "#6b8afd".into(),
            writable: true,
            default: false,
        });
        let start = 1_786_903_200_000;
        let recurring = Event {
            id: "rec-1".into(),
            calendar: "home".into(),
            title: "Standup".into(),
            start,
            end: start + HOUR,
            all_day: false,
            recurring: true,
            series_key: Some("series-1".into()),
            original_start: Some(start),
            can_edit_future: true,
            origin: None,
            notes: None,
            url: None,
            writable: true,
        };
        let cal = MemoryCalendars::new(Access::Allowed, calendars, vec![recurring.clone()]);
        let made = cal.create(&plan("home", start + 2 * HOUR)).unwrap();
        let occ = Occurrence {
            id: made.id.clone(),
            start: made.start,
            calendar: Some("home".into()),
            ..Occurrence::default()
        };

        // Read-only and missing targets are rejected.
        assert!(cal.update(&occ, &EventChange { calendar: Some("holidays".into()), ..EventChange::default() })
            .unwrap_err()
            .contains("can't be changed"));
        assert!(cal.update(&occ, &EventChange { calendar: Some("gone".into()), ..EventChange::default() })
            .unwrap_err()
            .contains("gone"));

        // Recurring events cannot move across calendars.
        let rec_occ = Occurrence {
            id: recurring.id.clone(),
            start: recurring.start,
            calendar: Some("home".into()),
            original_start: recurring.original_start,
            future: false,
        };
        assert_eq!(
            cal.update(&rec_occ, &EventChange { calendar: Some("study".into()), ..EventChange::default() }).unwrap_err(),
            "Repeating events stay on their current calendar."
        );

        // Same-source move preserves the event ID.
        let same_source = cal
            .update(&occ, &EventChange { calendar: Some("study".into()), ..EventChange::default() })
            .unwrap();
        assert_eq!(same_source.calendar, "study");
        assert_eq!(same_source.id, made.id);
        assert_eq!(same_source.url, made.url);

        // Cross-source move updates the event ID and preserves fields.
        let cross_occ = Occurrence {
            id: same_source.id.clone(),
            start: same_source.start,
            calendar: Some("study".into()),
            ..Occurrence::default()
        };
        let cross_source = cal
            .update(&cross_occ, &EventChange { calendar: Some("work".into()), ..EventChange::default() })
            .unwrap();
        assert_eq!(cross_source.calendar, "work");
        assert_ne!(cross_source.id, same_source.id);
        assert_eq!(cross_source.notes, made.notes);
        assert_eq!(cross_source.url, made.url);
    }

    #[test]
    fn event_origin_is_backwards_compatible_without_calendar() {
        let legacy: EventOrigin = serde_json::from_str(r#"{"id":"evt-1","start":42}"#).unwrap();
        assert_eq!(legacy, EventOrigin { calendar: None, id: "evt-1".into(), start: 42 });
        assert_eq!(serde_json::to_string(&legacy).unwrap(), r#"{"id":"evt-1","start":42}"#);

        let with_cal = EventOrigin { calendar: Some("home".into()), id: "evt-1".into(), start: 42 };
        let encoded = serde_json::to_string(&with_cal).unwrap();
        assert!(encoded.contains(r#""calendar":"home""#));
        assert_eq!(serde_json::from_str::<EventOrigin>(&encoded).unwrap(), with_cal);
    }
}
