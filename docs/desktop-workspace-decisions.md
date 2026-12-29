# Desktop workspace decisions

The desktop workspace decisions were first recorded on 2026-12-12. Later records carry their own dates.

## Vault search

Use a workspace sidebar view and the existing query grammar shared with Graph. Filename is
the default scope in the sidebar and explicit content operators make wider searches
intentional. Quotes preserve literal case in sidebar search, irrespective of the Aa setting.
Only a submitted query or an opened result is recorded in the per-vault search history.
This supersedes the all-files modal and its combined implicit path and content match.
The existing Recent Files command and Graph query semantics keep their own entry points.

## Calendar occurrences

Use the provider's writable occurrence for moves, field edits and deletion. This supersedes
the recurring edit lock and manual Track this occurrence step. A change targets one date
unless the person opts into this and future occurrences for supported text edits or deletion.
Each delete confirmation starts with one occurrence selected. The original calendar, provider
identity and occurrence date distinguish blocks, including two on the same date.

Keep the existing daily Markdown focus ID for completion, minutes and steps. Only a first
check-in creates or binds a task. Store the pre-move ID and time as a lookup alias in the
existing calendar document so a provider move or detachment never requires rewriting a
note. The daily-note index resolves that task across dates and prevents importing it twice.
A failed write refreshes the provider view. Existing note conflict checks remain in force.

## Daily task visibility

Expose the same per-vault calendar-only category selection under Daily → Tasks. This
supersedes making people look under Calendar to hide Routine. The shared setting filters
daily lists and automatic imports by category, so another task from the same source can
stay visible. Selecting a category leaves calendar visibility and existing Markdown intact.

## Plugin shortcuts

Replace the lower Plugins grid with a compact strip at the top of each sidebar. Existing
destinations default to the left strip so they remain discoverable, with right and hidden
placement saved in per-vault display preferences. Placement leaves plugin enablement intact.
The command picker opens enabled destinations independently of their placement.

## Base properties

The column popover changes a Base’s display name and preferred editor type at the property
definition. Type is an Epizen presentation hint in the existing Base YAML. It supersedes
per-cell type switching and leaves existing row values alone. Cell editors commit a single
conditional frontmatter write. Ordinary string lists use tags and suggestions, while mixed
or nested values retain their YAML editor.

## Habit check-ins

The Habits page gives the selected date and check-in list the first visual priority, then
shows history and administration for the selected habit. Daily notes use the periodic
note’s Section component for habit check-ins and present streaks beside the rows. This
supersedes the repeated dashboard cards and hover-only daily streaks. Both views continue
to read and write the same habit entries in Markdown.

## ADR-0001 · Markdown vault boundary

Recorded 2026-12-14. In effect.

### Context

