//! `Calendars` on EventKit: the user's Apple Calendar on this Mac, as Senioro reaches it
//! (`CalendarService.swift`). Every call takes the store's lock and an autorelease pool, so the
//! store is used by one thread at a time and nothing it hands out outlives the call.

use std::sync::Mutex;
use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::Bool;
use objc2::{ClassType, sel};
use objc2_app_kit::NSColorSpace;
use objc2_event_kit::{EKAuthorizationStatus, EKCalendar, EKEntityType, EKEvent, EKEventStore, EKSpan};
use objc2_foundation::{NSArray, NSDate, NSError, NSString, NSTimeZone, NSURL};

use crate::calendar::{Access, CalendarInfo, Calendars, Event, EventChange, NewEvent, Occurrence, changed, check_times};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const TIMED_FALLBACK_WINDOW_MS: i64 = 2 * 60 * 60 * 1000;
/// How long the system's prompt waits for the user before Epizen stops asking.
const PROMPT_WAIT: Duration = Duration::from_secs(600);

/// The store, behind a lock. EventKit's objects aren't marked as safe to send between threads;
/// the lock is what keeps them on one thread at a time.
struct Store(Retained<EKEventStore>);
// SAFETY: the store is only reached through `EventKit::with`, under the mutex.
unsafe impl Send for Store {}

pub struct EventKit {
    store: Mutex<Option<Store>>,
}

impl EventKit {
    pub fn new() -> Self {
        Self { store: Mutex::new(None) }
    }

    /// Runs `f` on the store, made the first time it is needed, once access is given.
    fn with<T>(&self, f: impl FnOnce(&EKEventStore) -> Result<T, String>) -> Result<T, String> {
        if self.access() != Access::Allowed {
            return Err("Epizen can't use your calendars. Allow it in System Settings, under Privacy & Security, Calendars.".to_owned());
        }
        let mut slot = self.store.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        autoreleasepool(|_| f(made(&mut slot)))
    }
}

/// The store in the slot, made on first use. Making one never prompts; only asking does.
fn made(slot: &mut Option<Store>) -> &EKEventStore {
    // SAFETY: `new` is how an EKEventStore is made.
    &slot.get_or_insert_with(|| Store(unsafe { EKEventStore::new() })).0
}

fn status() -> EKAuthorizationStatus {
    // SAFETY: a class method that only reads the app's permission.
    unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) }
}

fn date(ms: i64) -> Retained<NSDate> {
    NSDate::dateWithTimeIntervalSince1970(ms as f64 / 1000.0)
}

fn ms(date: &NSDate) -> i64 {
    (date.timeIntervalSince1970() * 1000.0).round() as i64
}

fn message(err: &NSError) -> String {
    err.localizedDescription().to_string()
}

/// `#rrggbb` for a calendar's colour, in sRGB.
fn color(calendar: &EKCalendar) -> String {
    // SAFETY: reads the calendar's colour; a colour that can't be put in sRGB comes out grey.
    let rgb = unsafe { calendar.color() }.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace());
    let [r, g, b] = rgb.map_or([0.6; 3], |c| [c.redComponent(), c.greenComponent(), c.blueComponent()]);
    let byte = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", byte(r), byte(g), byte(b))
}

/// A pinned calendar creates zoned events. The default keeps EventKit's native behaviour.
fn event_zone(name: Option<&str>) -> Result<Option<Retained<NSTimeZone>>, String> {
    name.map(|id| NSTimeZone::timeZoneWithName(&NSString::from_str(id))
        .ok_or_else(|| "Apple Calendar does not recognize this time zone.".to_owned())).transpose()
}

