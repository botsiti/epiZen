# Epizen features

Epizen is a macOS-first desktop app for an ordinary Obsidian-compatible Markdown vault. Download
its Apple Silicon app from [GitHub Releases](https://github.com/botsiti/epiZen/releases/latest).
See the [README](../README.md) for installation and [release notes](../CHANGELOG.md) for changes.

## Life and Business

The [Business workspace](business-workspace.md) keeps project briefs, a status board and a private
task list for the current vault. Projects can start without files. Link local folders or individual
files to browse documents, skills, plugins and media. Use **⌘K** to jump to projects, commands or
open tasks. **My tasks** brings dates together across projects. Drag an open task onto a day or
edit its date. Tasks remain private even for a shared brief. Switch to Life to resume your editor.

## Markdown workspace

Press **⌘V** in a note editor to paste a PNG, JPEG, GIF or WebP up to 10 MB.
The attachment location follows **Settings → Files & links**. Drag the lower-right
corner in Live Preview or reading mode to resize the embed. Right-click for presets
(25%, 50% or 75% of the original width), reset, copy, open or reveal in Finder.
**Remove image** removes this embed and moves an unchanged, unused Epizen paste to
the vault’s `.trash` after the note saves. Shared files and other originals stay in place.

Right-click a folder or press Shift+F10 to create a note, a subfolder or a Base there.
You can also search that folder, copy its relative path or reveal it in Finder.

The core stays available with every optional plugin disabled:

- Read and edit Markdown with frontmatter, wikilinks, embeds, callouts, tasks, highlights and live preview.
- Navigate files and folders, multiple tabs, pinned tabs, tab history, backlinks and outgoing links.
- Press **⌘9** to show the right sidebar and choose **Outline** beside the note title.
  Click a heading to jump there, or use its chevron to fold the sections beneath it.
  Search includes folded headings. Press Enter to jump to the first match or Escape to clear the search.
- Create notes and folders in chosen locations. Rename a note and update incoming links, duplicate it,
  reveal it in Finder, or move its Markdown file to recoverable trash.
- Conditional atomic saves detect external edits. Conflicts and failed saves retain recovery text.
- Choose workflows for each vault in Settings → Core Plugins.

### Sidebar and day previews

The three buttons by the vault name switch between Classic Tree, Single-Pane Navigator and Dual-Pane Navigator. The same month stays above the files in all three. Click the chevron beside the month to collapse it. Short windows show one week. Use the same chevron to unfold the full month over the notes. The mini-calendar follows **Periodic notes**. The full calendar button follows **Calendar**.

- In Single, use the back arrow to browse folders and tags. In Dual, drag the inner divider to resize the folder column. A narrow window temporarily folds Dual into Single.
- Click a tag in the tree or on a note. Click another to require both. The **#** button offers tags found together in the current results. Type a name with or without the hash and press Return on a suggested tag. Use **+N** or **T** on a focused card to see all its tags.
- Click a selected tag or its **×** to remove it. Backspace in an empty filter removes the last chip. **All Notes** resets the view. Choose the star to save a filter to Shortcuts. A saved expression can be edited when reopened.
- Try **#design #research**, **-#archive**, **has:task**, **has:image**, **is:pinned**, **@today**, **@thisweek** or **.status=active**. Tag names include their descendants. Use the full-text search button for note contents beyond the preview.
- Hover over a day with notes and move into the preview. Hold Shift to pin it, or focus the date and press Space. Use Escape to dismiss it. Choose **Find notes created on** in a preview with ordinary notes for a date filter. Option-click opens the full day. A plain click still opens the daily note and can create it if missing.

### English practice

With **Periodic notes** and **Language** enabled, open a daily note’s **Language** tab. **Try a sample** works without a profile. **Start review** uses due corrections in two passes, first from memory and then in a different context. Check the proposed dates before saving. [Practice, feedback and scheduling](language-practice.md) explains what changes.

### Vault search

Press **⌘⇧F** or choose Search in the sidebar. To search a folder and its descendants, right-click its name in Files and choose **Search in folder…**. Select text in a note before pressing the vault search shortcut to start with that selection. The keyboard shortcut defaults to filenames. **Search vault** in Navigator carries your tags and words into a full-text search. You can toggle **Include file contents** in Search options. Folder search includes text and paths relative to that folder. Use `file:` to limit a search to names. Quoted phrases require exact case, even inside a scope. Use **Aa** for case-sensitive unquoted terms. Enter or opening a result records a query in the vault’s clearable history.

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

These 16 plugins ship with Epizen. **Settings → Core Plugins → Manage all** lists them by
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

## Language practice and external agents

Language exercises and saved study notes work offline. In Settings → Language, choose a review
provider if you want feedback on a submission. Codex uses its own ChatGPT login. OpenAI API
usage is billed separately. Choose the dictation provider independently. On-device recognition
requires a supported language and macOS permission.

The optional [agent connector](agent-connector.md) gives a local agent scoped access to the
current vault. Changing vaults ends the session. Check each agent’s privacy settings before sharing notes.

## Character and charts

Open Quests to see your lifetime level, streak and completed quests by tier. Life spheres
share one scale. Point to an icon or focus a row to see XP remaining to the next level.
The month selector changes the quest log and leaves the character totals in place.

Choose a tier to set its XP reward. Hover or focus a tier for examples. Saving a new quest clears
the form for the next one. A failed save keeps the draft. In a weekly or monthly Stats tab,
point to a day or use the arrow keys to inspect its values. Select a metric to highlight
its line and select it again to restore the comparison.

## Reviews, planning and collections

Daily pages combine tasks, habits, check-ins, time by category, quests and CBT. Sleep entry accepts
hours and minutes while preserving the compatible decimal-hour note property. Weekly pages include
Plus / Minus / Next reflections and daily rollups. Monthly reviews include reflection, decisions,
spending and optional local photos, a Wheel of Life, weekly reviews and quests. Home Summaries offers
month-by-month reflections and recorded averages, including months without daily notes.

In **Year in review → Wheel of Life**, **Year average** uses each area's recorded
monthly scores. A zero counts. Missing ratings, comments without scores and ambiguous
entries are excluded. Hover over an **Avg** cell to see how many months contributed,
or select it to read the area's comments. Choose a month to view that month's wheel.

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
sources (defaulting albums to Auto: iTunes with storefront fallback, MusicBrainz recovery and
Wikipedia fallback), album storefront and podcast artwork are selectable. Failed lookups offer
quick retry, one-click source switching and manual entry. Creating a new note inside a Library
folder (`Rating/music`, `Rating/kino`, `Rating/books`, `Rating/podcasts`) automatically applies
its template and opens directly in card view. Titles, creators (artist, director, author) and release years edit inline on media cards without opening a separate rename modal. Activity rows (including legacy date-only entries) can be removed directly from a media card while keeping `Added` provenance intact and reconciling frontmatter dates atomically. Relogging uses a single compact `Listen again` / `Watch again` / `Read again` popover with 1-click Today and past-date entry.

Bases preserve their YAML and unknown options. Edit views, nested filters, sort priorities, grouping,
properties, labels, formulas, summaries, table widths and card covers. Declarative legacy Dataview
TABLE queries are supported through the same bounded interpreter. JavaScript and Obsidian plugins
are not executed. Unsupported views retain source, remote covers remain offline, and failed edits
retain drafts for recovery.

Use **Fit week** or **Fit day** for an overview. In the comfortable layout, hour rows stay at least 64px high. On narrow screens the hour column stays in view as you move between days. Left and Right step through the displayed period, and Home jumps to today. Switching between Week and Day preserves the chosen weekday.

The Personal calendar works offline. EventKit provides the calendars you select from macOS accounts.
Settings → Calendar → Daily note tasks controls which events become unchecked tasks in new daily notes. Turn on **Calendar only** for a calendar to keep its scheduled blocks in Calendar. A calendar named **Routine** starts with this option on unless you previously selected it for import. In **Settings → Periodic notes → Daily → Tasks**, select Routine or another category to hide it across sources. This also updates **Calendar-only categories** in Calendar settings. Uncheck it to restore existing tasks. Open an event to edit its dates and text or record completion, minutes and a step. Choose **Save tracking** to write the first check-in. Dragging and deletion target the selected occurrence by default. Supported recurring events offer a separate future scope. Epizen saves that occurrence’s completion, steps and minutes in its daily note. Repeating events and read-only subscriptions support the same controls. Existing Markdown tasks in those categories remain in the file and are hidden from the daily note’s Overview and Tasks lists. Focus sessions log time into daily Markdown; failed logs remain recoverable.
Calendar denial, a provider failure or a failed optional screen does not prevent ordinary note editing.

Open **Commands** with ⇧⌘P or the ⌘ button beside the vault name. The command picker includes enabled tools, Settings and plugin management. A saved file shortcut takes precedence. In plugin settings, use **Sidebar shortcut** to put a pinned tool on the left, on the right or hide its icon. A hidden tool stays enabled.

## Keyboard reference

| Shortcut | Action |
| --- | --- |
| ⌘7 / ⌘9 | Left / right workspace sidebar |
| ⌃3 | Collapse all explorer folders |
| ⌘N / ⌘, | New note / Settings |
| ⇧⌘H / ⇧⌘L / ⇧⌘D | Home / Library / today’s daily note |
| ⌘T / ⌘W | New tab / close tab |
| ⌥⌘1–8 / ⌥⌘9 | Select tab 1–8 / last tab |
| ⌃Tab / ⇧⌃Tab | Next / previous tab |
| ⌘[ / ⌘] | Tab history outside text fields |

Workspace commands pause in modal dialogs. Settings → Hotkeys includes a searchable reference.

## Compatibility and limits

- The 0.27.0 universal macOS archive contains Apple Silicon and Intel executables. Each release states the signing status of its download.
- Notes remain ordinary Markdown. No app-managed account, sync, database or Obsidian plugin execution.
- Optional API features require the user’s account/model access and may incur provider charges.
- Microphone, local Speech Recognition and Calendar features depend on macOS permissions and support.
- Physical microphone and account-specific paid-provider behaviour cannot be proven by offline tests;
  release notes distinguish automated, native, live and deferred validation.

## Daily Activity and Quick Entry

Each Daily Note includes an **Activity** section at the bottom of **Overview** (and an expandable
**Activity** disclosure on plain non-dashboard daily notes). It projects what arrived, what was
created and what was logged in Library on that civil day—covering captures, created notes, all five
Library kinds (albums, films, books, podcasts and videos) and legacy daily media mentions—without
synthesizing clocks for date-only records.

- **Filter & inspect**: filter by All, Shared, Notes or Library (Logged vs Added), expand past the
  initial six rows, and inspect any row for timestamp provenance, tags, multi-file attachments,
  copy link or **Reveal in Finder**.
- **Quick Entry**: open from Activity (**+ Add**), Commands (**⇧⌘P**), the menu bar panel, or a
  configurable global macOS shortcut in **Settings → Hotkeys**. Write thoughts with `#tags` and
  `@mentions`, attach multiple local files (PDFs, images, documents up to 50 MiB each / 100 MiB per
  batch, stored via your attachment folder preference), paste or choose a clipboard link, and target
  Today, another day, or a specific project note. Captures save as portable Obsidian Markdown under
  `### Captures` with offset-aware timestamps and crash-recoverable receipts.
- **macOS Services & deep links**: select files, links or text in Finder or another app and choose
  **Services → Save to Epizen Today**, send bounded Today captures via `epizen://capture?url=…&title=…&text=…`
  for explicit review in Quick Entry, or clip standalone Note and Library Markdown notes via
  `epizen://clip?kind=note|library&title=…&content=…` (or `source=clipboard` for full articles up to
  512 KiB) with explicit review, automatic collision deduplication, and zero silent vault writes.

## Library Add vs Log and repeat history

Adding a new item in Library defaults to **Add only**, recording an offset-aware `addedAt` timestamp
without claiming you already finished or watched it. Choose **Log now** (or enter a past date) when
adding, or use **Log listened/watched/finished now** and **Log date** on any media page to record
repeat sessions under `### Activity` while keeping scalar dates compatible with shelves, filters and
the cover calendar.
