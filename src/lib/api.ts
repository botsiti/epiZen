import type { TrayDestination } from './tray';
import type { ProjectCatalog, ProjectChange, ProjectDocument, ProjectInventory, ProjectPlan, ProjectQuery, ProjectTransfer } from './projects';
import type { VoiceProvider, VoiceSettings } from './assistant/voice';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { decodeNavIndexBinary, decodeSnapshotFrame } from './snapshotFrame';

/** Mirrors `VaultStatus` in src-tauri/src/lib.rs. */
export type VaultStatus =
  | { state: 'none' }
  /** `root` is the vault's canonical folder, which tells two vaults with one name apart. */
  | { state: 'open'; name: string; root: string; graphExclusions?: string[]; dailyNaming?: { folder: string; format: string } }
  | { state: 'error'; message: string };

/** Mirrors `VaultFile` in src-tauri/src/vault.rs. Paths are vault-relative with `/`. */
export interface VaultFile {
  path: string;
  kind: 'note' | 'base' | 'image' | 'attachment';
  /** File timestamps in Unix milliseconds; absent when unavailable. */
  created?: number;
  modified?: number;
  size?: number;
}

/** The app's own settings, kept in its config folder (src-tauri/src/settings.rs), never in the vault. */
export type Settings = Record<string, unknown>;

export const vaultStatus = () => invoke<VaultStatus>('vault_status');
// Project paths enter through a native picker. Webviews only submit registered IDs.
export const projectCatalog = (root: string) => invoke<ProjectCatalog>('project_catalog', { root });
export const projectChange = (root: string, revision: number, change: ProjectChange) =>
  invoke<ProjectCatalog>('project_change', { root, revision, change });
export const projectInventory = (root: string, project: string) => invoke<ProjectInventory>('project_inventory', { root, project });
export const projectDocument = (root: string, project: string, item: string) =>
  invoke<ProjectDocument>('project_document', { root, project, item });
export const projectReveal = (root: string, project: string, target: { item: string } | { source: string }) =>
  invoke<void>('project_reveal', { root, project, ...target });
export const projectContext = (root: string, query: ProjectQuery) => invoke<Record<string, unknown>>('project_context', { root, query });
export const projectTransfer = (root: string, request: ProjectTransfer) => invoke<ProjectPlan>('project_transfer', { root, request });
/** Shows the system's folder picker and opens the folder picked. `null` when the user cancels. */
export const pickVault = () => invoke<VaultStatus | null>('pick_vault');
export interface RecentVault { root: string; name: string }
export const recentVaults = () => invoke<RecentVault[]>('recent_vaults');
export const openRecentVault = (root: string) => invoke<VaultStatus>('open_recent_vault', { root });
export const createVault = (name: string) => invoke<VaultStatus | null>('create_vault', { name });
export const relocateVault = (root: string, name?: string) => invoke<boolean>('relocate_vault', { root, name });
export const listFiles = () => invoke<VaultFile[]>('list_files');
export const listFolders = () => invoke<string[]>('list_folders');
export const createFolder = (path: string, root: string) => invoke<void>('create_folder', { path, root });
export const readNote = (path: string, root?: string) => invoke<string>('read_note', { path, root });
export const readBase = (root: string, path: string) => invoke<string>('read_base', { root, path });
export const readCanvasText = (root: string, path: string) => invoke<string>('read_canvas_text', { root, path });
export const createBase = (root: string, path: string, text: string) => invoke<void>('create_base', { root, path, text });
export const writeBase = (root: string, path: string, text: string, expected: string) => invoke<void>('write_base', { root, path, text, expected });
export const writeNoteScoped = (root: string, path: string, text: string, expected: string) => invoke<void>('write_note_scoped', { root, path, text, expected });
export const readImage = (path: string) => invoke<ArrayBuffer>('read_image', { path });
export const revealFile = (root: string, path: string) => invoke<void>('reveal_file', { root, path });
export const openExternalUrl = (url: string) => invoke<void>('open_external_url', { url });

export interface StagedFileToken {
  id: string;
  batchId: string;
  originalName: string;
  size: number;
  sha256: string;
}

export interface CopiedAttachment {
  itemId: string;
  vaultPath: string;
  label: string;
  kind: VaultFile['kind'];
  size: number;
  sha256: string;
}