/// An event as the page sees it. `None` for one EventKit hasn't given an identifier.
fn event(event: &EKEvent) -> Option<Event> {
    // SAFETY: getters on an event the store just returned, inside its call.
    unsafe {
        let calendar = event.calendar();
        let id = event.eventIdentifier()?.to_string();
        let recurring = event.hasRecurrenceRules() || event.isDetached();
        Some(Event {
            series_key: event.calendarItemExternalIdentifier().map(|value| value.to_string()),
            original_start: recurring.then(|| event.occurrenceDate().map(|date| ms(&date))).flatten(),
            can_edit_future: event.hasRecurrenceRules() && !event.isDetached(),
            origin: None,
            id,
            calendar: calendar.as_ref().map(|c| c.calendarIdentifier().to_string()).unwrap_or_default(),
            title: event.title().to_string(),
            start: ms(&event.startDate()),
            end: ms(&event.endDate()),
            all_day: event.isAllDay(),
            recurring,
            notes: event.notes().map(|notes| notes.to_string()).filter(|notes| !notes.is_empty()),
            url: event.URL().and_then(|url| url.absoluteString()).map(|url| url.to_string()),
            writable: calendar.is_some_and(|c| c.allowsContentModifications()),
        })
    }
}

fn events_between(store: &EKEventStore, from: i64, to: i64) -> Vec<Retained<EKEvent>> {
    // SAFETY: a predicate over every calendar, and the events it matches.
    let found = unsafe {
        let predicate = store.predicateForEventsWithStartDate_endDate_calendars(&date(from), &date(to), None);
        store.eventsMatchingPredicate(&predicate)
    };
    (0..found.count()).map(|i| found.objectAtIndex(i)).collect()
}

fn events_between_in_calendar(
    store: &EKEventStore,
    from: i64,
    to: i64,
    calendar_id: Option<&str>,
) -> Vec<Retained<EKEvent>> {
    // SAFETY: queries either the resolved single calendar or all calendars in a bounded range.
    let found = unsafe {
        let single = calendar_id
            .and_then(|id| store.calendarWithIdentifier(&NSString::from_str(id)))
            .map(|cal| NSArray::from_retained_slice(&[cal]));
        let predicate = store.predicateForEventsWithStartDate_endDate_calendars(
            &date(from),
            &date(to),
            single.as_deref(),
        );
        store.eventsMatchingPredicate(&predicate)
    };
    (0..found.count()).map(|i| found.objectAtIndex(i)).collect()
}

/// The occurrence the page means: tries O(1) `eventWithIdentifier` first, then falls back to
/// bounded single-calendar queries (±2h for timed recurrences, ±24h for all-day shifts)
/// while keeping identity matching strict on `id`, `calendar`, and `original_start`.
fn occurrence(store: &EKEventStore, at: &Occurrence) -> Result<Retained<EKEvent>, String> {
    if !at.future {
        // SAFETY: `eventWithIdentifier` returns a retained EKEvent if present in the store.
        let direct = unsafe { store.eventWithIdentifier(&NSString::from_str(&at.id)) };
        if let Some(found) = direct
            && event(&found).is_some_and(|candidate| at.matches(&candidate))
        {
            return Ok(found);
        }
    }
    let nearby = events_between_in_calendar(
        store,
        at.start.saturating_sub(TIMED_FALLBACK_WINDOW_MS),
        at.start.saturating_add(TIMED_FALLBACK_WINDOW_MS),
        at.calendar.as_deref(),
    );
    if let Some(exact) = nearby
        .iter()
        .find(|candidate| event(candidate).is_some_and(|c| at.matches(&c)))
    {
        return Ok(exact.clone());
    }
    if let Some(shifted) = nearby.into_iter().find(|candidate| {
        event(candidate).is_some_and(|c| {
            (c.all_day || at.original_start.is_some())
                && at.matches_within(&c, TIMED_FALLBACK_WINDOW_MS as u64)
        })
    }) {
        return Ok(shifted);
    }
    events_between_in_calendar(
        store,
        at.start.saturating_sub(DAY_MS),
        at.start.saturating_add(DAY_MS),
        at.calendar.as_deref(),
    )
    .into_iter()
    .find(|candidate| {
        event(candidate).is_some_and(|c| c.all_day && at.matches_within(&c, DAY_MS as u64))
    })
    .ok_or_else(|| "That event has changed in Calendar.".to_owned())
}

