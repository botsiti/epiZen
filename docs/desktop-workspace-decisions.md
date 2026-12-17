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