export interface CommitAttachmentsRequest {
  requestId: string;
  batchId: string;
  root: string;
  attachmentFolder: string;
  timestampPrefix: string;
  items: StagedFileToken[];
}

export const capturePickFiles = (batchId: string) => invoke<StagedFileToken[]>('capture_pick_files', { batchId });
export const captureStageFile = (batchId: string, name: string, bytes: Uint8Array) =>
  invoke<StagedFileToken>('capture_stage_file', { batchId, name, bytes: Array.from(bytes) });
export const captureDiscardBatch = (batchId: string) => invoke<void>('capture_discard_batch', { batchId });
export const captureCommitAttachments = (request: CommitAttachmentsRequest) =>
  invoke<CopiedAttachment[]>('capture_commit_attachments', { request });
export const captureMarkCommitted = (
  requestId: string,
  destinationPath: string,
  resultText: string,
  batchId?: string,
) => invoke<void>('capture_mark_committed', { requestId, batchId, destinationPath, resultText });
export const captureMarkFailed = (requestId: string, error: string) =>
  invoke<CopiedAttachment[]>('capture_mark_failed', { requestId, error });

export interface YoutubeEnrichment {
  title?: string;
  authorName?: string;
  thumbPath?: string;
}

/** Fetches YouTube oEmbed metadata and caches the thumbnail into `_attachments/thumbs/yt-<id>.jpg` on explicit capture save. */
export const captureEnrichYoutube = (input: string, root?: string) =>
  invoke<YoutubeEnrichment>('capture_enrich_youtube', { input, root });

export interface PendingInboxBatch {
  version: number;
  id: string;
  source: string;
  createdAtMs: number;
  text?: string;
  url?: string;
  urlTitle?: string;
  files: StagedFileToken[];
}

export interface QuickEntryPublishedState {
  vaultName?: string;
  vaultRoot?: string;
  vaultTags: string[];
  files: VaultFile[];
  todayIso: string;
}

export interface QuickEntrySubmissionPayload {
  requestId: string;
  batchId: string;
  text: string;
  url: string;
  urlTitle: string;
  mentions: { handle: string; path: string }[];
  destination: { kind: 'day'; dateIso: string } | { kind: 'note'; path: string };
  files: StagedFileToken[];
  pendingInboxId?: string;
}

export const showQuickEntry = () => invoke<void>('quick_entry_show');
export const hideQuickEntry = (restorePrevious = true) => invoke<void>('quick_entry_hide', { restorePrevious });
export const quickEntryState = () => invoke<unknown>('quick_entry_state');
export const quickEntryPublish = (state: QuickEntryPublishedState) => invoke<void>('quick_entry_publish', { state });
export const quickEntrySubmit = (payload: QuickEntrySubmissionPayload) => invoke<void>('quick_entry_submit', { payload });
export const captureListPending = () => invoke<PendingInboxBatch[]>('capture_list_pending');
export const captureAckPending = (batchId: string) => invoke<void>('capture_ack_pending', { batchId });
export const getGlobalCaptureShortcut = () => invoke<string>('get_global_capture_shortcut');
export const setGlobalCaptureShortcut = (shortcut: string) => invoke<string>('set_global_capture_shortcut', { shortcut });
export const beginHotkeyCapture = (leaseMs?: number) => invoke<number>('begin_hotkey_capture', { leaseMs });
export const endHotkeyCapture = (sessionId?: number) => invoke<void>('end_hotkey_capture', { sessionId });
export const onHotkeyCaptured = (cb: (payload: { sessionId: number; shortcut: string }) => void) =>
  listen<{ sessionId: number; shortcut: string }>('epizen://hotkey-captured', (event) => cb(event.payload));

export const onQuickEntryState = (fn: (state: unknown) => void) =>
  listen<unknown>('epizen://quick-entry-state', ({ payload }) => fn(payload));
export const onQuickEntryShown = (fn: () => void) => listen('epizen://quick-entry-shown', () => fn());
export const onQuickEntryFiles = (fn: (payload: unknown) => void) =>
  listen<unknown>('epizen://quick-entry-files', ({ payload }) => fn(payload));
export const onQuickEntrySubmit = (fn: (payload: QuickEntrySubmissionPayload) => void) =>
  listen<QuickEntrySubmissionPayload>('epizen://quick-entry-submit', ({ payload }) => fn(payload));