Epizen opens folders people can edit in Obsidian or a text editor. The workspace and Core
Plugins need to work with those same files while other apps can save changes independently.
[The original vault implementation](https://github.com/botsiti/epiZen/commit/b6d117aa5c97c90f38a45edd06f500aeca8e939a)
shows that Epizen opened, created and edited notes in place. This record describes the boundary
and rationale in use today.

### Decision

Use the selected folder's Markdown files as the source of truth for notes. The workspace calls
the [typed bridge](../src/lib/api.ts) and [Tauri commands](../src-tauri/src/lib.rs) to reach the
[Rust vault](../src-tauri/src/vault.rs). The vault validates paths against the canonical root,
creates files without replacing existing ones and checks expected contents during atomic saves.
The local connector's [accepted note changes](../src-tauri/src/assistant_writes.rs) use the same
vault operations. Epizen-managed preferences live in the separate
[app configuration directory](../src-tauri/src/settings.rs).

### Consequences

Notes stay readable and editable outside Epizen. Search and backlinks derive from the files.
Moving the vault carries the notes, while Epizen preferences live with app configuration.
An external edit can invalidate a pending save. Callers must handle conflicts and preserve
a recoverable draft. The `writes_a_note_only_over_the_text_it_expects` unit test exercises this
contract with a temporary note. The [demo-vault tests](../src-tauri/tests/demo_vault.rs) check
that feature writes touch only intended paths on disposable copies.

## ADR-0002 · Local automation control socket

Recorded 2026-12-15. Local scripts need access to a small set of workspace
actions without general note editing privileges. Opening a vault starts
`~/Library/Application Support/dev.epizen.desktop/control.sock` automatically.
There is no settings switch. The socket uses mode 0600, checks the peer UID
and bounds request and response sizes. It has its own scope, handlers and
`epizen://control-request` event, independent of `agent.sock`.

Each connection carries one newline-terminated JSON request. Send
`{"tool":"hello","arguments":{"version":1}}` and pass the returned scope
with subsequent `snapshot` and `press` requests. Switching vaults or quitting
ends the session. A conditional save already submitted may still finish.

Any process running as the same user can read displayed tasks, navigate
to Today, Week or Timer settings, operate timers and complete tasks.
Task actions use opaque revision tokens and fresh request IDs. Completion
also requires a two-second hold and an inactive task. The hold guards
against mistakes and provides no authentication. The workspace checks the
note contents before saving as in ADR-0001. The protocol exposes no note
paths, raw Markdown, arbitrary edits or general command execution.

## ADR-0003 · Markdown-authoritative focus history and midnight attribution

Recorded 2026-12-17. In effect.

### Context

Focus sessions previously duplicated logged history into `settings.json` (`timer.history`),
clamped midnight-crossing stretches at `23:59`, and created next-day duplicate tasks after
post-midnight pauses. Editing or deleting a logged duration in Markdown or task dialogs left
orphan time blocks and permanent ghost hours in Pomodoro statistics.

### Decision

1. **Daily-note Markdown is the sole authority for logged focus time (extending ADR-0001).**
   `settings.json` stores only transient runtime timer state (`session`, `rest`, `pendingBreak`,
   `pending`, `prefs`), never an independent session history. Legacy `timer.history` fields are
   ignored on load. Every consumer—daily totals, rollups, XP, Pomodoro statistics, menu bar,
   and local connectors—reads through one shared `effectiveTaskMinutes` rule where an explicit
   `[minutes::N]` (including `0`) wins over indented time blocks.
2. **Reconcile time-block edits atomically.** Reducing `[minutes::N]` trims indented blocks
   from the end; setting `0` removes all indented blocks under that task; `EditTask` exposes
   per-block edit and delete controls.
3. **Credit cross-midnight sessions to their starting civil day.** Uninterrupted stretches and
   post-midnight continuations stay bound to `session.task.day` using DST-safe epoch-duration
   math. Markdown keeps plain `HH:MM–HH:MM` syntax (`23:39–00:39`) for full Obsidian
   compatibility, while UI surfaces render `(+1)` for blocks ending past midnight.
4. **Guard against forgotten Stopwatches.** Running Stopwatches auto-pause at their last
   heartbeat on macOS sleep gaps, offer one-click Discard without touching Markdown, and prompt
   to log, trim, or discard when stopping sessions of three hours or longer.

## ADR-0004 · Portable Daily Captures, attachments and recovery receipts

Recorded 2026-12-17. In effect.

### Context

Users want to capture quick thoughts, web links and files (PDFs, images, documents) into Today's
daily note or an explicit project note without introducing a proprietary database or leaving notes
unreadable in Obsidian.

### Decision

Store captures as ordinary Markdown list items under a lazily created `### Captures` heading
(inserted before `### stream of consc`, or at a safe end when no stream heading exists). Each item
carries a visible `HH:mm` display prefix, an offset-aware canonical `[captured:: YYYY-MM-DDTHH:mm:ss±HH:MM]`
inline field frozen at send time, optional `#tags`, resolved `@mentions` (`[[Note|@Name]]`),
validated `http(s)` links without embedded credentials, and an Obsidian block ID (`^cap-...`).
Arbitrary captured prose is sanitized so pasted text cannot inject tasks, callouts, code fences,
HTML or unrequested links.

All vault writes remain inside `src-tauri/src/vault.rs` per ADR-0001. General file attachments
stream through a no-replace creator (`Vault::create_attachment_from_reader`) honoring the vault's
`attachmentLocation` preference (default `_attachments/YYYY-MM-DD-HHmm-slug.ext` with numeric
collision suffixes), bounded to 50 MiB per file, 100 MiB aggregate and 20 files per batch. Shared
`.md` and `.base` files are stored as inert `.md.txt` / `.base.txt` attachments so they cannot
inject rogue indexed notes. Multi-file batches use app-config staging and phase receipts
(`src-tauri/src/capture.rs`) so crashes or conditional-save conflicts preserve copied vault paths
and allow idempotent retry without duplicating files or resurrecting deleted lines.

### Consequences

Captures stay portable, human-readable Markdown with no sidecar index in the vault. Unrelated bytes,
BOMs and CRLF/LF endings are preserved. Notes with ambiguous duplicate `### Captures` headings,
mixed line endings or unclosed fences/comments refuse automatic edits until reviewed in source view.

## ADR-0005 · Live Daily Activity projection and explicit Library history

Recorded 2026-12-17. In effect.

### Context

A daily note should show what arrived, what was written and what was logged in Library on that
civil day without copying derived metadata into Markdown or inventing fake timestamps for older
date-only Library records.

### Decision

Project Daily Activity live from vault files, all five Library buckets (albums, films, books,
podcasts and videos), legacy daily media references (`**Listened:**` / `**Watched:**`) and
`### Captures` via pure `src/lib/dailyActivity.ts`. Group file timestamps by local civil day
(`calendarMoment`) rather than UTC ISO slicing, sort timed events newest-first by epoch
milliseconds (handling DST repeated hours accurately), and display date-only facts without a clock
(`time unknown` for assistive tech; never `00:00`). Exclude the viewed daily note, hidden paths and
vault exclusions before projecting, and gate Library metadata behind the Library plugin switch.
Support a read-only `Finished` fallback alongside legacy book `Finshed` while surfacing conflicts
in detail.

Separate adding a Library item from logging consumption: new Library creates default to **Add only**
with an offset-aware `addedAt` property, while **Log now** and MediaPage repeat logs append explicit
bullets under `### Activity` (`- Listened [at:: 2026-12-17T19:41:02-05:00] ^log-...`), updating the
matching scalar date compatibly and retaining any earlier distinct scalar date as honest date-only
history. `splitThoughts` keeps trailing `### Activity` separate from editable Thoughts.

### Consequences

Historical notes remain untouched and honest. Adding an item to a shelf no longer misreports it as
consumed that day, while repeat watches and listens can carry real timestamps and project accurately
into Daily Activity.

## ADR-0006 · macOS Quick Entry, Finder Services and capture deep link

Recorded 2026-12-17. In effect.

### Context

Users want fast capture from anywhere on macOS without relying on a background daemon or widening
the narrow `control.sock` protocol (ADR-0002). Native macOS Share extensions (`EpizenShare.appex`)
require Developer ID signing and an App Group container and are scoped as Phase 2.

### Decision

Ship Phase 1 capture entry points directly inside the macOS desktop app:

- An in-app Quick Entry composer accessible from Daily Activity (`+ Add`) and Commands (`⇧⌘P`).
- A dedicated compact floating Quick Entry window (`capture.html`) reachable from a user-configurable
  global Carbon hotkey (Settings → Hotkeys) and the menu bar tray panel, with native file drag-and-drop,
  theme following, draft retention on Escape and focus restoration to the prior app after dismiss/save.
- macOS AppKit `NSServices` (`Save to Epizen Today` in `Info.plist`) feeding `capture.rs`'s durable
  pending inbox queue (`capture-inbox/pending/`) for both warm delivery and cold-start draining.
- A reviewed `epizen://capture` deep link accepting only bounded `url` (`http(s)` without credentials),
  `title` and `text`, rejecting local file paths or unknown parameters and always opening Quick Entry
  for explicit confirmation before writing Markdown.

Leave `control.sock` (ADR-0002) unchanged. Keep `capture.rs`'s versioned staged inbox format stable
so a future Phase 2 Developer ID signed `EpizenShare.appex` can write the exact same envelope.

### Consequences

Capture works across macOS apps while Epizen is running without Accessibility permissions, without
background daemons and without compromising vault write boundaries. Untrusted deep links cannot
silently modify vault files.

## ADR-0007 · Token-efficient MCP operations and opt-in compact profile

Recorded 2026-12-17. In effect.

### Context

The v1 MCP connector exposed 5 public tools (`tools/list` = 2,909 characters) and returned full note
pages, unfiltered Library/Base listings, and default search excerpts even when an agent needed only
matching paths, one Markdown section, a week's media, or a single-day summary. Replacing the v1
surface immediately would break existing hosts configured against the bundled plugin.

### Decision

Keep the 5-tool v1 contract as the default launch mode and add all new token-efficient operations
(`note` outlines/targeted reads, `find`/`search` field projections, filtered/projected `base` and
`library` with revision-bound opaque cursors, `daily_digest`, `capture_to_daily`, `patch`/`batch`,
`set_row`/`add_row`, and `consumed_at` in `log_media`) on top of the shared typed operation registry.

Ship an opt-in `--profile compact` flag on `plugins/epizen/epizen.py` exposing three grouped tools
(`epizen_read`, `epizen_change`, `epizen_app`, `tools/list` = 1,278 characters, down 56.1%) with
concise per-operation help (`<= 400` wire characters). Require a positive `epizen_profile` handshake
bound to the vault session scope so an older app version fails closed instead of silently
masquerading as compact.

### Consequences

Existing MCP setups remain 100% compatible without migration, while hosts that opt into
`--profile compact` benefit from both cold schema savings and source-level read/filter reductions.
Automated Vitest and Python regression benchmarks freeze both v1 baselines and compact budgets.

## ADR-0008 · Scoped MCP live app control and independent grants

Recorded 2026-12-17. In effect.

### Context

Epizen has two local Unix sockets: `agent.sock` (opt-in session under Settings → Agent access) and
`control.sock` (automatic local automation under ADR-0002). Broadening MCP live navigation, search
focus, capture composer prefill, refresh and explicit timer control must never bypass a user's
Agent access permissions or silently fall back to `control.sock`.

### Decision

Extract pure typed intent validation (`src/lib/control/intents.ts`) covering `open` (default
`create: false`, refusing implicit note creation), `focus_search`, `show_capture` (prefill draft
only, never auto-saving), explicit `focus` timer transitions (requiring `confirm: true` for
`reset-cycle`), and scoped `refresh`.

Gate all live MCP controls behind an **independent Live app control toggle** in Settings → Agent
access (default off). Direct note writes do not imply live app control, and enabling live control
in Read only mode never allows vault writes. Route all MCP live commands exclusively through
`AgentAccessProvider` on `agent.sock`, leaving `control.sock` (ADR-0002) untouched.

### Consequences

Users can grant or revoke live workspace control independently of vault write permissions. Untrusted
or read-only MCP sessions cannot open arbitrary windows, create notes through navigation, or route
around disconnected Agent access.

## ADR-0009 · Revision-bound surgical patches, single-note batches and per-path draft protection

Recorded 2026-12-17. In effect.

### Context

Multi-step edits on long notes previously required paging through the whole document and rewriting
passages without a compact revision handle, and edit protection checked only the active tab's
`editingPath`, leaving background editing tabs, unsaved recovery views, and in-flight inline saves
less visible to the connector.

### Decision

Bind targeted reads (`note`), surgical edits (`patch`, `batch` up to 8 non-overlapping ops on one
note), and typed Base row edits (`set_row`) to a deterministic 16-character content revision (`rev`).
Validate all batch operations against the same revision, reject overlapping spans or stale
revisions with typed error codes (`stale_rev`, `editing`, `ambiguous`, etc.), and commit through
the existing conditional full-file atomic writer (`assistantApplyNote`) so untouched bytes,
frontmatter comments, callouts, wikilinks and line endings remain intact.

Extend `src/lib/saving.ts` with a per-path draft and in-flight save registry used by `NoteView`,
`NoteEditor` and `App.tsx` across all open tabs so MCP rejects writes to any dirty, editing,
unsaved or saving note with `code: "editing"` and never silently overwrites a user draft.

### Consequences

Surgical edits stay small on the wire, preserve ordinary Markdown fidelity, never clobber unsaved
editor drafts across tabs, and return minimal structured receipts (`{id, status, path, rev, line?, changed?}`).


## ADR-0010 · Validated `epizen://clip` deep-link route for Note and Library clips

Recorded 2026-12-19. In effect.

### Context

`epizen://capture` (ADR-0006) routes short links and notes into Quick Entry (`### Captures` bullets
in Today or an existing note). Browser clippers also produce full standalone Markdown notes with
YAML frontmatter — both general vault notes and Library entries under `Rating/` — that often exceed
ordinary URL query ceilings when clipping full articles.

### Decision

Add a strictly validated `epizen://clip` route alongside `epizen://capture`, preserving ADR-0006's
zero-silent-write security posture:

- **Explicit review before disk writes:** Incoming `epizen://clip` URIs are validated in Rust
  (`src-tauri/src/clip.rs`), durably enqueued under `clip-inbox/pending/` for warm or cold-start
  delivery, and surfaced in a compact **Review web clip** dialog in the main window (`⌘↵` / `Enter`
  to save, `Esc` to discard with zero vault writes).
- **Exact query parameter whitelist** (duplicate, unknown, or local parameters such as `file`,
  `files`, `path`, `attachment`, `command`, `vault` are rejected; credentials, ports, URL paths,
  and fragments are rejected):
  - `kind` *(required)*: `note` or `library`.
  - `media` *(required for `library`, forbidden for `note`)*: `book` (`books`) → `Rating/books`,
    `film` (`films`, `kino`) → `Rating/kino`, `album` (`albums`, `music`) → `Rating/music`,
    `podcast` (`podcasts`) → `Rating/podcasts`, `video` (`videos`, `youtube`) → `Rating/youtube`
    (matching `src/lib/library.ts`).
  - `folder` *(optional for `note`, forbidden for `library`)*: vault-relative folder (`<= 240`
    UTF-8 bytes, max depth 8); rejects leading/trailing `/`, empty segments, `..`, `.`, hidden
    dot-segments (`.git`, `.epizen`), `\`, `:`, NUL/control characters, forbidden path characters,
    and reserved system names. Defaults to Epizen's configured new-note folder or vault root.
  - `title` *(required)*: single-line title (`<= 200` UTF-8 bytes), deterministically sanitized to a
    safe `.md` stem (`<= 120` chars, stripping trailing `.md`, leading dots, and forbidden/wikilink
    characters).
  - `source` *(optional, default `inline`)*: `inline` or `clipboard`.
  - `content` *(required when `source=inline`, forbidden when `source=clipboard`)*: inline Markdown
    (`<= 24 KiB` decoded UTF-8, no NUL or non-whitespace control characters).
  - `url` *(optional)*: `http://` or `https://` source attribution URL without credentials
    (`<= 4096` bytes).
  - `open` *(optional, default `1`)*: `1`/`true` opens the created note immediately after saving;
    `0`/`false` saves quietly with an **Open** action in the confirmation toast.
- **Byte ceilings & clipboard handoff:** Raw `epizen://clip` URIs are capped at `64 KiB` (`65,536`
  bytes); inline `content` is capped at `24 KiB` (`24,576` bytes). For longer full-article or
  Library clips, callers copy full Markdown to the clipboard and dispatch `source=clipboard`; the
  review dialog loads clipboard UTF-8 text (capped at `512 KiB` / `524,288` bytes) for inspection
  before saving.
- **Defense-in-depth atomic vault creation:** On confirmation, `clip_commit_note` re-validates all
  parameters in Rust, rejects symbolic links anywhere along the destination folder chain, and creates
  the note atomically via `Vault::create_note` (`create_new`), deduplicating collisions
  (`Title.md` → `Title (2).md`, up to 1,000 attempts) so existing vault notes are never overwritten.
  The frontend immediately updates `VaultIndex` / Library state via `upsertVaultFile`.

### Consequences

Browser clippers can deliver 1-step full Note and Library clips of arbitrary article length without
truncating URLs, without a Native Messaging daemon, and without allowing untrusted webpages to
write silently into the vault.


## ADR-0011 · Heading wikilinks, dynamic frontmatter relationships and Neighborhood Mode

Recorded 2026-12-20. In effect.

### Context

Notes in a plain-Markdown vault often link to specific sections of long reference notes
(`[[Note#Heading]]`, `[[#Heading]]`) and express typed connections in YAML frontmatter
(`belongs_to`, `related_to`, `influenced_by`, or arbitrary custom properties). Resolving
those links safely requires protecting note titles that legitimately contain `#` (such as
`C# Notes.md`), avoiding mid-typing cross-note rewrites, and keeping every vault projection
incrementally updated per edited file without reintroducing O(N) full-vault rescans.

### Decision

1. **Canonical heading wikilinks (`src/lib/headingLinks.ts`):**
   - **Title-wins `#` rule:** When resolving `[[Target]]`, try resolving the entire destination
     as a file first; only split right-to-left on `#` if the left side resolves to a file (or
     when the link begins with `#` for a same-note heading).
   - **Loose heading keys:** `headingLinkKey` normalizes Unicode and ignores case, punctuation,
     emoji, and extra whitespace so `[[Meditations#on anger]]` matches `## 🏛 On Anger!`.
   - **Incremental heading cache:** `createHeadingIndex` caches headings per note path inside
     `VaultIndex` and preserves reference identity when an edit does not change headings.
   - **Settled heading-rename rewrites:** The editor snapshots initial headings on open and never
     rewrites other notes during typing or autosave. Only after leaving/closing the editor once
     saves settle, if exactly one heading changed key in place (same heading count, old key gone,
     new key present), incoming backlinking notes are updated through Epizen's conditional write
     path (`readNote` + `writeNoteScoped` via `serializeByPath`).
2. **Zero-config dynamic frontmatter relationships (`src/lib/relationships.ts`):**
   - Any non-internal YAML frontmatter property (excluding `_`-prefixed keys) whose string or
     string-array value contains `[[wikilinks]]` becomes a typed outgoing relationship edge.
   - Canonical inverse pairs (`belongs_to` ↔ `has`, `parent` ↔ `children`, `related_to` ↔
     `related_to`, `influenced_by` ↔ `influences`) and readable custom-field inverses
     (`Referenced by · <Field>`) are computed incrementally in O(1) per edited note.
   - Relationship edits from the UI update only the target YAML property atomically while
     preserving all other properties, comments, and body Markdown.
3. **Neighborhood Mode (`src/components/neighborhood/NeighborhoodPanel.tsx`):**
   - Accessible from the command palette, `⇧⌘N`, and the right sidebar header.
   - Pins a center note with a back-navigable pivot trail (`⌥←`), groups outgoing relationships,
     automatic inverses, body backlinks, and body outgoing links while preserving multi-group
     membership, and separates plain-click / `Enter` preview (center stays fixed) from
     `⌘+Click` / `⌘+Enter` pivoting.

### Consequences

Heading links, typed frontmatter graphs, and local neighborhood browsing all remain ordinary
Obsidian-compatible Markdown with zero sidecar databases, zero full-vault keystroke rescans,
and conflict-checked writes.

## Knowledge Triage Inbox (`⌘E`) & Inline Synthesis (`⇧⌘K`)

- **Triage Inbox shortcut reuse without conflict:** On note views, `⌘E` continues to toggle reading/editing mode. While the Knowledge Triage Inbox view is active, `useShortcuts` defers `⌘E` to `TriageInbox`, where `⌘E` marks the selected capture (`[triaged:: true]`) or note (`_organized: true`) organized and immediately auto-advances selection with a 6-second Undo toast.
- **Inline Synthesis shortcut choice (`⇧⌘K`) & minimalist bulb trigger:** `⌘K` is already owned by CodeMirror's Markdown link insertion command (`MARKDOWN_KEYS` in `src/components/workspace/markdownKeys.ts`). Synthesis therefore binds `⇧⌘K` (`Shift+Cmd+K`), Command Palette (`⇧⌘P` → `Inline Synthesis`), and a quiet borderless minimalist bulb icon (`SynthesisIcon` / `SynthesisTrigger`) rendered beside `NoteViewToggle` across Daily Notes (both dashboard and plain), Weekly/Monthly Notes, Library Notes, Language Notes, and regular Markdown notes.
- **Preview-first & read-only AI transport:** Inline Synthesis calls Epizen's structured read-only `propose_note_synthesis` tool through `assistant_respond` (supporting both Codex CLI and OpenAI Keychain credentials), returns a calm setup hint linking directly to `Settings → Synthesis` when unconfigured, and never overwrites note prose until the user explicitly chooses Insert at cursor, Append section, Create Evergreen note (auto-linked back via `related_to`), Copy, or Discard.
- **Modular Synthesis Core Plugin (`synthesis`):** Synthesis is registered as a first-class per-vault Core Plugin in `src/lib/builtins/synthesis.ts` / `src/lib/pluginCatalog.ts` with dedicated `Settings → Synthesis` controls (`SynthesisSettings.tsx`). Existing configured vaults retain Synthesis enabled by default while new vaults stay Markdown-only. AI provider credentials (`codex` / `openai` / `offline`, model, reasoning effort, API key) stay synced with `vaultReviewSettings`, alongside per-vault `SynthesisSettings` (`maxTokens`, `defaultPreset`, `showCornerIcon`). Disabling the plugin hides the trigger, disables `⇧⌘K` and Command Palette entries, and mounts nothing.

## ADR-0012 · Incremental async Live Preview indexing, lazy self-note handles and delta-synced search worker

Recorded 2026-12-29. In effect.

### Context

Large Markdown notes (5k–10k lines) and large vaults (5k–10k notes) exposed three main-thread bottlenecks on macOS WebKit:

1. Background Lezer syntax-tree extensions (`docChanged === false`) triggered full-document `buildPreviewIndex` rebuilds with `lastDirtyWindow: null`, cascading full decoration rebuilds across `richBlockField`, `mermaidPreviewField` and `tablePreviewField`.
2. Visible WikiLinks and local Markdown links caused `livePreviewPlugin` (and callout/table inline renderers) to flatten CodeMirror's `Text` rope via `state.doc.toString()` and scan `index.blocks` linearly on every keystroke, caret move and scroll frame, while re-parsing headings and block IDs synchronously on edits.
3. Persistent search worker synchronization (`ensureSyncedWorker`) looped over every vault file and computed character-by-character signatures on the main thread after each search keystroke, even when `files`, `texts` and `extra` references had not changed.

### Decision

1. **Incremental suffix indexing for `docChanged === false` tree growth (`src/components/editor/previewIndex.ts`):**
   - Track the indexed tree frontier (`indexedTreeTo`) and span buckets (`codeSpans`, `htmlCommentSpans`, `obsidianCommentSpans`) on `PreviewIndex`.
   - On async Lezer tree growth, return the previous index in O(1) for post-edit catch-up within `indexedTreeTo` (or when `bodyTree` already covers the document), and otherwise expand a safe container window across any crossing block/comment/table at the frontier, classify only the newly parsed suffix, splice prefix/window/suffix arrays, and emit a bounded `lastDirtyWindow` so downstream fields patch only the newly parsed range.
2. **Revision-keyed lazy `SelfDocHandle` and O(log N) visible-range lookups (`src/lib/noteLinkAdapters.ts`, `src/components/editor/previewIndex.ts`, `livePreview.ts`, `richBlocks.ts`, `liveTables.ts`, `livePreviewRenderer.ts`, `Editor.tsx`):**
   - Maintain a monotonic `docRevision` (incremented only on `docChanged`) and lazy, incrementally updated self-note heading and `^block-id` caches directly on `PreviewIndex` without flattening `Text` via `doc.toString()`.
   - Pass a lazy `SelfDocHandle` (`string | SelfDocHandle` for backward compatibility) across live-preview link adapters so external and whole-note links never materialize self text, full-note self anchors read the cached revision index in O(1), and slice-mode `overlaySelfDoc` memoizes by revision.
   - Replace linear `index.blocks` scans in `livePreview.ts` with binary search (`findOverlappingBlockRange`) over `view.visibleRanges`.
3. **O(1) snapshot short-circuit and monotonic vault-delta sync in `searchWorkerClient.ts`:**
   - Remove main-thread character-by-character `textSignature` hashing.
   - Short-circuit `ensureSyncedWorker` in O(1) when `files`, `texts` and `extra` references (or empty extra maps) are unchanged, checking only exclusions.
   - Use `getFilesDelta` and `getTextMapDelta` (`src/lib/vaultDelta.ts`) to sync only mutated metadata, text and extra entries in O(K), falling back to pointer/value reconciliation on structural adds/deletes or missing delta chains, and cleanly re-initializing on worker error, timeout or vault switch.

### Consequences

Scrolling, caret movement and visible link decoration stay O(visible viewport + log N), localized edits re-parse only the touched container window with lightweight offset shifts (and zero full-doc rope flattening), and search typing stays O(1) on unchanged snapshots or O(changed entries) via vault deltas without introducing databases, sidecars or changes to Markdown file format. All three optimizations are purely derived in-memory caches and remain independently revertible without affecting vault files.
