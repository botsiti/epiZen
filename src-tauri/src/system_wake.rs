//! macOS system wake, clock, and time-zone observer for today-only daily note rollover.
//!
//! Uses `NSWorkspace.sharedWorkspace.notificationCenter` for `NSWorkspaceDidWakeNotification`
//! and `NSNotificationCenter.defaultCenter` for `NSSystemClockDidChangeNotification` and
//! `NSSystemTimeZoneDidChangeNotification`, removing every observer cleanly on `Drop`.

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::{NSNotificationCenter, NSString};

pub struct WakeObserver {
    registrations: Vec<(Retained<NSNotificationCenter>, Retained<AnyObject>)>,
}

impl Drop for WakeObserver {
    fn drop(&mut self) {
        for (center, token) in self.registrations.drain(..) {
            // SAFETY: each token was registered on its paired notification center in `observe_wake`.
            unsafe {
                center.removeObserver(&token);
            }
        }
    }
}

/// Registers native macOS observers for wake, system clock changes, and system time zone changes.
/// Dropping the returned handle removes all three observers cleanly.
pub fn observe_wake(notify: impl Fn() + Send + Sync + 'static) -> WakeObserver {
    let block = RcBlock::new(move |_| notify());
    let default_center = NSNotificationCenter::defaultCenter();
    let mut registrations = Vec::with_capacity(3);

    // SAFETY: `NSWorkspace.sharedWorkspace.notificationCenter` returns the shared workspace
    // notification center; notification names are standard AppKit/Foundation constants.
    unsafe {
        let workspace: Option<Retained<AnyObject>> = msg_send![class!(NSWorkspace), sharedWorkspace];
        if let Some(workspace) = workspace {
            let ws_center: Option<Retained<NSNotificationCenter>> =
                msg_send![&*workspace, notificationCenter];
            if let Some(ws_center) = ws_center {
                let wake_name = NSString::from_str("NSWorkspaceDidWakeNotification");
                let token = ws_center.addObserverForName_object_queue_usingBlock(
                    Some(&wake_name),
                    None,
                    None,
                    &block,
                );
                registrations.push((ws_center, Retained::cast_unchecked(token)));
            }
        }

        for name in [
            "NSSystemClockDidChangeNotification",
            "NSSystemTimeZoneDidChangeNotification",
        ] {
            let ns_name = NSString::from_str(name);
            let token = default_center.addObserverForName_object_queue_usingBlock(
                Some(&ns_name),
                None,
                None,
                &block,
            );
            registrations.push((default_center.clone(), Retained::cast_unchecked(token)));
        }
    }

    WakeObserver { registrations }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    #[test]
    fn delivers_clock_and_zone_notifications_only_while_observing() {
        let count = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&count);
        let observer = observe_wake(move || {
            seen.fetch_add(1, Ordering::SeqCst);
        });

        let center = NSNotificationCenter::defaultCenter();
        let clock_name = NSString::from_str("NSSystemClockDidChangeNotification");
        let zone_name = NSString::from_str("NSSystemTimeZoneDidChangeNotification");

        unsafe {
            center.postNotificationName_object(&clock_name, None);
            center.postNotificationName_object(&zone_name, None);
        }
        assert_eq!(count.load(Ordering::SeqCst), 2);

        drop(observer);
        unsafe {
            center.postNotificationName_object(&clock_name, None);
            center.postNotificationName_object(&zone_name, None);
        }
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }
}