export const onCapturePending = (fn: (batch: PendingInboxBatch) => void) =>
  listen<PendingInboxBatch>('epizen://capture-pending', ({ payload }) => fn(payload));

export type ClipKind = 'note' | 'library';
export type ClipLibraryMedia = 'book' | 'film' | 'album' | 'podcast' | 'video';
export type ClipSource = 'inline' | 'clipboard';

export interface PendingClipRequest {
  version: number;
  id: string;
  createdAtMs: number;
  kind: ClipKind;
  media?: ClipLibraryMedia;
  folder?: string;
  title: string;
  source: ClipSource;
  content?: string;
  url?: string;
  open: boolean;
}

export interface CommitClipRequest {
  root: string;
  kind: ClipKind;
  media?: ClipLibraryMedia;
  folder?: string;
  title: string;
  content: string;
}

export interface CommittedClipNote {
  path: string;
  content: string;
  size: number;
}

export const clipListPending = () => invoke<PendingClipRequest[]>('clip_list_pending');
export const clipAckPending = (clipId: string) => invoke<void>('clip_ack_pending', { clipId });
export const clipReadClipboard = () => invoke<string | null>('clip_read_clipboard');
export const clipCommitNote = (request: CommitClipRequest) => invoke<CommittedClipNote>('clip_commit_note', { request });
export const onClipPending = (fn: (clip: PendingClipRequest) => void) =>
  listen<PendingClipRequest>('epizen://clip-pending', ({ payload }) => fn(payload));
export const revealFolder = (root: string, path: string) => invoke<void>('reveal_folder', { root, path });
const encodeIpcMeta = (value: unknown) => encodeURIComponent(JSON.stringify(value));

/** Saves a selected image without replacing any existing file, using raw binary IPC. */
export const saveExpensePhoto = (root: string, notePath: string, bytes: Uint8Array, folder?: string) =>
  invoke<string>('save_expense_photo', bytes, {
    headers: { 'x-epizen-meta': encodeIpcMeta({ root, notePath, ...(folder !== undefined ? { folder } : {}) }) },
  });

/** Returns the new vault-relative image path. The note edit is handled by the active editor. */
export const savePastedImage = (root: string, notePath: string, bytes: Uint8Array, folder?: string) =>
  invoke<string>('save_pasted_image', bytes, {
    headers: { 'x-epizen-meta': encodeIpcMeta({ root, notePath, ...(folder !== undefined ? { folder } : {}) }) },
  });
export const openVaultImage = (root: string, path: string) => invoke<void>('open_vault_image', { root, path });
export const trashPastedImage = (root: string, path: string) => invoke<void>('trash_pasted_image', { root, path });

/** Mirrors `NoteText` in src-tauri/src/vault.rs. */
export interface NoteText {
  path: string;
  text: string;
}

/** Mirrors `NoteNavMeta` in src-tauri/src/vault_index.rs. */
export interface NoteNavMeta {
  path: string;
  modified: number;
  size: number;
  title?: string;
  fmCreatedMs?: number;
  fmCreatedDay?: string;
  excerpt: string;
  rawCover?: string;
  tags: string[];
  fmTagCount: number;
  props: [string, string][];
  tasksTotal: number;
  tasksOpen: number;
}

export interface VaultSnapshot { files: VaultFile[]; folders: string[]; notes: NoteText[] }
export interface WorkspaceBootstrap {
  status: VaultStatus;
  settings: Settings;
  files: VaultFile[];
  folders: string[];
  notes: NoteText[];
  hydrated: boolean;
  navIndex?: NoteNavMeta[];
  navIndexMap?: Map<string, NoteNavMeta>;
}

const isBinaryBuffer = (value: unknown): value is ArrayBuffer =>
  value instanceof ArrayBuffer || ArrayBuffer.isView(value);

const toArrayBuffer = (value: ArrayBuffer | ArrayBufferView): ArrayBuffer => {
  if (value instanceof ArrayBuffer) return value;
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
};

export const readVaultSnapshot = async (root: string): Promise<VaultSnapshot> => {
  const raw = await invoke<ArrayBuffer | VaultSnapshot>('read_vault_snapshot', { root });
  if (isBinaryBuffer(raw)) {
    const { meta, notes } = decodeSnapshotFrame<{ files: VaultFile[]; folders: string[] }>(toArrayBuffer(raw));
    return { files: meta.files, folders: meta.folders, notes };
  }
  return raw;
};

