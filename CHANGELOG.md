# Changelog

Each delivered version has a matching [GitHub Release](https://github.com/botsiti/epiZen/releases)
with its app archive and validation notes.

## 0.45.0

Year in review shows monthly check-in averages as colored numbers. Open View more
under Time by category to compare durations and shares of the year’s focus time.
[Year in review details](releases/0.45.0.md)

## 0.44.1

Markdown files now update during continuous typing and when Epizen loses focus.
A failed save keeps the draft open even after repeated quit requests.
[Autosave and recovery](releases/0.44.1.md)

## 0.44.0

Paste screenshots with ⌘V. Resize them by dragging the corner or use the image menu
to choose a preset, reset, copy, open, reveal or remove an image.

Year in review opens with an average Wheel of Life and a month-by-month comparison.

See project tasks in Calendar, open the project from a due date and track progress
across Gallery, List and Board. Life and Business share one resizable sidebar.
Use ⌘+ and ⌘− for interface zoom or customize fonts in Appearance. Linked folders
on supported drives now survive a remount. [Full release notes](releases/0.44.0.md)

## 0.43.0

The right sidebar now has a searchable [Outline](releases/0.43.0.md). Fold sections,
jump to a heading and follow your place in the note as you read or edit.

## 0.42.0

Business opens in the visible window with Liquid Glass, wallpapers and ambient motion.
Start a project without a folder, move projects on a board and schedule private tasks
with a weekly calendar. Search across projects and tasks with ⌘K. Find text inside a linked
document and turn a selection into a task. Review competing changes without losing a draft.
[Business guide](docs/business-workspace.md) · [Compatibility and release notes](releases/0.42.0.md)

## 0.41.0

Review the year from Home, Summaries or Statistics. Compare Wheel of Life ratings and comments
month by month, edit every sphere together and see weekly metrics at a glance. Customize the
editing toolbar, highlight selections with per-color shortcuts, and rename notes inline.
The Library picker uses the day it was opened and reuses artwork while saving albums.

[Full release notes](releases/0.41.0.md)

## 0.40.0

Life and Business share one workspace switch. Link local projects and files, organize work
by business and status, review agent instructions and transfer skills or plugin bundles
without overwriting existing files. The connector can read shared briefs and individually
approved documents. Navigator creation-date filters now follow Mac time zone changes.
The main screens and daily dashboards open as soon as their local code loads.

## 0.39.0

Control-3 collapses folders in all three sidebar layouts. Life spheres adds a Progress view
beside Balance on Home and Quests. The desktop refresh also improves keyboard navigation,
date selection, Calendar controls, Library scrolling, English practice and large-vault indexing.
New categories survive an earlier XP save and pinned daily notes keep their calendar links
when moved. The Markdown format is unchanged.

## 0.38.0 — 2026-12-26

Introduces the `⌘ + Hover` interactive floating Note Editor popover (and `⌥⌘P` keyboard peek)
across all 14 wikilink surfaces, Source mode, and sidebar notes with depth-2 nesting,
`[[Note#Heading]]` and `[[Note#^block-id]]` jumps, and floating `⤢` expand-to-tab with lossless
draft, cursor, and scroll handoff.

Adds Calendar day hover previews and the editorial `DayCreationsView` workspace tab (`⌘⇧Click`
or `⌥Click`) backed by a shared `O(1)` incremental creation-date index with frontmatter,
older-`mtime` rescue, git-clone burst collapsing, timezone parity, mini-calendar micro-dot
cues, and `Browse in Navigator` handoff.

Upgrades the left rail with the Core Notebook Navigator (`Classic Tree` default, `Single-Pane`,
and `Dual-Pane` modes), decoupled sidebar widths, calm preview cards with `epizen-media://`
thumbnails, hierarchical `#tags`, Pinned/Shortcuts/Recent in `settings.json`, inline
`#tag`/`.prop`/`@c:YYYY-MM-DD`/`has:task` filtering, spatial keyboard navigation, a Rust
`NoteNavMeta` outside-vault stamp cache (`EZB2` binary IPC), a zero-dependency prefix-sum
virtualizer, and an upgraded `MobileNotesBrowser`.

Ships 39 safety hardening fixes across Rust UTF-8 boundary slicing, Tauri v2 nav-index ACLs,
`VaultSlot` lock ordering, symlink-safe `write_note`, lossless hover/mobile saves, and macOS
`codesign -dvvv` verification, alongside 10×–100× performance gains on 10k-note vaults and
10k-line notes (95× faster autosave, 9.0× faster cold Phase A, 9.3×–15.2× faster Live Preview
typing, 64.7× faster Reading Mode, 14.2× faster cold `tag:` search, 1,169× fewer wasted
Navigator re-renders, 0 drag IPC writes, and 3.2× smaller eager CSS / -716 kB eager JS).
[Release notes](releases/0.38.0.md).

## 0.37.0 — 2026-12-26

Upgrades macOS Calendar permission and recovery with one-click `Allow calendars` and direct
`Open Calendar Settings` routing, preserves existing calendar selections across denied or
declined prompts, emits `epizen://calendar-changed` immediately on grant for instant UI and
daily-import auto-recovery with persistent banner dismissal, and adds an env-driven
`npm run build:mac` helper for signed local macOS builds.

Adds safe cross-calendar EventKit and `Epizen · Personal` event/task moves with rollback and
`EventOrigin` persistence, a Calendar switcher in `Edit task` and `Edit event` with safe
one-click `Move to <calendar>` suggestions, custom `<Select>` migrations across Calendar
controls, and per-vault many-to-one Task category to calendar mapping in `Settings -> Calendar`
with automatic rename and archive reconciliation.
[Release notes](releases/0.37.0.md).

## 0.36.0 — 2026-12-25

Brings full Live Preview editing parity with Reading mode across callout cards, horizontal
rules, ATX/Setext headings, nested blockquote rails, list hanging indents, clickable undoable
task checkboxes, fenced code surfaces, inline code pills, links, footnotes, YAML properties,
and standalone vault image embeds with incremental large-note optimization.

Upgrades Settings and daily workflow ergonomics with a collapsible Logged sessions dropdown
in Edit Task, a shared custom `<Select>` popover across the app paired with a minimalist
Settings rail, offline Codex CLI model discovery with Settings and panel-only inline Synthesis
model pickers, and a press-to-filter Hotkeys capture chip with native Global Quick Entry
suppression.

Adds 1-click MCP setup in `Settings -> Agent access` for Codex, Claude Desktop, and Cursor
alongside Copy fallback, with Compact and Default profile support, conflict confirmation,
private `0600` config backups, and atomic JSON writes.
[Release notes](releases/0.36.0.md).

## 0.35.0 — 2026-12-25

Upgrades the Library experience with multi-source album search (iTunes, MusicBrainz, and
Wikipedia), automatic Library folder templates on New Note, inline hero title/creator/year
editing, Activity row deletion with frontmatter date reconciliation, and a compact relogging
popover.

Adds automatic today-only Daily Note creation at launch and local midnight, serialized
expected-absent Git pulls, full linked-notes parity inside Library Thoughts, a unified
wikilink parser with table pipe escaping, `^block-id` extraction/rendering/backlinks/jumps,
and an Obsidian-style `[[Note^` inline block picker with safe block-ID insertion.

Extracts Synthesis into a modular Core Plugin with dedicated settings and a minimalist
corner bulb trigger across all note types (including Daily Notes), and replaces the
reading-mode Add table modal with a right-click `Insert -> Table` menu and Obsidian-style
live-preview GFM table editor.
[Release notes](releases/0.35.0.md).

## 0.34.0 — 2026-12-21

Introduces the Wisdom Layer across Markdown, graph navigation, and AI synthesis: managed
vault-root `AGENTS.md` auto-loading in compact MCP, native lazy Mermaid diagrams with
sanitized SVG rendering and live editor previews, heading wikilinks (`[[Note#Heading]]`)
with autocomplete and settled rename rewrites, dynamic frontmatter relationships with
automatic inverses, Neighborhood Mode, Knowledge Triage Inbox (`⌘E`) with Evergreen
promotion and Undo, and Inline Synthesis (`⇧⌘K`) over linked neighborhoods and periodic
reflections.

Adds iOS and Android v1 mobile apps on Tauri 2 with a touch-first Mobile Shell, pure-Rust
GitHub Git sync with conflict-safe recovery and truncated-tree protection, secure token
storage, and atomic cross-platform vault saves.

Hardens core security, vault integrity, timer accuracy, and 5,000-note scale speed with
per-path write locks, atomic creates, directory fsync barriers, BOM-safe YAML parsing,
window-scoped Tauri command ACLs, stricter CSP, daily-scoped Pomodoro long-break cycles,
shared parsed-note caching, and O(Δ) incremental vault indexes.
[Release notes](releases/0.34.0.md).

## 0.33.1 — 2026-12-20

Fixes a regression in Daily Notes where the summary `<textarea>` remained visible underneath
the static summary display after editing, so the summary now edits strictly in place.
[Release notes](releases/0.33.1.md).

## 0.33.0 — 2026-12-20

Daily Activity introduces a Shelf & Feed dashboard with share-kind classification, a serif
day summary, filter pills, lightbox previews, and inline item edit/delete with Undo.
YouTube captures can cache oEmbed metadata and thumbnails into `_attachments` with a
Settings toggle. Validated `epizen://clip` deep links support Note and Library clips.
Daily Notes add inline focus pause/finish controls and eliminate double vertical scrollbars,
and the menu bar popover replaces the clipped Sound label with a minimalist icon.
[Release notes](releases/0.33.0.md).

## 0.32.0 — 2026-12-18

Daily Activity shows captures, new notes and Library history. Quick Entry saves Markdown,
links and attachments from the workspace, a floating window, macOS Services or a reviewed
deep link. Library separates adding an item from logging each listen, watch or finish.

The local MCP connector adds targeted note reads, search projections, Base and Library
filters, daily digests and captures, conditional patches, single-note batches and row edits.
The three-tool compact profile and live app control are optional.
[Release notes](releases/0.32.0.md).

## 0.31.0 — 2026-12-17

Cross-midnight focus sessions credit cleanly to their starting day, Daily Note Markdown is
the sole authority for logged focus hours (eliminating phantom hours), Stopwatches add
sleep-gap pause and runaway-stop trim/discard UX, and typing in Daily Notes is instant.
Full-stack frontend and Rust/Tauri backend 10× speedups add incremental single-file vault
indexes and deltas, native `epizen-media://` macOS thumbnails cached outside the vault, raw
binary IPC uploads, two-phase lazy startup with binary snapshot framing, `spawn_blocking`
offload with `F_BARRIERFSYNC` and per-path write locks, cached settings/calendar, debounced
EventKit, bundled focus sound resources, and a 56% smaller release binary.
[Release notes](releases/0.31.0.md).

## 0.30.0 — 2026-12-14

Compare life spheres and character achievements, edit tier rewards, inspect weekly charts
and work directly from a folder. The optional local MCP connector ships with the app.
Spike has been removed. Language keeps its review and dictation settings.
[Release notes](releases/0.30.0.md).

## 0.29.0 — 2026-12-13

Daily tasks show the active focus timer. Pomodoro alerts reach Notification Center when
allowed, and focus sounds resume at the chosen volume. Hover or use the keyboard to see
habit streaks. Settings lists all 17 Core Plugins. [Release notes](releases/0.29.0.md).

## 0.28.0 — 2026-12-12

Search filenames from the sidebar, move a single repeating event with its tracking intact,
hide categories from daily tasks and choose where plugin shortcuts appear. Edit Base columns
and tags in place, check off habits from either view and find preferences in a redesigned
Settings directory. [Release notes](releases/0.28.0.md).

## 0.27.0 — 2026-12-11

Vault Search supports Obsidian query operators and embedded searches. Calendar can run on its
own and keep routine events out of daily task lists. Reading notes and resolving calendar
task links do less work in large vaults. Pomodoro alerts use macOS Notification Center. Calendar occurrences can be tracked individually, Statistics combines focus views and current-month habits use elapsed days. The macOS package supports Intel and Apple Silicon.
[Release notes](releases/0.27.0.md).

## 0.26.0 — 2026-12-08

Focus timer settings add configurable Pomodoro, short break and long break cycles, five break
melodies, break notifications, a menu-bar Relax/Skip/Exit completion screen and visual Pomodoro
statistics by period and category. Daily tasks gain a full-width redesigned Tasks tab with
indented Markdown subtasks, and the Language plugin adds a daily essay card, mistakes board,
drills and dedicated lesson/study note views. [Full release notes](releases/0.26.0.md).

## 0.25.1 — 2026-12-07

The sidebar opens the correct daily note after English practice, and Calendar refreshes as
connected accounts finish syncing. The English skill now comes with a vault installer for terminal
agents. [Full release notes](releases/0.25.1.md).

## 0.25.0 — 2026-12-07

A built-in Language plugin adds a daily-note tab for CEFR placement, writing, grammar, vocabulary
and speaking practice, with AI feedback shown as highlights on the learner’s own text. The app
and menu-bar panel move to one quieter Liquid Glass look, and Calendar task and event edits save
as you type. [Full release notes](releases/0.25.0.md).

## 0.24.3 — 2026-12-02

Focus follows the calendar’s time zone when choosing today’s tasks and logging sessions.
[Full release notes](releases/0.24.3.md).

## 0.24.2 — 2026-12-02

Open, create, rename and move vault folders from the File menu. The Vaults panel lists recent
folders, and switching waits for pending saves and remembers each vault’s tabs.
[Full release notes](releases/0.24.2.md).

## 0.24.1 — 2026-12-01

The menu-bar clock, date and day-progress bar now follow the time zone selected in Calendar.
[Full release notes](releases/0.24.1.md).

## 0.24.0 — 2026-12-01

Plan with a built-in calendar or selected account calendars, import recurring events into
daily notes, and play offline focus sounds from the menu bar. The note editor, plugin sidebar,
yearly statistics and interactive graph have new controls and clearer layouts.
[Full release notes](releases/0.24.0.md).

## 0.23.0 — 2026-11-30

Ordinary notes open in single-pane Live Preview. Monthly and weekly reflections autosave,
Settings groups application preferences and built-in modules, and a searchable folder picker
moves notes while focus sessions keep running. [Full release notes](releases/0.23.0.md).

## 0.22.0 — 2026-11-28

Notes display coloured highlights, underlines and superscripts alongside Markdown. **Format text**
applies the study palette or a custom hex colour. This release also includes linked task deletion,
a collapsible completed-task list in the menu bar, and safer appearance saves.
[Full release notes](releases/0.22.0.md).

## 0.21.0 — 2026-11-27

Calendar puts the daily or weekly activity breakdown behind the logged-time total and lets you
choose the visible hours. New daily notes can follow Obsidian's naming and folder settings.
Habits keep their order and stay out of the CBT stream. Sleep charts and day rows display hours
and minutes. The File menu adds search, reveal, and other configurable shortcuts.
[Full release notes](releases/0.21.0.md).

## 0.20.0 — 2026-11-23

Complete or reopen a linked daily task directly in Calendar. Its scheduled block shows a check
and the daily note reflects the change. New albums can import their Wikipedia track list on save.
Previously imported titles with fraction formatting are readable again. You can also choose local
cover art for any new album, film, book or episode, and enter album tracks by hand. [Full release notes](releases/0.20.0.md).

## 0.19.1 — 2026-11-23

Week and Day fill the calendar pane down to its last row. Short events keep their titles and
can be selected individually even when they are only a few minutes apart.
[Full release notes](releases/0.19.1.md).

## 0.19.0 — 2026-11-20

Double-click a timed calendar block to edit it. Linked tasks show the current description and
scheduled date, including after a block moves to another day. The weekly grid fits the window at
normal desktop sizes. [Full release notes](releases/0.19.0.md).

## 0.18.0 — 2026-11-20

See the task category beside the menu-bar timer. Create folders in the sidebar, move notes by
dragging or from their context menu, and configure file locations and link behavior. New editing
and tab shortcuts are listed in Settings. [Full release notes](releases/0.18.0.md).

## 0.17.0 — 2026-11-19

Search 41 illustrated habit icons by name or activity. Delete an active habit and its check-ins
after confirmation, or archive it to keep its history. Home, Library, Calendar and Settings use
shorter copy and quieter surfaces. [Full release notes](releases/0.17.0.md).

## 0.16.0 — 2026-11-19

Browse past habit check-ins in the calendar, see simpler streak details, and choose illustrated
habit icons. Configure streak-based XP and credit it to life areas on Home.
[Full release notes](releases/0.16.0.md).

## 0.15.0 — 2026-11-19

Track checkboxes, numeric targets and measurements in the redesigned Habits workspace. Personalize routines, explore streaks and export their history. Choose or paste a global color theme, enjoy an opaque title bar, and move or dictate to Spike. [Full release notes](releases/0.15.0.md).

## 0.14.0 — 2026-11-19

Configure tracked habits, daily task categories and life-sphere rewards from the rebuilt Settings.
Choose a calendar time zone, chat with Spike inline, and use animated wallpapers with Liquid Glass.
The independent Menu bar plugin adds daily-note and calendar shortcuts and local focus sounds.
[Full release notes](releases/0.14.0.md).

## 0.13.0 — 2026-11-18

Set a personal lifetime horizon, choose which sections appear on Home, and configure Library and
Quests on their own settings pages. Task tags and focus-timer minutes can earn configurable XP
across life spheres while preserving historical credit. [Full release notes](releases/0.13.0.md).

## 0.12.0 — 2026-11-10

Spike's prompt follows directly below him, with right-click hiding and a shared global toggle.
Requests open the CBT form, add categorized tasks and quests, fill periodic fields, capture
Library entries with covers, and schedule free calendar blocks. Editable root guides supply
fresh conversation context. [Full release notes](releases/0.12.0.md).

## 0.11.0 — 2026-11-10

Reliable Retina prompt placement and close/reopen recovery, separate Text/Speak controls,
model and effort pickers, audio metering and optional glass surfaces.
[Full release notes](releases/0.11.0.md).

## 0.10.0 — 2026-11-10

Native transcription model selection, safer quick text handoffs, and the pending XP/quest-rule
foundations with Unicode category tags. [Full release notes](releases/0.10.0.md).

## 0.9.0 — 2026-11-09

Configurable Spike plugin, global quick text and dictation prompts, independent voice providers
including OpenRouter, and ⌘8 for the conversation sidebar. Faster link indexing and quieter
animation work, with microphone, dragging and cross-window recovery fixes. Advanced library
filters and cover pagination are restored. [Full release notes](releases/0.9.0.md).

## 0.8.0 — 2026-11-09

Spike personal assistant and desktop companion, editable Obsidian Bases, optional per-vault
plugins and display preferences, with reviewed note actions and isolated recovery.
[Full release notes](releases/0.8.0.md).

## 0.7.0 — 2026-11-03

Focused settings pages, daily-note connection previews, selectable library catalogues, and
safer, clearer note and folder creation. [Full release notes](releases/0.7.0.md).

## 0.6.1 — 2026-11-03

Reliable desktop display setup and lint isolation for nested worktrees.
[Full release notes](releases/0.6.1.md).

## 0.6.0 — 2026-11-03

Workspace shortcuts, sidebar toggles and a searchable keyboard reference, plus sleep entry in
hours and minutes with failed-save recovery. [Full release notes](releases/0.6.0.md).

## 0.5.0 — 2026-11-02

Persistent habits with archive/reactivation and history, plus consistent status colours for
check-ins and averages. [Full release notes](releases/0.5.0.md).

## 0.4.0 — 2026-11-02

An interactive Wheel of Life, a dedicated Decisions journal, monthly spending in Home summaries,
and quest editing and deletion. [Full release notes](releases/0.4.0.md).

## 0.3.0 — 2026-11-01

Monthly reflections, money and life-area reviews, a year of summaries, clearer quest XP,
safer vault setup, and more consistent motion. [Full release notes](releases/0.3.0.md).

## 0.2.0 — 2026-10-30

New brain identity and media-type badges, safe file actions with automatic backlink updates,
compact Home collections, dedicated Quests and Statistics, and the current library and periodic
note improvements. [Full release notes](releases/0.2.0.md).