fn span(event: &EKEvent, at: &Occurrence) -> Result<EKSpan, String> {
    if !at.future { return Ok(EKSpan::ThisEvent); }
    // SAFETY: reads recurrence on an event fetched from this store.
    if unsafe { event.hasRecurrenceRules() && !event.isDetached() } { Ok(EKSpan::FutureEvents) }
    else { Err("Calendar does not allow editing future occurrences from this event.".into()) }
}

fn writable(event: &EKEvent) -> Result<(), String> {
    // SAFETY: getters on an event the store just returned.
    match unsafe { event.calendar() } {
        Some(calendar) if unsafe { calendar.allowsContentModifications() } => Ok(()),
        Some(calendar) => Err(format!("{} can't be changed.", unsafe { calendar.title() })),
        None => Err("That event has no calendar.".to_owned()),
    }
}

fn move_across_sources<T, C, D, R>(create: C, delete_source: D, rollback_target: R) -> Result<T, String>
where
    C: FnOnce() -> Result<T, String>,
    D: FnOnce() -> Result<(), String>,
    R: FnOnce(&T) -> Result<(), String>,
{
    let created = create()?;
    match delete_source() {
        Ok(()) => Ok(created),
        Err(delete_err) => match rollback_target(&created) {
            Ok(()) => Err(delete_err),
            Err(rollback_err) => Err(format!(
                "Could not remove the original event ({delete_err}), and rolling back the copy also failed ({rollback_err}). Check both calendars for a duplicate."
            )),
        },
    }
}

/// The prompt as macOS 13 and earlier ask it.
#[allow(deprecated)]
fn ask_before_macos_14(store: &EKEventStore, answered: &RcBlock<dyn Fn(Bool, *mut NSError)>) {
    // SAFETY: as in `request_access`.
    unsafe { store.requestAccessToEntityType_completion(EKEntityType::Event, RcBlock::as_ptr(answered)) };
}

impl Calendars for EventKit {
    fn access(&self) -> Access {
        match status() {
            EKAuthorizationStatus::NotDetermined => Access::Unknown,
            EKAuthorizationStatus::FullAccess => Access::Allowed,
            _ => Access::Denied,
        }
    }