export const bootstrapWorkspace = async (): Promise<WorkspaceBootstrap | undefined> => {
  const raw = await invoke<ArrayBuffer | WorkspaceBootstrap | undefined>('bootstrap_workspace');
  if (!raw) return undefined;
  if (isBinaryBuffer(raw)) {
    const { meta, notes, navIndexMap } = decodeSnapshotFrame<Omit<WorkspaceBootstrap, 'notes'>>(toArrayBuffer(raw));
    const navIndex = meta.navIndex ? meta.navIndex.map(normalizeRawNavMeta) : undefined;
    return {
      ...meta,
      ...(navIndex ? { navIndex } : {}),
      ...(navIndexMap ? { navIndexMap } : {}),
      notes,
    };
  }
  return raw.navIndex ? { ...raw, navIndex: raw.navIndex.map(normalizeRawNavMeta) } : raw;
};

export interface VaultHydrationPayload {
  notes: NoteText[];
  navIndexMap?: Map<string, NoteNavMeta>;
}

export const readVaultHydrationBinary = async (
  root: string,
  exclude: string[] = [],
): Promise<VaultHydrationPayload> => {
  const raw = await invoke<ArrayBuffer | NoteText[]>('read_vault_notes_binary', { root, exclude });
  if (isBinaryBuffer(raw)) {
    const { notes, navIndexMap } = decodeSnapshotFrame<Record<string, never>>(toArrayBuffer(raw));
    return navIndexMap ? { notes, navIndexMap } : { notes };
  }
  return { notes: raw };
};

export const readVaultNotesBinary = async (root: string, exclude: string[] = []): Promise<NoteText[]> =>
  (await readVaultHydrationBinary(root, exclude)).notes;

const normalizeRawNavMeta = (raw: Partial<NoteNavMeta> & { path: string }): NoteNavMeta => ({
  path: raw.path,
  modified: raw.modified ?? 0,
  size: raw.size ?? 0,
  ...(raw.title !== undefined ? { title: raw.title } : {}),
  ...(raw.fmCreatedMs !== undefined ? { fmCreatedMs: raw.fmCreatedMs } : {}),
  ...(raw.fmCreatedDay !== undefined ? { fmCreatedDay: raw.fmCreatedDay } : {}),
  excerpt: raw.excerpt ?? '',
  ...(raw.rawCover !== undefined ? { rawCover: raw.rawCover } : {}),
  tags: raw.tags ?? [],
  fmTagCount: raw.fmTagCount ?? 0,
  props: raw.props ?? [],
  tasksTotal: raw.tasksTotal ?? 0,
  tasksOpen: raw.tasksOpen ?? 0,
});

export const readVaultNavIndex = async (root: string): Promise<NoteNavMeta[]> => {
  const raw = await invoke<ArrayBuffer | (Partial<NoteNavMeta> & { path: string })[]>('read_vault_nav_index', { root });
  if (isBinaryBuffer(raw)) {
    return Array.from(decodeNavIndexBinary(new Uint8Array(toArrayBuffer(raw))).values());
  }
  return raw.map(normalizeRawNavMeta);
};

export const updateNavIndexEntries = (
  root: string,
  upserts: NoteNavMeta[],
  removed: string[] = [],
) => invoke<void>('update_nav_index_entries', { root, upserts, removed });

/** Every note's text in one call. A note that isn't UTF-8 text is left out. */
export const readAllNotes = () => invoke<NoteText[]>('read_all_notes');
/** Reads only requested paths (or notes matching case-insensitive needles) without full-vault IPC. */
export const readNotesBatch = (
  paths: string[],
  root?: string,
  options?: { needles?: string[]; alwaysInclude?: string[] },
) => invoke<NoteText[]>('read_notes_batch', {
  paths,
  root,
  needles: options?.needles,
  alwaysInclude: options?.alwaysInclude,
});

// The note writes go through src-tauri/src/vault.rs: a new note never replaces a file, and
// a note's text is replaced only while it still holds `expected`. Covers are saved separately below.
export const createNote = (path: string, text: string, root?: string) => invoke<void>('create_note', { path, text, root });
export interface NoteEdit { path: string; expected: string; text: string }
/** Renames the file and conditionally updates its incoming links, rolling back on a conflict. */
export const renameNote = (path: string, destination: string, expected: string, edits: NoteEdit[], root: string) => invoke<void>('rename_note', { path, destination, expected, edits, root });
export const revealNote = (path: string) => invoke<void>('reveal_note', { path });
export const trashNote = (path: string, expected: string, root?: string) => invoke<string>('trash_note', { path, expected, root });
export const trashNoteWithEdits = (root: string, path: string, expected: string, edits: NoteEdit[]) =>
  invoke<string>('trash_note_with_edits', { root, path, expected, edits });
