# Epizen features

Epizen is a macOS-first desktop app for an ordinary Obsidian-compatible Markdown vault. Download
its Apple Silicon app from [GitHub Releases](https://github.com/botsiti/epiZen/releases/latest).
See the [README](../README.md) for installation and [release notes](../CHANGELOG.md) for changes.

## Markdown workspace

The core stays available with every optional plugin disabled:

- Read and edit Markdown with frontmatter, wikilinks, embeds, callouts, tasks, highlights and live preview.
- Navigate files and folders, multiple tabs, pinned tabs, tab history, backlinks and outgoing links.
- Create notes and folders in chosen locations. Rename a note and update incoming links, duplicate it,
  reveal it in Finder, or move its Markdown file to recoverable trash.
- Conditional atomic saves detect external edits. Conflicts and failed saves retain recovery text.
- Choose workflows for each vault in Settings → Core Plugins.

### Vault search

Press **⌘⇧F** or choose Search in the sidebar. To search a folder and its descendants, right-click its name in Files and choose **Search in folder…**. Select text in a note before pressing the vault search shortcut to start with that selection. Search opens alongside the editor and defaults to filenames. Quoted phrases require exact case, even inside a scope. Use **Aa** for case-sensitive unquoted terms. Enter or opening a result records a query in the vault’s clearable history.

- `path:"Meeting notes/" file:review` finds filenames containing “review” under a matching path. Search covers all visible file paths, including attachments.
- `content:"weekly review" OR tag:#project` matches a phrase or a tag. Use spaces for AND, parentheses to group terms, and a leading minus to exclude a term.
- `task-todo:(call OR email)` finds an incomplete task. Use `task-done:` for completed tasks, `task:` for either, or `line:`, `block:` and `section:` to match terms within the same part of a note.
- `[status:Draft OR Published] [duration:>5]` filters frontmatter. `[aliases]` checks for the property and `[aliases:null]` checks for an empty YAML value.
- `file:/^Meeting [0-9]+/`, `match-case:ABC` and `ignore-case:abc` support patterns and case overrides. Search options also control case, result order, context and query explanations. **Copy results** copies a list of wikilinks.
- A fenced `query` block in a note shows live, clickable results in reading view. Disable Search in Settings → Core Plugins to display its Markdown source.

Search reads Markdown, Base YAML and text or labels from Canvas files up to 16 MiB. It honors the vault’s Obsidian excluded-file patterns. Other attachments can be found by path or filename. Long-running patterns time out so search stays responsive. [Obsidian search syntax](https://obsidian.md/help/plugins/search)

### Find and change settings

Open Settings from the sidebar or press **⌘,**. With both sidebars open, use **Sections** to
browse the directory in a narrow pane. Search for words like `hide routine` or `sidebar shortcut`.
Use ↓ and ↑ to move through results, Enter to open a section and Tab to reach its controls.
Escape clears a search. If a save fails, check the message and use **Retry**.

Under **Periodic notes → Daily → Hide from daily tasks**, check Routine to hide its tasks from
Overview and Tasks and stop automatic imports across calendars. Uncheck it to reverse the choice.
Calendar events, notes and completion history stay intact. Use **Edit task categories** below
to change a name or color. In **Core Plugins**, choose Left sidebar, Right sidebar or Hidden in the
plugin row. Enabled tools remain available in Commands (**⇧⌘P**) even with a hidden shortcut.

## Core Plugins

These 17 plugins ship with Epizen. **Settings → Core Plugins → Manage all** lists them by
Workspace, Daily life and Planning. Each vault keeps its own choices. The Markdown editor,
file explorer, tabs and navigation remain available with every plugin disabled.
Epizen does not load third-party plugin code.

| Plugin | What it adds | Where to configure |
| --- | --- | --- |
| Editing toolbar | Formatting actions for selected text in the Markdown editor | Core Plugins → Editing toolbar |
| Search | Vault-wide queries over file paths and Markdown | Core Plugins → Search |
| Homepage | Profile and XP, memento mori, check-ins, focus, tasks, spheres, quests and recent library | Core Plugins → Homepage |
| epiBase | Obsidian `.base` files and embedded table, card and list views | Core Plugins → epiBase and each base’s toolbar |
| Library | Books, albums, films, podcast episodes and videos with covers, ratings, filters and calendar views | Core Plugins → Library and its lookup sources |
| Graph | Draggable nodes, query color groups, global and local views, and creation-time playback | Core Plugins → Graph |
| Spike | Conversation sidebar, desktop companion, global quick prompt and dictation | Core Plugins → Spike → Set up Spike |
| Periodic notes | Daily, weekly and monthly pages with calendar navigation | Core Plugins → Periodic notes |
| Check-ins | Selectable mood, energy, focus, social and sleep fields | Core Plugins → Check-ins |
| Habits | Daily check-ins, targets and measurements, streaks, charts and Markdown export | Core Plugins → Habits and the Habits screen |
| Language | English placement, daily practice, feedback and study notes | Core Plugins → Language and the daily Language tab |
| CBT | Thought-record wizard and saved reflection sessions | Core Plugins → CBT and the daily CBT tab |
| Quests | Weekly/monthly/custom goals, progress, XP, deadlines and adventure logs | Core Plugins → Quests and quest details |
| Statistics | Recorded focus, check-in and habit analysis, plus year summaries | Core Plugins → Statistics and the Statistics screen |
| Calendar | On-device planning, selected iCloud and Google calendars, and daily-note imports | Core Plugins → Calendar and the Calendars picker |
| Focus timer | Focus/rest sessions, daily-note logging and menu-bar controls | Core Plugins → Focus timer, Calendar and the menu bar |
| Menu bar | Status item with optional daily tasks, timer controls and ambient sound | Core Plugins → Menu bar |

Calendar and Periodic notes each have their own switch. With Calendar alone, draw a time block,
enter an event name and choose its calendar. With both enabled, blocks can link to daily tasks.
With Periodic notes alone, daily tasks can be added, edited and completed in Markdown.

Check-ins, Habits, CBT, Language, Quests, Statistics and Focus timer each require Periodic notes.
Turning it off pauses those workflows and preserves their saved settings and Markdown. Disabling a plugin leaves notes untouched. Display preferences
include compact layouts and module-specific starting views or summary sections where available.
Contributors can follow the [Core Plugin guide](module-design.md#add-or-change-a-core-plugin).

## Spike companion, prompts and voice

Choose the assistant connection in Spike settings:

- **ChatGPT subscription through the installed Codex CLI:** uses Codex’s existing login and plan
  limits. Epizen does not extract its tokens or silently switch to API billing. Install Codex and
  run `codex login` before connecting.
- **OpenAI API:** uses a key stored in macOS Keychain; API usage is billed separately.

Show the desktop companion before or after connecting. Drag Spike to move him, pause his animation,
click him or **Text** for the prompt directly below him, or right-click to hide him. ⇧⌘Space brings both back and hides them on a second press. System Reduce Motion is respected.

Use the prompt from other apps, or open the full sidebar with ⌘8. Spike can capture ordinary notes
and links, search relevant notes and past conversations, add library entries with catalogue covers, dates, ratings and comments, remember preferences
in an editable profile note, propose calendar events and save CBT thought records. Proposed changes
show their destination and full text for review unless automatic application was explicitly enabled.
The quick prompt uses the same controller and conditional-write path as the sidebar.

Dictation is independent of the assistant connection. Select **On this Mac**, **OpenAI API** or
**OpenRouter**, enter the transcription model, connect the selected API key if needed, and save voice
settings. API credentials stay in Keychain. Audio is uploaded only when sending voice to the selected
remote provider. Local recognition requires macOS permission and an installed supported language.
A failed transcription retains its recording for retry; closing the prompt stops recording.

Drafts survive hiding the prompt and app restarts. Unsent sidebar and quick-prompt drafts remain
separate. Interrupted turns and failed actions offer recovery without replaying completed writes.
Conversation history belongs to the current vault and lives in app settings; Export creates a new
ordinary Markdown transcript without replacing an existing file. Profile memories remain editable
Markdown in the vault. Closing the main window while Spike is enabled saves and hides it; Quit exits.

![Spike quick prompt with demo content](images/spike-quick-prompt.png)

## Reviews, planning and collections

Daily pages combine tasks, habits, check-ins, time by category, quests and CBT. Sleep entry accepts
hours and minutes while preserving the compatible decimal-hour note property. Weekly pages include
Plus / Minus / Next reflections and daily rollups. Monthly reviews include reflection, decisions,
spending and optional local photos, a Wheel of Life, weekly reviews and quests. Home Summaries offers
month-by-month reflections and recorded averages, including months without daily notes.

A running task shows the same time in the menu bar and daily note. Pause or resume the session
from the menu bar or Focus timer. Focus sounds pause at the end of a Pomodoro and resume at
the same volume on the next round. Manually paused sounds stay paused.

To check macOS delivery, choose **Settings → Focus timer → Break notifications → Test**.
If macOS blocks it, open **System Settings → Notifications → Epizen** and enable notifications,
banners and Notification Center. The in-app prompt remains available if macOS declines delivery.

Hover over a daily habit or focus it with the keyboard to see its current and record streaks.
Habit definitions are normal notes with stable identities and tracking periods. Daily checkboxes record
completions, and an inline field holds each measured value. Habits shows weekly activity, current and
best streaks, milestone progress, goal bars, measurement trends and a monthly calendar. Choose colors
and icons, archive or resume a routine, and export its history from Habits. Quest details support editing, deadlines, progress and log entries; deletion
requires confirmation. Existing vault scoring remains compatible.

Library entries remain Markdown. Filter by media kind, rating, dates, genres, artist/author and
media-specific fields; sort and paginate cover shelves or use list and calendar layouts. Lookup
sources and podcast artwork are selectable. Failed lookups leave manual entry available.

Bases preserve their YAML and unknown options. Edit views, nested filters, sort priorities, grouping,
properties, labels, formulas, summaries, table widths and card covers. Declarative legacy Dataview
TABLE queries are supported through the same bounded interpreter. JavaScript and Obsidian plugins
are not executed. Unsupported views retain source, remote covers remain offline, and failed edits
retain drafts for recovery.

The Personal calendar works offline. EventKit provides the calendars you select from macOS accounts.
Settings → Calendar → Daily note tasks controls which events become unchecked tasks in new daily notes. Turn on **Calendar only** for a calendar to keep its scheduled blocks in Calendar. A calendar named **Routine** starts with this option on unless you previously selected it for import. In **Settings → Periodic notes → Daily → Tasks**, select Routine or another category to hide it across sources. This also updates **Calendar-only categories** in Calendar settings. Uncheck it to restore existing tasks. Open an event to edit its dates and text or record completion, minutes and a step. Choose **Save tracking** to write the first check-in. Dragging and deletion target the selected occurrence by default. Supported recurring events offer a separate future scope. Epizen saves that occurrence’s completion, steps and minutes in its daily note. Repeating events and read-only subscriptions support the same controls. Existing Markdown tasks in those categories remain in the file and are hidden from the daily note’s Overview and Tasks lists. Focus sessions log time into daily Markdown; failed logs remain recoverable.
Calendar denial, a provider failure or a failed optional screen does not prevent ordinary note editing.

Open **Commands** with ⇧⌘P or the ⌘ button beside the vault name. The command picker includes enabled tools, Settings and plugin management. A saved file shortcut takes precedence. In plugin settings, use **Sidebar shortcut** to put a pinned tool on the left, on the right or hide its icon. A hidden tool stays enabled.

## Keyboard reference

| Shortcut | Action |
| --- | --- |
| ⌘7 / ⌘9 | Left / right workspace sidebar |
| ⌘8 | Spike conversation sidebar |
| ⇧⌘Space | Show/hide Spike and his prompt |
| ⌥⇧⌘Space | Global Spike dictation, start/finish |
| ⌃3 | Collapse all explorer folders |
| ⌘N / ⌘, | New note / Settings |
| ⇧⌘H / ⇧⌘L / ⇧⌘D | Home / Library / today’s daily note |
| ⌘T / ⌘W | New tab / close tab |
| ⌥⌘1–8 / ⌥⌘9 | Select tab 1–8 / last tab |
| ⌃Tab / ⇧⌃Tab | Next / previous tab |
| ⌘[ / ⌘] | Tab history outside text fields |
| Escape | Save and close the quick prompt, retaining it if saving fails |

Workspace commands pause in modal dialogs. Settings → Hotkeys includes a searchable reference.
Global Spike shortcuts are registered only while its plugin is enabled; registration failures are
reported locally and clicking the companion remains available.

## Compatibility and limits

- The 0.27.0 universal macOS archive contains Apple Silicon and Intel executables. Each release states the signing status of its download.
- Notes remain ordinary Markdown. No app-managed account, sync, database or Obsidian plugin execution.
- Optional API features require the user’s account/model access and may incur provider charges.
- Microphone, local Speech Recognition and Calendar features depend on macOS permissions and support.
- Physical microphone and account-specific paid-provider behaviour cannot be proven by offline tests;
  release notes distinguish automated, native, live and deferred validation.

Spike can open today’s CBT form, add categorized daily tasks, create weekly/monthly quests,
update requested periodic fields, and schedule a full-duration free calendar block from a part
of the day. The normal review/automatic preference applies. Calendar availability is checked
again before a suggested slot is saved. The built-in `SPIKE.MD` and the current vault’s root
`AGENTS.md`/`SPIKE.MD` provide bounded conversation guidance; hidden memory archives stay private.

A saved calendar block opens its date in the calendar. Library cover downloads happen only when a proposed entry is applied. A failed download keeps the proposal available; retries reuse the same saved attachment instead of creating duplicates. The saved entry opens its media page.
