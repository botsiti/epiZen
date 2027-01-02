import { loadScreen } from './components/workspace/loadScreen';
import { projectDailyActivity } from './lib/dailyActivity';
import { appendCaptureToNote, collectVaultTags, formatOffsetIso } from './lib/capture';
import { capturePreferences } from './lib/capturePreferences';
import { enrichCaptureWithYoutube } from './lib/captureYoutube';
import { createEmptyQuickEntryDraft, type QuickEntryDraftState } from './components/capture/quickEntryDraft';
import { CaptureToast, type CaptureNotice } from './components/capture/CaptureToast';
const QuickEntryDialog = lazy(() => import('./components/capture/QuickEntryDialog').then((m) => ({ default: m.QuickEntryDialog })));
import type { ClipSaveInput } from './components/capture/ClipReviewDialog';
const ClipReviewDialog = lazy(() => import('./components/capture/ClipReviewDialog').then((m) => ({ default: m.ClipReviewDialog })));
import { LIBRARY_MEDIA_LABEL } from './lib/clip';
import { excludedFromVault } from './lib/vaultExclusions';
import { ControlBridge } from './components/control/useControlBridge';
import { AgentAccessProvider, AgentStatus } from './components/connector/AgentAccess';
import type { AssistantContext, OpenLanguageRequest } from './lib/assistant/types';
import { clearParsedNoteCache, parseNote } from './lib/frontmatter';
import { isLanguageLessonNote, isLanguageStudyNote } from './lib/language/detect';
import { PluginShortcuts, type PluginDestination } from './components/workspace/PluginShortcuts';
import { WorkspaceCommands } from './components/workspace/WorkspaceCommands';
import { CORE_PLUGINS, type PluginId } from './lib/pluginCatalog';
import { editorPreferences } from './lib/editorPreferences';
import { AutosaveRecovery } from './components/useAutosave';
import { setVaultImageScope } from './components/useVaultImage';
import { clearRemoteImageCache } from './components/library/remoteImage';
import { resetSearchWorker } from './components/workspace/searchWorkerClient';
import { applyHabitRewards } from './lib/habitRewards';
import { checkWallpaper } from './components/settings/checkWallpaper';
import { LiveWallpaper } from './components/settings/WallpaperMedia';
import { useWallpapers } from './components/settings/useWallpapers';
import { appearanceSettings, type Appearance } from './lib/appearance';
import { applyAppearanceTokens } from './components/settings/windowTheme';
import { InterfaceZoom } from './components/settings/InterfaceZoom';
import { selectedTheme, themeRgb } from './lib/colorThemes';
import { isTauri } from '@tauri-apps/api/core';
import { applyAppearance, calendarAccess, onBreakResponse, takeBreakResponse, updateNavIndexEntries, type BreakResponse, type NoteNavMeta } from './lib/api';
import { createNavMetaIndex, extractNoteNavMeta } from './lib/navigator/extractMeta';
import {
  addNavigatorShortcut,
  clampWidth,
  LEFT_WIDTH_LIMITS,
  navigatorPreferences,
  navigatorPreferencesPatch,
  relocateNavigatorNotePath,
  removeNavigatorNotePath,
  removeNavigatorShortcut,
  sidebarWidthForMode,
  togglePinnedNote,
} from './lib/navigator/preferences';
import type { NavigatorPreferences, SidebarMode } from './lib/navigator/types';
import { calendarAccessActionLabel } from './lib/calendarPermission';
import { useCalendarChanges } from './components/calendar/useCalendarChanges';
import { withHabits, habitActive, habitHistory, habitStats, discoveredHabits, habitNameKey, scoreHabitHistory } from './lib/habits';
const HabitsPage = loadScreen(async () => (await import('./components/habits/HabitsPage')).HabitsPage);
import { useHabitActions } from './components/habits/useHabitActions';
import { Fragment, lazy, startTransition, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type UIEvent } from 'react';
import { Calendar } from './components/Calendar';
import { calendarDay, calendarZonePreference, systemCalendarZone } from './lib/calendarZone';
import { calendarHours, type Hours } from './lib/schedule';
import { chime } from './components/calendar/chime';
import { applyBreakResponse, buildBreakAlert, deliverSystemNotification, type BreakAlert } from './components/calendar/notifications';
const HabitPreferences = lazy(() => import('./components/habits/HabitPreferences').then((m) => ({ default: m.HabitPreferences })));
import { taskRefs } from './components/calendar/taskRefs';
import type { FocusHow } from './components/calendar/FocusMenu';
import type { DeleteDailyTask, TaskChange, TaskChoice } from './components/calendar/types';
import { useDailyCalendarImport } from './components/calendar/useDailyCalendarImport';
import { useTaskPlans } from './components/calendar/useTaskPlans';
import { reason, useNoteWriter } from './components/calendar/useNoteWriter';
import { TimerProvider, useTimerController, useTimerFocusSession, type TimerDeps } from './components/calendar/useTimer';
import { CalendarTimerBridge, FocusTimerSettingsBridge, SidebarTimerPill, TimerBreakToast, TimerTraySync } from './components/calendar/TimerHosts';
const GraphView = loadScreen(async () => (await import('./components/GraphView')).GraphView);
import { NewNote } from './components/NewNote';
import { NoteView, type PendingEditorHandoff } from './components/NoteView';
import { HoverNoteHost, type HoverNoteHostHandle } from './components/hover/HoverNoteHost';
const BaseDocument = loadScreen(async () => (await import('./components/bases/BaseDocument')).BaseDocument);
import { AttachmentView } from './components/bases/AttachmentView';
import { NewBase } from './components/bases/NewBase';
import { BasesProvider } from './components/bases/context';
import { savedPluginDisplays } from './lib/pluginDisplay';
import { PluginDisplayProvider } from './components/workspace/PluginDisplay';
import { reconcileCategoryCalendars } from './lib/categoryCalendars';
import { savedCalendarImport, savedCategoryCalendars, pluginSettings, effectivePlugins, pluginPreferencesPatch, savedHomeSections, visibleHomeSections, savedCheckIns, savedLanguageSettings, savedSynthesisSettings } from './lib/plugins';
import { textIdentity } from './lib/text';
import type { LanguageAiConfig } from './lib/language/ai';
import type { LanguageTabFocus } from './components/language/LanguageTab';
import { SECTIONS, type Section } from './components/settings/settingsSections';
import { PluginRoute } from './components/workspace/PluginRoute';
import { MarkdownHome } from './components/workspace/MarkdownHome';
const Home = loadScreen(async () => (await import('./components/home/Home')).Home);
import { CategoryColors } from './components/CategoryColors';
import { rewardCategory } from './lib/rewardRules';
import { questActivity, taskTags } from './lib/questActivity';
import { collectPomodoroSessions } from './lib/pomodoroStats';
import { useQuestRules } from './components/settings/useQuestRules';
const QuestPage = loadScreen(async () => (await import('./components/insights/Insights')).QuestPage);
const StatisticsPage = loadScreen(async () => (await import('./components/insights/Insights')).StatisticsPage);
const YearDashboard = loadScreen(async () => (await import('./components/home/YearDashboard')).YearDashboard);
const Summaries = loadScreen(async () => (await import('./components/home/Summaries')).Summaries);
import { ErrorBoundary } from './components/ErrorBoundary';
const LibraryView = loadScreen(async () => (await import('./components/library/LibraryView')).LibraryView);
import { useLibraryFilters } from './components/library/useLibraryFilters';
import type { PeriodicSpec } from './components/periodic/types';
import { MissingNote, NoVault, Problem, Unsaved } from './components/Screens';
const MobileShell = lazy(() => import('./components/mobile/MobileShell').then((m) => ({ default: m.MobileShell })));
const VaultSyncSheet = lazy(() => import('./components/sync/VaultSyncSheet').then((m) => ({ default: m.VaultSyncSheet })));
import type { MobileModuleId } from './components/mobile/MobileMoreDrawer';
import type { MobilePeriod } from './components/mobile/MobilePeriodicView';
import { computeMobileHabits, validateMobileNoteTitle } from './components/mobile/mobileHabits';
import { useMobileMode } from './components/mobile/useMobileMode';
import type { VaultOperation } from './components/workspace/VaultManager';
const VaultSetup = lazy(() => import('./components/workspace/VaultSetup').then((m) => ({ default: m.VaultSetup })));
const VaultManager = lazy(() => import('./components/workspace/VaultManager').then((m) => ({ default: m.VaultManager })));
import { changedPeriodicLocations, calendarLocations, createStarterVault, starterNotes, vaultPreferences, vaultPreferencesPatch } from './lib/vaultSetup';
import { albumStorefront as readAlbumStorefront, librarySources } from './lib/librarySources';
import { attachmentLocation, creationFolder } from './lib/filePreferences';
import { noteLinkTargets } from './lib/fileLinks';
import { relocatedNoteSettings, taskPathResolver } from './lib/noteRelocation';
import type { SettingsDraft } from './components/SettingsScreen';
const SettingsScreen = loadScreen(async () => (await import('./components/SettingsScreen')).SettingsScreen);
import { BusinessLayer } from './components/workspace/BusinessLayer';
import { ProjectSession } from './components/projects/ProjectSession';
import { Sidebar } from './components/Sidebar';
import { SidebarRename, useInlineRename } from './components/workspace/useInlineRename';
import { NoteActionDialog, NoteMenu, type NoteAction } from './components/workspace/NoteActions';
import { useTrayTaskColors } from './components/tray/useTrayTaskColors';
const NeighborhoodPanel = lazy(() => import('./components/neighborhood/NeighborhoodPanel').then((m) => ({ default: m.NeighborhoodPanel })));
const TriageInbox = loadScreen(async () => (await import('./components/triage/TriageInbox')).TriageInbox);
const DayCreationsView = loadScreen(async () => (await import('./components/periodic/DayCreationsView')).DayCreationsView);
const InlineSynthesisBar = lazy(() => import('./components/editor/InlineSynthesisBar').then((m) => ({ default: m.InlineSynthesisBar })));
import type { EditorHandle } from './components/Editor';
import {
  appendSynthesisSection,
  buildEvergreenFromSynthesis,
  insertSynthesisAtCursor,
} from './lib/assistant/synthesis';
import {
  attachLinkToCapture,
  buildEvergreenNoteFromCapture,
  createTriageInboxIndex,
  markCaptureTriageField,
  markNoteTriageField,
  undoCaptureTriageField,
  undoNoteTriageField,
  type PromoteCaptureInput,
  type TriageCaptureItem,
  type TriageItem,
  type TriageUndoPayload,
} from './lib/triageInbox';
import { RightSidebar } from './components/workspace/RightSidebar';
import { OutlinePanel } from './components/workspace/OutlinePanel';
import { useOutlineSource, type OutlineSource } from './components/workspace/outlineSource';
const LanguageReviewSettings = lazy(() => import('./components/language/LanguageReviewSettings').then((m) => ({ default: m.LanguageReviewSettings })));
import { vaultReviewSettings, reviewPreferencesPatch } from './lib/assistant/types';
import { TabBar } from './components/workspace/TabBar';
import { useGraphProjection } from './components/graph/useGraphProjection';
import { useGraphPreferences } from './components/graph/useGraphPreferences';
import { useScrollMemory } from './components/workspace/useScrollMemory';
import { flushSync } from 'react-dom';
import { SearchVaultContext } from './components/workspace/searchContext';
import type { SearchLocation } from './lib/fileSearch';
const FileFinder = loadScreen(async () => (await import('./components/workspace/FileFinder')).FileFinder);
import { HighlightBindings } from './components/editor/HighlightBindings';
import { readUserKeys, shortcutPatch } from './components/workspace/fileShortcuts';
import type { SidebarCommands } from './components/Sidebar';
import { useShortcuts } from './components/workspace/useShortcuts';
import { useExplorer } from './components/workspace/useExplorer';
import { useWorkspace } from './components/workspace/useWorkspace';
import {
  closeNow,
  createNote,
  createFolder,
  bootstrapWorkspace,
  readVaultHydrationBinary,
  readVaultSnapshot,
  trashNote,
  type NoteEdit,
  renameNote,
  revealNote,
  revealFolder,
  getSettings,
  guardClose,
  listFiles,
  pickVault,
  openRecentVault,
  createVault,
  relocateVault,
  onMenu,
  onSystemWake,
  readAllNotes,
  readNotesBatch,
  readNote,
  writeNoteScoped,
  captureCommitAttachments,
  captureDiscardBatch,
  captureMarkCommitted,
  captureMarkFailed,
  capturePickFiles,
  captureStageFile,
  captureListPending,
  clipAckPending,
  clipCommitNote,
  clipListPending,
  clipReadClipboard,
  onClipPending,
  onQuickEntrySubmit,
  quickEntryPublish,
  showQuickEntry,
  type PendingClipRequest,
  type QuickEntrySubmissionPayload,
  updateSettings,
  vaultStatus,
  type Settings,
  type VaultFile,
  type VaultStatus,
} from './lib/api';
import { defaultTaskColor } from './lib/categories';
import { addDays, formatDate, parseDate, today, sameDay } from './lib/dates';
import { parseDay, taskLabel } from './lib/day';
import { createDailyNoteReader, overlayDayProse } from './lib/dailyNoteIndex';
import { addTask } from './lib/edits';
import { addBlock, findTask, focusIdOf, hasTask, newTaskLabel } from './lib/timeblocks';
import { dayKey, type PendingBlock } from './lib/timer';
import type { GraphNode } from './lib/graph';
import { buildVaultGraph } from './lib/graphData';
import { DEFAULT_LIFETIME_YEARS, parseBirthDate, validLifetimeYears } from './lib/home';
import {
  createHeadingIndex,
  detectSingleHeadingRename,
  resolveHeadingWikilink,
  rewriteHeadingLinksInText,
  type NoteHeading,
} from './lib/headingLinks';
import { createLinkIndex, type Backlink } from './lib/linkIndex';
import {
  addRelationshipToFrontmatter,
  createRelationshipIndex,
  getNoteNeighborhood,
  removeRelationshipFromFrontmatter,
  type NeighborhoodItem,
} from './lib/relationships';
import { renameLinkEdits } from './lib/rename';
import { DEFAULT_FILTERS, genreCounts, hiddenColumns, isLibraryLayout, kindOfPath, type LibraryLayout, type LibraryTab, type ListColumn , libraryTemplateText } from './lib/library';
import type { LibraryFilters } from './lib/library';
import { applyFileMeta, createDayCreationsIndex, createHabitCatalogIndex, createLanguageTextsCache, createLibraryIndex, createMediaIndex, createPeriodicCatalog, createQuestIndex, type FileMeta } from './lib/vaultIndex';
import { removeFileList, removeMetaMap, removeTextMap, renameCandidateNeedles, upsertFileList, upsertFolderList, upsertMetaMap, upsertTextMap, type VaultDelta } from './lib/vaultDelta';
import { podcastSettings } from './lib/podcasts';
import { sharedLinkResolver, noteFolder, noteTitle, vaultLinkPath } from './lib/links';
import {
  assertPeriodicNote,
  periodicCatalog,
  periodicFeatures,
  periodicSettings,
  rememberPeriodic,
  type PeriodicRecognition,
  periodicPath,
  periodKey,
  periodOfName,
  type Period,
  type PeriodicSettings,
} from './lib/periodic';
import { artPaths, changeQuest, setQuestProgress, toggleQuest, type Quest, type QuestChange } from './lib/quests';
import type { DayEntry } from './lib/rollup';
import { broadcastExternalSync, getLiveEditors, hasUnsavedEditor } from './lib/editorRegistry';
import { flushAll, hasActiveNoteDraft, hasPendingNoteSave, isAlreadyExistsError, isNotePathBusy, isVaultOperationActive, runBackgroundWrite, runExclusiveVaultOperation, serializeByPath, trackSave, whenPathQueuesIdle, whenSaved } from './lib/saving';
import {
  activate,
  activeTab,
  back as goBack,
  close as closeTab,
  closeActive,
  closeOtherTabs,
  currentView,
  cycle,
  forward as goForward,
  HOME,
  notePath,
  open,
  openTab,
  parseRightSidebar,
  replaceView,
  renameNoteViews,
  setPinned,
  showIn,
  type PanelId,
  type RightSidebar as RightSidebarState,
  type View,
} from './lib/tabs';
import { checkToday, useToday, useTodayCheck } from './lib/useToday';
import { autoDailyDecision } from './lib/autoDaily';
import type { TrayDestination } from './lib/tray';
import { buildTree, countFolders, countTreeFolders, type TreeNode } from './lib/tree';

const EMPTY_TRIAGE_ITEMS: readonly TriageItem[] = [];
const EMPTY_BACKLINKS: Backlink[] = [];
const EMPTY_GENRES: string[] = [];
const EMPTY_TAGS: string[] = [];
const EMPTY_STRINGS: readonly string[] = [];
const EMPTY_TREE: TreeNode[] = [];
const EMPTY_TEXTS: ReadonlyMap<string, string> = new Map();
const AGENT_STATUS_EL = <AgentStatus />;