export const writeNote = (path: string, text: string, expected: string, root?: string) =>
  invoke<void>('write_note', { path, text, expected, root });

// The library's lookups (src-tauri/src/net.rs): https only, to MusicBrainz, the Cover Art Archive,
// iTunes and Open Library. Anything else is refused there. Nothing goes out unless the user searches.
export const lookupJson = (url: string) => invoke<unknown>('lookup_json', { url });
/** A cover to show in the search results; nothing is saved. */
export const lookupImage = (url: string) => invoke<ArrayBuffer>('lookup_image', { url });
/** Saves a cover as a new image in the vault, never over a file. Returns the path it got (its extension is what the image is). */
export const fetchImageIntoVault = (url: string, path: string, root?: string) => invoke<string>('fetch_image_into_vault', { url, path, root });
export const saveMediaCover = (root: string, path: string, bytes: Uint8Array) =>
  invoke<string>('save_media_cover', bytes, {
    headers: { 'x-epizen-meta': encodeIpcMeta({ root, path }) },
  });

export const getSettings = () => invoke<Settings>('get_settings');
/** Merges by top-level key; `null` removes a key. Returns every setting. */
export const updateSettings = (patch: Settings) => invoke<Settings>('update_settings', { patch });
export const getRewardSettings = (root: string) => invoke<unknown>('reward_settings', { root });
export const saveRewardSettings = (root: string, expectedRevision: number, value: unknown) => invoke<number>('save_reward_settings', { root, expectedRevision, value });