    fn request_access(&self) -> Access {
        if self.access() != Access::Unknown {
            return self.access();
        }
        let (tx, rx) = mpsc::channel();
        let answered = RcBlock::new(move |granted: Bool, _error: *mut NSError| {
            let _ = tx.send(granted.as_bool());
        });
        // A denied or timed-out prompt may be followed by a grant in System Settings.
        // Keep the pre-authorization store out of the slot used for actual reads.
        // SAFETY: new returns an owned store that stays alive until the prompt completes.
        let store = unsafe { EKEventStore::new() };
        // SAFETY: EventKit copies the block. macOS 14 renamed the permission request.
        if EKEventStore::class().responds_to(sel!(requestFullAccessToEventsWithCompletion:)) {
            unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&answered)) };
        } else {
            ask_before_macos_14(&store, &answered);
        }
        let _ = rx.recv_timeout(PROMPT_WAIT);
        self.access()
    }

    fn refresh_sources(&self) -> Result<(), String> {
        self.with(|store| {
            // All changes are committed before releasing the lock. All callers receive owned data.
            unsafe {
                store.reset();
                store.refreshSourcesIfNecessary();
            }
            Ok(())
        })
    }

    fn calendars(&self) -> Result<Vec<CalendarInfo>, String> {
        self.with(|store| {
            // SAFETY: getters on the store and the calendars it returns.
            unsafe {
                let default = store.defaultCalendarForNewEvents().map(|c| c.calendarIdentifier().to_string());
                let all = store.calendarsForEntityType(EKEntityType::Event);
                Ok((0..all.count())
                    .map(|i| {
                        let calendar = all.objectAtIndex(i);
                        let id = calendar.calendarIdentifier().to_string();
                        let source = calendar.source();
                        CalendarInfo {
                            source: source.as_ref().map_or_else(|| "Apple Calendar".into(), |s| s.title().to_string()),
                            source_id: source.as_ref().map_or_else(|| "system".into(), |s| s.sourceIdentifier().to_string()),
                            default: default.as_deref() == Some(id.as_str()),
                            title: calendar.title().to_string(),
                            color: color(&calendar),
                            writable: calendar.allowsContentModifications(),
                            id,
                        }
                    })
                    .collect())
            }
        })
    }

    fn events(&self, from: i64, to: i64) -> Result<Vec<Event>, String> {
        if to <= from || to.abs_diff(from) > (62 * DAY_MS) as u64 {
            return Err("Epizen reads at most two months of events at a time.".to_owned());
        }
        self.with(|store| {
            let mut found: Vec<Event> = events_between(store, from, to).iter().filter_map(|e| event(e)).collect();
            found.sort_by_key(|e| (e.start, e.end));
            Ok(found)
        })
    }

    fn events_in(&self, from: i64, to: i64, selection: Option<&std::collections::BTreeSet<String>>) -> Result<Vec<Event>, String> {
        let Some(ids) = selection else { return self.events(from, to); };
        if to <= from || to.abs_diff(from) > (62 * DAY_MS) as u64 { return Err("Invalid calendar range.".into()); }
        self.with(|store| {
            // SAFETY: the predicate receives calendars resolved from this same store.
            unsafe {
                let calendars: Vec<_> = ids.iter().filter_map(|id| store.calendarWithIdentifier(&NSString::from_str(id))).collect();
                if calendars.is_empty() { return Ok(Vec::new()); }
                let selected = objc2_foundation::NSArray::from_retained_slice(&calendars);
                let predicate = store.predicateForEventsWithStartDate_endDate_calendars(&date(from), &date(to), Some(&selected));
                let matches = store.eventsMatchingPredicate(&predicate);
                Ok((0..matches.count()).filter_map(|i| event(&matches.objectAtIndex(i))).collect())
            }
        })
    }

    fn create(&self, new: &NewEvent) -> Result<Event, String> {
        check_times(new.start, new.end)?;
        self.with(|store| {
            // SAFETY: a new event in the store, set up and saved inside this call.
            unsafe {
                let calendar = store.calendarWithIdentifier(&NSString::from_str(&new.calendar)).ok_or("That calendar is gone.")?;
                if !calendar.allowsContentModifications() {
                    return Err(format!("{} can't be changed.", calendar.title()));
                }
                let made = EKEvent::eventWithEventStore(store);
                made.setCalendar(Some(&calendar));
                made.setTitle(Some(&NSString::from_str(&new.title)));
                if let Some(zone) = event_zone(new.time_zone.as_deref())? {
                    made.setTimeZone(Some(&zone));
                }
                if new.all_day {
                    made.setAllDay(true);
                }
                made.setStartDate(Some(&date(new.start)));
                made.setEndDate(Some(&date(new.end)));
                if let Some(notes) = &new.notes {
                    made.setNotes(Some(&NSString::from_str(notes)));
                }
                if let Some(url) = &new.url {
                    made.setURL(NSURL::URLWithString(&NSString::from_str(url)).as_deref());
                }
                store.saveEvent_span_commit_error(&made, EKSpan::ThisEvent, true).map_err(|err| message(&err))?;
                event(&made).ok_or_else(|| "Calendar saved the event without an id.".to_owned())
            }
        })
    }

    fn update(&self, at: &Occurrence, change: &EventChange) -> Result<Event, String> {
        self.with(|store| {
            if self.access() != Access::Allowed { return Err("Epizen can't use your calendars.".into()); }
            let found = occurrence(store, at)?;
            writable(&found)?;
            // SAFETY: getters and setters on events owned by this locked store inside an autorelease pool.
            unsafe {
                let current_cal = found.calendar().ok_or_else(|| "That event has no calendar.".to_owned())?;
                let current_cal_id = current_cal.calendarIdentifier().to_string();
                let target_id = change.calendar.as_deref().filter(|id| *id != current_cal_id);
                let (start, end, title) = changed(ms(&found.startDate()), ms(&found.endDate()), &found.title().to_string(), change)?;

                if let Some(target_id) = target_id {
                    let recurring = found.hasRecurrenceRules() || found.isDetached();
                    if recurring || at.future {
                        return Err("Repeating events stay on their current calendar.".to_owned());
                    }
                    let target_cal = store
                        .calendarWithIdentifier(&NSString::from_str(target_id))
                        .ok_or_else(|| "That calendar is gone.".to_owned())?;
                    if !target_cal.allowsContentModifications() {
                        return Err(format!("{} can't be changed.", target_cal.title()));
                    }
                    let same_source = match (current_cal.source(), target_cal.source()) {
                        (Some(a), Some(b)) => a.sourceIdentifier() == b.sourceIdentifier(),
                        _ => false,
                    };
                    if same_source {
                        found.setCalendar(Some(&target_cal));
                        found.setStartDate(Some(&date(start)));
                        found.setEndDate(Some(&date(end)));
                        found.setTitle(Some(&NSString::from_str(&title)));
                        if let Some(notes) = &change.notes {
                            found.setNotes(Some(&NSString::from_str(notes)));
                        }
                        if let Err(err) = store.saveEvent_span_commit_error(&found, EKSpan::ThisEvent, true) {
                            store.reset();
                            return Err(message(&err));
                        }
                        return event(&found).ok_or_else(|| "Calendar lost the event's id.".to_owned());
                    }

                    if found.hasAttendees() {
                        return Err("Events with attendees can only move between calendars in the same account.".to_owned());
                    }

                    let (_, saved) = move_across_sources(
                        || {
                            let made = EKEvent::eventWithEventStore(store);
                            made.setCalendar(Some(&target_cal));
                            made.setTitle(Some(&NSString::from_str(&title)));
                            made.setAllDay(found.isAllDay());
                            if let Some(tz) = found.timeZone() {
                                made.setTimeZone(Some(&tz));
                            }
                            made.setStartDate(Some(&date(start)));
                            made.setEndDate(Some(&date(end)));
                            if let Some(notes) = &change.notes {
                                made.setNotes(Some(&NSString::from_str(notes)));
                            } else if let Some(existing_notes) = found.notes() {
                                made.setNotes(Some(&existing_notes));
                            }
                            if let Some(url) = found.URL() {
                                made.setURL(Some(&url));
                            }
                            if let Some(location) = found.location() {
                                made.setLocation(Some(&location));
                            }
                            made.setAvailability(found.availability());
                            if let Err(err) = store.saveEvent_span_commit_error(&made, EKSpan::ThisEvent, true) {
                                store.reset();
                                return Err(message(&err));
                            }
                            let saved = event(&made).ok_or_else(|| "Calendar saved the event without an id.".to_owned())?;
                            Ok((made, saved))
                        },
                        || {
                            store.removeEvent_span_commit_error(&found, EKSpan::ThisEvent, true).map_err(|err| {
                                store.reset();
                                message(&err)
                            })
                        },
                        |(made, saved)| {
                            let to_remove = store
                                .eventWithIdentifier(&NSString::from_str(&saved.id))
                                .unwrap_or_else(|| made.clone());
                            store.removeEvent_span_commit_error(&to_remove, EKSpan::ThisEvent, true).map_err(|err| {
                                store.reset();
                                message(&err)
                            })
                        },
                    )?;
                    return Ok(saved);
                }

                let span = span(&found, at)?;
                found.setStartDate(Some(&date(start)));
                found.setEndDate(Some(&date(end)));
                found.setTitle(Some(&NSString::from_str(&title)));
                if let Some(notes) = &change.notes {
                    found.setNotes(Some(&NSString::from_str(notes)));
                }
                if let Err(err) = store.saveEvent_span_commit_error(&found, span, true) {
                    store.reset();
                    return Err(message(&err));
                }
            }
            event(&found).ok_or_else(|| "Calendar lost the event's id.".to_owned())
        })
    }

    fn delete(&self, at: &Occurrence) -> Result<(), String> {
        self.with(|store| {
            if self.access() != Access::Allowed { return Err("Epizen can't use your calendars.".into()); }
            let found = occurrence(store, at)?;
            writable(&found)?;
            let span = span(&found, at)?;
            // SAFETY: removes an event the store just returned.
            unsafe {
                store.removeEvent_span_commit_error(&found, span, true).map_err(|err| {
                    store.reset();
                    message(&err)
                })
            }
        })
    }
}