export function App() {
  const mobileMode = useMobileMode();
  const [setup, setSetup] = useState<'existing' | 'create'>();
  const [status, setStatus] = useState<VaultStatus>();
  const vault = status?.state === 'open' ? status.root : undefined;
  const [businessRoot, setBusinessRoot] = useState<string>();
  const [businessProject, setBusinessProject] = useState<{ id: string; completed: boolean }>();
  const inBusiness = Boolean(vault && businessRoot === vault);
  const returnToLife = useCallback(() => setBusinessRoot(undefined), []);
  const vaultRef = useRef(vault);
  useEffect(() => { vaultRef.current = vault; }, [vault]);
  useEffect(() => {
    setVaultImageScope(vault);
    return () => {
      clearParsedNoteCache();
      clearRemoteImageCache();
      resetSearchWorker();
    };
  }, [vault]);
  const [files, setFiles] = useState<VaultFile[]>([]);
  const [fileMeta, setFileMeta] = useState<ReadonlyMap<string, FileMeta>>(() => new Map());
  const [navMetaSeed, setNavMetaSeed] = useState<ReadonlyMap<string, NoteNavMeta>>(() => new Map());
  const [windowWidth, setWindowWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const appShellRef = useRef<HTMLDivElement>(null);
  const pendingNavCacheVaultRef = useRef<string | undefined>(undefined);
  const pendingNavCacheUpsertsRef = useRef<Map<string, NoteNavMeta>>(new Map());
  const pendingNavCacheRemovedRef = useRef<Set<string>>(new Set());
  const navCacheTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  // The open tabs, each with its own history (src/lib/tabs.ts); the main pane shows the one in front.
  const { ws, update, restore, reset } = useWorkspace();
  const [right, setRight] = useState<RightSidebarState>({ open: false, closed: [] });
  const [neighborhood, setNeighborhood] = useState<{ center: string; trail: string[] }>();
  const [agentCbt, setAgentCbt] = useState<{ path: string; token: number; start?: boolean }>();
  const [agentLanguage, setAgentLanguage] = useState<{ dateIso: string; focus: LanguageTabFocus }>();
  const languageFocusTokenRef = useRef(0);
  const [requestedSettingsSection, setRequestedSettingsSection] = useState<Section>();
  const sidebar = useRef<SidebarCommands>(null);
  const noteEditorRef = useRef<EditorHandle>(null);
  const [synthesisTarget, setSynthesisTarget] = useState<{ path: string; selection?: string; from: number; to: number; editing: boolean; anchorText: string }>();
  const promotedCapturePathsRef = useRef<Map<string, string>>(new Map());
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [vaultSyncOpen, setVaultSyncOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureDraft, setCaptureDraft] = useState<QuickEntryDraftState>(() => createEmptyQuickEntryDraft(today()));
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureError, setCaptureError] = useState<string>();
  const [captureNotice, setCaptureNotice] = useState<CaptureNotice>();
  const [pendingClips, setPendingClips] = useState<PendingClipRequest[]>([]);
  const [clipBusy, setClipBusy] = useState(false);
  const [clipError, setClipError] = useState<string>();
  const [activityFocus, setActivityFocus] = useState<{ path: string; token: number }>();
  const [searchJump, setSearchJump] = useState<{ root: string; path: string; location: SearchLocation }>();
  const [headingJump, setHeadingJump] = useState<{ root: string; path: string; heading?: string; blockId?: string; line?: number; outline?: OutlineSource; token: number }>();
  const headingJumpToken = useRef(0);
  const [pendingEditorHandoff, setPendingEditorHandoff] = useState<PendingEditorHandoff>();
  const consumePendingEditorHandoff = useCallback(() => setPendingEditorHandoff(undefined), []);
  const [finder, setFinder] = useState<{ mode: 'recent' | 'search'; initialQuery?: string; folder?: string; fullText?: boolean }>();
  const [revealedPath, setRevealedPath] = useState<string>();
  const [leftOpen, setLeftOpen] = useState(true);
  const [loads, setLoads] = useState(0);
  const [vaultManager, showVaultManager] = useState<{ create: boolean; recent?: string }>();
  const fileOperation = useRef(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [closeProblem, setCloseProblem] = useState<string>();
  const [settings, setSettings] = useState<Settings>({});
  const settingsRef = useRef<Settings>(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  // A palette change must not rehydrate the vault, its plugins or a running timer.
  const [appearance, setAppearance] = useState(() => appearanceSettings(undefined));
  const wallpaperLibrary = useWallpapers(status?.state === 'open', (id) => setAppearance((current) =>
    current.wallpaper === id ? { ...current, wallpaper: undefined } : current));
  const wallpaper = appearance.surface === 'glass' && wallpaperLibrary.items.find((item) => item.id === appearance.wallpaper);
  const [appearanceError, setAppearanceError] = useState<string>();
  useEffect(() => {
    let gone = false;
    applyAppearanceTokens(appearance);
    const theme = selectedTheme(appearance.theme, appearance.customThemes);
    void applyAppearance(themeRgb(theme.background)).then(() => { if (!gone) setAppearanceError(undefined); }).catch((error: unknown) => { if (!gone) { setAppearanceError(String(error)); } });
    return () => { gone = true; };
  }, [appearance]);
  const saveAppearance = async (value: Appearance) => {
    if (value.surface === 'glass' && value.wallpaper && (value.wallpaper !== appearance.wallpaper || appearance.surface !== 'glass')) {
      const next = wallpaperLibrary.items.find((item) => item.id === value.wallpaper);
      if (!next) throw new Error('The selected wallpaper is unavailable. Choose another background.');
      await checkWallpaper(next);
    }
    await updateSettings({ appearance: value });
    setAppearance(value);
  };

  const timerBusy = useRef(false);
  const snapshotGenRef = useRef(0);
  const openSessionRef = useRef(0);
  const [hydratedVault, setHydratedVault] = useState<{ root: string; gen: number } | undefined>(undefined);
  const [hydrationFailedGen, setHydrationFailedGen] = useState<{ root: string; gen: number } | undefined>(undefined);
  // Every note's text, for links, backlinks and the graph. Saves and new notes keep it current.
  const [texts, setTexts] = useState<ReadonlyMap<string, string>>(new Map());
  // Staged idle yielding for non-visible Phase B background indexes on large vaults (>250 notes).
  const [backgroundHydrateStage, setBackgroundHydrateStage] = useState(0);
  const tab = activeTab(ws);
  const view = currentView(tab);
  const main = useRef<HTMLElement>(null);
  const calendarTimeZone = useMemo(() => calendarZonePreference(settings.calendarTimeZone), [settings.calendarTimeZone]);
  const { tick: todayCheckTick, zone: macZone } = useTodayCheck();
  const effectiveTimeZone = calendarTimeZone ?? macZone;
  const now = useToday(calendarTimeZone);
  const localToday = useToday();
  const focusToday = now;

  // One cleaned-up native macOS wake / clock / zone listener routing through `checkToday()`.
  useEffect(() => {
    const stop = onSystemWake(() => checkToday());
    return () => { void stop.then((unlisten) => unlisten()).catch(() => undefined); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadGen = ++snapshotGenRef.current;
    const load = async () => {
      performance.mark?.('epizen:boot');
      const bootstrapped = await bootstrapWorkspace().catch(() => undefined);
      let next: VaultStatus;
      let found: VaultFile[];
      let directories: string[];
      let read: { path: string; text: string }[];
      let saved: Settings;
      let hydrated = true;
      if (bootstrapped) {
        next = bootstrapped.status;
        found = bootstrapped.files;
        directories = bootstrapped.folders;
        read = bootstrapped.notes;
        saved = bootstrapped.settings;
        hydrated = bootstrapped.hydrated;
      } else {
        next = await vaultStatus();
        const [snapshot, loadedSettings] = await Promise.all([
          next.state === 'open' ? readVaultSnapshot(next.root) : { files: [], folders: [], notes: [] },
          getSettings(),
        ]);
        found = snapshot.files;
        directories = snapshot.folders;
        read = snapshot.notes;
        saved = loadedSettings;
      }
      if (cancelled || snapshotGenRef.current !== loadGen) return;
      let stored = saved;
      if (next.state === 'open' && stored.periodic && !stored.legacyPeriodicVault && periodicCatalog(found, periodicSettings(stored)).byPath.size > 0) {
        stored = await updateSettings({ legacyPeriodicVault: next.root });
      }
      if (cancelled || snapshotGenRef.current !== loadGen) return;
      setFiles(found);
      setFileMeta(new Map());
      setNavMetaSeed(
        bootstrapped?.navIndexMap
          ?? (bootstrapped?.navIndex
            ? new Map(bootstrapped.navIndex.map((entry) => [entry.path, entry] as const))
            : new Map()),
      );
      setFolders(directories);
      setTexts(new Map(read.map((note) => [note.path, note.text])));
      setSettings(stored);
      setAppearance(appearanceSettings(stored.appearance));
      // The tabs and the right sidebar as they were left in this vault, never a note that is gone.
      if (next.state === 'open') restore((stored.workspaceByVault as Record<string, unknown> | undefined)?.[next.root] ?? stored.workspace, { vault: next.root, notes: new Set(found.map((file) => file.path)) });
      setRight(parseRightSidebar(stored.rightSidebar));
      setNeighborhood(undefined);
      setLeftOpen(stored.leftSidebarOpen !== false);
      setSetup((previous) => previous === 'create' ? 'create' : undefined);
      setBackgroundHydrateStage(0);
      if (hydrated && next.state === 'open') {
        setHydratedVault({ root: next.root, gen: loadGen });
        setHydrationFailedGen(undefined);
      } else {
        setHydratedVault(undefined);
      }
      setStatus(next);
      performance.mark?.('epizen:first-paint');

      // Phase B: hydrate remaining note bodies (and cold-start nav index in the same single pass).
      if (!hydrated && next.state === 'open') {
        const root = next.root;
        const alreadyLoaded = read.map((note) => note.path);
        void readVaultHydrationBinary(root, alreadyLoaded)
          .then(({ notes: remaining, navIndexMap }) => {
            if (cancelled || snapshotGenRef.current !== loadGen) return;
            startTransition(() => {
              if (navIndexMap && navIndexMap.size > 0) {
                setNavMetaSeed((prev) => {
                  if (prev.size === 0) return navIndexMap;
                  const merged = new Map(prev);
                  for (const [k, v] of navIndexMap) {
                    if (!merged.has(k)) merged.set(k, v);
                  }
                  return merged;
                });
              }
              if (remaining.length) {
                setTexts((prev) => {
                  let changed = false;
                  const merged = new Map(prev);
                  for (const note of remaining) {
                    // Preserve any local save/edit that landed before background hydration finished.
                    if (!merged.has(note.path)) {
                      merged.set(note.path, note.text);
                      changed = true;
                    }
                  }
                  return changed ? merged : prev;
                });
              }
              setHydratedVault({ root, gen: loadGen });
              setHydrationFailedGen(undefined);
            });
            performance.mark?.('epizen:hydrated');
          })
          .catch(() => {
            if (cancelled || snapshotGenRef.current !== loadGen) return;
            setHydrationFailedGen({ root, gen: loadGen });
          });
      }
    };
    load().catch((err: unknown) => {
      if (!cancelled) setStatus({ state: 'error', message: String(err) });
    });
    return () => {
      cancelled = true;
    };
  }, [loads, restore]);

  // If Phase B background hydration failed, defer and retry via full snapshot on wake/focus.
  useEffect(() => {
    if (!hydrationFailedGen || status?.state !== 'open') return;
    if (hydrationFailedGen.root !== status.root || hydrationFailedGen.gen !== snapshotGenRef.current) return;
    let cancelled = false;
    const { root, gen } = hydrationFailedGen;
    void readVaultSnapshot(root)
      .then((snapshot) => {
        if (cancelled || vaultRef.current !== root || snapshotGenRef.current !== gen) return;
        startTransition(() => {
          setFiles(snapshot.files);
          setFolders(snapshot.folders);
          setTexts((prev) => {
            const merged = new Map(prev);
            for (const note of snapshot.notes) {
              if (!merged.has(note.path)) merged.set(note.path, note.text);
            }
            return merged;
          });
          setHydratedVault({ root, gen });
          setHydrationFailedGen(undefined);
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [hydrationFailedGen, status, todayCheckTick]);

  // A new screen starts at the top; switching a note between reading and editing doesn't. Each
  // tab comes back to where it was scrolled.
  const place = view.kind === 'note' ? view.path : view.kind;
  const onScroll = useScrollMemory(main, tab.id, place);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const syncScrolled = useCallback((top: number) => {
    const node = workspaceRef.current;
    if (!node) return;
    if (top > 4) node.dataset.scrolled = 'true';
    else delete node.dataset.scrolled;
  }, []);
  const onMainScroll = useCallback((event: UIEvent<HTMLElement>) => {
    onScroll(event);
    syncScrolled(event.currentTarget.scrollTop);
  }, [onScroll, syncScrolled]);
  useEffect(() => {
    syncScrolled(main.current?.scrollTop ?? 0);
  }, [tab.id, place, syncScrolled]);

  // Check again after slower writers finish. The user may have typed more, left
  // a note, or received a recovery tab while the quit request was pending.
  const finishClose = useEffectEvent(async (unsaved: string[]) => {
    if (ws.tabs.some(t => t.history.some(v => v.kind === 'unsaved'))) {
      setCloseProblem('Copy your text from the Not saved tabs and close those tabs before quitting.');
    } else if (unsaved.length || hasUnsavedEditor() || hasPendingNoteSave() || fileOperation.current) {
      setCloseProblem('Epizen stayed open because changes are still pending. Check your drafts before quitting.');
    } else {
      await closeNow();
    }
  });
  useEffect(() => {
    let flushing = false;
    const stop = guardClose(() => {
      if (flushing || fileOperation.current) return;
      flushing = true;
      setCloseProblem(undefined);
      void flushAll().then(unsaved => finishClose(unsaved)).catch(() => {
        setCloseProblem('Epizen could not finish closing. Your workspace is still open. Check your drafts and try again.');
      }).finally(() => { flushing = false; });
    });
    return () => void stop.then((unlisten) => unlisten());
  }, []);

  useEffect(() => {
    if (!hydratedVault || texts.size <= 250 || backgroundHydrateStage >= 2) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const advance = () => {
      startTransition(() => {
        setBackgroundHydrateStage((stage) => (stage < 2 ? stage + 1 : stage));
      });
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(advance, { timeout: 120 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(advance, 16);
    return () => clearTimeout(timer);
  }, [hydratedVault, texts.size, backgroundHydrateStage]);

  const revealedFile = view.kind === 'note' && view.path === revealedPath ? revealedPath : undefined;
  const navPrefs = useMemo(() => navigatorPreferences(settings, vault ?? ''), [settings, vault]);
  // Keep the editor usable at any saved split width, without changing the saved mode.
  const minDualWindowWidth = navPrefs.leftWidthDual + 520 + (right.open ? 272 : 0);
  const effectiveSidebarMode: SidebarMode =
    navPrefs.mode === 'dual' && windowWidth < minDualWindowWidth ? 'single' : navPrefs.mode;
  const tree = useMemo(
    () => (effectiveSidebarMode === 'classic' ? buildTree(files, folders, revealedFile) : EMPTY_TREE),
    [effectiveSidebarMode, files, folders, revealedFile],
  );
  const fileKeys = useMemo(() => readUserKeys(settings.fileKeys, settings.highlightKeys), [settings.fileKeys, settings.highlightKeys]);
  const notes = useMemo(() => files.filter((file) => file.kind === 'note').map((file) => file.path.replace(/\.md$/i, '')), [files]);
  const dailyNaming = status?.state === 'open' ? status.dailyNaming : undefined;
  const locations = useMemo(() => calendarLocations(files), [files]);
  const preferences = useMemo(() => vaultPreferences(settings, vault ?? '', dailyNaming, locations), [settings, vault, dailyNaming, locations]);
  const persistLibraryFilters = useCallback((filters: LibraryFilters) => updateSettings({ libraryFilters: filters }).then(() => undefined), []);
  const savedLibraryFilters = useLibraryFilters(settings.libraryFilters, status?.state === 'open', preferences.complete, persistLibraryFilters);
  const periodic = preferences.periodic;
  const recognition = preferences.recognition;
  const pluginDisplay = useMemo(() => savedPluginDisplays(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const configuredPlugins = useMemo(() => pluginSettings(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const plugins = useMemo(() => effectivePlugins(configuredPlugins), [configuredPlugins]);
  const { document: rewardDocument, error: rewardError, retry: retryRewards, save: saveRewards } = useQuestRules(status?.state === 'open' ? status.root : undefined);
  const rewards = rewardDocument?.value;
  const taskColor = useCallback((tag?: string) => (tag && rewards ? rewardCategory(rewards, tag)?.color : undefined) ?? defaultTaskColor(tag), [rewards]);
  const questPresets = rewards?.questRewards.presets;
  const questAreas = useMemo(() => rewards?.areas.filter((area) => !area.archived), [rewards]);
  const reviewSettings = useMemo(() => vaultReviewSettings(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const saveReviewSettings = useCallback(async (assistant: typeof reviewSettings) => {
    if (status?.state !== 'open') throw new Error('No vault is open.');
    setSettings(await updateSettings(reviewPreferencesPatch(await getSettings(), status.root, assistant)));
  }, [status]);
  const homeSections = useMemo(() => savedHomeSections(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const languageSettings = useMemo(() => savedLanguageSettings(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const synthesisSettings = useMemo(() => savedSynthesisSettings(settings, status?.state === 'open' ? status.root : ''), [settings, status]);
  const languageAiConfig = useMemo((): LanguageAiConfig => ({ enabled: reviewSettings.enabled, provider: reviewSettings.provider, model: reviewSettings.model, effort: reviewSettings.effort }), [reviewSettings.enabled, reviewSettings.provider, reviewSettings.model, reviewSettings.effort]);
  const features = useMemo(() => ({ ...periodicFeatures(settings.periodicFeatures), habits: plugins.habits, thoughtRecords: plugins.cbt, language: plugins.language, quests: plugins.quests, timer: plugins.timer, statistics: plugins.statistics, checkIns: { ...savedCheckIns(settings, status?.state === 'open' ? status.root : ''), enabled: plugins.checkins } }), [settings, status, plugins]);
  const sources = useMemo(() => librarySources(settings.librarySources), [settings.librarySources]);
  const storefront = useMemo(() => readAlbumStorefront(settings.albumStorefront), [settings.albumStorefront]);
  const podcasts = useMemo(() => podcastSettings(settings.podcasts), [settings.podcasts]);
  const resolveVaultLink = useMemo(() => sharedLinkResolver(files), [files]);
  const readPeriodicCatalog = useMemo(() => createPeriodicCatalog(), []);
  const catalog = useMemo(() => readPeriodicCatalog(files, periodic, texts, recognition, plugins.periodic), [readPeriodicCatalog, files, periodic, texts, recognition, plugins.periodic]);
  const periodicNotes = catalog.index;
  // Opens a screen in the tab in front, or in a new tab (⌘-click, or when the tab in front is pinned).
  const capturePrefs = useMemo(() => capturePreferences(settings.capture), [settings.capture]);
  const editorPrefs = useMemo(() => editorPreferences(settings.editor), [settings.editor]);
  const go = useCallback((next: View, newTab?: boolean) => {
    setBusinessRoot(undefined);
    setRequestedSettingsSection(undefined);
    const destination = next.kind === 'note' && next.editing === undefined && editorPrefs.defaultView === 'reading'
      ? { ...next, editing: false } : next;
    update((prev) => open(prev, destination, { newTab }));
  }, [editorPrefs.defaultView, update]);
  const openYear = useCallback((year: number, newTab: boolean) => go({ kind: 'year', year, expandedMonths: [] }, newTab), [go]);
  const openSettingsSection = useCallback((rawSection?: string) => {
    const valid = SECTIONS.find((item) => item.id === rawSection)?.id;
    const viewSection: Extract<View, { kind: 'settings' }>['section'] =
      rawSection === 'periodic' ||
      rawSection === 'library' ||
      rawSection === 'quests' ||
      rawSection === 'habits' ||
      rawSection === 'timer' ||
      rawSection === 'home' ||
      rawSection === 'synthesis' ||
      rawSection === 'plugins' ||
      rawSection === 'files' ||
      rawSection === 'hotkeys' ||
      rawSection === 'agents' ||
      rawSection === 'appearance'
        ? rawSection
        : 'plugins';
    go({ kind: 'settings', section: viewSection });
    if (valid && valid !== viewSection) setRequestedSettingsSection(valid);
  }, [go]);
  const frontNote = notePath(view);
  const canOutline = view.kind === 'note' && /\.md$/i.test(view.path);
  const outlineShown = canOutline && right.open && right.outline && !neighborhood;
  const outline = useOutlineSource(outlineShown ? frontNote : undefined, tab.id);
  const hoverHostRef = useRef<HoverNoteHostHandle>(null);
  const closeAllHoverPopovers = useCallback(
    (options?: { skipId?: number; restoreFocus?: boolean }) =>
      hoverHostRef.current?.closeAll(options) ?? Promise.resolve(true),
    [],
  );
  const openBusinessAt = useCallback((project?: string, completed = false) => {
    if (!vault || fileBusy) return;
    void closeAllHoverPopovers({ restoreFocus: false }).then(closed => {
      if (closed && vaultRef.current === vault) {
        setBusinessProject(project ? { id: project, completed } : undefined);
        setBusinessRoot(vault);
      }
    }).catch(() => setCloseProblem('Finish saving the note preview before switching to Business.'));
  }, [closeAllHoverPopovers, fileBusy, vault]);
  const openBusiness = useCallback(() => openBusinessAt(), [openBusinessAt]);
  const recoveryTabIdForPath = useCallback(
    (targetPath: string): number | undefined => {
      const norm = targetPath.normalize('NFC').toLowerCase();
      return ws.tabs.find((item) => {
        const current = currentView(item);
        return current.kind === 'unsaved' && current.path.normalize('NFC').toLowerCase() === norm;
      })?.id;
    },
    [ws.tabs],
  );
  const showLocal = plugins.graph && !!frontNote && right.open && !outlineShown && !right.closed.includes('graph');
  const showGraph = plugins.graph && view.kind === 'graph';
  const graphVisible = showGraph || showLocal;
  const linksHydrateReady =
    texts.size <= 250 || backgroundHydrateStage >= 1 || graphVisible || right.open || Boolean(neighborhood) || view.kind === 'triage';
  const linksTexts = linksHydrateReady ? texts : EMPTY_TEXTS;
  const readLinks = useMemo(() => createLinkIndex(), []);
  const links = useMemo(() => readLinks(linksTexts, files, graphVisible, resolveVaultLink), [readLinks, linksTexts, files, graphVisible, resolveVaultLink]);
  const readHeadings = useMemo(() => vault ? createHeadingIndex() : undefined, [vault]);
  const readRelationships = useMemo(() => createRelationshipIndex(), []);
  const relationships = useMemo(() => readRelationships(linksTexts, files, resolveVaultLink), [readRelationships, linksTexts, files, resolveVaultLink]);
  const graph = useMemo(() => graphVisible ? buildVaultGraph(files, texts, links) : undefined, [files, texts, links, graphVisible]);
  const graphPrefs = useGraphPreferences(vault, settings);
  const center = view.kind === 'graph' ? view.center : undefined;
  const graphMode = center ? 'local' : 'global';
  const inheritedExclusions = status?.state === 'open' ? status.graphExclusions : undefined;
  const isExcludedPath = useMemo(() => excludedFromVault(inheritedExclusions ?? []), [inheritedExclusions]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const flushPendingNavCache = useCallback((expectedRoot?: string) => {
    if (navCacheTimerRef.current !== null) {
      clearTimeout(navCacheTimerRef.current);
      navCacheTimerRef.current = null;
    }
    const targetRoot = pendingNavCacheVaultRef.current ?? expectedRoot;
    const upserts = [...pendingNavCacheUpsertsRef.current.values()];
    const removed = [...pendingNavCacheRemovedRef.current];
    pendingNavCacheUpsertsRef.current.clear();
    pendingNavCacheRemovedRef.current.clear();
    pendingNavCacheVaultRef.current = undefined;
    if (targetRoot && (!expectedRoot || targetRoot === expectedRoot) && (upserts.length || removed.length)) {
      void updateNavIndexEntries(targetRoot, upserts, removed).catch(() => undefined);
    }
  }, []);

  const scheduleNavCacheFlush = useCallback((root: string) => {
    if (pendingNavCacheVaultRef.current && pendingNavCacheVaultRef.current !== root) {
      // Never allow stale buffered entries from a previous vault to flush into the newly active vault.
      pendingNavCacheUpsertsRef.current.clear();
      pendingNavCacheRemovedRef.current.clear();
    }
    pendingNavCacheVaultRef.current = root;
    if (navCacheTimerRef.current !== null) clearTimeout(navCacheTimerRef.current);
    navCacheTimerRef.current = setTimeout(() => {
      flushPendingNavCache(root);
    }, 1_200);
  }, [flushPendingNavCache]);

  const queueNavCacheChange = useCallback(
    (root: string, upsert?: NoteNavMeta, removePath?: string) => {
      if (pendingNavCacheVaultRef.current && pendingNavCacheVaultRef.current !== root) {
        pendingNavCacheUpsertsRef.current.clear();
        pendingNavCacheRemovedRef.current.clear();
      }
      pendingNavCacheVaultRef.current = root;
      if (removePath) {
        pendingNavCacheUpsertsRef.current.delete(removePath);
        pendingNavCacheRemovedRef.current.add(removePath);
      }
      if (upsert) {
        pendingNavCacheRemovedRef.current.delete(upsert.path);
        pendingNavCacheUpsertsRef.current.set(upsert.path, upsert);
      }
      scheduleNavCacheFlush(root);
    },
    [scheduleNavCacheFlush],
  );

  // Flush & isolate pending nav cache deltas whenever the open vault changes or component unmounts.
  useEffect(() => () => {
    flushPendingNavCache(vault);
  }, [flushPendingNavCache, vault]);

  const filesWithMeta = useMemo(() => applyFileMeta(files, fileMeta), [files, fileMeta]);
  const readNavMetaIndex = useMemo(() => createNavMetaIndex(), []);
  const navMeta = useMemo(
    () => readNavMetaIndex(filesWithMeta, texts, navMetaSeed),
    [readNavMetaIndex, filesWithMeta, texts, navMetaSeed],
  );
  const navWrite = useRef<Promise<void>>(undefined);
  const navRevision = useRef(0);
  const [failedNavSave, setFailedNavSave] = useState<{ root: string; snapshot: unknown }>();
  const saveNavPrefs = useCallback(
    (next: NavigatorPreferences) => {
      if (!vault) return;
      const revision = ++navRevision.current;
      const patch = navigatorPreferencesPatch(settingsRef.current, vault, next);
      setFailedNavSave(undefined);
      setSettings((prev) => ({ ...prev, ...patch }));
      // Keep disclosures immediate. An older save must never land after a newer
      // collapse or offer to retry obsolete settings in another vault.
      const current = () => revision === navRevision.current && vaultRef.current === vault;
      navWrite.current = (navWrite.current ?? Promise.resolve()).then(async () => {
        if (!current()) return;
        try { await updateSettings(patch); }
        catch { if (current()) setFailedNavSave({ root: vault, snapshot: patch.vaults }); }
      });
    },
    [vault],
  );
  const activeLeftWidth = sidebarWidthForMode(navPrefs, effectiveSidebarMode);

  // Keep imperative drag-preview CSS variable synchronized whenever mode/auto-fold/prefs change.
  useEffect(() => {
    appShellRef.current?.style.setProperty('--left-sidebar-width', `${activeLeftWidth}px`);
  }, [activeLeftWidth]);

  const handleChangeSidebarMode = useCallback(
    (mode: SidebarMode) => {
      saveNavPrefs({ ...navPrefs, mode });
    },
    [navPrefs, saveNavPrefs],
  );

  const persistSidebarWidth = useCallback(
    (width: number) => {
      if (effectiveSidebarMode === 'dual') {
        const clamped = clampWidth(width, LEFT_WIDTH_LIMITS.dual.min, LEFT_WIDTH_LIMITS.dual.max, LEFT_WIDTH_LIMITS.dual.default);
        saveNavPrefs({ ...navPrefs, leftWidthDual: clamped });
      } else if (effectiveSidebarMode === 'single') {
        const clamped = clampWidth(width, LEFT_WIDTH_LIMITS.single.min, LEFT_WIDTH_LIMITS.single.max, LEFT_WIDTH_LIMITS.single.default);
        saveNavPrefs({ ...navPrefs, leftWidthSingle: clamped });
      } else {
        const clamped = clampWidth(width, LEFT_WIDTH_LIMITS.classic.min, LEFT_WIDTH_LIMITS.classic.max, LEFT_WIDTH_LIMITS.classic.default);
        saveNavPrefs({ ...navPrefs, leftWidthClassic: clamped });
      }
    },
    [effectiveSidebarMode, navPrefs, saveNavPrefs],
  );

  // Zero React renders & zero IPC calls during drag: mutate CSS custom property directly on `.app`.
  const handlePreviewSidebarWidth = useCallback((nextWidth: number) => {
    appShellRef.current?.style.setProperty('--left-sidebar-width', `${nextWidth}px`);
  }, []);

  const handleResizeSidebar = useCallback(
    (nextWidth: number) => {
      persistSidebarWidth(nextWidth);
    },
    [persistSidebarWidth],
  );

  const handleResetSidebarWidth = useCallback(() => {
    const fallback =
      effectiveSidebarMode === 'dual' ? LEFT_WIDTH_LIMITS.dual.default
        : effectiveSidebarMode === 'single' ? LEFT_WIDTH_LIMITS.single.default
          : LEFT_WIDTH_LIMITS.classic.default;
    persistSidebarWidth(fallback);
  }, [effectiveSidebarMode, persistSidebarWidth]);

  const handleNudgeSidebarWidth = useCallback(
    (deltaPx: number) => {
      persistSidebarWidth(sidebarWidthForMode(navPrefs, effectiveSidebarMode) + deltaPx);
    },
    [effectiveSidebarMode, navPrefs, persistSidebarWidth],
  );

  const searchVault = useMemo(() => vault && plugins.search ? { root: vault, files: filesWithMeta, texts, exclusions: inheritedExclusions } : undefined, [vault, plugins.search, filesWithMeta, texts, inheritedExclusions]);
  const shownGraph = useGraphProjection(showGraph ? graph : undefined, graphPrefs.views[graphMode], center, inheritedExclusions);
  const local = useGraphProjection(showLocal ? graph : undefined, graphPrefs.views.local, frontNote, inheritedExclusions);
  const openNote = useCallback((path: string, newTab?: boolean) => go({ kind: 'note', path }, newTab), [go]);
  const libraryHydrateReady =
    texts.size <= 250
    || backgroundHydrateStage >= 2
    || view.kind === 'library'
    || view.kind === 'year'
    || view.kind === 'home'
    || view.kind === 'day-creations'
    || view.kind === 'calendar'
    || (view.kind === 'note' && (catalog.byPath.has(view.path) || Boolean(kindOfPath(view.path))));
  const libraryTexts = libraryHydrateReady ? texts : EMPTY_TEXTS;
  const readMedia = useMemo(() => createMediaIndex(), []);
  const shelves = useMemo(() => readMedia(libraryTexts, files, plugins.library, resolveVaultLink), [readMedia, libraryTexts, files, plugins.library, resolveVaultLink]);
  const readLibrary = useMemo(() => createLibraryIndex(), []);
  const library = useMemo(() => readLibrary(libraryTexts, files, plugins.library, resolveVaultLink), [readLibrary, libraryTexts, files, plugins.library, resolveVaultLink]);
  const openLibrary = useCallback((tab: LibraryTab, newTab?: boolean) => go({ kind: 'library', tab }, newTab), [go]);
  // The library remembers its tab in its place in its tab's history, so coming back finds it again.
  const setLibraryTab = useCallback(
    (id: number, tab: LibraryTab) => update((prev) => replaceView(prev, (v) => (v.kind === 'library' ? { ...v, tab } : v), id)),
    [update],
  );
  // Covers or the list, kept in the app's settings (never the vault), for every library tab.
  const libraryLayout: LibraryLayout = isLibraryLayout(settings.libraryLayout) ? settings.libraryLayout : 'covers';
  const setLibraryLayout = useCallback((layout: LibraryLayout) => {
    setSettings((prev) => ({ ...prev, libraryLayout: layout }));
    void updateSettings({ libraryLayout: layout }).catch(() => undefined);
  }, []);
  // And the list's columns hidden from its Properties.
  const libraryHidden = useMemo(() => hiddenColumns(settings.libraryHidden), [settings]);
  const setLibraryHidden = useCallback((hidden: ListColumn[]) => {
    setSettings((prev) => ({ ...prev, libraryHidden: hidden }));
    void updateSettings({ libraryHidden: hidden }).catch(() => undefined);
  }, []);
  const todayNote = useMemo(
    () => ({ date: now, path: periodicNotes.get(periodKey('day', now)), name: noteTitle(periodicPath('day', now, periodic)) }),
    [now, periodic, periodicNotes],
  );
  const secondaryHydrateReady =
    texts.size <= 250
    || backgroundHydrateStage >= 2
    || view.kind === 'habits'
    || view.kind === 'quests'
    || view.kind === 'home'
    || view.kind === 'statistics'
    || view.kind === 'summaries'
    || view.kind === 'year'
    || view.kind === 'calendar'
    || (view.kind === 'note' && catalog.byPath.has(view.path));
  const secondaryTexts = secondaryHydrateReady ? texts : EMPTY_TEXTS;
  const readHabits = useMemo(() => createHabitCatalogIndex(), []);
  const habitCatalog = useMemo(() => readHabits(secondaryTexts, plugins.habits), [readHabits, secondaryTexts, plugins.habits]);
  const readDailyNotes = useMemo(() => createDailyNoteReader(), []);
  const dailyFacts = useMemo(() => readDailyNotes(plugins.periodic ? vault : undefined, catalog, texts), [readDailyNotes, plugins.periodic, vault, catalog, texts]);
  const { recordedDays } = dailyFacts;
  const scoredDays = useMemo(() => plugins.quests && rewards ? questActivity(recordedDays.map(({ date, path, day }) => ({ date: formatDate(date, 'YYYY-MM-DD'), path, day })), rewards) : undefined, [recordedDays, rewards, plugins.quests]);
  const habitRewards = useMemo(() => scoreHabitHistory(habitCatalog.habits, recordedDays, now), [habitCatalog.habits, recordedDays, now]);
  const scoringIssue = useMemo(() => scoredDays && [...scoredDays].find(([, day]) => day.rewardProblem), [scoredDays]);
  // Everything a daily, weekly or monthly note's page reads from the rest of the vault.
  // Overlays fresh prose/media/line offsets from dailyFacts.byPath onto cached scoredDays so prose edits never trigger full-vault re-scoring.
  const dayOf = useCallback(
    (date: Date): DayEntry => {
      const path = periodicNotes.get(periodKey('day', date));
      const fresh = path === undefined ? undefined : dailyFacts.byPath.get(path)?.day;
      const scored = path === undefined ? undefined : scoredDays?.get(path);
      const recorded = scored && fresh ? overlayDayProse(scored, fresh) : scored ?? fresh;
      const scheduled = date <= now && habitCatalog.habits.some((h) => habitActive(h, date));
      return { date, path, scheduledOnly: !recorded && scheduled, day: recorded || scheduled ? withHabits(applyHabitRewards(recorded ?? parseDay(''), habitRewards.get(formatDate(date, 'YYYY-MM-DD'))), habitCatalog.habits, date, now) : undefined };
    },
    [periodicNotes, dailyFacts.byPath, habitCatalog.habits, now, scoredDays, habitRewards],
  );
  // Every daily note, for the homepage's life XP, streak and spheres (depends strictly on scoring facts, not prose edits).
  const dailyNotes = useMemo(
    () => recordedDays.map(({ date, path, day }) => {
      const recorded = scoredDays?.get(path) ?? day;
      return { date, path, scheduledOnly: false, day: withHabits(applyHabitRewards(recorded, habitRewards.get(formatDate(date, 'YYYY-MM-DD'))), habitCatalog.habits, date, now) };
    }),
    [recordedDays, scoredDays, habitRewards, habitCatalog.habits, now],
  );
  const habitDefinitions = useMemo(() => [...habitCatalog.habits, ...discoveredHabits(recordedDays, habitCatalog.habits)], [habitCatalog.habits, recordedDays]);
  const lifetimeYears = validLifetimeYears(settings.lifetimeYears) ? settings.lifetimeYears : DEFAULT_LIFETIME_YEARS;
  const birthDate = useMemo(() => parseBirthDate(settings.birthDate), [settings]);
  const categories = useMemo(() => taskTags(dailyFacts.categories, rewards), [dailyFacts.categories, rewards]);
  const mediaByTitle = useMemo(() => new Map(shelves.flatMap((shelf) => shelf.items.map((item) => [item.title, item] as const))), [shelves]);
  const weekOf = useCallback(
    (monday: Date) => {
      const path = periodicNotes.get(periodKey('week', monday));
      return { path, text: path === undefined ? undefined : texts.get(path) };
    },
    [periodicNotes, texts],
  );
  const exists = useCallback((period: Period, date: Date) => periodicNotes.has(periodKey(period, date)), [periodicNotes]);
  const monthOf = useCallback((date: Date) => {
    const key = periodKey('month', date);
    const path = periodicNotes.get(key);
    return { path, text: path ? texts.get(path) : undefined, ambiguous: !path && catalog.matches.has(key) };
  }, [periodicNotes, texts, catalog]);
  // Weekly quests from weekly notes, monthly ones from monthly notes, mythic ones from Custom Quests.md.
  const readQuests = useMemo(() => createQuestIndex(), []);
  const quests = useMemo(() => readQuests(periodicNotes, secondaryTexts, files, plugins.quests, rewards), [readQuests, periodicNotes, secondaryTexts, files, plugins.quests, rewards]);
  const images = useMemo(() => new Set(files.filter((file) => file.kind === 'image').map((file) => file.path)), [files]);
  const art = useCallback((quest: Quest) => artPaths(quest).find((path) => images.has(path)), [images]);
  // A cross-day move keeps one task in its original daily note. Never import it again.
  const occurrenceNotes = useMemo(() => {
    const paths = new Map<string, string>();
    for (const { path, day } of recordedDays) {
      for (const task of day.tasks) {
        const id = focusIdOf(task.text);
        if (id?.startsWith('cal-')) paths.set(id, paths.has(id) ? '' : path);
      }
    }
    return paths;
  }, [recordedDays]);
  const importRules = useMemo(() => savedCalendarImport(settings, vault ?? ''), [settings, vault]);
  const categoryCalendars = useMemo(() => savedCategoryCalendars(settings, vault ?? ''), [settings, vault]);
  const readLanguageScope = useMemo(() => createLanguageTextsCache(), []);
  const languageScope = useMemo(
    () => readLanguageScope(languageSettings.folders.english, files, texts, Boolean(features.language && vault)),
    [readLanguageScope, languageSettings.folders.english, files, texts, features.language, vault],
  );
  const activePeriodic = view.kind === 'note' ? catalog.byPath.get(view.path) : undefined;
  const activePeriodicDateKey = activePeriodic?.period === 'day' ? formatDate(activePeriodic.date, 'YYYY-MM-DD') : undefined;
  const activeDayPath = view.kind === 'note' && activePeriodicDateKey ? view.path : undefined;
  const activeDayText = activeDayPath !== undefined ? texts.get(activeDayPath) : undefined;
  const activePeriodicAsOf = useMemo(() => {
    if (!activePeriodic || activePeriodic.period !== 'day') return undefined;
    return activePeriodic.date > now ? now : activePeriodic.date;
  }, [activePeriodic, now]);
  const activeHabitSummaries = useMemo(() => {
    if (!activePeriodicDateKey || !activePeriodicAsOf || !features.habits) return undefined;
    return Object.fromEntries(habitDefinitions.map((habit) => [
      habit.path ? habit.id : habitNameKey(habit.name), habitStats(habitHistory(habit, recordedDays, activePeriodicAsOf), activePeriodicAsOf),
    ]));
  }, [activePeriodicDateKey, activePeriodicAsOf, features.habits, habitDefinitions, recordedDays]);
  const activeLanguageSpec = useMemo(() => {
    if (!features.language || activePeriodic?.period !== 'day' || !vault) return undefined;
    return {
      settings: languageSettings,
      vaultRoot: vault,
      filePaths: languageScope.paths,
      texts: languageScope.texts,
      aiConfig: languageAiConfig,
      voiceSettings: reviewSettings.voice,
    };
  }, [features.language, activePeriodic?.period, vault, languageSettings, languageScope, languageAiConfig, reviewSettings.voice]);
  const activeDayActivity = useMemo(() => {
    const activeDate = activePeriodicDateKey ? parseDate(activePeriodicDateKey, 'YYYY-MM-DD') : undefined;
    if (!activeDate || !activeDayPath) return undefined;
    return projectDailyActivity({
      date: activeDate,
      dayPath: activeDayPath,
      dayText: activeDayText,
      files,
      texts,
      library: plugins.library ? library : undefined,
      libraryEnabled: plugins.library,
      isExcluded: isExcludedPath,
      resolveLink: resolveVaultLink,
      timeZone: effectiveTimeZone,
    });
  }, [activePeriodicDateKey, activeDayPath, activeDayText, files, texts, library, plugins.library, isExcludedPath, resolveVaultLink, effectiveTimeZone]);
  const readDayCreations = useMemo(() => createDayCreationsIndex(), []);
  const dayCreations = useMemo(
    () => readDayCreations({
      files: filesWithMeta,
      texts,
      navMeta,
      periodicByPath: catalog.byPath,
      periodicIndex: periodicNotes,
      library: plugins.library ? library : undefined,
      libraryEnabled: plugins.library,
      isExcluded: isExcludedPath,
      resolveLink: resolveVaultLink,
      timeZone: effectiveTimeZone,
    }),
    [readDayCreations, filesWithMeta, texts, navMeta, catalog.byPath, periodicNotes, library, plugins.library, isExcludedPath, resolveVaultLink, effectiveTimeZone],
  );
  const periodicPage = useMemo((): PeriodicSpec | undefined => {
    if (view.kind !== 'note' || !activePeriodic) return undefined;
    const source = texts.get(view.path);
    const entry = activePeriodic.period === 'day' ? dayOf(activePeriodic.date) : undefined;
    const scoredDay = entry?.path === view.path && entry.day && source !== undefined ? { text: source, day: entry.day } : undefined;
    return { period: activePeriodic.period, date: activePeriodic.date, dayOf, weekOf, exists, scales: dailyFacts.scales, media: mediaByTitle, scoredDay, questPresets, questAreas, categories, calendarOnlyCategories: importRules.calendarOnlyCategories, quests, art, features, habits: habitCatalog.habits, habitStats: activeHabitSummaries, language: activeLanguageSpec, activity: activeDayActivity, vaultRoot: vault };
  }, [view, activePeriodic, dayOf, weekOf, exists, dailyFacts.scales, texts, categories, importRules, questPresets, questAreas, mediaByTitle, quests, art, features, habitCatalog.habits, activeHabitSummaries, activeLanguageSpec, activeDayActivity, vault]);
  const currentNote = notePath(view);
  // Defer vault-wide heading scans and autocomplete until a note needs them.
  // An early hover or restored note can always read the current snapshot.
  const readNoteLinks = useCallback(() => ({
    headings: readHeadings?.(texts),
    linkTargets: noteLinkTargets(notes, currentNote ?? '', preferences.fileDefaults, plugins.periodic
      ? ([[0, 'today'], [-1, 'yesterday'], [1, 'tomorrow']] as const).map(([offset, detail]) => ({
        path: periodicPath('day', addDays(now, offset), periodic).replace(/\.md$/i, ''), detail,
      })) : []),
  }), [readHeadings, texts, notes, currentNote, preferences.fileDefaults, periodic, now, plugins.periodic]);
  // Use the existing idle phase to warm large vaults for the first note switch.
  useEffect(() => {
    if (backgroundHydrateStage === 2 && !currentNote) readNoteLinks();
  }, [backgroundHydrateStage, currentNote, readNoteLinks]);
  // Reads the vault's files and texts again only for explicit full refreshes or conflict recovery.
  // `readVaultSnapshot` validates the active vault atomically in Rust; `vaultRef` guards stale renders.
  const refresh = useCallback(async (overrideRoot?: string) => {
    const root = overrideRoot ?? (status?.state === 'open' ? status.root : undefined);
    if (!root) return;
    const gen = ++snapshotGenRef.current;
    const { files: found, notes: read, folders: directories } = await readVaultSnapshot(root);
    if (vaultRef.current !== root || snapshotGenRef.current !== gen) return;
    setFolders(directories);
    setFiles(found);
    setFileMeta(new Map());
    setTexts(new Map(read.map((note) => [note.path, note.text])));
    setHydratedVault({ root, gen });
    setHydrationFailedGen(undefined);
  }, [status]);
  const upsertVaultFolder = useCallback((folder: string) => {
    setFolders((prev) => upsertFolderList(prev, folder));
  }, []);
  const upsertVaultFile = useCallback((file: VaultFile, text?: string) => {
    const modified = file.modified ?? Date.now();
    const size = file.size ?? (text !== undefined ? new TextEncoder().encode(text).length : undefined);
    const entry: VaultFile = { ...file, created: file.created ?? modified, modified, ...(size !== undefined ? { size } : {}) };
    setFiles((prev) => upsertFileList(prev, entry));
    const parent = noteFolder(file.path);
    if (parent) setFolders((prev) => upsertFolderList(prev, parent));
    if (size !== undefined) setFileMeta((prev) => upsertMetaMap(prev, file.path, { modified, size }));
    if (text !== undefined) setTexts((prev) => upsertTextMap(prev, file.path, text));
  }, []);
  const removeVaultFile = useCallback((path: string) => {
    setFiles((prev) => removeFileList(prev, path));
    setTexts((prev) => removeTextMap(prev, path));
    setFileMeta((prev) => removeMetaMap(prev, path));
  }, []);
  const applyVaultDelta = useCallback(async (delta?: VaultDelta) => {
    if (!delta) {
      await refresh();
      return;
    }
    const textByPath = new Map((delta.notes ?? []).map((note) => [note.path, note.text]));
    const handled = new Set<string>();
    for (const folder of delta.folders ?? []) upsertVaultFolder(folder);
    for (const file of delta.files ?? []) {
      handled.add(file.path);
      upsertVaultFile(file, textByPath.get(file.path));
    }
    for (const note of delta.notes ?? []) {
      if (!handled.has(note.path)) upsertVaultFile({ path: note.path, kind: 'note' }, note.text);
    }
  }, [refresh, upsertVaultFile, upsertVaultFolder]);
  const deleteLibraryNote = useCallback(async (path: string) => {
    if (!kindOfPath(path)) throw new Error('Only library notes can be deleted here.');
    const unsaved = await flushAll();
    if (unsaved.length) throw new Error('Save or recover the unsaved notes before deleting.');
    if (!vault) throw new Error('No vault is open.');
    const expected = await readNote(path, vault);
    const destination = await trashNote(path, expected, vault);
    update((previous) => previous.tabs.filter((tab) => notePath(currentView(tab)) === path).reduce((next, tab) => closeTab(next, tab.id), previous));
    removeVaultFile(path);
    return destination;
  }, [update, vault, removeVaultFile]);
  // A library note opens as its media page; saving a cover applies a targeted delta.
  const mediaSpec = useMemo(
    () => (plugins.library && view.kind === 'note' ? kindOfPath(view.path) : undefined),
    [view, plugins.library],
  );
  const mediaPage = useMemo(
    () => (mediaSpec && { spec: mediaSpec, onOpenLibrary: () => openLibrary(mediaSpec.kind), onCoverSaved: applyVaultDelta }),
    [mediaSpec, openLibrary, applyVaultDelta],
  );
  const languageText = plugins.language && view.kind === 'note' ? texts.get(view.path) : undefined;
  const languagePage = useMemo(() => {
    if (!languageText) return false;
    const { properties } = parseNote(languageText);
    return isLanguageStudyNote(properties) || isLanguageLessonNote(properties);
  }, [languageText]);
  const editingNote = view.kind === 'note' && /\.md$/i.test(view.path) && (view.editing ?? (!periodicPage && !mediaSpec && !languagePage));
  // The note open in the editor, if one is. Background writers wait until Done.
  const editingPath = view.kind === 'note' && editingNote ? view.path : undefined;
  const noteSaved = useCallback((path: string, text: string) => {
    if (typeof text !== 'string') return;
    const modified = Date.now();
    const size = new TextEncoder().encode(text).length;
    setTexts((prev) => upsertTextMap(prev, path, text));
    setFileMeta((prev) => upsertMetaMap(prev, path, { modified, size }));
    if (vault && /\.md$/i.test(path)) {
      queueNavCacheChange(vault, extractNoteNavMeta(path, text, { modified, size }));
    }
  }, [queueNavCacheChange, vault]);
  const indexSavedNote = useCallback((path: string, text: string) => {
    upsertVaultFile({ path, kind: 'note' }, text);
  }, [upsertVaultFile]);
  // Changes to a note other than the open one (a quest in its weekly note or Custom Quests.md): one
  // at a time, each over the note as it is on disk now, and written only while it still holds that.
  const [editError, setEditError] = useState<string>();
  // Each settles with why it wasn't written, if it wasn't.
  const editNote = useCallback(
    (path: string, edit: (text: string) => string, failed: string): Promise<string | undefined> =>
      serializeByPath(vault, path, async () => {
        try {
          if (!vault) throw new Error('No vault is open.');
          const current = await readNote(path, vault);
          const next = edit(current);
          if (next === current) return undefined;
          await writeNoteScoped(vault, path, next, current);
          noteSaved(path, next);
          broadcastExternalSync(vault, path, next, undefined, { previousBaseline: current });
          setEditError(undefined);
          return undefined;
        } catch (err) {
          const problem = err instanceof Error ? err.message : String(err);
          setEditError(`${failed}: ${problem}`);
          const fresh = vault ? await readNote(path, vault).catch(() => undefined) : undefined;
          if (typeof fresh === 'string') {
            noteSaved(path, fresh);
            broadcastExternalSync(vault, path, fresh);
          }
          return problem;
        }
      }),
    [noteSaved, vault],
  );
  const onQuestToggle = useCallback((quest: Quest) => void editNote(quest.path, (text) => toggleQuest(text, quest, new Date()), 'The quest wasn\'t changed'), [editNote]);
  const onQuestProgress = useCallback(
    (quest: Quest, value: number) => void editNote(quest.path, (text) => setQuestProgress(text, quest, value, new Date()), 'The quest wasn\'t changed'),
    [editNote],
  );
  // A chapter or a deadline from a quest's detail, in the quest's own note.
  const onQuestChange = useCallback(
    (quest: Quest, change: QuestChange) => editNote(quest.path, (text) => changeQuest(text, quest, change, new Date()), 'The quest wasn\'t changed'),
    [editNote],
  );
  const back = tab.index > 0 ? () => update((prev) => goBack(prev)) : undefined;
  // Reading or editing, in the note's own tab: an editor that closes after the tab went to the back still closes there.
  const setEditing = useCallback(
    (id: number, editing: boolean) => update((prev) => replaceView(prev, (v) => (v.kind === 'note' ? { ...v, editing } : v), id)),
    [update],
  );
  // Text an editor couldn't save goes to its own tab, brought to the front, or to a new tab if that one was closed.
  const showUnsaved = useCallback(
    (id: number, path: string, text: string, message: string) => {
      setBusinessRoot(undefined);
      update((prev) => showIn(prev, id, { kind: 'unsaved', path, text, message }));
    },
    [update],
  );
  const changeRight = useCallback((next: RightSidebarState) => {
    setRight(next);
    void updateSettings({ rightSidebar: next }).catch(() => undefined);
  }, []);
  const toggleRight = useCallback(() => {
    changeRight({ ...right, open: !right.open });
  }, [changeRight, right]);
  const showOutline = useCallback((visible = true) => {
    setNeighborhood(undefined);
    changeRight({ ...right, open: true, outline: visible });
  }, [changeRight, right]);
  const toggleOutline = useCallback(() => showOutline(!outlineShown), [showOutline, outlineShown]);
  const jumpToOutline = useCallback((heading: NoteHeading) => {
    if (!vault || !outline) return;
    setHeadingJump({ root: vault, path: outline.path, line: heading.line, outline, token: ++headingJumpToken.current });
    // Specialized dashboards may omit the Markdown body. Reveal the actual note in that case.
    if (!editingNote && !main.current?.querySelector('article.note .note-body')) setEditing(outline.tab, true);
  }, [vault, outline, editingNote, setEditing]);
  const togglePanel = useCallback(
    (panel: PanelId) => {
      const closed = right.closed.includes(panel) ? right.closed.filter((p) => p !== panel) : [...right.closed, panel];
      const next = { ...right, closed };
      changeRight(next);
    },
    [right, changeRight],
  );
  const newTab = useCallback(() => update((prev) => openTab(prev, HOME)), [update]);
  const explorer = useExplorer(tree, view.kind === 'note' ? view.path : undefined);
  const collapseClassic = explorer.collapseAll;
  const collapseFolders = useCallback(() => {
    if (effectiveSidebarMode === 'classic') collapseClassic();
    else if (navPrefs.expandedFolders.length) saveNavPrefs({ ...navPrefs, expandedFolders: [] });
  }, [collapseClassic, effectiveSidebarMode, navPrefs, saveNavPrefs]);
  const resetExplorer = explorer.reset;
  const revealExplorerFolder = explorer.reveal;
  const toggleLeft = useCallback(() => {
    setLeftOpen((prev) => {
      const next = !prev;
      void updateSettings({ leftSidebarOpen: next }).catch(() => undefined);
      return next;
    });
  }, []);
  const showFiles = (command: 'show' | 'reveal' | 'folder') => {
    if (command === 'reveal' && !currentNote) return;
    flushSync(() => {
      setLeftOpen(true);
      setFinder(undefined);
      if (command === 'reveal' && currentNote) {
        setRevealedPath(currentNote);
        revealExplorerFolder(noteFolder(currentNote));
      }
    });
    if (!leftOpen) void updateSettings({ leftSidebarOpen: true }).catch(() => undefined);
    if (command === 'folder') sidebar.current?.newFolder();
    else if (command === 'reveal' && currentNote && effectiveSidebarMode !== 'classic') sidebar.current?.revealInNavigator?.(currentNote);
    else sidebar.current?.focusFiles(command === 'reveal');
  };
  const newNote = useCallback(() => go({ kind: 'new', folder: creationFolder(preferences.fileDefaults, 'note', currentNote) }), [go, preferences.fileDefaults, currentNote]);
  const createExplorerFolder = useCallback(async (path: string) => {
    if (!vault) throw new Error('The open vault is unavailable.');
    await createFolder(path, vault);
    upsertVaultFolder(path);
  }, [vault, upsertVaultFolder]);

  const openVaultManager = useCallback((create = false, recent?: string) => {
    if (fileOperation.current || document.querySelector('[aria-modal="true"]')) return;
    showVaultManager({ create, recent });
  }, []);
  useEffect(() => {
    const stop = onMenu((item) => {
      if (item === 'open-vault' || item === 'manage-vaults') openVaultManager();
      if (item === 'new-vault') openVaultManager(true);
      if (item.startsWith('recent-vault:')) openVaultManager(false, item.slice('recent-vault:'.length));
    });
    return () => { void stop.then((unlisten) => unlisten()).catch(() => undefined); };
  }, [openVaultManager]);

  const switchVault = useCallback(async (operation: VaultOperation) => {
    if (fileOperation.current) throw new Error('Wait for the current file action to finish.');
    const relocating = operation.kind === 'rename' || operation.kind === 'move';
    if (relocating && timerBusy.current) throw new Error('Finish or recover your focus session before renaming or moving a vault.');
    if (operation.kind === 'recent' && operation.root === vault) return true;
    if (ws.tabs.some((tab) => tab.history.some((view) => view.kind === 'unsaved'))) {
      throw new Error('Copy the text from your recovery tabs and close those tabs before switching vaults.');
    }

    fileOperation.current = true;
    try {
      return await runExclusiveVaultOperation(
        undefined,
        async () => {
          const hoverClosed = await closeAllHoverPopovers({ restoreFocus: false });
          if (!hoverClosed) throw new Error('Save or recover your unsaved changes before switching vaults.');
          const unsaved = await flushAll();
          if (unsaved.length) throw new Error('Save or recover your unsaved changes before switching vaults.');
          await whenPathQueuesIdle();
          flushPendingNavCache(vault);
          let changed: boolean;
          if (relocating) changed = await relocateVault(operation.root, operation.kind === 'rename' ? operation.name : undefined);
          else if (operation.kind === 'recent') changed = (await openRecentVault(operation.root)).state === 'open';
          else changed = Boolean(await (operation.kind === 'create' ? createVault(operation.name) : pickVault()));
          if (!changed) return false;
          if (relocating && operation.root !== vault) return true;
          snapshotGenRef.current += 1;
          openSessionRef.current += 1;
          flushSync(() => {
            setHydratedVault(undefined);
            setHydrationFailedGen(undefined);
            setSetup(operation.kind === 'create' ? 'create' : undefined);
            setStatus(undefined);
            showVaultManager(undefined);
            reset();
            resetExplorer();
            setRevealedPath(undefined);
            setFinder(undefined);
            setCommandsOpen(false);
            setSearchJump(undefined);
            setAgentCbt(undefined);
            setAgentLanguage(undefined);
            setRequestedSettingsSection(undefined);
            setLoads((count) => count + 1);
          });
          return true;
        },
        'Wait for the current file action to finish.',
      );
    } finally {
      fileOperation.current = false;
    }
  }, [flushPendingNavCache, vault, ws.tabs, reset, resetExplorer, closeAllHoverPopovers]);

  // Add in the library already emitted an incremental file/cover delta via `onDelta`; just open it.
  const mediaCreated = useCallback(
    (path: string) => {
      go({ kind: 'note', path });
      return Promise.resolve();
    },
    [go],
  );

  const create = useCallback(
    async (rawPath: string) => {
      if (!vault) throw new Error('No vault is open.');
      const path = rawPath.normalize('NFC');
      const nowMs = Date.now();
      const { text, kind } = libraryTemplateText(path, files, now, { enabled: plugins.library, nowMs });
      await createNote(path, text, vault);
      const size = new TextEncoder().encode(text).length;
      upsertVaultFile({ path, kind: 'note', modified: nowMs, size }, text);
      go({ kind: 'note', path, editing: !kind });
    },
    [files, go, now, plugins.library, upsertVaultFile, vault],
  );

  // A day, week or month's note: the one it has, or one created with built-in starting text.
  // The calendar and the timer use this too, without opening the note.
  const calendarPermissionDismissed = settings.calendarPermissionDismissed === true;
  const setCalendarPermissionDismissed = useCallback((dismissed: boolean) => {
    setSettings((current) => current.calendarPermissionDismissed === dismissed ? current : { ...current, calendarPermissionDismissed: dismissed });
    void updateSettings({ calendarPermissionDismissed: dismissed })
      .then((saved) => setSettings((current) => ({ ...current, calendarPermissionDismissed: saved.calendarPermissionDismissed })))
      .catch(() => undefined);
  }, []);
  const clearCalendarPermissionDismissed = useCallback(() => {
    if (calendarPermissionDismissed) setCalendarPermissionDismissed(false);
  }, [calendarPermissionDismissed, setCalendarPermissionDismissed]);
  const syncCalendarPermissionDismissed = useCallback(() => {
    if (!calendarPermissionDismissed || !plugins.calendar) return;
    void calendarAccess().then((access) => {
      if (access === 'allowed') setCalendarPermissionDismissed(false);
    }, () => undefined);
  }, [calendarPermissionDismissed, plugins.calendar, setCalendarPermissionDismissed]);
  useEffect(() => {
    if (!calendarPermissionDismissed || !plugins.calendar) return;
    let active = true;
    void calendarAccess().then((access) => {
      if (active && access === 'allowed') setCalendarPermissionDismissed(false);
    }, () => undefined);
    return () => { active = false; };
  }, [calendarPermissionDismissed, plugins.calendar, setCalendarPermissionDismissed]);
  useCalendarChanges(syncCalendarPermissionDismissed, Boolean(calendarPermissionDismissed && plugins.calendar));
  const dismissCalendarPermission = useCallback(() => {
    setCalendarPermissionDismissed(true);
  }, [setCalendarPermissionDismissed]);
  const changeNote = useNoteWriter(vault, texts, noteSaved);
  const { create: createPeriodFile, newDayText, pending: missedImport, retry: retryImport, allowCalendars: allowImportCalendars, dismiss: dismissImport, retrying: retryingImport } =
    useDailyCalendarImport(vault, plugins.periodic && plugins.calendar, importRules, categories, calendarTimeZone, changeNote, periodic, recognition, occurrenceNotes, {
      editingPath,
      permissionDismissed: calendarPermissionDismissed,
      onDismissPermission: dismissCalendarPermission,
      onPermissionGranted: clearCalendarPermissionDismissed,
    });
  const ensurePeriodic = useCallback(
    async (
      period: Period,
      date: Date,
      guards?: { beforeCreate?: () => boolean | Promise<boolean>; isCurrent?: () => boolean },
    ): Promise<string | undefined> => {
      if (!vault || !plugins.periodic) throw new Error('Enable Periodic notes in Settings → Core Plugins first.');
      const root = vault;
      const existing = periodicNotes.get(periodKey(period, date));
      if (existing) return existing;
      if (catalog.matches.has(periodKey(period, date))) throw new Error('More than one note has this date. Choose its calendar note in Settings → Existing notes.');
      const path = periodicPath(period, date, periodic);
      const work = serializeByPath(root, path, async (): Promise<string | undefined> => {
        if (guards?.isCurrent && !guards.isCurrent()) return undefined;
        let createdText: string | undefined;
        try {
          createdText = await createPeriodFile(period, date, path, undefined, guards?.beforeCreate);
        } catch (err) {
          // A concurrent creation is safe to reuse only if it is this period's note.
          if (!isAlreadyExistsError(err)) throw err;
          createdText = await readNote(path, root);
          assertPeriodicNote(path, createdText, period, date, periodic, recognition);
        }
        if (createdText === undefined) return undefined;
        if (!guards?.isCurrent || guards.isCurrent()) {
          upsertVaultFile({ path, kind: 'note' }, createdText);
        }
        return path;
      });
      void trackSave(work.then(() => undefined, () => path), 'note', path);
      return work;
    },
    [vault, periodic, periodicNotes, catalog, recognition, upsertVaultFile, plugins.periodic, createPeriodFile],
  );
  // A day, week or month opens its note, creating it first if it has none.
  const openPeriodic = useCallback(
    async (period: Period, date: Date, newTab?: boolean) => {
      if (!periodicNotes.has(periodKey(period, date)) && catalog.matches.has(periodKey(period, date))) { go({ kind: 'settings', section: 'periodic' }, newTab); return; }
      const ensured = await ensurePeriodic(period, date);
      if (ensured) go({ kind: 'note', path: ensured }, newTab);
    },
    [ensurePeriodic, go, periodicNotes, catalog],
  );
  const openPeriodicOrSay = useCallback(
    (period: Period, date: Date, newTab?: boolean) =>
      void openPeriodic(period, date, newTab).catch((err: unknown) =>
        go({ kind: 'problem', title: "Couldn't create the note", message: String(err) }, newTab),
      ),
    [go, openPeriodic],
  );

  // Refs for latest catalog/files inside async auto-daily creation without re-triggering on every note edit.
  const catalogRef = useRef(catalog);
  const filesRef = useRef(files);
  const autoDailyHandledRef = useRef(new Set<string>());
  const autoDailyInflightRef = useRef(new Set<string>());
  const prevAutoDailyEnabledRef = useRef(preferences.autoCreateDaily);
  useEffect(() => {
    catalogRef.current = catalog;
    filesRef.current = files;
  }, [catalog, files]);

  // Re-enabling the setting clears today's session-handled marker so an immediate creation can run.
  useEffect(() => {
    const prev = prevAutoDailyEnabledRef.current;
    prevAutoDailyEnabledRef.current = preferences.autoCreateDaily;
    if (!prev && preferences.autoCreateDaily && vault) {
      const key = `${vault}\0${openSessionRef.current}\0${periodKey('day', localToday)}`;
      autoDailyHandledRef.current.delete(key);
    }
  }, [preferences.autoCreateDaily, vault, localToday]);

  // One main-window effect: creates today's Daily Note ONLY (never past/future) at launch,
  // local midnight, visibility return, and macOS wake, without stealing focus or active tabs.
  useEffect(() => {
    if (!vault || status?.state !== 'open') return;
    const currentGen = snapshotGenRef.current;
    const sessionId = openSessionRef.current;
    const hydratedReady = hydratedVault?.root === vault && hydratedVault.gen === currentGen;
    const liveLocalDay = calendarDay(Date.now(), systemCalendarZone());
    const dayKey = periodKey('day', liveLocalDay);
    const handledKey = `${vault}\0${sessionId}\0${dayKey}`;

    const decision = autoDailyDecision({
      vault,
      periodicEnabled: plugins.periodic,
      autoCreateEnabled: preferences.autoCreateDaily,
      setupActive: setup !== undefined,
      hydratedReady,
      operationActive: fileOperation.current || isVaultOperationActive(vault),
      date: liveLocalDay,
      periodic,
      catalog,
      files,
      isExcluded: isExcludedPath,
      isBusy: isNotePathBusy,
      alreadyHandled: autoDailyHandledRef.current.has(handledKey),
    });

    if (decision.action === 'already-exists') {
      autoDailyHandledRef.current.add(handledKey);
      return;
    }
    if (decision.action !== 'create') return;
    if (autoDailyInflightRef.current.has(handledKey)) return;

    autoDailyInflightRef.current.add(handledKey);
    const targetRoot = vault;
    const targetPath = decision.path;
    const expectedDayKey = decision.dayKey;

    void runBackgroundWrite(targetRoot, async () => {
      try {
        const preCreateGuard = () => {
          if (vaultRef.current !== targetRoot || snapshotGenRef.current !== currentGen) return false;
          if (fileOperation.current || isVaultOperationActive(targetRoot)) return false;
          const nowDay = calendarDay(Date.now(), systemCalendarZone());
          if (periodKey('day', nowDay) !== expectedDayKey) return false;
          const latestCatalog = catalogRef.current;
          if (latestCatalog.index.has(expectedDayKey)) {
            autoDailyHandledRef.current.add(handledKey);
            return false;
          }
          if (latestCatalog.matches.has(expectedDayKey)) return false;
          if (hasActiveNoteDraft(targetPath)) return false;
          const lower = targetPath.normalize('NFC').toLowerCase();
          if (filesRef.current.some((f) => f.path.normalize('NFC').toLowerCase() === lower)) return false;
          return true;
        };
        if (!preCreateGuard()) return;
        const created = await ensurePeriodic('day', liveLocalDay, {
          beforeCreate: preCreateGuard,
          isCurrent: () => vaultRef.current === targetRoot && snapshotGenRef.current === currentGen,
        });
        if (created) autoDailyHandledRef.current.add(handledKey);
      } catch {
        // Transient failures are intentionally NOT marked handled so the next wake/focus/visibility signal retries.
      }
    }).finally(() => {
      autoDailyInflightRef.current.delete(handledKey);
    });
  }, [
    vault,
    status?.state,
    plugins.periodic,
    preferences.autoCreateDaily,
    setup,
    hydratedVault,
    localToday,
    todayCheckTick,
    periodic,
    catalog,
    files,
    isExcludedPath,
    ensurePeriodic,
  ]);
  useShortcuts({
    newTab,
    closeTab: () => update(closeActive),
    closeOthers: () => update((previous) => closeOtherTabs(previous)),
    graph: () => go(plugins.graph ? { kind: 'graph' } : { kind: 'settings', section: 'plugins' }),
    localGraph: () => {
      if (!plugins.graph) { go({ kind: 'settings', section: 'plugins' }); return; }
      if (frontNote) go({ kind: 'graph', center: frontNote }, true);
      else { changeRight({ open: true, closed: right.closed.filter((panel) => panel !== 'graph') }); }
    },
    editNote: view.kind === 'triage' ? undefined : () => { if (view.kind === 'note' && /\.md$/i.test(view.path)) setEditing(tab.id, !editingNote); },
    peekLink: () => { hoverHostRef.current?.openFromKeyboard(); },
    inlineSynthesis: plugins.synthesis ? () => {
      if (view.kind !== 'note' || !/\.md$/i.test(view.path)) return;
      if (synthesisTarget?.path === view.path) {
        setSynthesisTarget(undefined);
        return;
      }
      const liveSel = editingNote ? noteEditorRef.current?.getSelection() : undefined;
      const domSel = !editingNote ? window.getSelection()?.toString().trim() : undefined;
      setSynthesisTarget({
        path: view.path,
        selection: liveSel?.text.trim() || domSel || undefined,
        from: liveSel?.from ?? 0,
        to: liveSel?.to ?? 0,
        editing: editingNote,
        anchorText: texts.get(view.path) ?? '',
      });
    } : undefined,
    toggleLeftSidebar: toggleLeft,
    toggleRightSidebar: toggleRight,
    newFolder: () => showFiles('folder'),
    revealCurrent: () => showFiles('reveal'),
    showExplorer: () => showFiles('show'),
    commands: () => setCommandsOpen(true),
    neighborhood: () => {
      if (!frontNote && !neighborhood) return;
      if (right.open && neighborhood && (!frontNote || neighborhood.center === frontNote)) {
        setNeighborhood(undefined);
        return;
      }
      if (!right.open) changeRight({ ...right, open: true });
      if (frontNote) setNeighborhood({ center: frontNote, trail: [] });
    },
    recentFiles: () => setFinder({ mode: 'recent' }),
    searchFiles: () => { if (!plugins.search) return;
      setLeftOpen(true);
      const selection = window.getSelection()?.toString();
      setFinder({ mode: 'search', initialQuery: selection ? 'content:' + JSON.stringify(selection) : undefined }); },
    toggleNavigatorMode: () => {
      const nextMode: SidebarMode = navPrefs.mode === 'classic' ? 'single' : navPrefs.mode === 'single' ? 'dual' : 'classic';
      setLeftOpen(true);
      handleChangeSidebarMode(nextMode);
    },
    focusNavigatorFilter: () => {
      flushSync(() => {
        setLeftOpen(true);
        setFinder(undefined);
        if (navPrefs.mode === 'classic') {
          saveNavPrefs({ ...navPrefs, mode: windowWidth >= minDualWindowWidth ? 'dual' : 'single' });
        }
      });
      if (!leftOpen) void updateSettings({ leftSidebarOpen: true }).catch(() => undefined);
      requestAnimationFrame(() => sidebar.current?.focusNavigatorFilter?.());
    },
    collapseFolders,
    newNote,
    settings: () => { if (view.kind !== 'settings') go({ kind: 'settings' }); },
    home: () => go(HOME),
    library: () => openLibrary('all'),
    today: () => plugins.periodic ? openPeriodicOrSay('day', today()) : go({ kind: 'settings', section: 'periodic' }),
    back: () => update((prev) => goBack(prev)),
    forward: () => update((prev) => goForward(prev)),
    cycle: (step) => update((prev) => cycle(prev, step)),
    showTab: (at) => update((prev) => {
      const target = prev.tabs[Math.min(at, prev.tabs.length - 1)];
      return target ? activate(prev, target.id) : prev;
    }),
  }, status?.state === 'open' && !setup && !fileBusy && !inBusiness && !mobileMode.isMobileShell, fileKeys);
  // A link to a missing day, week or month creates that note, like the calendar; any other
  // missing note is only explained, never created.
  const openLink = useCallback(
    (target: string, fromPath: string, newTab?: boolean) => {
      const resolved = resolveHeadingWikilink(target, resolveVaultLink, fromPath);
      const file = resolved.file;
      const heading = resolved.heading;
      const explicit = /^(?:\.{1,2}\/|\/)/.test(resolved.target) ? vaultLinkPath(resolved.target, fromPath) : undefined;
      const candidate = file || !plugins.periodic ? undefined : periodOfName(explicit ? noteTitle(explicit) : resolved.target, periodic);
      const named = candidate && (!explicit || periodicPath(candidate.period, candidate.date, periodic).replace(/\.md$/i, '') === explicit.replace(/\.md$/i, '')) ? candidate : undefined;
      if (named) openPeriodicOrSay(named.period, named.date, newTab);
      else if (!file) go({ kind: 'missing', target }, newTab);
      else {
        if (file.kind === 'note' && (heading || resolved.blockId) && vault) {
          headingJumpToken.current += 1;
          setHeadingJump({
            root: vault,
            path: file.path,
            heading,
            blockId: resolved.blockId,
            token: headingJumpToken.current,
          });
        }
        if (resolved.isSameNote && !newTab && file.path === fromPath) return;
        go({ kind: 'note', path: file.path, ...(file.kind === 'base' && heading ? { baseView: heading } : {}) }, newTab);
      }
    },
    [resolveVaultLink, go, periodic, openPeriodicOrSay, plugins.periodic, vault],
  );
  const handleHeadingSettled = useCallback(
    (targetPath: string, before: readonly NoteHeading[], after: readonly NoteHeading[]): Promise<void> => {
      if (!vault || !preferences.fileDefaults.updateLinks) return Promise.resolve();
      const renamed = detectSingleHeadingRename(before, after);
      if (!renamed) return Promise.resolve();
      const incoming = links.backlinks.get(targetPath) ?? [];
      const incomingRel = relationships.incoming.get(targetPath) ?? [];
      // Include targetPath itself so same-note `[[#Old]]` / `[[Note#Old]]` links update too.
      const candidatePaths = [
        ...new Set([
          targetPath,
          ...incoming.map((item) => item.from),
          ...incomingRel.map((item) => item.sourcePath),
        ]),
      ].filter((sourcePath) => sourcePath === targetPath || !isNotePathBusy(sourcePath));
      if (!candidatePaths.length) return Promise.resolve();

      const job = (async () => {
        const applied: { path: string; before: string; after: string }[] = [];
        for (const sourcePath of candidatePaths) {
          let snapshotBefore: string | undefined;
          let snapshotAfter: string | undefined;
          const problem = await editNote(
            sourcePath,
            (current) => {
              const next = rewriteHeadingLinksInText(
                current,
                sourcePath,
                targetPath,
                renamed.oldHeading,
                renamed.newHeading,
                resolveVaultLink,
              );
              if (next !== current) {
                snapshotBefore = current;
                snapshotAfter = next;
              }
              return next;
            },
            'Couldn’t update heading link',
          );
          if (problem) {
            // Best-effort rollback of already-written notes if a multi-file rename fails partway.
            for (const item of [...applied].reverse()) {
              await editNote(
                item.path,
                (current) => (current === item.after ? item.before : current),
                'Couldn’t roll back heading link',
              );
            }
            return;
          }
          if (snapshotBefore !== undefined && snapshotAfter !== undefined) {
            applied.push({ path: sourcePath, before: snapshotBefore, after: snapshotAfter });
          }
        }
      })();
      void trackSave(job.then(() => undefined), 'note');
      return job;
    },
    [vault, preferences.fileDefaults.updateLinks, links.backlinks, relationships.incoming, editNote, resolveVaultLink],
  );
  // An empty birth date removes the setting rather than keeping an empty one.
  const saveSettings = useCallback(
    async (next: SettingsDraft) => {
      if (status?.state !== 'open') throw new Error('No vault is open.');
      if (next.plugins && plugins.timer && !effectivePlugins(next.plugins).timer && timerBusy.current) throw new Error('Stop the focus timer and resolve its pending saves before disabling this plugin.');
      const beforeRewards = rewardDocument?.value;
      if (next.rewards) await saveRewards(next.rewards.revision, next.rewards.value);
      const latest = await getSettings();
      const resolvedCategoryCalendars = next.rewards
        ? reconcileCategoryCalendars(
            next.categoryCalendars ?? savedCategoryCalendars(latest, status.root),
            beforeRewards,
            next.rewards.value,
            taskTags(dailyFacts.categories, next.rewards.value),
          )
        : next.categoryCalendars;
      const patch = vaultPreferencesPatch(latest, status.root, changedPeriodicLocations(vaultPreferences(latest, status.root).periodic, periodic, next.periodic), next.recognition ?? recognition, next.fileDefaults, next.autoCreateDaily);
      const navPatch = next.navigator ? navigatorPreferencesPatch({ ...latest, ...patch }, status.root, next.navigator) : {};
      const pluginPatch = next.plugins
        ? pluginPreferencesPatch({ ...latest, ...patch, ...navPatch }, status.root, next.plugins, next.homeSections ?? homeSections, next.features.checkIns, next.pluginDisplay, next.calendarImport, next.language ?? languageSettings, next.synthesis ?? synthesisSettings, resolvedCategoryCalendars)
        : next.language || next.synthesis || resolvedCategoryCalendars !== undefined
          ? pluginPreferencesPatch({ ...latest, ...patch, ...navPatch }, status.root, configuredPlugins, homeSections, undefined, undefined, undefined, next.language, next.synthesis, resolvedCategoryCalendars)
          : {};
      setSettings(await updateSettings({ ...patch, ...navPatch, ...pluginPatch, ...(next.capture ? { capture: next.capture } : {}), ...(next.editor ? { editor: next.editor } : {}), ...(next.calendarTimeZone !== undefined ? { calendarTimeZone: next.calendarTimeZone } : {}), ...(!preferences.complete && settings.libraryFilters === undefined ? { libraryFilters: DEFAULT_FILTERS } : {}), librarySources: next.sources, ...(next.albumStorefront ? { albumStorefront: next.albumStorefront } : {}), lifetimeYears: next.lifetimeYears, birthDate: next.birthDate.trim() || null, podcasts: next.podcasts, periodicFeatures: next.features }));
    },
    [settings, status, periodic, recognition, homeSections, languageSettings, synthesisSettings, configuredPlugins, plugins.timer, preferences.complete, saveRewards, rewardDocument, dailyFacts.categories],
  );
  const finishSetup = useCallback(async (next: PeriodicSettings, reading: PeriodicRecognition, create = false) => {
    if (status?.state !== 'open') throw new Error('No vault is open.');
    if (fileOperation.current) throw new Error('Wait for the current file action to finish.');
    fileOperation.current = true;
    try {
      const createdStarter: { path: string; text: string }[] = [];
      if (create) {
        const existing = await readAllNotes();
        await createStarterVault(starterNotes(now), existing, async (path, text) => {
          await createNote(path, text, status.root);
          createdStarter.push({ path, text });
        });
      }
      const patch = vaultPreferencesPatch(settings, status.root, preferences.complete ? rememberPeriodic(periodic, next) : next, reading);
      setSettings(await updateSettings({ ...patch, ...pluginPreferencesPatch({ ...settings, ...patch }, status.root, configuredPlugins, homeSections, features.checkIns), ...(!preferences.complete && settings.libraryFilters === undefined ? { libraryFilters: DEFAULT_FILTERS } : {}) }));
      for (const note of createdStarter) upsertVaultFile({ path: note.path, kind: 'note' }, note.text);
      setSetup(undefined);
    } finally {
      fileOperation.current = false;
    }
  }, [status, settings, periodic, preferences.complete, now, upsertVaultFile, configuredPlugins, homeSections, features.checkIns]);

  // The calendar's and the timer's writes: one at a time, over the text the app last read.
  const [calendarWarning, setCalendarWarning] = useState<string>();
  // Why the timer last didn't start, for the menu bar's panel, where a start may have come from.
  const [startProblem, setStartProblem] = useState<string>();
  // Which vault is open, by its folder: a timed block is only ever written into the vault it was timed in.
  // Changes a day's note. A day without one gets built-in starting text with the change already
  // in: if the change can't be made (for example, if its Tasks heading is missing), no note is created.
  const changeDay = useCallback(
    async (date: Date, edit: (text: string) => string | undefined, shownPath?: string): Promise<{ path: string; text: string }> => {
      if (!vault) throw new Error('No vault is open.');
      if (!plugins.periodic) throw new Error('Enable Periodic notes to change a daily note.');
      if (shownPath) {
        const text = await changeNote(shownPath, (current) => {
          assertPeriodicNote(shownPath, current, 'day', date, periodic, recognition);
          return edit(current);
        });
        return { path: shownPath, text };
      }
      const existing = periodicNotes.get(periodKey('day', date));
      if (existing) return { path: existing, text: await changeNote(existing, edit) };
      if (catalog.matches.has(periodKey('day', date))) throw new Error('Choose the calendar note for this day in Settings → Existing notes before adding tasks.');
      const path = periodicPath('day', date, periodic);
      let text: string;
      try {
        const created = await createPeriodFile('day', date, path, edit);
        if (created === undefined) throw new Error('Daily note creation was cancelled.');
        text = created;
      } catch (err) {
        // Validate the text inside the conditional write, including explicit calendar exclusions.
        if (!isAlreadyExistsError(err)) throw err;
        const updated = await changeNote(path, (current) => {
          assertPeriodicNote(path, current, 'day', date, periodic, recognition);
          return edit(current);
        });
        upsertVaultFile({ path, kind: 'note' }, updated);
        return { path, text: updated };
      }
      upsertVaultFile({ path, kind: 'note' }, text);
      return { path, text };
    },
    [vault, plugins.periodic, changeNote, periodic, periodicNotes, catalog, recognition, upsertVaultFile, createPeriodFile],
  );
  const writeDay = useCallback(
    async (date: Date, edit: (text: string) => string, failed: string) => {
      try {
        const { path } = await changeDay(date, edit);
        setCalendarWarning(undefined);
        return path;
      } catch (err) {
        setCalendarWarning(`${failed}: ${reason(err)}. The calendar shows the note as it is now.`);
        return undefined;
      }
    },
    [changeDay],
  );
  const editing = useRef(editingPath);
  useEffect(() => {
    editing.current = editingPath;
  }, [editingPath]);
  // Refresh today's daily note from disk when returning to Epizen so external Obsidian edits
  // immediately reflect in Home, Statistics, Calendar, Tray and MCP even when another view is open.
  const todayPath = todayNote.path;
  const knownTodayText = todayPath ? texts.get(todayPath) : undefined;
  useEffect(() => {
    if (!vault || !todayPath) return;
    let cancelled = false;
    const syncToday = () => {
      if (document.visibilityState === 'hidden' || editing.current === todayPath) return;
      if (getLiveEditors(vault, todayPath).some((entry) => entry.isDirty() || entry.isBusyOrFailed())) return;
      void whenSaved()
        .then(() => serializeByPath(vault, todayPath, () => readNote(todayPath, vault)))
        .then((fresh) => {
          if (cancelled || typeof fresh !== 'string') return;
          if (getLiveEditors(vault, todayPath).some((entry) => entry.isDirty() || entry.isBusyOrFailed())) return;
          if (fresh !== knownTodayText) noteSaved(todayPath, fresh);
          broadcastExternalSync(vault, todayPath, fresh);
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', syncToday);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', syncToday);
    };
  }, [vault, todayPath, knownTodayText, noteSaved]);
  // Every stretch of an active session belongs to the task and daily note it started on,
  // even after crossing midnight (including post-midnight pause/resume). Never duplicate tasks onto the next day.
  const writeBlock = useCallback(
    async (block: PendingBlock) => {
      if (!vault) throw new Error('no vault is open');
      if (block.task.vault !== vault) throw new Error('it was timed in another vault');
      const target = block.task.path;
      if (target === editing.current || hasActiveNoteDraft(target)) throw new Error('its note is open in the editor; it goes in when you switch to reading mode');
      await changeNote(target, (text) => addBlock(text, findTask(text, block.task), block.start, block.end));
    },
    [changeNote, vault],
  );
  const [breakAlert, setBreakAlert] = useState<BreakAlert>();
  const breakAlertSeq = useRef(0);
  const showBreakAlert = useCallback((alert: BreakAlert, round?: number) => {
    setBreakAlert(alert);
    void deliverSystemNotification(alert, round).catch((error: unknown) => {
      setBreakAlert(current => current?.id === alert.id ? { ...current, deliveryError: reason(error) } : current);
    });
  }, []);
  const handleTimerEvent = useCallback<NonNullable<TimerDeps['onEvent']>>((event, prefs, round) => {
    if (!prefs.breakNotifications) return;
    breakAlertSeq.current += 1;
    const alert = buildBreakAlert(event, breakAlertSeq.current);
    showBreakAlert(alert, round);
  }, [showBreakAlert]);
  const timerDeps = useMemo((): TimerDeps => ({ save: (state) => updateSettings({ timer: state }), write: writeBlock, chime, onEvent: handleTimerEvent }), [writeBlock, handleTimerEvent]);
  const focusTodayIso = dayKey(focusToday);
  const timer = useTimerController(timerDeps, settings.timer, status?.state === 'open', plugins.timer, focusTodayIso, calendarTimeZone);
  const focusSession = useTimerFocusSession(timer, vault, plugins.timer);
  // Daily Note task rows drive the same timer steps as the Calendar card, menu bar and sidebar pill.
  const focusControls = useMemo(() => ({ pause: timer.pause, resume: timer.resume, stop: timer.stop }), [timer]);
  const handleBreakResponse = useEffectEvent((response: BreakResponse) => {
    if (plugins.timer && applyBreakResponse(response, timer.getApi(), vault, dayKey(focusToday))) setBreakAlert(undefined);
  });
  useEffect(() => {
    if (!isTauri() || !vault) return;
    let active = true;
    const receive = () => {
      if (active) void takeBreakResponse().then(response => {
        if (active && response) handleBreakResponse(response);
      }).catch(() => undefined);
    };
    const stop = onBreakResponse(receive);
    void stop.then(receive).catch(() => undefined);
    return () => { active = false; void stop.then(unlisten => unlisten()).catch(() => undefined); };
  }, [vault]);
  useEffect(() => {
    const syncBusy = () => {
      const snap = timer.snapshot();
      timerBusy.current = Boolean(snap.state.session || snap.state.rest || snap.state.pending.length || snap.saveError);
    };
    syncBusy();
    return timer.subscribe(syncBusy);
  }, [timer]);
  const [noteMenu, setNoteMenu] = useState<{ path: string; x: number; y: number; node?: GraphNode }>();
  const [noteAction, setNoteAction] = useState<{ path: string; action: Exclude<NoteAction, 'reveal'> }>();
  const [fileActionError, setFileActionError] = useState<string>();
  const [noteVersion, setNoteVersion] = useState(0);
  const chooseNoteAction = useCallback((path: string, action: NoteAction) => {
    setNoteMenu(undefined);
    setFileActionError(undefined);
    if (action === 'reveal') void revealNote(path).catch((err: unknown) => setFileActionError(`Could not reveal the note: ${reason(err)}`));
    else setNoteAction({ path, action });
  }, []);
  const runNoteAction = useCallback(async (action: Exclude<NoteAction, 'reveal'>, path: string, name: string, reviewed?: string) => {
    const confirmSource = (text: string) => {
      if (reviewed !== undefined && text !== reviewed) throw new Error('This note changed after the agent proposed the action. Review it again.');
    };
    if (!vault || fileOperation.current) throw new Error('Wait for the current file action to finish.');
    fileOperation.current = true;
    let resumeTimerWrites: (() => void) | undefined;
    try {
      const hoverClosed = await closeAllHoverPopovers({ restoreFocus: false });
      if (!hoverClosed) throw new Error('Save or recover the unsaved notes before changing files.');
      setFileBusy(true);
      resumeTimerWrites = await timer.holdWrites();
      await runExclusiveVaultOperation(vault, async () => {
      const unsaved = await flushAll();
      if (unsaved.length) throw new Error('Save or recover the unsaved notes before changing files.');
      await whenPathQueuesIdle();
      const isDaily = catalog.byPath.get(path)?.period === 'day';
      const timerState = timer.snapshot().state;
      const timerOwnsNote = timerState.session?.task.path === path || timerState.pending.some(block => block.task.path === path);
      if (action === 'delete' && (timerOwnsNote || (isDaily && (timerState.session || timerState.pending.length)))) {
        throw new Error('Finish the focus timer and resolve its pending time before deleting this note.');
      }
      if (action === 'delete') {
        const expected = await readNote(path, vault);
        confirmSource(expected);
        await trashNote(path, expected, vault);
        update((previous) => previous.tabs.filter((item) => notePath(currentView(item)) === path).reduce((next, item) => closeTab(next, item.id), previous));
        removeVaultFile(path);
        const cleanedNav = removeNavigatorNotePath(navPrefs, path);
        if (cleanedNav !== navPrefs) saveNavPrefs(cleanedNav);
        queueNavCacheChange(vault, undefined, path);
        return;
      }
      const folder = action === 'move' ? name : noteFolder(path);
      const base = name.normalize('NFC').replace(/\.md$/i, '').trim();
      if (action !== 'move' && (!base || base.startsWith('.'))) throw new Error('Give the note a valid name.');
      const filename = action === 'move' ? path.slice(path.lastIndexOf('/') + 1) : `${base}.md`;
      const destination = folder ? `${folder}/${filename}` : filename;
      if (destination === path) return;
      if (action === 'duplicate') {
        const expected = await readNote(path, vault);
        confirmSource(expected);
        await createNote(destination, expected, vault);
        upsertVaultFile({ path: destination, kind: 'note' }, expected);
        go({ kind: 'note', path: destination }, true);
        return;
      }
      await navWrite.current;
      const [found, latest] = await Promise.all([listFiles(), getSettings()]);
      const scoped = vaultPreferences(latest, vault, dailyNaming, locations);
      const notePaths = scoped.fileDefaults.updateLinks
        ? found.filter((file) => file.kind === 'note').map((file) => file.path)
        : [path];
      const snapshot = await readNotesBatch(
        notePaths,
        vault,
        scoped.fileDefaults.updateLinks
          ? { needles: renameCandidateNeedles(path, destination), alwaysInclude: [path] }
          : undefined,
      );
      const source = snapshot.find((note) => note.path === path);
      if (!source) throw new Error('This note is no longer in the vault.');
      confirmSource(source.text);
      const linkEdits = renameLinkEdits(scoped.fileDefaults.updateLinks ? snapshot : [source], found, path, destination);
      // Settings replaces the entire vaults field. Compose the calendar and
      // Navigator changes before writing so neither restores the former path.
      const calendarPatch = relocatedNoteSettings(latest, vault, path, destination, source.text, scoped.periodic, scoped.recognition);
      const relocatedNav = relocateNavigatorNotePath(navPrefs, path, destination);
      const patch = relocatedNav === navPrefs ? calendarPatch
        : navigatorPreferencesPatch({ ...latest, ...calendarPatch }, vault, relocatedNav);
      try {
        await renameNote(path, destination, source.text, linkEdits, vault);
      } catch (err) {
        // A conflicting external edit remains authoritative, including a failed rollback.
        try { await refresh(); }
        catch (refreshError) { throw new Error(`${reason(err)}. Could not refresh the file list: ${reason(refreshError)}`, { cause: refreshError }); }
        finally { setNoteVersion((version) => version + 1); }
        throw err;
      }
      try { await timer.moveNote(vault, path, destination); }
      catch (error) { setFileActionError(`Moved the note. Timer state could not be saved: ${reason(error)}`); }
      if (patch) {
        try { setSettings(await updateSettings(patch)); }
        catch (err) {
          setSettings((previous) => ({ ...previous, ...patch }));
          if (relocatedNav !== navPrefs) setFailedNavSave({ root: vault, snapshot: patch.vaults });
          setFileActionError(`The file moved, but its updated paths could not be saved to settings. ${reason(err)}`);
        }
      }
      update((previous) => renameNoteViews(previous, path, destination));
      setNeighborhood((prev) => prev ? {
        center: prev.center === path ? destination : prev.center,
        trail: prev.trail.map((item) => (item === path ? destination : item)),
      } : undefined);
      setFiles((previous) => previous.map((file) => file.path === path ? { ...file, path: destination } : file));
      setTexts((previous) => {
        const next = new Map(previous);
        for (const edit of linkEdits) next.set(edit.path, edit.text);
        const renamedText = linkEdits.find((edit) => edit.path === path)?.text ?? source.text;
        next.delete(path);
        next.set(destination, renamedText);
        return next;
      });
      const renamedFinalText = linkEdits.find((edit) => edit.path === path)?.text ?? source.text;
      queueNavCacheChange(
        vault,
        extractNoteNavMeta(destination, renamedFinalText, { modified: Date.now(), size: new TextEncoder().encode(renamedFinalText).length }),
        path,
      );
      // Editors were flushed above. Reload their rewritten links before accepting new edits.
      setNoteVersion((version) => version + 1);
      if (action === 'move') revealExplorerFolder(folder);
      }, 'Wait for the current file action to finish.');
    } finally {
      // Pending blocks, including midnight splits, must see the updated note and date indexes.
      fileOperation.current = false;
      try { flushSync(() => setFileBusy(false)); }
      finally { resumeTimerWrites?.(); }
    }
  }, [vault, dailyNaming, locations, timer, catalog, update, go, refresh, removeVaultFile, upsertVaultFile, revealExplorerFolder, closeAllHoverPopovers, navPrefs, saveNavPrefs, queueNavCacheChange]);
  const [sidebarEdit, setSidebarEdit] = useState<{ vault: string; path: string }>();
  const finishRename = useCallback(() => setSidebarEdit(undefined), []);
  const renamePath = sidebarEdit?.vault === vault && leftOpen ? sidebarEdit?.path : undefined;
  const titleRename = useInlineRename(vault, frontNote, runNoteAction);
  const rowRename = useInlineRename(vault, renamePath, runNoteAction, finishRename);
  const sidebarRename = useMemo(() => renamePath && rowRename ? { path: renamePath, edit: rowRename } : undefined,
    [renamePath, rowRename]);
  const moveFromExplorer = (path: string, folder: string) => {
    if (fileOperation.current) return;
    setFileActionError(undefined);
    void runNoteAction('move', path, folder).catch((err: unknown) => setFileActionError(`Could not move “${noteTitle(path)}”. ${reason(err)}`));
  };
  const vaultName = status?.state === 'open' ? status.name : undefined;
  const resolveTaskPath = useMemo(() => taskPathResolver(settings, vault ?? ''), [settings, vault]);
  const { edit: followTaskPlans, remove: removeTask } = useTaskPlans(changeNote, plugins.periodic && plugins.calendar ? vault : undefined, vaultName, resolveTaskPath);
  const deleteDailyTask = useCallback<DeleteDailyTask>(async (request) => {
    const period = catalog.byPath.get(request.path);
    const date = period?.period === 'day' ? period.date : request.date;
    const resumeWrites = plugins.timer ? await timer.holdWrites() : undefined;
    const deletion = (async () => {
      try {
        await removeTask({ ...request, date });
        if (plugins.timer) {
          const parsed = parseDay(request.ref.text).tasks[0];
          timer.clearTask(request.path, {
            label: parsed?.label ?? taskLabel(request.ref.text),
            category: parsed?.category?.name,
            focusId: focusIdOf(request.ref.text),
          });
        }
      } finally {
        resumeWrites?.();
      }
    })();
    void trackSave(deletion.then(() => undefined, () => request.path));
    return deletion;
  }, [catalog.byPath, removeTask, plugins.timer, timer]);
  // The timer and Calendar follow edits to the task.
  const taskChanged = useCallback(
    async (change: TaskChange) => {
      if (plugins.timer) timer.retask(change.path, change.before, change.after);
      try {
        await followTaskPlans(change);
      } catch (err) {
        setCalendarWarning(`The task’s plans in Calendar didn’t follow it: ${reason(err)}`);
      }
    },
    [timer, plugins.timer, followTaskPlans],
  );
  // The Apple Calendar last chosen for each category's plans.
  const saveCalendarTimeZone = async (zone: string | undefined) => {
    const saved = await updateSettings({ calendarTimeZone: zone ?? null });
    setSettings((current) => ({ ...current, calendarTimeZone: saved.calendarTimeZone }));
  };
  const dayHours = useMemo(() => calendarHours(settings.calendarHours), [settings.calendarHours]);
  const saveDayHours = async (hours: Hours) => {
    const saved = await updateSettings({ calendarHours: hours });
    setSettings((current) => ({ ...current, calendarHours: saved.calendarHours }));
  };
  const planCalendars = useMemo(() => {
    const stored = settings.planCalendars;
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  }, [settings.planCalendars]);
  const chooseCalendar = useCallback(
    (category: string, calendar: string) => {
      const key = textIdentity(category);
      if (key && Object.hasOwn(categoryCalendars, key)) return;
      if (planCalendars[category] === calendar) return;
      void updateSettings({ planCalendars: { ...planCalendars, [category]: calendar } })
        .then((saved) => setSettings((current) => ({ ...current, planCalendars: saved.planCalendars })))
        .catch((error: unknown) => setCalendarWarning(`The calendar preference couldn’t be saved. ${reason(error)}`));
    },
    [categoryCalendars, planCalendars],
  );
  // Done in the editor, or its tab gone to the back (maybe for another tab's editor) or closed: the
  // blocks that waited for it go in now, once the editor's last save has landed.
  const wasEditing = useRef(editingPath);
  useEffect(() => {
    if (wasEditing.current !== undefined && editingPath !== wasEditing.current) void whenSaved().then(() => timer.retryAll());
    wasEditing.current = editingPath;
  }, [editingPath, timer]);
  // The timer starts on one of today's tasks, or on a new one added to today's note first:
  // as the timer card is set, or as a right-click asked (a stopwatch, or a pomodoro round).
  const startTimer = useCallback(
    async (date: Date, choice: TaskChoice, how?: FocusHow, shownPath?: string) => {
      if (!vault || !plugins.timer) return;
      const timeZone = calendarTimeZone ?? systemCalendarZone();
      try {
        if (date.getTime() !== calendarDay(Date.now(), timeZone).getTime()) throw new Error("the calendar day changed. Choose a task from today’s note");
        const want =
          choice.kind === 'task'
            ? { label: choice.label, category: choice.category, line: choice.ref.line, focusId: focusIdOf(choice.ref.text) }
            : { label: newTaskLabel(choice.words), category: choice.category };
        const { path, text } = await changeDay(date, (t) => (choice.kind === 'new' && !hasTask(t, want) ? addTask(t, choice.category, choice.words, 0) : undefined), shownPath);
        const found = findTask(text, want);
        const task = { path, timeZone, day: dayKey(date), line: found.line, label: want.label, category: want.category, focusId: focusIdOf(found.text), vault };
        const prefs = timer.snapshot().state.prefs;
        timer.start(task, how?.mode ?? prefs.mode, how?.minutes ?? prefs.minutes);
        setCalendarWarning(undefined);
        setStartProblem(undefined);
      } catch (err) {
        setCalendarWarning(`The timer didn’t start: ${reason(err)}.`);
        setStartProblem(`The timer didn’t start: ${reason(err)}.`);
      }
    },
    [calendarTimeZone, changeDay, timer, vault, plugins.timer],
  );
  const habitDailyPaths = useMemo(() => new Set(recordedDays.map(({ path }) => path)), [recordedDays]);
  const habitDeleted = useCallback((path: string, changed: NoteEdit[]) => {
    update((previous) => previous.tabs.filter((item) => notePath(currentView(item)) === path).reduce((next, item) => closeTab(next, item.id), previous));
    const changedPaths = new Map(changed.map((edit) => [edit.path, edit.text]));
    setFiles((previous) => previous.filter((file) => file.path !== path).map((file) => changedPaths.has(file.path)
      ? { ...file, modified: Date.now(), size: new TextEncoder().encode(changedPaths.get(file.path)).length } : file));
    setTexts((previous) => {
      const next = new Map(previous);
      next.delete(path);
      for (const { path, text } of changed) next.set(path, text);
      return next;
    });
  }, [update]);
  const habitActions = useHabitActions({ root: plugins.habits ? vault : undefined, habits: habitCatalog.habits, dailyPaths: habitDailyPaths, onDeleted: habitDeleted, onSaved: indexSavedNote, refresh, changeDay });
  // The menu bar item and its panel: the timer and today's tasks, published as they change; the
  // panel's buttons start, pause and stop this same timer.
  const todayEntry = useMemo(() => dayOf(focusToday), [dayOf, focusToday]);
  const todayLoggedBlocks = useMemo(
    () => (todayEntry.day ? collectPomodoroSessions([todayEntry]).length : undefined),
    [todayEntry],
  );
  useEffect(() => {
    if (!plugins.timer || !plugins.periodic || !vault || todayLoggedBlocks === undefined) return;
    timer.reconcileDay(focusTodayIso, todayLoggedBlocks);
  }, [plugins.timer, plugins.periodic, vault, todayLoggedBlocks, timer, focusTodayIso]);
  const hasLoggedToday = useMemo(() => dayOf(now).day?.tasks.some((task) => task.minutes || task.blocks.length), [dayOf, now]);
  const rewardDate = formatDate(hasLoggedToday ? addDays(now, 1) : now, 'YYYY-MM-DD');
  const trayColors = useTrayTaskColors(plugins.menubar && plugins.periodic && plugins.calendar ? vault : undefined, vaultName, todayEntry.path, focusToday, resolveTaskPath, taskColor, calendarTimeZone);
  const [menuBar, setMenuBar] = useState<{ problem?: string; retry: () => void }>({ retry: () => undefined });
  const handleMenuBarChange = useCallback((next: { problem?: string; retry: () => void }) => {
    setMenuBar((prev) => (prev.problem === next.problem && prev.retry === next.retry ? prev : next));
  }, []);
  const startFromTray = useCallback((choice: TaskChoice, how: FocusHow) => void startTimer(focusToday, choice, how), [startTimer, focusToday]);
  // Opening the panel had it show today's list again; the start was on the day before's.
  const staleFromTray = useCallback(() => setStartProblem('The timer didn’t start: that list was another day’s. Today’s tasks are shown now.'), []);
  const openFromTray = useCallback((destination: TrayDestination, navigation: { dailyNote: boolean; calendar: boolean }) => {
    if (destination === 'daily-note' && navigation.dailyNote) openPeriodicOrSay('day', focusToday);
    if (destination === 'calendar' && navigation.calendar) go({ kind: 'calendar' });
  }, [focusToday, go, openPeriodicOrSay]);
  const textOf = useCallback((path: string) => texts.get(path), [texts]);
  const todayIso = formatDate(now, 'YYYY-MM-DD');
  const readTriage = useMemo(() => createTriageInboxIndex(), []);
  const [triageReady, setTriageReady] = useState(false);
  useEffect(() => {
    if (triageReady || view.kind === 'triage') return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => setTriageReady(true), { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(() => setTriageReady(true), 250);
    return () => clearTimeout(timer);
  }, [triageReady, view.kind]);
  const triageItems = useMemo(
    () =>
      triageReady || view.kind === 'triage'
        ? readTriage({
            files,
            texts,
            periodicNotes,
            todayIso,
            inboxFolder: reviewSettings.inboxFolder,
            zone: calendarTimeZone,
            isExcluded: isExcludedPath,
            resolve: resolveVaultLink,
          })
        : EMPTY_TRIAGE_ITEMS,
    [triageReady, view.kind, readTriage, files, texts, periodicNotes, todayIso, reviewSettings.inboxFolder, calendarTimeZone, isExcludedPath, resolveVaultLink],
  );
  const vaultTags = useMemo(() => (captureOpen ? collectVaultTags(texts, isExcludedPath) : EMPTY_TAGS), [captureOpen, texts, isExcludedPath]);
  const openQuickEntry = useCallback((date?: Date) => {
    setCaptureError(undefined);
    if (date) {
      setCaptureDraft((prev) => ({ ...prev, destination: { kind: 'day', dateIso: formatDate(date, 'YYYY-MM-DD') } }));
    } else {
      setCaptureDraft((prev) => {
        const hasDraft = Boolean(prev.text.trim() || prev.url.trim() || prev.files.length > 0);
        return hasDraft ? prev : createEmptyQuickEntryDraft(today());
      });
    }
    setCaptureOpen(true);
  }, []);
  const pickCaptureFiles = useCallback(async () => {
    setCaptureError(undefined);
    try {
      const staged = await capturePickFiles(captureDraft.batchId);
      if (!staged.length) return;
      setCaptureDraft((prev) => ({
        ...prev,
        files: [
          ...prev.files,
          ...staged.map((token) => ({
            id: token.id,
            name: token.originalName,
            size: token.size,
            staged: token,
          })),
        ],
      }));
    } catch (err) {
      setCaptureError(reason(err));
    }
  }, [captureDraft.batchId]);
  const dropCaptureFiles = useCallback(async (dropped: File[]) => {
    setCaptureError(undefined);
    const added: { id: string; name: string; size: number; staged?: Awaited<ReturnType<typeof captureStageFile>>; error?: string }[] = [];
    for (const file of dropped) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const token = await captureStageFile(captureDraft.batchId, file.name, bytes);
        added.push({ id: token.id, name: token.originalName, size: token.size, staged: token });
      } catch (err) {
        setCaptureError(reason(err));
      }
    }
    if (added.length) {
      setCaptureDraft((prev) => ({ ...prev, files: [...prev.files, ...added] }));
    }
  }, [captureDraft.batchId]);
  const commitQuickEntryPayload = useCallback(async (payload: {
    requestId: string;
    batchId: string;
    text: string;
    url: string;
    urlTitle: string;
    mentions: { handle: string; path: string }[];
    destination: { kind: 'day'; dateIso: string } | { kind: 'note'; path: string };
    stagedTokens: Awaited<ReturnType<typeof capturePickFiles>>;
  }) => {
    if (!vault) throw new Error('No vault is open.');
    let copiedPaths: string[] = [];
    try {
      const capturedAt = Date.now();
      const zone = systemCalendarZone();
      const { dayIso, clock: frozenClock } = formatOffsetIso(capturedAt, zone);
      const timestampPrefix = `${dayIso}-${frozenClock.replace(':', '')}`;
      const unsaved = await flushAll();

      const resolveAttachmentFolder = (notePath: string) => {
        const configured = attachmentLocation(preferences.fileDefaults, notePath);
        if (configured !== undefined) return configured;
        const folder = noteFolder(notePath);
        return folder ? `${folder}/_attachments` : '_attachments';
      };

      const buildDraftInput = (
        attachments: { vaultPath: string; label: string }[],
        enriched?: { url?: string; urlTitle?: string; text?: string; thumb?: string; channel?: string },
      ) => ({
        text: enriched ? enriched.text : payload.text,
        url: (enriched ? enriched.url : payload.url) || undefined,
        urlTitle: (enriched ? enriched.urlTitle : payload.urlTitle) || undefined,
        thumb: enriched?.thumb,
        channel: enriched?.channel,
        mentions: payload.mentions,
        attachments,
        capturedAt,
        timeZone: zone,
        blockId: payload.requestId,
      });

      const enrichYoutube = async () => {
        const result = await enrichCaptureWithYoutube(
          { url: payload.url, urlTitle: payload.urlTitle, text: payload.text },
          { enabled: capturePrefs.fetchYoutubeMetadata, root: vault },
        );
        if (result.thumb) upsertVaultFile({ path: result.thumb, kind: 'image' });
        return result;
      };

      const stageIntoVault = async (notePath: string) => {
        if (!payload.stagedTokens.length) return [] as { vaultPath: string; label: string }[];
        const copied = await captureCommitAttachments({
          requestId: payload.requestId,
          batchId: payload.batchId,
          root: vault,
          attachmentFolder: resolveAttachmentFolder(notePath),
          timestampPrefix,
          items: payload.stagedTokens,
        });
        copiedPaths = copied.map((item) => item.vaultPath);
        for (const item of copied) upsertVaultFile({ path: item.vaultPath, kind: item.kind, size: item.size });
        return copied.map((item) => ({ vaultPath: item.vaultPath, label: item.label }));
      };

      if (payload.destination.kind === 'day') {
        const targetDate = parseDate(payload.destination.dateIso, 'YYYY-MM-DD');
        if (!targetDate) throw new Error('Choose a valid YYYY-MM-DD date before saving.');
        const existingPath = periodicNotes.get(periodKey('day', targetDate));
        if (existingPath && unsaved.includes(existingPath)) {
          throw new Error('Save or finish editing that daily note before capturing to it. Your draft is preserved.');
        }
        const expectedPath = existingPath ?? periodicPath('day', targetDate, periodic);
        appendCaptureToNote('', buildDraftInput(payload.stagedTokens.map((t) => ({ vaultPath: `_attachments/${t.originalName}`, label: t.originalName }))), {
          fromPath: expectedPath,
          fileDefaults: preferences.fileDefaults,
        });
        const [attachments, enriched] = await Promise.all([stageIntoVault(expectedPath), enrichYoutube()]);
        const draftInput = buildDraftInput(attachments, enriched);
        let clock = '';
        const { path: savedPath, text: savedText } = await changeDay(targetDate, (current) => {
          const result = appendCaptureToNote(current, draftInput, { fromPath: expectedPath, fileDefaults: preferences.fileDefaults });
          clock = result.clock;
          return result.text;
        });
        // If a NoteEditor is currently mounted on this path, reload it against the new disk text
        // so its `saved` baseline never drifts into a permanent conflict on the next keystroke.
        if (editing.current === savedPath || isNotePathBusy(savedPath)) {
          setNoteVersion((v) => v + 1);
        }
        await captureMarkCommitted(payload.requestId, savedPath, savedText, payload.batchId).catch(() => undefined);
        const label = sameDay(targetDate, now) ? 'Today' : formatDate(targetDate, 'D MMM');
        setCaptureNotice({
          message: `Saved to ${label}${clock ? ` · ${clock}` : ''}`,
          actionLabel: 'Show in day',
          onAction: () => {
            setCaptureNotice(undefined);
            setActivityFocus((prev) => ({ path: savedPath, token: (prev?.token ?? 0) + 1 }));
            openNote(savedPath);
          },
        });
      } else {
        const targetPath = payload.destination.path;
        if (!files.some((file) => file.path === targetPath && file.kind === 'note')) {
          throw new Error('Choose an existing note in this vault.');
        }
        if (unsaved.includes(targetPath)) {
          throw new Error('Save or finish editing that note before capturing to it. Your draft is preserved.');
        }
        const [attachments, enriched] = await Promise.all([stageIntoVault(targetPath), enrichYoutube()]);
        const draftInput = buildDraftInput(attachments, enriched);
        let clock = '';
        const savedText = await changeNote(targetPath, (current) => {
          const result = appendCaptureToNote(current, draftInput, { fromPath: targetPath, fileDefaults: preferences.fileDefaults });
          clock = result.clock;
          return result.text;
        });
        if (editing.current === targetPath || isNotePathBusy(targetPath)) {
          setNoteVersion((v) => v + 1);
        }
        await captureMarkCommitted(payload.requestId, targetPath, savedText, payload.batchId).catch(() => undefined);
        setCaptureNotice({
          message: `Saved to ${noteTitle(targetPath)}${clock ? ` · ${clock}` : ''}`,
          actionLabel: 'Open',
          onAction: () => {
            setCaptureNotice(undefined);
            openNote(targetPath);
          },
        });
      }
    } catch (err) {
      const msg = reason(err);
      if (copiedPaths.length > 0) {
        await captureMarkFailed(payload.requestId, msg).catch(() => undefined);
        throw new Error(`${msg} Attached files were kept in your vault (${copiedPaths.join(', ')}); retry to link them without copying again.`, { cause: err });
      }
      throw new Error(msg, { cause: err });
    }
  }, [vault, periodicNotes, periodic, preferences.fileDefaults, capturePrefs.fetchYoutubeMetadata, changeDay, now, openNote, files, changeNote, upsertVaultFile]);

  const submitQuickEntry = useCallback(async () => {
    if (!vault || captureBusy) return;
    setCaptureBusy(true);
    setCaptureError(undefined);
    try {
      const stagedTokens = captureDraft.files
        .map((f) => f.staged)
        .filter((token): token is NonNullable<typeof token> => Boolean(token));
      await commitQuickEntryPayload({
        requestId: captureDraft.requestId,
        batchId: captureDraft.batchId,
        text: captureDraft.text,
        url: captureDraft.url,
        urlTitle: captureDraft.urlTitle,
        mentions: captureDraft.mentions,
        destination: captureDraft.destination,
        stagedTokens,
      });
      setCaptureDraft(createEmptyQuickEntryDraft(now));
      setCaptureOpen(false);
    } catch (err) {
      setCaptureError(reason(err));
    } finally {
      setCaptureBusy(false);
    }
  }, [vault, captureBusy, captureDraft, commitQuickEntryPayload, now]);

  // Publish vault metadata to the standalone floating Quick Entry window without exposing raw vault writes.
  useEffect(() => {
    if (!vault) return;
    const publicNotes = files.filter((file) => file.kind === 'note' && !isExcludedPath(file.path));
    void Promise.resolve(quickEntryPublish({
      vaultName,
      vaultRoot: vault,
      vaultTags,
      files: publicNotes,
      todayIso: formatDate(now, 'YYYY-MM-DD'),
    })).catch(() => undefined);
  }, [vault, vaultName, vaultTags, files, isExcludedPath, now]);

  // Drain cold-start pending captures from macOS Services or epizen://capture once a vault is open.
  useEffect(() => {
    if (!vault) return;
    void Promise.resolve(captureListPending()).then((batches) => {
      if (Array.isArray(batches) && batches.length > 0) void Promise.resolve(showQuickEntry()).catch(() => undefined);
    }, () => undefined);
  }, [vault]);

  // Receive submissions from the floating Quick Entry window and commit via the guarded writer.
  const commitQuickEntryRef = useRef(commitQuickEntryPayload);
  useEffect(() => { commitQuickEntryRef.current = commitQuickEntryPayload; }, [commitQuickEntryPayload]);
  useEffect(() => {
    let active = true;
    const listener = onQuickEntrySubmit((payload: QuickEntrySubmissionPayload) => {
      if (!active) return;
      void commitQuickEntryRef.current({
        requestId: payload.requestId,
        batchId: payload.batchId,
        text: payload.text,
        url: payload.url,
        urlTitle: payload.urlTitle,
        mentions: payload.mentions,
        destination: payload.destination,
        stagedTokens: payload.files,
      }).catch((err: unknown) => {
        setCaptureNotice({ message: `Quick Entry could not save: ${reason(err)}` });
      });
    });
    return () => {
      active = false;
      void Promise.resolve(listener).then((unlisten) => { if (typeof unlisten === 'function') unlisten(); }, () => undefined);
    };
  }, []);

  // Enqueue validated epizen://clip requests (both cold-start inbox drain and warm deep-link events).
  const enqueuePendingClips = useCallback((incoming: readonly PendingClipRequest[]) => {
    if (!incoming.length) return;
    setPendingClips((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const added = incoming.filter((item) => !seen.has(item.id));
      return added.length ? [...prev, ...added] : prev;
    });
  }, []);

  useEffect(() => {
    if (!vault) return;
    void Promise.resolve(clipListPending()).then((items) => {
      if (Array.isArray(items) && items.length > 0) enqueuePendingClips(items);
    }, () => undefined);
  }, [vault, enqueuePendingClips]);

  useEffect(() => {
    let active = true;
    const listener = onClipPending((clip: PendingClipRequest) => {
      if (!active) return;
      enqueuePendingClips([clip]);
    });
    return () => {
      active = false;
      void Promise.resolve(listener).then((unlisten) => { if (typeof unlisten === 'function') unlisten(); }, () => undefined);
    };
  }, [enqueuePendingClips]);

  const readClipClipboard = useCallback(async (): Promise<string | undefined> => {
    try {
      const nativeText = await clipReadClipboard();
      if (typeof nativeText === 'string') return nativeText.trim() ? nativeText : undefined;
      if (nativeText === null) return undefined;
    } catch (err) {
      const msg = reason(err);
      if (msg.includes('KB') || msg.includes('control characters') || msg.includes('UTF-8')) {
        throw new Error(msg, { cause: err });
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      const raw = await navigator.clipboard.readText();
      return raw.trim() ? raw : undefined;
    }
    return undefined;
  }, []);

  const activePendingClip = pendingClips[0];
  const defaultClipNoteFolder = preferences.fileDefaults.notes === 'folder' ? preferences.fileDefaults.noteFolder : '';

  const discardPendingClip = useCallback(() => {
    if (!activePendingClip || clipBusy) return;
    const discardedId = activePendingClip.id;
    setClipError(undefined);
    setPendingClips((prev) => prev.filter((item) => item.id !== discardedId));
    void Promise.resolve(clipAckPending(discardedId)).catch(() => undefined);
  }, [activePendingClip, clipBusy]);

  const savePendingClip = useCallback(async (input: ClipSaveInput) => {
    if (!vault || !activePendingClip || clipBusy) return;
    setClipBusy(true);
    setClipError(undefined);
    const current = activePendingClip;
    try {
      const committed = await clipCommitNote({
        root: vault,
        kind: current.kind,
        media: current.media,
        folder: current.kind === 'note' ? (input.folder || undefined) : undefined,
        title: input.title,
        content: input.content,
      });
      upsertVaultFile({ path: committed.path, kind: 'note', size: committed.size }, committed.content);
      setPendingClips((prev) => prev.filter((item) => item.id !== current.id));
      void Promise.resolve(clipAckPending(current.id)).catch(() => undefined);

      if (current.open) openNote(committed.path);

      if (current.kind === 'library' && current.media) {
        const media = current.media;
        const tabLabel = LIBRARY_MEDIA_LABEL[media];
        setCaptureNotice({
          message: `Saved to Library · ${tabLabel}`,
          actionLabel: current.open ? 'Open Library' : 'Open',
          onAction: () => {
            setCaptureNotice(undefined);
            if (current.open) openLibrary(media);
            else openNote(committed.path);
          },
        });
      } else {
        setCaptureNotice({
          message: `Saved clip to ${committed.path}`,
          ...(current.open
            ? {}
            : {
                actionLabel: 'Open',
                onAction: () => {
                  setCaptureNotice(undefined);
                  openNote(committed.path);
                },
              }),
        });
      }
    } catch (err) {
      setClipError(reason(err));
    } finally {
      setClipBusy(false);
    }
  }, [vault, activePendingClip, clipBusy, upsertVaultFile, openNote, openLibrary]);

  const openLocal = useCallback((path: string) => go({ kind: 'graph', center: path }, true), [go]);
  const openNode = useCallback((node: GraphNode, newTab: boolean) => {
    if (node.kind === 'missing') {
      if (node.path && /\.md$/i.test(node.path)) go({ kind: 'new', folder: noteFolder(node.path), name: noteTitle(node.path) }, newTab);
      else go({ kind: 'missing', target: node.path ?? node.title }, newTab);
    } else if (node.kind === 'tag') {
      graphPrefs.change('global', { ...graphPrefs.views.global, query: 'tag:' + node.title });
      go({ kind: 'graph' }, newTab);
    } else openNote(node.id, newTab);
  }, [go, graphPrefs, openNote]);
  const onGraphVault = useCallback(() => go({ kind: 'graph' }), [go]);
  const onGraphContextMenu = useCallback((node: GraphNode, x: number, y: number) => setNoteMenu({ path: node.path ?? node.title, x, y, node }), []);
  const graphActions = useMemo(
    () => ({ onVault: onGraphVault, onOpen: openNode, onLocal: openLocal, textOf, onRetry: graphPrefs.retry, saveError: graphPrefs.error, onContextMenu: onGraphContextMenu }),
    [onGraphVault, openNode, openLocal, textOf, graphPrefs.retry, graphPrefs.error, onGraphContextMenu],
  );
  const onLocalGraphChange = useCallback((next: typeof graphPrefs.views.local) => graphPrefs.change('local', next), [graphPrefs]);
  const localGraphControls = useMemo(
    () => ({ ...graphActions, options: graphPrefs.views.local, onChange: onLocalGraphChange }),
    [graphActions, graphPrefs.views.local, onLocalGraphChange],
  );

  // Stabilized callbacks & memoized props so memoized Sidebar, TabBar, RightSidebar, Home, and NoteView skip redundant re-renders.
  const onAutosaveRecover = useCallback((path: string, draft: string, why: string) => showUnsaved(tab.id, path, draft, why), [showUnsaved, tab.id]);
  const onSidebarCommands = useCallback(() => setCommandsOpen(true), []);
  const onSidebarHome = useCallback((newTab?: boolean) => go(HOME, newTab), [go]);
  const onSidebarNewNote = useCallback((folder?: string) => (folder === undefined ? newNote() : go({ kind: 'new', folder })), [go, newNote]);
  const onSidebarOpenFolder = useCallback(() => openVaultManager(), [openVaultManager]);
  const onSidebarSettings = useCallback((newTab?: boolean) => go({ kind: 'settings' }, newTab), [go]);
  const onSidebarGraph = useCallback((newTab?: boolean) => go({ kind: 'graph' }, newTab), [go]);
  const onSidebarCalendar = useCallback((newTab?: boolean) => go({ kind: 'calendar' }, newTab), [go]);
  const openDayCreations = useCallback((dateIso: string, newTab?: boolean) => go({ kind: 'day-creations', date: dateIso }, newTab), [go]);
  const calendarSelected = useMemo(() => {
    if (view.kind === 'note') return catalog.byPath.get(view.path);
    if (view.kind === 'day-creations') {
      const parsed = parseDate(view.date, 'YYYY-MM-DD');
      if (parsed) return { period: 'day' as const, date: parsed };
    }
    return undefined;
  }, [view, catalog.byPath]);
  const onSidebarLibrary = useCallback((newTab?: boolean) => openLibrary('all', newTab), [openLibrary]);
  const onSidebarQuests = useCallback((newTab?: boolean) => go({ kind: 'quests' }, newTab), [go]);
  const onSidebarHabits = useCallback((newTab?: boolean) => go({ kind: 'habits' }, newTab), [go]);
  const onSidebarStatistics = useCallback((newTab?: boolean) => go({ kind: 'statistics' }, newTab), [go]);
  const onSidebarTriage = useCallback((newTab?: boolean) => go({ kind: 'triage' }, newTab), [go]);
  const onSidebarNoteMenu = useCallback((path: string, x: number, y: number) => { if (!/\.base$/i.test(path)) setNoteMenu({ path, x, y }); }, []);
  const closeSidebarSearch = useCallback(() => setFinder(undefined), []);
  const onSidebarSearchFiles = useCallback((folder?: string, initialQuery?: string, fullText = false) => {
    setFinder({ mode: 'search', folder, initialQuery, fullText });
  }, []);
  const filterNavigatorByDate = useCallback((dayIso: string) => {
    flushSync(() => {
      setLeftOpen(true);
      setFinder(undefined);
      if (navPrefs.mode === 'classic') {
        saveNavPrefs({ ...navPrefs, mode: windowWidth >= minDualWindowWidth ? 'dual' : 'single' });
      }
    });
    if (!leftOpen) void updateSettings({ leftSidebarOpen: true }).catch(() => undefined);
    if (!sidebar.current?.filterNavigatorByDate?.(dayIso)) {
      requestAnimationFrame(() => sidebar.current?.filterNavigatorByDate?.(dayIso));
    }
  }, [leftOpen, minDualWindowWidth, navPrefs, saveNavPrefs, windowWidth]);
  const openPeriodicDayIso = useCallback((dayIso: string) => {
    const parsed = parseDate(dayIso, 'YYYY-MM-DD');
    if (parsed && plugins.periodic) openPeriodicOrSay('day', parsed);
  }, [openPeriodicOrSay, plugins.periodic]);
  const onSidebarRevealInFinder = useCallback((path: string) => (vault ? revealFolder(vault, path) : Promise.resolve()), [vault]);
  const onSidebarNewBase = useCallback(
    (folder?: string) => go({ kind: 'new', item: 'base', folder: folder ?? creationFolder(preferences.fileDefaults, 'note', currentNote) }),
    [go, preferences.fileDefaults, currentNote],
  );
  const onOpenTimerScreen = useCallback(() => go(plugins.calendar ? { kind: 'calendar' } : { kind: 'settings', section: 'timer' }), [go, plugins.calendar]);
  const calendarHas = useCallback((period: Period, date: Date) => catalog.matches.has(periodKey(period, date)), [catalog.matches]);
  const onTabActivate = useCallback((id: number) => update((prev) => activate(prev, id)), [update]);
  const onTabClose = useCallback((id: number) => update((prev) => closeTab(prev, id)), [update]);
  const onTabCloseOthers = useCallback((id: number) => update((prev) => closeOtherTabs(prev, id)), [update]);
  const onTabPin = useCallback((id: number, pinned: boolean) => update((prev) => setPinned(prev, id, pinned)), [update]);
  const onTabBack = useCallback(() => update((prev) => goBack(prev)), [update]);
  const onTabForward = useCallback(() => update((prev) => goForward(prev)), [update]);
  const dismissBreakAlert = useCallback(() => setBreakAlert(undefined), []);
  const nextBreakAlertId = useCallback(() => { breakAlertSeq.current += 1; return breakAlertSeq.current; }, []);
  const languageNoteContext = useMemo(
    () => ({ enabled: plugins.language, settings: languageSettings, aiConfig: languageAiConfig, texts: languageScope.texts }),
    [plugins.language, languageSettings, languageAiConfig, languageScope.texts],
  );
  const genreSuggestions = useMemo(
    () => (mediaSpec ? genreCounts(library.get(mediaSpec.kind) ?? []).map(([name]) => name) : EMPTY_GENRES),
    [mediaSpec, library],
  );
  const homeStats = useMemo(() => ({
    notes: notes.length,
    folders: effectiveSidebarMode === 'classic' ? countFolders(tree) : countTreeFolders(files, folders, revealedFile),
    images: images.size,
  }), [notes.length, images.size, effectiveSidebarMode, files, folders, revealedFile, tree]);
  const allLibrary = useMemo(() => [...library.values()].flat(), [library]);
  const activePeriodicWithFocus = useMemo((): PeriodicSpec | undefined => {
    if (!periodicPage || view.kind !== 'note') return undefined;
    return {
      ...periodicPage,
      focusToday,
      focusSession,
      focusThoughtRecord: agentCbt?.path === view.path ? agentCbt.token : undefined,
      startThoughtRecord: agentCbt?.path === view.path && agentCbt.start ? agentCbt.token : undefined,
      focusActivity: activityFocus?.path === view.path ? activityFocus.token : undefined,
      focusLanguage: periodicPage.period === 'day' && agentLanguage?.dateIso === formatDate(periodicPage.date, 'YYYY-MM-DD') ? agentLanguage.focus : undefined,
    };
  }, [periodicPage, view, focusToday, focusSession, agentCbt, agentLanguage, activityFocus]);
  const activeBacklinks = frontNote === undefined ? EMPTY_BACKLINKS : ((links.bodyBacklinks ?? links.backlinks).get(frontNote) ?? EMPTY_BACKLINKS);
  const activeNeighborhood = useMemo(
    () => (frontNote ? getNoteNeighborhood(relationships, links, frontNote) : undefined),
    [relationships, links, frontNote],
  );
  const pinnedNeighborhood = useMemo(
    () => (neighborhood ? getNoteNeighborhood(relationships, links, neighborhood.center) : undefined),
    [neighborhood, relationships, links],
  );
  const pinnedCenterType = useMemo(() => {
    if (!neighborhood) return undefined;
    const raw = texts.get(neighborhood.center);
    if (!raw) return undefined;
    const content = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
    if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return undefined;
    const parsed = parseNote(content);
    const val = parsed.properties.type;
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  }, [neighborhood, texts]);
  const previewNeighborhoodItem = useCallback(
    (item: NeighborhoodItem) => {
      if (!neighborhood) return;
      openLink(item.rawTarget, neighborhood.center, false);
    },
    [neighborhood, openLink],
  );
  const closeNeighborhood = useCallback(() => setNeighborhood(undefined), []);
  const openNeighborhoodMode = useCallback(() => {
    const target = frontNote ?? neighborhood?.center;
    if (!target) return;
    if (!right.open) changeRight({ ...right, open: true });
    setNeighborhood({ center: target, trail: [] });
  }, [frontNote, neighborhood?.center, right, changeRight]);
  const toggleNeighborhoodMode = useCallback(() => {
    if (neighborhood) {
      setNeighborhood(undefined);
      return;
    }
    if (!frontNote) return;
    if (!right.open) changeRight({ ...right, open: true });
    setNeighborhood({ center: frontNote, trail: [] });
  }, [neighborhood, frontNote, right, changeRight]);
  const pivotNeighborhood = useCallback(
    (targetPath: string) => {
      setNeighborhood((prev) => {
        if (!prev) return { center: targetPath, trail: [] };
        if (prev.center === targetPath) return prev;
        return { center: targetPath, trail: [...prev.trail, prev.center] };
      });
      openNote(targetPath, false);
    },
    [openNote],
  );
  const stepBackNeighborhood = useCallback(
    (trailIndex?: number) => {
      setNeighborhood((prev) => {
        if (!prev || !prev.trail.length) return prev;
        const idx = trailIndex !== undefined ? Math.max(0, Math.min(trailIndex, prev.trail.length - 1)) : prev.trail.length - 1;
        const nextCenter = prev.trail[idx];
        if (!nextCenter) return prev;
        openNote(nextCenter, false);
        return { center: nextCenter, trail: prev.trail.slice(0, idx) };
      });
    },
    [openNote],
  );
  const handleAddRelationship = useCallback(
    async (field: string, targetLink: string) => {
      if (!frontNote) return;
      if (isNotePathBusy(frontNote)) {
        throw new Error('Finish editing this note before changing relationships.');
      }
      const problem = await editNote(
        frontNote,
        (current) => addRelationshipToFrontmatter(current, field, targetLink, { fromPath: frontNote, resolve: resolveVaultLink }),
        'Couldn’t add relationship',
      );
      if (problem) throw new Error(problem);
    },
    [frontNote, editNote, resolveVaultLink],
  );
  const handleTriageMarkOrganized = useCallback(
    async (item: TriageItem): Promise<TriageUndoPayload | undefined> => {
      let undo: TriageUndoPayload | undefined;
      const problem = await editNote(
        item.path,
        (current) => {
          if (item.kind === 'capture') {
            const res = markCaptureTriageField(current, item.path, item.captureRef, 'triaged');
            undo = res.undo;
            return res.text;
          }
          const res = markNoteTriageField(current, item.path, '_organized');
          undo = res.undo;
          return res.text;
        },
        'Couldn’t mark item organized',
      );
      if (problem) throw new Error(problem);
      return undo;
    },
    [editNote],
  );
  const handleTriageDismiss = useCallback(
    async (item: TriageItem): Promise<TriageUndoPayload | undefined> => {
      let undo: TriageUndoPayload | undefined;
      const problem = await editNote(
        item.path,
        (current) => {
          if (item.kind === 'capture') {
            const res = markCaptureTriageField(current, item.path, item.captureRef, 'dismissed');
            undo = res.undo;
            return res.text;
          }
          const res = markNoteTriageField(current, item.path, '_dismissed');
          undo = res.undo;
          return res.text;
        },
        'Couldn’t dismiss item',
      );
      if (problem) throw new Error(problem);
      return undo;
    },
    [editNote],
  );
  const handleTriageUndo = useCallback(
    async (undo: TriageUndoPayload): Promise<void> => {
      const problem = await editNote(
        undo.path,
        (current) =>
          undo.kind === 'capture' ? undoCaptureTriageField(current, undo) : undoNoteTriageField(current, undo),
        'Couldn’t undo triage action',
      );
      if (problem) throw new Error(problem);
    },
    [editNote],
  );
  const handleTriagePromoteCapture = useCallback(
    async (item: TriageCaptureItem, input: PromoteCaptureInput): Promise<string> => {
      if (!vault) throw new Error('No vault is open.');
      // Preflight validate the daily capture before creating a new Evergreen note so conflicts don't orphan duplicates.
      const freshDaily = await readNote(item.path, vault);
      markCaptureTriageField(freshDaily, item.path, item.captureRef, 'triaged');

      let createdPath = promotedCapturePathsRef.current.get(item.id);
      if (!createdPath) {
        const existingPaths = new Set(files.map((file) => file.path));
        const built = buildEvergreenNoteFromCapture(item, input, existingPaths, resolveVaultLink);
        await createNote(built.path, built.text, vault);
        createdPath = built.path;
        promotedCapturePathsRef.current.set(item.id, createdPath);
        upsertVaultFile({ path: built.path, kind: 'note', modified: Date.now(), size: new TextEncoder().encode(built.text).length }, built.text);
      }
      const problem = await editNote(
        item.path,
        (current) => markCaptureTriageField(current, item.path, item.captureRef, 'triaged').text,
        'Created the Evergreen note, but couldn’t mark the source capture triaged',
      );
      if (problem) throw new Error(problem);
      promotedCapturePathsRef.current.delete(item.id);
      return createdPath;
    },
    [vault, files, resolveVaultLink, upsertVaultFile, editNote],
  );
  const handleTriageAttachRelationship = useCallback(
    async (item: TriageItem, field: string, targetLink: string): Promise<void> => {
      const problem = await editNote(
        item.path,
        (current) =>
          item.kind === 'capture'
            ? attachLinkToCapture(current, item.captureRef, targetLink)
            : addRelationshipToFrontmatter(current, field, targetLink, { fromPath: item.path, resolve: resolveVaultLink }),
        'Couldn’t attach link',
      );
      if (problem) throw new Error(problem);
    },
    [editNote, resolveVaultLink],
  );
  const openInlineSynthesis = useCallback(() => {
    if (!plugins.synthesis || !frontNote || !/\.md$/i.test(frontNote)) return;
    if (synthesisTarget?.path === frontNote && synthesisTarget.editing === editingNote && (texts.get(frontNote) ?? '') === synthesisTarget.anchorText) {
      setSynthesisTarget(undefined);
      return;
    }
    const liveSel = editingNote ? noteEditorRef.current?.getSelection() : undefined;
    const domSel = !editingNote ? window.getSelection()?.toString().trim() : undefined;
    setSynthesisTarget({
      path: frontNote,
      selection: liveSel?.text.trim() || domSel || undefined,
      from: liveSel?.from ?? 0,
      to: liveSel?.to ?? 0,
      editing: editingNote,
      anchorText: texts.get(frontNote) ?? '',
    });
  }, [plugins.synthesis, frontNote, editingNote, texts, synthesisTarget]);

  // Derive active synthesis target so toggling edit mode or external disk changes immediately invalidate stale offsets.
  const activeSynthesisTarget =
    synthesisTarget &&
    synthesisTarget.editing === editingNote &&
    (texts.get(synthesisTarget.path) ?? '') === synthesisTarget.anchorText
      ? synthesisTarget
      : undefined;

  const handleSynthesisInsertAtCursor = useCallback(
    async (markdown: string) => {
      const targetPath = activeSynthesisTarget?.path;
      if (!targetPath) return;
      if (editingNote && targetPath === frontNote && noteEditorRef.current) {
        noteEditorRef.current.insertAtCursor(markdown);
        return;
      }
      if (!editingNote) {
        throw new Error('Switch to edit mode to insert at cursor, or use Append section.');
      }
      const range = { from: activeSynthesisTarget.from, to: activeSynthesisTarget.to };
      const problem = await editNote(
        targetPath,
        (current) => insertSynthesisAtCursor(current, range, markdown),
        'Couldn’t insert synthesis',
      );
      if (problem) throw new Error(problem);
    },
    [frontNote, editingNote, activeSynthesisTarget, editNote],
  );
  const handleSynthesisAppendSection = useCallback(
    async (title: string, markdown: string) => {
      const targetPath = activeSynthesisTarget?.path;
      if (!targetPath) return;
      if (editingNote && targetPath === frontNote && noteEditorRef.current) {
        noteEditorRef.current.appendSection(title, markdown);
        return;
      }
      const problem = await editNote(
        targetPath,
        (current) => appendSynthesisSection(current, title, markdown),
        'Couldn’t append synthesis section',
      );
      if (problem) throw new Error(problem);
    },
    [frontNote, editingNote, activeSynthesisTarget, editNote],
  );
  const handleSynthesisCreateEvergreen = useCallback(
    async (title: string, markdown: string) => {
      const targetPath = activeSynthesisTarget?.path;
      if (!vault || !targetPath) throw new Error('Open a note first.');
      const existingPaths = new Set(files.map((file) => file.path));
      const folder = creationFolder(preferences.fileDefaults, 'note', targetPath);
      const built = buildEvergreenFromSynthesis(
        { title, markdown, sourcePath: targetPath, folder, maturity: 'seedling' },
        existingPaths,
        resolveVaultLink,
      );
      await createNote(built.path, built.text, vault);
      upsertVaultFile(
        { path: built.path, kind: 'note', modified: Date.now(), size: new TextEncoder().encode(built.text).length },
        built.text,
      );
      openNote(built.path);
    },
    [vault, activeSynthesisTarget, files, preferences.fileDefaults, resolveVaultLink, upsertVaultFile, openNote],
  );
  const synthesisActivePeriod = useMemo(
    () => (activePeriodic ? { period: activePeriodic.period, date: activePeriodic.date } : undefined),
    [activePeriodic],
  );
  const synthesisContextInput = useMemo(
    () =>
      activeSynthesisTarget && /\.md$/i.test(activeSynthesisTarget.path)
        ? {
            notePath: activeSynthesisTarget.path,
            noteText: texts.get(activeSynthesisTarget.path) ?? '',
            selection: activeSynthesisTarget.selection,
            files,
            texts,
            links,
            relationships,
            periodicNotes,
            activePeriod: synthesisActivePeriod,
            todayIso,
            zone: calendarTimeZone,
            maxTokens: synthesisSettings.maxTokens,
            exclusions: inheritedExclusions,
            resolve: resolveVaultLink,
          }
        : undefined,
    [activeSynthesisTarget, texts, files, links, relationships, periodicNotes, synthesisActivePeriod, todayIso, calendarTimeZone, synthesisSettings.maxTokens, inheritedExclusions, resolveVaultLink],
  );
  const openSynthesisSettings = useCallback(() => go({ kind: 'settings', section: 'synthesis' }), [go]);
  const closeInlineSynthesis = useCallback(() => setSynthesisTarget(undefined), []);
  const handleRemoveRelationship = useCallback(
    async (field: string, rawTarget: string) => {
      if (!frontNote) return;
      if (isNotePathBusy(frontNote)) {
        throw new Error('Finish editing this note before changing relationships.');
      }
      const problem = await editNote(
        frontNote,
        (current) => removeRelationshipFromFrontmatter(current, field, rawTarget, { fromPath: frontNote, resolve: resolveVaultLink }),
        'Couldn’t remove relationship',
      );
      if (problem) throw new Error(problem);
    },
    [frontNote, editNote, resolveVaultLink],
  );

  const resolveMobilePeriodicPath = useCallback(
    (period: MobilePeriod, date: Date) => periodicNotes.get(periodKey(period, date)) ?? periodicPath(period, date, periodic),
    [periodic, periodicNotes],
  );

  const handleMobileSavePeriodic = useCallback(
    async (path: string, nextText: string, expected: string, existsOnDisk: boolean) => {
      if (!vault) return;
      await serializeByPath(vault, path, async () => {
        if (existsOnDisk) {
          await writeNoteScoped(vault, path, nextText, expected);
        } else {
          try {
            await createNote(path, nextText, vault);
            upsertVaultFile({ path, kind: 'note' });
          } catch (err) {
            if (!isAlreadyExistsError(err)) throw err;
            // Reconcile if a note appeared on disk before mobile saved its first draft.
            const current = await readNote(path, vault);
            await writeNoteScoped(vault, path, nextText, current);
            upsertVaultFile({ path, kind: 'note' });
          }
        }
        noteSaved(path, nextText);
      });
    },
    [vault, upsertVaultFile, noteSaved],
  );

  const handleMobileSaveNote = useCallback(
    async (path: string, nextText: string, expected: string) => {
      if (!vault) return;
      await serializeByPath(vault, path, async () => {
        await writeNoteScoped(vault, path, nextText, expected);
        noteSaved(path, nextText);
      });
    },
    [vault, noteSaved],
  );

  const handleMobileCreateNote = useCallback(
    async (title: string): Promise<string | undefined> => {
      if (!vault) return undefined;
      const validation = validateMobileNoteTitle(title, files);
      if (!validation.ok) {
        throw new Error(validation.error);
      }
      const initial = `# ${validation.title}\n\n`;
      await createNote(validation.path, initial, vault);
      upsertVaultFile({ path: validation.path, kind: 'note' });
      noteSaved(validation.path, initial);
      return validation.path;
    },
    [vault, files, upsertVaultFile, noteSaved],
  );

  const mobileHabits = useMemo(() => {
    const todayText = todayNote.path ? (texts.get(todayNote.path) ?? '') : '';
    return computeMobileHabits(habitCatalog.habits, todayText, todayNote.date);
  }, [habitCatalog.habits, texts, todayNote.path, todayNote.date]);

  const handleMobileToggleHabit = useCallback(
    (habitId: string) => {
      const habit = habitCatalog.habits.find((h) => h.id === habitId);
      if (!habit) return;
      const current = mobileHabits.find((h) => h.id === habitId)?.done ?? false;
      void habitActions.onComplete(todayNote.date, habit, current, !current, todayNote.path);
    },
    [habitCatalog.habits, mobileHabits, habitActions, todayNote.date, todayNote.path],
  );

  const handleMobileOpenModule = useCallback(
    (module: Exclude<MobileModuleId, 'sync'>) => {
      switch (module) {
        case 'calendar':
          go({ kind: 'calendar' });
          break;
        case 'habits':
          go({ kind: 'habits' });
          break;
        case 'quests':
          go({ kind: 'quests' });
          break;
        case 'library':
          go({ kind: 'library', tab: 'all' });
          break;
        case 'cbt':
          openPeriodicOrSay('day', now);
          break;
        case 'language':
          openPeriodicOrSay('day', now);
          break;
        case 'epibase':
          go({ kind: 'new', item: 'base', folder: '' });
          break;
        case 'graph':
          go({ kind: 'graph' });
          break;
        case 'settings':
          go({ kind: 'settings' });
          break;
      }
    },
    [go, now, openPeriodicOrSay],
  );

  const onFocusEditor = useCallback(() => { main.current?.focus(); }, []);
  const onSidebarSelectNoteAction = useCallback((path: string, action: NoteAction) => {
    // Search results, graph nodes and offscreen virtual rows can still use the filename dialog.
    if (action === 'rename' && vault && /\.md$/i.test(path) &&
        Array.from(document.querySelectorAll<HTMLElement>('.sidebar :is(.tree-row,.nav-card)[data-path]')).some(row => row.dataset.path === path)) {
      setNoteMenu(undefined);
      setFileActionError(undefined);
      setSidebarEdit({ vault, path });
    } else chooseNoteAction(path, action);
  }, [chooseNoteAction, vault]);
  const sidebarTimerEl = useMemo(
    () => (plugins.timer ? <SidebarTimerPill onOpen={onOpenTimerScreen} /> : undefined),
    [plugins.timer, onOpenTimerScreen],
  );
  const sidebarCalendarEl = useMemo(
    () =>
      plugins.periodic ? (
        <Calendar
          calendarEnabled={plugins.calendar}
          has={calendarHas}
          selected={calendarSelected}
          onOpen={openPeriodicOrSay}
          onOpenCalendar={onSidebarCalendar}
          dayCreations={dayCreations}
          onOpenNote={openNote}
          onOpenCreations={openDayCreations}
          onBrowseNotes={filterNavigatorByDate}
        />
      ) : undefined,
    [plugins.periodic, plugins.calendar, calendarHas, calendarSelected, openPeriodicOrSay, onSidebarCalendar, dayCreations, openNote, openDayCreations, filterNavigatorByDate],
  );
  const sidebarNavigatorProps = useMemo(
    () => ({
      files: filesWithMeta,
      folders,
      navMeta,
      recentFiles: ws.recentFiles ?? EMPTY_STRINGS,
      todayIso,
      timeZone: effectiveTimeZone,
      periodicByPath: catalog.byPath,
      isExcluded: isExcludedPath,
      resolveLink: resolveVaultLink,
      prefs: navPrefs,
      effectiveMode: effectiveSidebarMode,
      onChangePrefs: saveNavPrefs,
      onChangeMode: handleChangeSidebarMode,
      onPreviewSidebarWidth: handlePreviewSidebarWidth,
      onResizeSidebar: handleResizeSidebar,
      onResetSidebarWidth: handleResetSidebarWidth,
      onNudgeSidebarWidth: handleNudgeSidebarWidth,
      onOpenPeriodicDay: plugins.periodic ? openPeriodicDayIso : undefined,
      onSelectNoteAction: onSidebarSelectNoteAction,
      onFocusEditor,
    }),
    [
      filesWithMeta,
      folders,
      navMeta,
      ws.recentFiles,
      todayIso,
      effectiveTimeZone,
      catalog.byPath,
      isExcludedPath,
      resolveVaultLink,
      navPrefs,
      effectiveSidebarMode,
      saveNavPrefs,
      handleChangeSidebarMode,
      handlePreviewSidebarWidth,
      handleResizeSidebar,
      handleResetSidebarWidth,
      handleNudgeSidebarWidth,
      plugins.periodic,
      openPeriodicDayIso,
      onSidebarSelectNoteAction,
      onFocusEditor,
    ],
  );
  const allDestinations = useMemo<PluginDestination[]>(
    () => [
      ['calendar', onSidebarCalendar],
      ['library', onSidebarLibrary],
      ['quests', onSidebarQuests],
      ['habits', onSidebarHabits],
      ['statistics', onSidebarStatistics],
      ['graph', onSidebarGraph],
    ],
    [onSidebarCalendar, onSidebarLibrary, onSidebarQuests, onSidebarHabits, onSidebarStatistics, onSidebarGraph],
  );
  const rightDestinations = useMemo(
    () => allDestinations.filter(([id]) => plugins[id] && pluginDisplay[id].placement === 'right'),
    [allDestinations, plugins, pluginDisplay],
  );
  const rightSidebarShortcuts = useMemo(
    () => <PluginShortcuts destinations={rightDestinations} current={view.kind} />,
    [rightDestinations, view.kind],
  );

  // Stabilized callbacks & objects for memoized <NoteView>
  const noteViewOnImageAdded = useCallback((path: string) => {
    if (vaultRef.current === vault) upsertVaultFile({ path, kind: 'image' });
  }, [upsertVaultFile, vault]);
  const noteViewOnImageRemoved = useCallback((path: string) => {
    if (vaultRef.current === vault) removeVaultFile(path);
  }, [removeVaultFile, vault]);
  const noteViewOnOpenConnections = useCallback(
    () => {
      setNeighborhood(undefined);
      changeRight({ ...right, open: true, outline: false, closed: right.closed.filter((id) => id !== 'relationships' && id !== 'backlinks') });
    },
    [changeRight, right],
  );
  const noteViewScrollToHeading = useMemo(
    () => (headingJump && headingJump.root === vault && headingJump.path === currentNote && (!headingJump.outline || headingJump.outline === outline)
      ? { heading: headingJump.heading, blockId: headingJump.blockId, line: headingJump.line, token: headingJump.token }
      : undefined),
    [headingJump, vault, currentNote, outline],
  );
  const noteViewOnEditingChange = useCallback((editing: boolean) => setEditing(tab.id, editing), [setEditing, tab.id]);
  const noteViewOnRename = useCallback(() => {
    if (currentNote) chooseNoteAction(currentNote, 'rename');
  }, [chooseNoteAction, currentNote]);
  const noteViewOnRenameInline = useCallback(
    (name: string) => (currentNote ? runNoteAction('rename', currentNote, name) : Promise.resolve()),
    [runNoteAction, currentNote],
  );
  const noteViewOnManageHabits = useCallback(() => go({ kind: 'habits' }), [go]);
  const noteViewOnMeasureHabit = useCallback(
    (date: Date, habit: Parameters<typeof habitActions.onMeasure>[1], expected: Parameters<typeof habitActions.onMeasure>[2], value: Parameters<typeof habitActions.onMeasure>[3]) =>
      habitActions.onMeasure(date, habit, expected, value, currentNote),
    [habitActions, currentNote],
  );
  const noteViewOnHabitToggle = useCallback(
    async (date: Date, id: string, expected: boolean) => {
      const habit = habitCatalog.habits.find((h) => h.id === id);
      if (!habit) throw new Error('This habit is no longer available. Reopen Habits.');
      await habitActions.onComplete(date, habit, expected, !expected, currentNote);
    },
    [habitCatalog.habits, habitActions, currentNote],
  );
  const noteViewOnStartTimer = useCallback(
    (choice: Parameters<typeof startTimer>[1], how?: Parameters<typeof startTimer>[2]) => {
      if (periodicPage && currentNote) void startTimer(periodicPage.date, choice, how, currentNote);
    },
    [periodicPage, currentNote, startTimer],
  );
  const noteViewOnTaskChanged = useCallback(
    (change: Parameters<typeof taskChanged>[0]) => { void taskChanged(change); },
    [taskChanged],
  );
  const hoverOnFocusRecoveryTab = useCallback((tabId: number) => update((prev) => activate(prev, tabId)), [update]);
  const hoverOnUnsaved = useCallback(
    (path: string, draft: string, message: string) => update((prev) => openTab(prev, { kind: 'unsaved', path, text: draft, message })),
    [update],
  );
  const hoverOnPromote = useCallback(
    (handoff: PendingEditorHandoff, newTab: boolean) => {
      setPendingEditorHandoff(handoff);
      go({ kind: 'note', path: handoff.path, ...(handoff.wasEditing ? { editing: true } : {}) }, newTab);
    },
    [go],
  );
  const hoverOnOpenImage = useCallback((path: string, newTab: boolean) => go({ kind: 'note', path }, newTab), [go]);

  if (!status) return null;
  const vaultPanel = vaultManager && (
    <Suspense fallback={null}>
      <VaultManager current={vault} startCreating={vaultManager.create} requestedRoot={vaultManager.recent}
        onRun={switchVault} onClose={() => showVaultManager(undefined)} />
    </Suspense>
  );
  if (status.state !== 'open') {
    return (
      <><NoVault
        message={status.state === 'error' ? status.message : undefined}
        onOpenFolder={() => openVaultManager()}
        onCreateVault={() => openVaultManager(true)}
      />{vaultPanel}</>
    );
  }

  if (setup) return <><ErrorBoundary label="Vault setup" key={status.root}>
    <Suspense fallback={null}>
      <VaultSetup key={status.root} name={status.name} create={setup === 'create'} periodic={periodic} recognition={recognition} files={files} texts={texts} folders={folders} onSave={finishSetup} onSkip={() => finishSetup(periodic, recognition)} />
    </Suspense>
  </ErrorBoundary>{vaultPanel}</>;

  const destinations = allDestinations;
  const pluginCommands: Partial<Record<PluginId, () => void>> = {
    home: () => go(HOME),
    bases: () => go({ kind: 'new', item: 'base', folder: creationFolder(preferences.fileDefaults, 'note', currentNote) }),
    periodic: () => openPeriodicOrSay('day', now),
    search: () => { setLeftOpen(true); setFinder({ mode: 'search' }); },
    language: () => {
      setAgentLanguage((previous) => ({ dateIso: formatDate(now, 'YYYY-MM-DD'), focus: { token: (previous?.focus.token ?? 0) + 1 } }));
      openPeriodicOrSay('day', now);
    },
    cbt: () => {
      void ensurePeriodic('day', now).then((path) => {
        if (!path) return;
        setAgentCbt({ path, token: Date.now() });
        openNote(path);
      }).catch((error: unknown) => go({ kind: 'problem', title: 'Couldn’t open today’s note', message: String(error) }));
    },
    ...Object.fromEntries(destinations.map(([id, open]) => [id, () => open(false)])),
  };
  const commands = [
    { name: 'Quick Entry', run: () => openQuickEntry() },
    { name: 'Open Knowledge Triage Inbox', run: () => go({ kind: 'triage' }) },
    ...(plugins.synthesis && frontNote && /\.md$/i.test(frontNote) ? [{ name: 'Inline Synthesis', run: () => openInlineSynthesis() }] : []),
    ...(frontNote || neighborhood ? [{ name: 'Open Neighborhood', run: () => openNeighborhoodMode() }] : []),
    ...(canOutline ? [{ name: 'Open outline', run: () => showOutline() }] : []),
    { name: 'Vault Sync & Storage', run: () => setVaultSyncOpen(true) },
    { name: 'Open Business projects', run: openBusiness },
    { name: 'Settings', run: () => go({ kind: 'settings' }) },
    { name: 'Agent access', run: () => go({ kind: 'settings', section: 'agents' }) },
    { name: 'Manage Core Plugins', run: () => go({ kind: 'settings', section: 'plugins' }) },
    ...CORE_PLUGINS.filter(({ id }) => plugins[id]).map(({ id, name, setup }) => ({
      name, run: pluginCommands[id] ?? (() => go({ kind: 'settings', section: setup?.page ?? id })),
    })),
  ];

  const agentContext: AssistantContext = { root: status.root, now, calendarTimeZone, questAreas, questPresets, files, texts, currentPath: frontNote, dailyPath: catalog.index.get(periodKey('day', now)), dailyAmbiguous: !catalog.index.has(periodKey('day', now)) && (catalog.matches.get(periodKey('day', now))?.length ?? 0) > 1, periodic, recognition, languageFolder: languageSettings.folders.english, features: { periodic: plugins.periodic, cbt: plugins.cbt, quests: plugins.quests, library: plugins.library, calendar: plugins.calendar, language: plugins.language }, settings: reviewSettings };
  const openLanguage = (request: OpenLanguageRequest) => {
    const targetDate = (request.date ? parseDate(request.date, 'YYYY-MM-DD') : undefined) ?? now;
    languageFocusTokenRef.current += 1;
    setAgentLanguage({
      dateIso: formatDate(targetDate, 'YYYY-MM-DD'),
      focus: {
        token: languageFocusTokenRef.current,
        intent: request.intent,
        mode: request.mode,
        topic: request.topic,
      },
    });
    const existingDayPath = periodicNotes.get(periodKey('day', targetDate));
    if (existingDayPath) openNote(existingDayPath);
    else if (plugins.periodic) openPeriodicOrSay('day', targetDate);
  };
  const workspaceMainContent = (
          <Fragment key={tab.id}>
            {closeProblem && <p className="note-warning note-save-error" role="alert">{closeProblem}{' '}
              <button type="button" className="quiet-button" onClick={() => setCloseProblem(undefined)}>Dismiss</button>
            </p>}
            {fileActionError && <p className="note-warning" role="alert">{fileActionError}</p>}
            {plugins.quests && ['home', 'quests', 'statistics', 'summaries', 'year', 'note'].includes(view.kind) && (rewardError || scoringIssue) && <p className="note-warning" role="status">{rewardError ? 'Custom XP settings are unavailable. Check Settings → Quests.' : `XP excluded for ${scoringIssue?.[0]} · ${scoringIssue?.[1].rewardProblem}`}</p>}
            {graphPrefs.error && !graphVisible && <p className="note-warning" role="alert">{graphPrefs.error} <button type="button" onClick={graphPrefs.retry}>Retry</button></p>}
            {plugins.periodic && plugins.calendar && missedImport && (
              missedImport.kind === 'permission' ? (
                <div className="note-warning" role="status" data-testid="calendar-import-banner">
                  {missedImport.access === 'denied'
                    ? 'Calendar access is off in macOS.'
                    : 'Allow calendar access to show your calendars and import today’s tasks.'}{' '}
                  <button type="button" className="nav-chip is-action" disabled={retryingImport || !plugins.calendar} onClick={() => void allowImportCalendars()}>
                    {calendarAccessActionLabel(missedImport.access)}
                  </button>{' '}
                  <button type="button" className="quiet-chip" disabled={retryingImport} onClick={dismissImport}>Dismiss</button>
                </div>
              ) : (
                <div className="note-warning" role="status" data-testid="calendar-import-banner">
                  Calendar tasks couldn’t be imported into {formatDate(missedImport.date, 'D MMM YYYY')}. {missedImport.message}{' '}
                  <button type="button" className="quiet-chip" disabled={retryingImport || !plugins.calendar || editingPath === missedImport.path} onClick={() => void retryImport()}>Retry import</button>{' '}
                  <button type="button" className="quiet-chip" disabled={retryingImport} onClick={dismissImport}>Dismiss</button>
                </div>
              )
            )}
            <Suspense fallback={null}><PluginRoute view={view} active={plugins} onSettings={() => go({ kind: 'settings', section: 'plugins' })}
              markdownHome={<MarkdownHome name={status.name} files={filesWithMeta} onOpen={openNote} onNew={newNote} onPlugins={() => go({ kind: 'settings', section: 'plugins' })} />}>
            {view.kind === 'home' && (
              <Home
                rewards={rewards}
                sections={visibleHomeSections(homeSections, plugins)}
                statisticsEnabled={plugins.statistics}
                vaultName={status.name}
                stats={homeStats}
                today={todayNote.date}
                todayNote={todayNote}
                days={dailyNotes}
                dayOf={dayOf}
                exists={exists}
                scales={dailyFacts.scales}
                library={allLibrary}
                lifetimeYears={lifetimeYears} birthDate={birthDate}
                onOpenNote={openNote}
                onOpenPeriod={openPeriodicOrSay}
                quests={quests}
                art={art}
                onQuestToggle={onQuestToggle}
                onQuestProgress={onQuestProgress}
                onQuestChange={onQuestChange}
                onSeeLibrary={() => openLibrary('all')}
                onSeeQuests={() => go({ kind: 'quests' })}
                onSeeStatistics={() => go({ kind: 'statistics' })}
                onEditSpheres={() => go({ kind: 'settings', section: 'quests' })}
                onSeeSummaries={newTab => go({ kind: 'summaries' }, newTab)}
                onSeeYear={openYear}
              />
            )}
            {view.kind === 'quests' && <QuestPage days={dailyNotes} rewards={rewards} quests={quests} art={art} today={todayNote.date} onToggle={onQuestToggle} onProgress={onQuestProgress} onChange={onQuestChange} />}
            {view.kind === 'habits' && <HabitsPage enabled={features.habits} onOpenSettings={() => go({ kind: 'settings' })} habits={habitCatalog.habits} problems={habitCatalog.problems} days={recordedDays} today={todayNote.date} areas={rewards?.areas} {...habitActions} onOpenDay={(date) => openPeriodicOrSay('day', date)} onOpenNote={openNote} />}
            {view.kind === 'statistics' && <StatisticsPage onSeeYear={openYear} showQuestXp={plugins.quests} rewards={rewards} days={dailyNotes} dayOf={dayOf} today={todayNote.date} showHabits={features.habits} />}
            {view.kind === 'year' && <YearDashboard
              selection={view} today={todayNote.date} days={dailyNotes} monthOf={monthOf} scales={dailyFacts.scales}
              library={plugins.library ? library : undefined} quests={plugins.quests ? quests : undefined}
              rewards={rewards} showHabits={features.habits} onOpenPeriod={openPeriodicOrSay} onOpenNote={openNote}
              onSeeYear={openYear}
              onSelectionChange={(selection) => update((prev) => replaceView(prev, (v) => v.kind === 'year' ? { ...selection, kind: 'year' } : v, tab.id))}
            />}
            {view.kind === 'summaries' && <Summaries
              onSeeYear={openYear}
              scales={dailyFacts.scales} today={todayNote.date} days={dailyNotes} lifetimeYears={lifetimeYears}
              birthDate={birthDate} monthOf={monthOf} onOpenPeriod={openPeriodicOrSay}
              selection={view.selection}
              onSelectionChange={(selection) => update((prev) => replaceView(prev, (v) => v.kind === 'summaries' ? { ...v, selection } : v, tab.id))}
            />}
            {view.kind === 'triage' && (
              <ErrorBoundary label="Triage Inbox" key={status.root}>
                <Suspense fallback={null}>
                  <TriageInbox
                    items={triageItems}
                    availableNotes={files}
                    folders={folders}
                    defaultPromoteFolder={creationFolder(preferences.fileDefaults, 'note', currentNote)}
                    onMarkOrganized={handleTriageMarkOrganized}
                    onDismiss={handleTriageDismiss}
                    onUndo={handleTriageUndo}
                    onPromoteCapture={handleTriagePromoteCapture}
                    onAttachRelationship={handleTriageAttachRelationship}
                    onOpenNote={openNote}
                  />
                </Suspense>
              </ErrorBoundary>
            )}
            {editError && (
              <p className="note-warning" data-testid="edit-warning">
                {editError}
              </p>
            )}
            {plugins.synthesis && view.kind === 'note' && activeSynthesisTarget?.path === view.path && synthesisContextInput && (
              <ErrorBoundary label="Inline Synthesis" key={activeSynthesisTarget.path}>
                <Suspense fallback={null}>
                  <InlineSynthesisBar
                    contextInput={synthesisContextInput}
                    settings={reviewSettings}
                    defaultPreset={synthesisSettings.defaultPreset}
                    canInsertAtCursor={editingNote}
                    onInsertAtCursor={handleSynthesisInsertAtCursor}
                    onAppendSection={handleSynthesisAppendSection}
                    onCreateEvergreen={handleSynthesisCreateEvergreen}
                    onOpenSettings={openSynthesisSettings}
                    onClose={closeInlineSynthesis}
                  />
                </Suspense>
              </ErrorBoundary>
            )}
            {view.kind === 'note' && (
              <SearchVaultContext value={searchVault}><BasesProvider key={status.root} onOpenSettings={() => go({ kind: 'settings', section: 'plugins' })} enabled={plugins.bases} root={status.root} files={filesWithMeta} texts={texts} onRefresh={refresh} onNoteSaved={noteSaved} onNewNote={(folder) => go({ kind: 'new', folder })} onRecover={(path, draft, problem) => showUnsaved(tab.id, path, draft, problem)}>
              {files.some((file) => file.path === view.path && (file.kind === 'image' || file.kind === 'attachment')) ? <AttachmentView file={files.find((file) => file.path === view.path)!} root={status.root} /> : /\.base$/i.test(view.path) ? <BaseDocument path={view.path} defaultView={view.baseView} onOpenLink={openLink} /> : <NoteView
                key={`${view.path}:${noteVersion}`}
                path={view.path}
                vaultRoot={status.root}
                expenseAttachmentFolder={attachmentLocation(preferences.fileDefaults, view.path)}
                editingMode={editorPrefs.editingMode} editingToolbar={plugins.editingToolbar}
                basesEnabled={plugins.bases}
                onImageAdded={noteViewOnImageAdded}
                onImageRemoved={noteViewOnImageRemoved}
                files={files}
                {...readNoteLinks()}
                texts={texts}
                onOpenLink={openLink}
                onOpenConnections={noteViewOnOpenConnections}
                onOpenSynthesis={plugins.synthesis && synthesisSettings.showCornerIcon ? openInlineSynthesis : undefined}
                synthesisActive={plugins.synthesis && activeSynthesisTarget?.path === view.path}
                editorRef={noteEditorRef}
                pendingHandoff={pendingEditorHandoff}
                onConsumeHandoff={consumePendingEditorHandoff}
                editing={editingNote}
                searchLocation={searchJump?.root === status.root && searchJump.path === view.path ? searchJump.location : undefined}
                scrollToHeading={noteViewScrollToHeading}
                outline={outline}
                onEditingChange={noteViewOnEditingChange}
                rename={titleRename}
                onRename={noteViewOnRename}
                onRenameInline={noteViewOnRenameInline}
                onSaved={noteSaved}
                onExternalNoteUpdated={noteSaved}
                onHeadingSettled={handleHeadingSettled}
                onLanguageSaved={indexSavedNote}
                languageNote={languageNoteContext}
                onRefreshVault={refresh}
                onOpenSettings={openSettingsSection}
                onAddCapture={openQuickEntry}
                onNoteAction={chooseNoteAction}
                onUnsaved={onAutosaveRecover}
                periodic={activePeriodicWithFocus}
                media={mediaPage}
                genreSuggestions={genreSuggestions}
                onManageHabits={noteViewOnManageHabits}
                onMeasureHabit={noteViewOnMeasureHabit}
                onHabitToggle={noteViewOnHabitToggle}
                onQuestToggle={onQuestToggle}
                onQuestProgress={onQuestProgress}
                onQuestChange={onQuestChange}
                onOpenNote={openNote}
                onOpenPeriod={openPeriodicOrSay}
                onStartTimer={noteViewOnStartTimer}
                focusControls={plugins.timer ? focusControls : undefined}
                onTaskChanged={noteViewOnTaskChanged}
                onDeleteDailyTask={deleteDailyTask}
                known={texts.get(view.path)}
              />}
              </BasesProvider></SearchVaultContext>
            )}
            {view.kind === 'calendar' && (
              <CalendarTimerBridge openProject={openBusinessAt} occurrenceNotes={occurrenceNotes} key={String(plugins.periodic)} periodicEnabled={plugins.periodic} calendarImport={importRules} onOpenLinkedNote={openNote} dayHours={dayHours} onSaveDayHours={saveDayHours} weekNote={(date) => weekOf(date).path} timeZone={calendarTimeZone} onSaveTimeZone={saveCalendarTimeZone}
                timerEnabled={plugins.timer}
                dayOf={dayOf}
                textOf={textOf}
                resolveTaskPath={resolveTaskPath}
                categories={categories}
                onStartTimer={(date, choice, how) => void startTimer(date, choice, how)}
                onOpenDay={(date, newTab) => openPeriodicOrSay('day', date, newTab)}
                dayCreations={dayCreations}
                onOpenCreations={openDayCreations}
                onBrowseNotes={filterNavigatorByDate}
                onWrite={writeDay}
                onWriteTask={changeNote}
                onTaskChanged={taskChanged}
                onDeleteDailyTask={deleteDailyTask}
                vault={status.name}
                onManageCategories={plugins.periodic ? () => go({ kind: 'settings', section: 'periodic' }) : undefined}
                categoryCalendars={categoryCalendars}
                planCalendars={planCalendars}
                onChooseCalendar={chooseCalendar}
                permissionDismissed={calendarPermissionDismissed}
                hidePermissionBanner={Boolean(plugins.periodic && plugins.calendar && missedImport?.kind === 'permission')}
                onDismissPermission={dismissCalendarPermission}
                onClearPermissionDismissed={clearCalendarPermissionDismissed}
                warning={calendarWarning}
              />
            )}
            {view.kind === 'day-creations' && (
              <ErrorBoundary label="Day creations" key={view.date}>
                <Suspense fallback={null}>
                  <DayCreationsView
                    dateIso={view.date}
                    todayIso={todayIso}
                    dayCreations={dayCreations}
                    periodicEnabled={plugins.periodic}
                    onNavigateDate={(nextIso) => go({ kind: 'day-creations', date: nextIso })}
                    onOpenNote={openNote}
                    onOpenDay={(date, newTab) => openPeriodicOrSay('day', date, newTab)}
                    onAddCapture={plugins.periodic ? openQuickEntry : undefined}
                    onBrowseInNavigator={filterNavigatorByDate}
                  />
                </Suspense>
              </ErrorBoundary>
            )}
            {view.kind === 'library' && (
              <LibraryView
                vaultRoot={status.root}
                library={library}
                files={files}
                tab={view.tab}
                onTab={(shown) => setLibraryTab(tab.id, shown)}
                layout={libraryLayout}
                onLayout={setLibraryLayout}
                hidden={libraryHidden}
                onHidden={setLibraryHidden}
                filters={savedLibraryFilters.filters}
                onFilters={savedLibraryFilters.change}
                filterError={savedLibraryFilters.error}
                onRetryFilters={savedLibraryFilters.retry}
                today={now}
                onOpenNote={openNote}
                onCreated={mediaCreated}
                onDelete={deleteLibraryNote}
                podcastArtwork={podcasts.artwork}
                sources={sources}
                albumStorefront={storefront}
                onChanged={applyVaultDelta}
                onDelta={(delta) => void applyVaultDelta(delta)}
              />
            )}
            {view.kind === 'missing' && <MissingNote target={view.target} onBack={back} />}
            {view.kind === 'unsaved' && <Unsaved path={view.path} text={view.text} message={view.message} />}
            {view.kind === 'new' && view.item === 'base' && <NewBase root={status.root} folder={view.folder} folders={folders} onCreated={(path) => { upsertVaultFile({ path, kind: 'base' }); openNote(path); return Promise.resolve(); }} />}
            {view.kind === 'new' && view.item !== 'base' && <NewNote key={tab.index} folders={folders} folder={view.folder} initialName={view.name} libraryEnabled={plugins.library} onCreate={create} />}
            {view.kind === 'graph' && shownGraph && <GraphView key={JSON.stringify([vault, center])} graph={shownGraph} center={center} {...graphActions}
              options={graphPrefs.views[graphMode]} onChange={(next) => graphPrefs.change(graphMode, next)} />}
            {view.kind === 'settings' && <SettingsScreen editor={editorPrefs} key={status.root} fileKeys={fileKeys} onSaveFileKeys={async (keys) => {
                const patch = shortcutPatch(keys);
                await updateSettings(patch);
                setSettings((current) => ({ ...current, ...patch }));
              }}
              menuBarNotice={menuBar.problem && <p className="preferences-error" role="alert">{menuBar.problem} <button type="button" className="quiet-button" onClick={menuBar.retry}>Retry menu bar</button></p>}
              habitSettings={<Suspense fallback={null}><HabitPreferences habits={habitCatalog.habits} problems={habitCatalog.problems} days={recordedDays} today={todayNote.date} areas={rewards?.areas} onOpenNote={openNote} {...habitActions} /></Suspense>}
              timerSettings={() => (
                <FocusTimerSettingsBridge
                  key={focusToday.getTime()}
                  vault={vault}
                  timerEnabled={plugins.timer}
                  tasks={taskRefs(todayEntry, todayEntry.path ? texts.get(todayEntry.path) : undefined)}
                  categories={categories}
                  timeZone={calendarTimeZone}
                  onStart={(choice) => void startTimer(focusToday, choice)}
                  startProblem={startProblem}
                  days={dailyNotes}
                  today={todayNote.date}
                  nextAlertId={nextBreakAlertId}
                  onShowTestAlert={showBreakAlert}
                  onOpenStatistics={plugins.statistics ? () => go({ kind: 'statistics' }) : undefined}
                />
              )}
              capture={capturePrefs} wallpaperLibrary={wallpaperLibrary} calendarImport={importRules} categoryCalendars={categoryCalendars} planCalendars={planCalendars} taskCategories={categories} calendarTimeZone={calendarTimeZone} rewardDocument={rewardDocument} rewardError={rewardError} retryRewards={retryRewards} rewardDate={rewardDate} observedTags={dailyFacts.categories} appearance={appearance} onSaveAppearance={saveAppearance} appearanceError={appearanceError} languageReview={<Suspense fallback={null}><LanguageReviewSettings value={reviewSettings} onSave={saveReviewSettings} /></Suspense>} synthesisAssistant={{ value: reviewSettings, onSave: saveReviewSettings }} pluginDisplay={pluginDisplay} initialSection={requestedSettingsSection ?? view.section} plugins={configuredPlugins} homeSections={homeSections} language={languageSettings} synthesis={synthesisSettings} sources={sources} albumStorefront={storefront} fileDefaults={preferences.fileDefaults} navigatorPrefs={navPrefs} periodic={periodic} autoCreateDaily={preferences.autoCreateDaily} recognition={recognition} files={files} texts={texts} lifetimeYears={lifetimeYears} birthDate={typeof settings.birthDate === 'string' ? settings.birthDate : ''} podcasts={podcasts} features={features} folders={folders} onSave={saveSettings} />}
            {view.kind === 'problem' && <Problem title={view.title} message={view.message} onBack={back} />}
            </PluginRoute></Suspense>
          </Fragment>
  );
  return (
    <TimerProvider controller={timer}>
    <TimerTraySync
      enabled={!!vault && plugins.menubar}
      vault={vault}
      vaultName={vaultName}
      setup={setup}
      menubarDisplay={pluginDisplay.menubar}
      timerEnabled={plugins.timer}
      periodicEnabled={plugins.periodic}
      calendarEnabled={plugins.calendar}
      focusToday={focusToday}
      calendarTimeZone={calendarTimeZone}
      trayColors={trayColors}
      taskColor={taskColor}
      todayEntry={todayEntry}
      todayText={todayEntry.path === undefined ? undefined : texts.get(todayEntry.path)}
      startProblem={startProblem}
      onStart={startFromTray}
      onStale={staleFromTray}
      onOpenDestination={openFromTray}
      onMenuBarChange={handleMenuBarChange}
    />
    <ControlBridge host={{
      root: status.root, get timer() { return timer.getApi(); }, enabled: plugins.timer,
      allowComplete: settings.controlAllowComplete === true,
      settings: () => openSettingsSection('timer'),
      notes: plugins.periodic ? {
        zone: calendarTimeZone, hidden: importRules.calendarOnlyCategories ?? [], editing: editingPath,
        path: (period, date) => periodicNotes.get(periodKey(period, date)),
        validate: (period, date, path, text) => assertPeriodicNote(path, text, period, date, periodic, recognition),
        color: taskColor, open: openNote, known: texts, saved: noteSaved, refresh,
      } : undefined,
    }} />
    <AgentAccessProvider key={status.root} host={{
      context: agentContext, plugins, dayOf, links, library, habits: habitCatalog.habits, quests, categories,
      metrics: features.checkIns.metrics, scales: dailyFacts.scales, exclusions: inheritedExclusions, get timer() { return timer.getApi().state; }, get clock() { return timer.getApi(); }, editing: editingPath, newDayText,
      isPathDirty: (target: string) => {
        if (target === editingPath || isNotePathBusy(target)) return true;
        for (const t of ws.tabs) {
          const v = currentView(t);
          if (v.kind === 'unsaved' && v.path === target) return true;
          if (v.kind === 'note' && v.path === target && v.editing === true) return true;
          if (t.history.some((entry) => entry.kind === 'unsaved' && entry.path === target)) return true;
        }
        return false;
      },
      saved: indexSavedNote, upsertFile: upsertVaultFile, folders, refresh,
      file: plan => runNoteAction(plan.action, plan.path, plan.name, plan.before),
      open: result => {
        if (result.openLanguage) openLanguage(result.openLanguage);
        else if (result.openPath) {
          if (result.openCbt) setAgentCbt({ path: result.openPath, token: Date.now(), start: result.startCbt });
          openNote(result.openPath);
        }
      },
      navigate: id => {
        if (id === 'settings') { openSettingsSection('plugins'); return; }
        const plugin = CORE_PLUGINS.find(p => p.id === id);
        if (!plugin || !plugins[plugin.id]) throw new Error('Choose an enabled Core Plugin.');
        if (['cbt', 'periodic', 'language'].includes(plugin.id)) throw new Error('Use start_cbt, open_period or open_language.');
        const navigate = pluginCommands[plugin.id];
        if (navigate) navigate();
        else openSettingsSection(plugin.id);
      },
      openTarget: intent => {
        if (intent.target === 'note' && intent.path) {
          if (!texts.has(intent.path)) throw new Error('That note does not exist.');
          openNote(intent.path);
          return;
        }
        if (intent.target === 'base' && intent.path) {
          if (!files.some((f) => f.path === intent.path && f.kind === 'base')) throw new Error('That Base does not exist.');
          go({ kind: 'note', path: intent.path, ...(intent.view ? { baseView: intent.view } : {}) });
          return;
        }
        if (intent.target === 'period' && intent.period && intent.dateIso) {
          const targetDate = parseDate(intent.dateIso, 'YYYY-MM-DD') ?? now;
          const existing = periodicNotes.get(periodKey(intent.period, targetDate));
          if (!existing) throw new Error('That periodic note does not exist yet.');
          openNote(existing);
          return;
        }
        if (intent.target === 'library') { openLibrary(intent.tab ?? 'all'); return; }
        if (intent.target === 'home') { go(HOME); return; }
        if (intent.target === 'settings') { openSettingsSection('agents'); return; }
        if (intent.target === 'calendar' || intent.target === 'quests' || intent.target === 'habits' || intent.target === 'statistics' || intent.target === 'graph') {
          pluginCommands[intent.target]?.();
        }
      },
      focusSearch: query => {
        if (!plugins.search) throw new Error('Enable Search first.');
        setLeftOpen(true);
        setFinder({ mode: 'search', ...(query ? { initialQuery: query } : {}) });
      },
      showCapture: draft => {
        if (captureOpen || captureBusy || captureDraft.text || captureDraft.url || captureDraft.urlTitle || captureDraft.files.length || captureDraft.mentions.length) {
          throw new Error('Finish or discard the current Quick Entry draft first.');
        }
        setCaptureDraft({
          ...createEmptyQuickEntryDraft(today()),
          ...(draft.text ? { text: draft.text } : {}),
          ...(draft.url ? { url: draft.url } : {}),
          ...(draft.title ? { urlTitle: draft.title } : {}),
        });
        setCaptureError(undefined);
        setCaptureOpen(true);
      },
    }}>
    <PluginDisplayProvider value={pluginDisplay}><HighlightBindings value={fileKeys}><CategoryColors.Provider value={taskColor}>{mobileMode.isMobileShell ? (
      <ErrorBoundary label="Mobile workspace">
        <Suspense fallback={null}>
          <MobileShell
            vaultName={status.name}
            isNativeMobile={mobileMode.isNativeMobile}
            files={filesWithMeta}
            folders={folders}
            texts={texts}
            navMeta={navMeta}
            timeZone={calendarTimeZone}
            preferFrontmatterTitle={navPrefs.preferFrontmatterTitle}
            frontmatterTagsOnly={navPrefs.frontmatterTagsOnly}
            habits={mobileHabits}
            linkTargets={readNoteLinks().linkTargets}
            resolvePeriodicPath={resolveMobilePeriodicPath}
            onSavePeriodicNote={handleMobileSavePeriodic}
            onSaveNote={handleMobileSaveNote}
            onCreateNote={handleMobileCreateNote}
            onToggleHabit={handleMobileToggleHabit}
            onOpenModuleView={handleMobileOpenModule}
            vaultRoot={vault}
            onVaultChanged={async (next) => {
              snapshotGenRef.current += 1;
              openSessionRef.current += 1;
              setHydratedVault(undefined);
              if (next.state === 'open') vaultRef.current = next.root;
              setStatus(next);
              await refresh(next.state === 'open' ? next.root : undefined);
            }}
            onSynced={() => refresh()}
            activeModuleTitle={view.kind === 'home' ? undefined : `${view.kind[0]?.toUpperCase() ?? ''}${view.kind.slice(1)}`}
            featureContent={<AutosaveRecovery value={onAutosaveRecover}>{workspaceMainContent}</AutosaveRecovery>}
          />
        </Suspense>
      </ErrorBoundary>
    ) : (<InterfaceZoom initial={settings.interfaceZoom}>
    <ProjectSession key={status.root} root={status.root} active={inBusiness || view.kind === 'calendar'}>
    <div ref={appShellRef} inert={inBusiness} className={['app', inBusiness && 'is-suspended', right.open && 'has-right', !leftOpen && 'without-left'].filter(Boolean).join(' ')}
      style={{ '--left-sidebar-width': `${activeLeftWidth}px` } as CSSProperties}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDrop={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}>
      {vaultPanel}
      {wallpaper && <LiveWallpaper item={wallpaper} still={appearance.wallpaperStill} />}
      {finder?.mode === 'recent' && <ErrorBoundary label="Recent files"><Suspense fallback={null}><FileFinder mode="recent" root={status.root} files={files} texts={texts} recent={ws.recentFiles ?? []} onClose={() => setFinder(undefined)} onOpen={(path) => { setFinder(undefined); openNote(path); }} /></Suspense></ErrorBoundary>}
      {commandsOpen && <WorkspaceCommands commands={commands} onClose={() => setCommandsOpen(false)} />}
      {vaultSyncOpen && (
        <ErrorBoundary label="Vault Sync">
          <Suspense fallback={null}>
            <VaultSyncSheet
              open={vaultSyncOpen}
              vaultName={status.name}
              vaultRoot={vault}
              isMobile={false}
              onClose={() => setVaultSyncOpen(false)}
              onVaultChanged={async (next) => {
                snapshotGenRef.current += 1;
                if (next.state === 'open') vaultRef.current = next.root;
                setStatus(next);
                await refresh(next.state === 'open' ? next.root : undefined);
              }}
              onSynced={() => refresh()}
              onOpenNote={(path) => openNote(path)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
      {captureOpen && (
        <Suspense fallback={null}>
          <QuickEntryDialog
            draft={captureDraft}
            onChange={setCaptureDraft}
            onSubmit={submitQuickEntry}
            onClose={() => setCaptureOpen(false)}
            onPickFiles={() => void pickCaptureFiles()}
            onDropFiles={(dropped) => void dropCaptureFiles(dropped)}
            onClear={() => {
              void captureDiscardBatch(captureDraft.batchId).catch(() => undefined);
              setCaptureError(undefined);
              setCaptureDraft(createEmptyQuickEntryDraft(now));
            }}
            vaultName={status.name}
            files={files}
            vaultTags={vaultTags}
            isExcluded={isExcludedPath}
            today={now}
            busy={captureBusy}
            error={captureError}
          />
        </Suspense>
      )}
      {activePendingClip && (
        <Suspense fallback={null}>
        <ClipReviewDialog
          key={activePendingClip.id}
          clip={activePendingClip}
          vaultName={vaultName}
          defaultNoteFolder={defaultClipNoteFolder}
          files={files}
          busy={clipBusy}
          error={clipError}
          onReadClipboard={readClipClipboard}
          onSave={savePendingClip}
          onDiscard={discardPendingClip}
        />
        </Suspense>
      )}
      {captureNotice && <CaptureToast notice={captureNotice} onDismiss={() => setCaptureNotice(undefined)} />}
      {leftOpen && <SidebarRename value={sidebarRename}><Sidebar key={status.root} ref={sidebar} revealedFile={revealedFile}
        onBusiness={openBusiness}
        searchPanel={finder?.mode === 'search' && plugins.search && <ErrorBoundary label="File search"><Suspense fallback={null}><FileFinder key={JSON.stringify([status.root, finder.folder, finder.initialQuery, !!finder.fullText])} {...finder} focus={finder} history={ws.recentSearches}
          onRemember={(query) => { if (query.length <= 2048) update((old) => ({ ...old, recentSearches: query ? [query, ...(old.recentSearches ?? []).filter((item) => item !== query)].slice(0, 10) : [] })); }}
          exclusions={inheritedExclusions} root={status.root} files={filesWithMeta} texts={texts} recent={ws.recentFiles ?? []} onClose={() => setFinder(undefined)}
          onOpen={(path, location) => {
            if (location && /\.md$/i.test(path)) {
              setSearchJump({ root: status.root, path, location });
              go({ kind: 'note', path, editing: true });
            } else {
              setSearchJump(undefined);
              openNote(path);
            }
          }} /></Suspense></ErrorBoundary>}
        currentView={view.kind}
        onCommands={onSidebarCommands}
        pluginDisplay={pluginDisplay}
        plugins={plugins}
        vaultName={status.name}
        tree={tree}
        selected={view.kind === 'note' ? view.path : undefined}
        isFolderOpen={explorer.isOpen}
        onToggleFolder={explorer.toggle}
        onCollapseFolders={collapseFolders}
        onRetrySidebarSave={failedNavSave?.root === status.root && failedNavSave.snapshot === settings.vaults
          ? () => saveNavPrefs(navPrefs) : undefined}
        onSearchFiles={plugins.search ? onSidebarSearchFiles : undefined}
        onCloseSearch={closeSidebarSearch}
        onOpenNote={openNote}
        onHome={onSidebarHome}
        onNewNote={onSidebarNewNote}
        folderParent={creationFolder(preferences.fileDefaults, 'folder', currentNote)}
        onCreateFolder={createExplorerFolder}
        onRevealFolder={revealExplorerFolder}
        onRevealInFinder={onSidebarRevealInFinder}
        onMoveNote={moveFromExplorer}
        onNewBase={plugins.bases ? onSidebarNewBase : undefined}
        onOpenFolder={onSidebarOpenFolder}
        onSettings={onSidebarSettings}
        onGraph={onSidebarGraph}
        onCalendar={onSidebarCalendar}
        onLibrary={onSidebarLibrary}
        onQuests={onSidebarQuests}
        onHabits={onSidebarHabits}
        onStatistics={onSidebarStatistics}
        onTriage={onSidebarTriage}
        triageCount={triageItems.length}
        onNoteMenu={onSidebarNoteMenu}
        timer={sidebarTimerEl}
        calendar={sidebarCalendarEl}
        navigator={sidebarNavigatorProps}
      /></SidebarRename>}
      <div className="workspace" ref={workspaceRef}>
        <TabBar
          onBusiness={openBusiness}
          agentStatus={AGENT_STATUS_EL}
          ws={ws}
          onActivate={onTabActivate}
          onClose={onTabClose}
          onCloseOthers={onTabCloseOthers}
          onPin={onTabPin}
          onNewTab={newTab}
          onBack={onTabBack}
          onForward={onTabForward}
          leftOpen={leftOpen}
          onToggleLeft={toggleLeft}
          rightOpen={right.open}
          onToggleRight={toggleRight}
        />
        <TimerBreakToast
          alert={breakAlert}
          enabled={plugins.timer}
          vault={vault}
          focusToday={focusToday}
          onDismiss={dismissBreakAlert}
        />
        <AutosaveRecovery value={onAutosaveRecover}>
        <main className={view.kind === 'graph' ? 'main is-graph' : view.kind === 'settings' ? 'main is-preferences' : view.kind === 'calendar' ? 'main is-calendar' : 'main'} ref={main} onScroll={onMainScroll} inert={fileBusy}>
          {workspaceMainContent}
        </main>
        </AutosaveRecovery>
      </div>
      {noteMenu && <NoteMenu {...noteMenu} fileActions={!noteMenu.node || noteMenu.node.kind === 'note'}
        navigation={[
          ...(noteMenu.node ? [{ label: noteMenu.node.kind === 'missing' ? 'Open unresolved link…' : noteMenu.node.kind === 'tag' ? 'Filter by tag' : 'Open in new tab', run: () => openNode(noteMenu.node!, true) }] : []),
          ...(!noteMenu.node || noteMenu.node.kind === 'note' ? [
            {
              label: navPrefs.pinnedNotes.includes(noteMenu.path) ? 'Unpin note' : 'Pin note',
              run: () => saveNavPrefs(togglePinnedNote(navPrefs, noteMenu.path)),
            },
            {
              label: navPrefs.shortcuts.some((s) => s.kind === 'note' && s.path === noteMenu.path) ? 'Remove from Shortcuts' : 'Add to Shortcuts',
              run: () => {
                const exists = navPrefs.shortcuts.some((s) => s.kind === 'note' && s.path === noteMenu.path);
                saveNavPrefs(
                  exists
                    ? removeNavigatorShortcut(navPrefs, { kind: 'note', path: noteMenu.path })
                    : addNavigatorShortcut(navPrefs, { kind: 'note', path: noteMenu.path }),
                );
              },
            },
          ] : []),
          ...(plugins.graph && (!noteMenu.node || noteMenu.node.kind === 'note') ? [{ label: 'Open local graph', run: () => openLocal(noteMenu.path) }] : []),
        ]} onClose={() => setNoteMenu(undefined)} onPick={(action) => (noteMenu.node ? chooseNoteAction : onSidebarSelectNoteAction)(noteMenu.path, action)} />}
      {noteAction && <NoteActionDialog key={`${noteAction.action}:${noteAction.path}`} {...noteAction} folders={folders} updateLinks={preferences.fileDefaults.updateLinks} onClose={() => setNoteAction(undefined)} onRun={runNoteAction} />}
      <HoverNoteHost
        ref={hoverHostRef}
        enabled={status.state === 'open' && !setup && !fileBusy && !inBusiness && !mobileMode.isMobileShell}
        vaultRoot={status.root}
        files={files}
        frontNote={frontNote}
        resolveVaultLink={resolveVaultLink}
        readNoteLinks={readNoteLinks}
        texts={texts}
        editingMode={editorPrefs.editingMode}
        recoveryTabIdForPath={recoveryTabIdForPath}
        onFocusRecoveryTab={hoverOnFocusRecoveryTab}
        onSaved={noteSaved}
        onHeadingSettled={handleHeadingSettled}
        onUnsaved={hoverOnUnsaved}
        onOpenLink={openLink}
        onPromote={hoverOnPromote}
        onOpenImage={hoverOnOpenImage}
      />
      {right.open && (
        <RightSidebar shortcuts={rightSidebarShortcuts}
          onToggleOutline={canOutline ? toggleOutline : undefined}
          outline={outline && (
            <ErrorBoundary label="Outline" key={outline.path}>
              <OutlinePanel source={outline} text={texts.get(outline.path)} main={main} onJump={jumpToOutline} />
            </ErrorBoundary>
          )}
          graphEnabled={plugins.graph}
          note={frontNote}
          backlinks={activeBacklinks}
          outgoingRelationships={activeNeighborhood?.outgoingGroups}
          inverseRelationships={activeNeighborhood?.inverseGroups}
          availableNotes={files}
          graph={local}
          graphControls={localGraphControls}
          closed={right.closed}
          onTogglePanel={togglePanel}
          onOpen={openNote}
          onOpenLink={openLink}
          onAddRelationship={handleAddRelationship}
          onRemoveRelationship={handleRemoveRelationship}
          neighborhoodOpen={Boolean(pinnedNeighborhood)}
          onToggleNeighborhood={toggleNeighborhoodMode}
          neighborhoodPanel={
            pinnedNeighborhood && neighborhood ? (
              <ErrorBoundary label="Neighborhood" key={neighborhood.center}>
                <Suspense fallback={null}>
                  <NeighborhoodPanel
                    neighborhood={pinnedNeighborhood}
                    centerType={pinnedCenterType}
                    previewedPath={frontNote}
                    trail={neighborhood.trail}
                    onPreview={previewNeighborhoodItem}
                    onPivot={pivotNeighborhood}
                    onStepBack={stepBackNeighborhood}
                    onClose={closeNeighborhood}
                  />
                </Suspense>
              </ErrorBoundary>
            ) : undefined
          }
        />
      )}
    </div>
    <BusinessLayer key={status.root} active={inBusiness} root={status.root} today={now}
      target={businessProject} sidebar={{ open: leftOpen, toggle: toggleLeft, value: activeLeftWidth,
        limits: LEFT_WIDTH_LIMITS[effectiveSidebarMode], onCommit: handleResizeSidebar,
        onReset: handleResetSidebarWidth, onNudge: handleNudgeSidebarWidth }}
      assistant={reviewSettings} onLife={returnToLife} agentStatus={AGENT_STATUS_EL} onSettings={openSettingsSection}/>
    </ProjectSession></InterfaceZoom>)}</CategoryColors.Provider></HighlightBindings></PluginDisplayProvider>
    </AgentAccessProvider>
    </TimerProvider>
  );
}
