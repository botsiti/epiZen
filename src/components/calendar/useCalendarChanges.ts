import { useEffect } from 'react';
import { onCalendarChanged } from '../../lib/api';

/** Re-read after EventKit syncs or permission changes while System Settings is open. */
export function useCalendarChanges(reload: () => void) {
  useEffect(() => {
    let active = true;
    const refresh = () => { if (active) reload(); };
    // Focus also covers returning to the app before a notification is delivered.
    window.addEventListener('focus', refresh);
    const subscription = onCalendarChanged(refresh);
    // Cover a change between the first read and the asynchronous listener registration.
    void subscription.then(refresh, () => undefined);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      void subscription.then((stop) => stop(), () => undefined);
    };
  }, [reload]);
}