// Connector writes and Language review. Credentials are stored by the backend in macOS Keychain.
export interface AssistantModelEntry {
  id: string;
  label: string;
}
export interface AssistantModelsCatalog {
  provider: 'openai' | 'codex';
  source: 'codex-cache' | 'curated' | 'fixture';
  models: AssistantModelEntry[];
  cacheAgeSeconds?: number;
  stale: boolean;
}
export const assistantConnection = (provider: 'openai' | 'codex' = 'openai') => invoke<{ configured: boolean }>('assistant_connection', { provider });
export const assistantModels = (provider: 'openai' | 'codex' = 'openai') => invoke<AssistantModelsCatalog>('assistant_models', { provider });
export const assistantReadNote = (root: string, path: string) => invoke<string>('assistant_read_note', { root, path });
export const assistantPrepareCover = (action: { id: string; root: string; note: string; path: string; url: string }) => invoke<string>('assistant_prepare_cover', { action });
export const assistantApplyNote = (action: { id: string; root: string; path: string; before: string | null; after: string }) => invoke<string>('assistant_apply_note', { action });
export const assistantApplyCalendar = (action: { id: string; root: string; calendar: string; title: string; start: number; end: number; notes?: string; timeZone?: string; avoidConflicts?: boolean }) => invoke<string>('assistant_apply_calendar', { action });
export const exportMarkdown = (name: string, text: string) => invoke<string | null>('export_markdown', { name, text });
export const setAssistantKey = (key: string | null) => invoke<{ configured: boolean }>('assistant_set_key', { key });
async function assistantRequest<T>(command: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () => { void invoke('assistant_cancel', { requestId }).catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try { const result = await invoke<T>(command, { ...args, requestId }); signal?.throwIfAborted(); return result; }
  finally { signal?.removeEventListener('abort', cancel); }
}
export const assistantRespond = (request: { provider?: 'openai' | 'codex'; model: string; effort?: 'default' | 'low' | 'medium' | 'high' | 'xhigh'; instructions: string; input: Record<string, unknown>[]; tools: Record<string, unknown>[] }, signal?: AbortSignal) => assistantRequest<unknown>('assistant_respond', { request }, signal);
export const assistantTranscribe = async (
  audio: Uint8Array,
  mime: string,
  signal?: AbortSignal,
  provider: 'openai' | 'codex' = 'openai',
  voice?: VoiceSettings,
): Promise<string> => {
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () => { void invoke('assistant_cancel', { requestId }).catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await invoke<string>('assistant_transcribe', audio, {
      headers: {
        'x-epizen-meta': encodeIpcMeta({
          requestId,
          mime,
          provider,
          ...(voice ? { voice } : {}),
        }),
      },
    });
    signal?.throwIfAborted();
    return result;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
};
export const voiceConnection = (provider: VoiceProvider) => invoke<{ configured: boolean }>('voice_connection', { provider });
export const setVoiceKey = (provider: VoiceProvider, key: string | null) => invoke<void>('voice_set_key', { provider, key });
/**
 * Closing the window or quitting waits for the app: `handler` runs on each attempt and calls
 * `closeNow` when the editor's saves are done. Returns a function that stops listening.
 */
export async function guardClose(handler: () => void): Promise<() => void> {
  const stop = await listen('epizen://close-requested', handler);
  await invoke('guard_close', { on: true });
  // When the page stops listening (it unmounts, or a crash takes it down), closing works as usual again.
  return () => {
    stop();
    void invoke('guard_close', { on: false });
  };
}
export const closeNow = () => invoke<void>('close_now');

// The menu bar item and its panel (src-tauri/src/tray.rs). The main window publishes the timer
// for both, and gets the panel's buttons back as commands; the panel shows what was published.

/** The main window's timer, for the item's title and tooltip and for the panel (src/lib/tray.ts). */
export const publishTray = (status: { visible: boolean; clock: unknown; tooltip: string; panel: unknown }) => invoke<void>('tray_publish', { status });
/** In the main window: a command from one of the panel's buttons, unchecked. */
export const onTrayCommand = (handler: (command: unknown) => void) => listen<unknown>('epizen://tray-command', (event) => handler(event.payload));
/** In the main window: the round or rest it published has run out, though its own timers may be held back. */
export const onTimerDue = (handler: () => void) => listen('epizen://timer-due', handler);
/** In the main window: macOS woke from sleep or the system clock / time zone changed. */
export const onSystemWake = (handler: () => void) => listen('epizen://system-wake', handler);
export const prepareTimerNotifications = () => invoke<void>('prepare_timer_notifications');
export const openNotificationSettings = () => invoke<void>('open_notification_settings');
/** Posts a local macOS notification when a Pomodoro focus round or break ends. */
export const timerNotify = (title: string, subtitle: string, body: string, round?: number, preview = false) =>
  invoke<void>('timer_notify', { title, subtitle, body, round, preview });
export interface BreakResponse { action: 'start-break' | 'skip-break'; round: number }
export const takeBreakResponse = () => invoke<BreakResponse | null>('take_break_response');
export const onBreakResponse = (handle: () => void) => listen('epizen://break-response', handle);
/** In the panel: what the main window last published; `null` before it has. */
export const focusRecording = (sound: 'rain' | 'forest') => invoke<ArrayBuffer>('tray_recording', { sound });
/** What the panel shows, as last published; `null` before the main window has published. */
export const trayState = () => invoke<unknown>('tray_state');
export const onTrayState = (handler: (panel: unknown) => void) => listen<unknown>('epizen://tray-state', (event) => handler(event.payload));
/** The panel has just been shown: it refreshes, and the main window looks at the date again. */
export const onTrayShown = (handler: () => void) => listen('epizen://tray-shown', handler);
export const onTrayHidden = (handler: () => void) => listen('epizen://tray-hidden', handler);
export const trayCommand = (command: unknown) => invoke<void>('tray_command', { command });
/** Brings the main window to the front, and hides the panel. */
export const openMainWindow = (destination?: TrayDestination, scope?: string) => invoke<void>('tray_open_main', { destination, scope });
export const hideTray = () => invoke<void>('tray_hide');
/** Quits as ⌘Q does, after the editor's last save. */
export const quitApp = () => invoke<void>('tray_quit');

/** An item of the menu bar the page acts on (src-tauri/src/menu.rs). */
export type MenuItemId = 'open-vault' | 'manage-vaults' | 'new-vault' | `recent-vault:${string}` | 'open-graph' | 'open-local-graph' | 'new-folder' | 'reveal-current' | 'show-explorer' | 'recent-files' | 'search-files' | 'new-tab' | 'close-tab' | 'close-other-tabs' | 'left-sidebar' | 'right-sidebar' | 'collapse-folders' | 'new-note' | 'settings' | 'home' | 'library' | 'today';

/** Calls `handler` when one of those items is chosen. Returns a function that stops listening. */
export async function onMenu(handler: (item: MenuItemId) => void): Promise<() => void> {
  return listen<MenuItemId>('epizen://menu', (event) => handler(event.payload));
}


// Apple Calendar, through EventKit (src-tauri/src/calendar.rs). Nothing here touches the vault.
// Times are milliseconds since the epoch; an occurrence is an event's id and where it starts.

/** Mirrors `Access` in src-tauri/src/calendar.rs. */
export type CalendarAccess = 'unknown' | 'allowed' | 'denied';

/** Mirrors `CalendarInfo`. */
export interface CalendarInfo {
  source?: string;
  sourceId?: string;
  id: string;
  title: string;
  /** `#rrggbb`. */
  color: string;
  writable: boolean;
  /** Where the system puts a new event. */
  default: boolean;
}

/** Mirrors `Event`. */
export interface CalendarEvent {
  id: string;
  calendar: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  recurring?: boolean;
  seriesKey?: string;
  originalStart?: number;
  canEditFuture?: boolean;
  origin?: { calendar?: string; id: string; start: number };
  /** Where Senioro and Epizen put the task's words; the title is its category. */
  notes?: string | null;
  url?: string | null;
  writable: boolean;
}

export interface NewCalendarEvent {
  timeZone?: string;
  calendar: string;
  title: string;
  start: number;
  end: number;
  notes?: string;
  url?: string;
}

export type Occurrence = Pick<CalendarEvent, 'id' | 'start'> & Partial<Pick<CalendarEvent, 'calendar' | 'originalStart'>>;
export interface CalendarEventChange { start?: number; end?: number; title?: string; notes?: string; calendar?: string }
const occurrence = ({ id, start, calendar, originalStart }: Occurrence, future = false) => ({
  id, start, ...(calendar === undefined ? {} : { calendar }), ...(originalStart === undefined ? {} : { originalStart }), ...(future ? { future } : {}),
});

export const calendarAccess = () => invoke<CalendarAccess>('calendar_access');
/** Shows the system's prompt the first time, and resolves with the answer. */
export const onCalendarChanged = (handler: () => void) => listen('epizen://calendar-changed', handler);
export const requestCalendarAccess = () => invoke<CalendarAccess>('calendar_request_access');
export const listCalendars = (localOnly = false) => invoke<CalendarInfo[]>('calendar_list', { localOnly });
export const calendarCatalog = () => invoke<CalendarInfo[]>('calendar_catalog');
export const connectCalendar = (id: string, enabled: boolean) => invoke<void>('calendar_connect', { id, enabled });
export const calendarEvents = (from: number, to: number, localOnly = false) => invoke<CalendarEvent[]>('calendar_events', { from, to, localOnly });
export const calendarImportEvents = (from: number, to: number, calendarIds: string[]) =>
  invoke<CalendarEvent[]>('calendar_import_events', { from, to, calendarIds });
export const createEvent = (event: NewCalendarEvent) => invoke<CalendarEvent>('calendar_create', { event });
export const updateEvent = (at: Occurrence, change: CalendarEventChange, future?: boolean) =>
  invoke<CalendarEvent>('calendar_update', { at: occurrence(at, future), change });
export const deleteEvent = (at: Occurrence, future?: boolean) => invoke<void>('calendar_delete', { at: occurrence(at, future) });
/** System Settings, at Privacy & Security, Calendars. */
export const openCalendarSettings = (accounts = false) => invoke<void>('calendar_open_settings', { accounts });



export const applyAppearance = (background: [number, number, number]) => invoke<void>('apply_appearance', { background });
export const getAppearance = () => invoke<unknown>('get_appearance');
export const onAppearanceChanged = (handler: (value: unknown) => void) => listen<unknown>('epizen://appearance', ({ payload }) => handler(payload));

export interface Wallpaper { id: string; name: string; kind: 'gif' | 'video' | 'image'; url: string }
type StoredWallpaper = Omit<Wallpaper, 'url'> & { path: string };
const wallpaperMedia = ({ path, ...item }: StoredWallpaper): Wallpaper => ({ ...item, url: convertFileSrc(path) });
export const listWallpapers = async () => (await invoke<StoredWallpaper[]>('list_wallpapers')).map(wallpaperMedia);
export async function chooseWallpaper(): Promise<Wallpaper | undefined> {
  const item = await invoke<StoredWallpaper | null>('choose_wallpaper');
  return item ? wallpaperMedia(item) : undefined;
}
export const removeWallpaper = (id: string) => invoke<void>('remove_wallpaper', { id });

// An opt-in local agent session is tied to one open vault and the main window.
export const startAgentAccess = (root: string, scope: string) => invoke<void>('connector_start', { root, scope });
export const stopAgentAccess = (scope: string) => invoke<void>('connector_stop', { scope });
export const replyToAgent = (scope: string, serial: number, result: Record<string, unknown>) => invoke<void>('connector_reply', { scope, serial, result });
export type SetupAgentClientId = 'codex' | 'claude-desktop' | 'cursor';
export type SetupAgentProfile = 'default' | 'compact';
export type SetupAgentOutcome = 'configured' | 'already_configured' | 'replaced' | 'conflict';
export interface SetupAgentClientRequest {
  client: SetupAgentClientId;
  profile: SetupAgentProfile;
  replace?: boolean;
}
export interface SetupAgentClientResult {
  client: SetupAgentClientId;
  profile: SetupAgentProfile;
  outcome: SetupAgentOutcome;
  destination: string;
  summary: string;
  restartHint?: string;
  conflictDetail?: string;
  backupCreated?: boolean;
}
export const setupAgentClient = (request: SetupAgentClientRequest) =>
  invoke<SetupAgentClientResult>('connector_setup_client', { request });
export interface AgentRequest { scope: string; serial: number; tool: string; arguments: Record<string, unknown> }
export const onAgentRequest = (fn: (request: AgentRequest) => void) =>
  listen<AgentRequest>('epizen://agent-request', ({ payload }) => fn(payload));

// Separate scope and socket for the Mini. Only the envelope is shared.
export const startControl = (root: string, scope: string) => invoke<void>('control_start', { root, scope });
export const stopControl = (scope: string) => invoke<void>('control_stop', { scope });
export const replyControl = (scope: string, serial: number, result: Record<string, unknown>) => invoke<void>('control_reply', { scope, serial, result });
export const onControl = (fn: (request: AgentRequest) => void) =>
  listen<AgentRequest>('epizen://control-request', ({ payload }) => fn(payload));

export interface PlatformInfo {
  os: string;
  isMobile: boolean;
}

export interface MobileVaultLocation {
  id: string;
  label: string;
  path: string;
  kind: 'documents' | 'icloud' | 'app_data' | 'recent';
  exists: boolean;
  active: boolean;
}

export interface GitSyncStatus {
  connected: boolean;
  owner?: string | null;
  repo?: string | null;
  branch?: string | null;
  hasToken: boolean;
  lastCommitSha?: string | null;
  lastSyncAt?: string | null;
  conflicts: string[];
  pendingLocalChanges: number;
}

export interface GitSyncResult {
  pulled: number;
  pushed: number;
  deletedLocal: number;
  conflicts: string[];
  commitSha?: string | null;
  syncedAt: string;
  skipped?: string[];
  warnings?: string[];
}

export const platformInfo = () => invoke<PlatformInfo>('platform_info');
export const mobileVaultLocations = () => invoke<MobileVaultLocation[]>('mobile_vault_locations');
export const openMobileVault = (path: string) => invoke<VaultStatus>('open_mobile_vault', { path });
export const ensureMobileDefaultVault = () => invoke<VaultStatus>('ensure_mobile_default_vault');

export const gitSyncStatus = () => invoke<GitSyncStatus>('git_sync_status');
export const gitSyncConnect = (owner: string, repo: string, branch: string, token?: string) =>
  invoke<GitSyncStatus>('git_sync_connect', { owner, repo, branch, token: token || undefined });
export const gitSyncDisconnect = () => invoke<GitSyncStatus>('git_sync_disconnect');
export const gitSyncPull = () => invoke<GitSyncResult>('git_sync_pull');
export const gitSyncPush = (commitMessage?: string) =>
  invoke<GitSyncResult>('git_sync_push', { commitMessage: commitMessage || undefined });
export const gitSyncNow = (commitMessage?: string) =>
  invoke<GitSyncResult>('git_sync_now', { commitMessage: commitMessage || undefined });
