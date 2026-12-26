import { useEffect } from 'react';
import { onCalendarChanged } from '../../lib/api';

/** Re-read after EventKit syncs or permission changes while System Settings is open. */
export function useCalendarChanges(reload: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    let mounted = true;
    const refresh = () => { if (mounted) reload(); };
    // Focus also covers returning to the app before a notification is delivered.
    window.addEventListener('focus', refresh);
    const subscription = onCalendarChanged(refresh).catch(() => undefined);
    return () => {
      mounted = false;
      window.removeEventListener('focus', refresh);
      void subscription.then((stop) => stop?.());
    };
  }, [reload, active]);
}
