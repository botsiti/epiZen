import { lazy, memo, Suspense, useCallback, useContext, useEffect, useMemo, type ComponentProps } from 'react';
import { ProjectStore } from '../projects/useProjects';
import { isRecentDay, dayKey } from '../../lib/timer';
import { panelView, type TrayDestination } from '../../lib/tray';
import type { DayEntry } from '../../lib/rollup';
import type { PluginDisplays } from '../../lib/pluginDisplay';
import { BreakToast } from './BreakToast';
import type { CalendarView } from './CalendarView';
import type { FocusHow } from './FocusMenu';
import { isCurrentBreakAlert, testBreakAlert, type BreakAlert } from './notifications';
import { useNotificationWarning } from './useNotificationWarning';
import { TimerPill } from './TimerPill';
import type { TaskChoice } from './types';
import { useTimerStore } from './useTimer';
import { useTrayBridge } from '../tray/useTrayBridge';
import { loadScreen } from '../workspace/loadScreen';

const LazyCalendarView = loadScreen(async () => (await import('./CalendarView')).CalendarView);
const FocusTimerSettings = lazy(() => import('../settings/FocusTimerSettings').then((m) => ({ default: m.FocusTimerSettings })));

export const SidebarTimerPill = memo(function SidebarTimerPill({ onOpen }: { onOpen: () => void }) {
  const timer = useTimerStore();
  return <TimerPill timer={timer} onOpen={onOpen} />;
});

export const TimerBreakToast = memo(function TimerBreakToast({
  alert,
  enabled,
  vault,
  focusToday,
  onDismiss,
}: {
  alert?: BreakAlert;
  enabled: boolean;
  vault?: string;
  focusToday: Date;
  onDismiss: () => void;
}) {
  const timer = useTimerStore();
  const valid = Boolean(alert && enabled && isCurrentBreakAlert(alert, timer.state));
  useEffect(() => {
    if (alert && !valid) onDismiss();
  }, [alert, valid, onDismiss]);

  if (!alert || !valid) return null;
  return (
    <BreakToast
      key={alert.id}
      alert={alert}
      rest={timer.state.rest}
      onStartBreak={(seconds, kind) => timer.startRest(seconds, kind)}
      onSkipBreak={() => {
        if (timer.state.rest) timer.endRest();
        else if (timer.state.pendingBreak) timer.skipBreakToFocus();
      }}
      onStartNext={() => {
        const last = timer.state.lastTask;
        if (last && last.vault === vault && isRecentDay(last.day, dayKey(focusToday))) {
          timer.start(last, 'pomodoro', timer.state.prefs.minutes);
        }
      }}
      onPause={timer.pause}
      onDismiss={onDismiss}
    />
  );
});

export interface TraySyncProps {
  enabled: boolean;
  vault?: string;
  vaultName?: string;
  setup?: 'existing' | 'create';
  menubarDisplay: PluginDisplays['menubar'];
  timerEnabled: boolean;
  periodicEnabled: boolean;
  calendarEnabled: boolean;
  focusToday: Date;
  calendarTimeZone?: string;
  trayColors: Map<string, string> | undefined;
  taskColor: (tag?: string) => string;
  todayEntry: DayEntry;
  todayText?: string;
  startProblem?: string;
  onStart: (choice: TaskChoice, how: FocusHow) => void;
  onStale: () => void;
  onOpenDestination: (destination: TrayDestination, navigation: { dailyNote: boolean; calendar: boolean }) => void;
  onMenuBarChange: (status: { problem?: string; retry: () => void }) => void;
}

export const TimerTraySync = memo(function TimerTraySync(props: TraySyncProps) {
  const timer = useTimerStore();
  const hasFocusSession = props.timerEnabled && timer.state.session?.task.vault === props.vault;
  const notificationWarning = useNotificationWarning(timer.state, hasFocusSession);
  const unwritten = timer.state.pending.filter((block) => timer.failures.has(block.id)).length;
  const navigation = useMemo(
    () => ({
      dailyNote: Boolean(props.vaultName && !props.setup && props.periodicEnabled),
      calendar: Boolean(props.vaultName && !props.setup && props.calendarEnabled),
    }),
    [props.vaultName, props.setup, props.periodicEnabled, props.calendarEnabled],
  );
  const trayView = useMemo(
    () =>
      panelView({
        vault: props.vaultName,
        scope: props.vault,
        options: {
          timer: props.timerEnabled,
          tasks: props.periodicEnabled,
          sound: props.menubarDisplay.sections.sound !== false,
          density: props.menubarDisplay.density,
        },
        navigation,
        today: props.focusToday,
        calendarTimeZone: props.calendarTimeZone,
        planColors: props.trayColors,
        taskColor: props.taskColor,
        path: props.todayEntry.path,
        text: props.todayText,
        day: props.todayEntry.day,
        timer: timer.state,
        unwritten,
        problem: props.startProblem ?? (timer.saveError && `The timer couldn’t save itself: ${timer.saveError}`) ?? notificationWarning,
      }),
    [
      props.vaultName,
      props.vault,
      props.timerEnabled,
      props.periodicEnabled,
      props.menubarDisplay,
      navigation,
      props.focusToday,
      props.calendarTimeZone,
      props.trayColors,
      props.taskColor,
      props.todayEntry,
      props.todayText,
      timer.state,
      timer.saveError,
      unwritten,
      props.startProblem,
      notificationWarning,
    ],
  );
  const { onOpenDestination, onMenuBarChange } = props;
  const onOpen = useCallback(
    (destination: TrayDestination) => onOpenDestination(destination, navigation),
    [onOpenDestination, navigation],
  );
  const menuBar = useTrayBridge(timer, trayView, { onStart: props.onStart, onStale: props.onStale, onOpen }, props.enabled);
  useEffect(() => {
    onMenuBarChange(menuBar);
  }, [menuBar.problem, menuBar.retry, onMenuBarChange, menuBar]);
  return null;
});

export function CalendarTimerBridge({ openProject, ...props }: Omit<ComponentProps<typeof CalendarView>, 'timer' | 'business'> & {
  openProject: (id: string, completed: boolean) => void;
}) {
  const timer = useTimerStore();
  const store = useContext(ProjectStore);
  const business = useMemo(() => store && ({
    projects: store.catalog?.projects ?? [], loading: store.loading, busy: store.busy, error: store.error,
    change: store.change, reload: store.reload, openProject,
  }), [store, openProject]);
  return <Suspense fallback={null}><LazyCalendarView {...props} timer={timer} business={business} /></Suspense>;
}

export function FocusTimerSettingsBridge({
  vault,
  timerEnabled,
  startProblem,
  onShowTestAlert,
  nextAlertId,
  ...rest
}: Omit<ComponentProps<typeof FocusTimerSettings>, 'timer' | 'onTestNotification'> & {
  vault?: string;
  timerEnabled: boolean;
  onShowTestAlert: (alert: BreakAlert) => void;
  nextAlertId: () => number;
}) {
  const timer = useTimerStore();
  const hasFocusSession = timerEnabled && timer.state.session?.task.vault === vault;
  const notificationWarning = useNotificationWarning(timer.state, hasFocusSession);
  return (
    <Suspense fallback={<p role="status" className="muted">Loading focus timer…</p>}>
      <FocusTimerSettings
        {...rest}
        timer={timer}
        startProblem={startProblem ?? notificationWarning}
        onTestNotification={() => {
          const alert = testBreakAlert(nextAlertId(), timer.state.prefs.rest);
          onShowTestAlert(alert);
        }}
      />
    </Suspense>
  );
}