/// Keep listening while the native event loop runs, including while an account performs its first sync.
#[cfg(not(feature = "e2e"))]
pub fn observe_changes(notify: impl Fn() + Send + Sync + 'static) -> impl Drop {
    use objc2::runtime::AnyObject;
    use objc2_event_kit::EKEventStoreChangedNotification;
    use objc2_foundation::NSNotificationCenter;

    struct Observer(Retained<AnyObject>);
    impl Drop for Observer {
        fn drop(&mut self) {
            // SAFETY: this is the opaque token registered with this center below.
            unsafe { NSNotificationCenter::defaultCenter().removeObserver(&self.0) }
        }
    }

    let block = RcBlock::new(move |_| notify());
    // SAFETY: the block is safe on any notification thread. The token is only passed back to the center.
    unsafe {
        let token = NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(EKEventStoreChangedNotification), None, None, &block,
        );
        Observer(Retained::cast_unchecked(token))
    }
}

#[cfg(test)]
mod zone_tests {
    use super::*;

    #[test]
    fn resolves_a_pinned_event_zone_without_opening_any_calendar() {
        assert!(event_zone(None).unwrap().is_none());
        assert_eq!(event_zone(Some("Asia/Tokyo")).unwrap().unwrap().name().to_string(), "Asia/Tokyo");
        assert!(event_zone(Some("Invalid/Zone")).is_err());
    }

    #[test]
    fn cross_source_move_rolls_back_target_when_source_delete_fails() {
        let mut rolled_back = None;
        let result = move_across_sources(
            || Ok("new-event-id".to_owned()),
            || Err("source locked".to_owned()),
            |id| {
                rolled_back = Some(id.clone());
                Ok(())
            },
        );
        assert_eq!(result.unwrap_err(), "source locked");
        assert_eq!(rolled_back.as_deref(), Some("new-event-id"));

        let double_fail = move_across_sources(
            || Ok("new-event-id".to_owned()),
            || Err("source locked".to_owned()),
            |_| Err("target offline".to_owned()),
        );
        let msg = double_fail.unwrap_err();
        assert!(msg.contains("source locked"));
        assert!(msg.contains("target offline"));
        assert!(msg.contains("duplicate"));

        let ok = move_across_sources(
            || Ok("moved-id".to_owned()),
            || Ok(()),
            |_| unreachable!("rollback must not run on success"),
        );
        assert_eq!(ok.unwrap(), "moved-id");
    }
    #[cfg(not(feature = "e2e"))]
    #[test]
    fn delivers_calendar_changes_only_while_observing() {
        use std::sync::{Arc, atomic::{AtomicUsize, Ordering}};
        use objc2_event_kit::EKEventStoreChangedNotification;
        use objc2_foundation::NSNotificationCenter;

        let count = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&count);
        let observer = observe_changes(move || { seen.fetch_add(1, Ordering::SeqCst); });
        // A process-local notification exercises the production native listener without opening a store.
        let notify = || unsafe {
            NSNotificationCenter::defaultCenter().postNotificationName_object(EKEventStoreChangedNotification, None);
        };
        notify();
        assert_eq!(count.load(Ordering::SeqCst), 1);
        drop(observer);
        notify();
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
