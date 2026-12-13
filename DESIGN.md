# Design

Dark and calm. One accent colour. A lot of space. The note is the subject; the app gets out of its way.

## Colour

Tokens live in `:root` in `src/styles.css`. Use them. A new colour gets added here first.

| Token          | Value     | For                                        |
| -------------- | --------- | ------------------------------------------ |
| `--bg`         | `#121416` | main pane                                  |
| `--bg-sidebar` | `#0e1012` | sidebar                                    |
| `--surface`    | `#171a1d` | callouts, code, quiet fills                |
| `--border`     | `#23272b` | hairlines only                             |
| `--text`       | `#e7e5e0` | body text, titles                          |
| `--text-muted` | `#9a9f9c` | secondary text, sidebar rows               |
| `--text-faint` | `#5f6568` | labels, hints, empty values                |
| `--accent`     | `#8fbcaa` | links, the selected note, focus, checkboxes |
| `--rest`       | `#86d8ac` | the timer's rest, so a break never reads as focus |

Sage is the default workspace accent. Ungrouped graph nodes are neutral. A user-defined
query group gives matching nodes a shared colour, while the theme accent traces the active note’s connections.

On the daily, weekly and monthly pages, their charts colour each
task category, daily number and habit, in the jewel set the vault's Obsidian dashboards use
(`src/lib/categories.ts`), so time and moods can be told apart at a glance. Colour there is data,
never decoration. The homepage shares that look, and adds one set: each life sphere in its colour
from the Obsidian homepage (`SPHERES` in the same file), wherever a sphere is meant: its row, the
lead sphere, and the sport floor (Health/Fitness). The memento mori's bars mean no sphere, so they
stay sage.

The app mark is the aqua glass brain in `assets/branding/epizen.png`, shared by the macOS app,
sidebar, browser icon and repository. The menu-bar timer keeps its functional monochrome dial.

Sage is the default accent. Settings → Appearance offers a whole-app color theme with a live note preview. Pasted palettes use a name and four opaque sRGB hex colors for background, surface, text and accent. The theme supplies the accent throughout the workspace, capture controls and tray. No red for errors, no green for success, no
colour per callout type. A link to a missing note is muted with a dotted underline, not red.
Covers and other images bring their own colour; the interface doesn't.

## Space

Scale: 4, 8, 12, 16, 24, 32, 48, 64, 96. Pick from it.

- The reading column is at most 680px wide, centred.
- The main pane has 96px above the content and 64px at the sides.
- 48px above a heading inside a note, 32px under the note title, 48px under the properties.
- When in doubt, add space rather than a line or a box.

## Type

- The system font (SF Pro on macOS), `ui-monospace` for code. No web fonts.
- Note body 16.5px with line height 1.7. Interface text 13.5–15px. Titles 30px, weight 600.
- Labels (folder above a title, callout titles, vault name): 12px, weight 600, uppercase,
  letter-spacing 0.08em, faint.

## Shape and motion

- Quiet Liquid Glass over tactile matte paper: shared dark-first tokens in `src/styles.css`
  (`--surface-{canvas,rail,card,elevated,recessed,floating}`, `--hairline*`, `--rim-specular*`,
  `--glass-sheen*`, `--shadow-*`, concentric `--radius-*`, opaque `--on-accent`, `--font-display`,
  and two uppercase tracking stops `--track-ui` / `--track-kicker`) elevate both `solid` (default)
  and `glass` modes. In `glass`, reading canvas stays most legible (`canvas > floating > card > rail`)
  with single-pass wallpaper compositing and a quiet stationary zenith gradient when no wallpaper is set.
  `@media (prefers-reduced-transparency: reduce)` restores opaque surfaces, borders and `none` blurs.
- Never a `backdrop-filter` on anything as big as the window (a dialog's backdrop, an overlay, sidebars
  or full-width toolbars): past 4096 device pixels (a 5K window), WebKit draws it black. Dim with a tint
  instead. Only compact bounded badges and popovers listed in `test/css-guards.test.ts` blur behind them.
- Zero-overshoot easing tokens (`--ease-press`, `--ease-settle`, `--ease-popover`) and durations
  (`90 / 140 / 200 / 240 / 420ms`) drive subtle tactile state feedback (never bounce, never scroll reveals).
  `prefers-reduced-motion` and `:root[data-motion="off"]` disable all animations and transitions.
- The periodic pages, the homepage and the library are the exception to both, on purpose: they are
  where the day is reviewed and what was loved is kept, and they should feel alive. See "Periodic
  pages" and "Library and media pages". The menu bar uses the compact layout under "Menu bar item and panel".

## Components

- **Sidebar**: notes only, with image-only folders hidden. Folders first, numbers in natural
  order. A note indents one step past its folder's name. Long names end in "…". The selected
  note gets an accent bar and a soft accent background. Enabled pinned tools use a compact icon strip at the top of either sidebar, with the current
  destination in accent. The command picker opens enabled tools and the plugin catalog.
- **File actions**: a note or media title opens a filename editor. A right-click on a note in the
  sidebar offers Duplicate, Reveal in Finder, Rename, Move to folder and Delete. Move to folder opens a searchable list. Click a destination or use the arrow keys and Enter to move it. A running focus session follows the note and keeps its elapsed time. Drag a note to a
  folder or to the Files header to move it to the vault root. Folder targets highlight and expand
  briefly after hover. Rename and move update open tabs and, by default, links to the note, preserving link labels,
  headings, block references and all text outside the link destinations. Conflicts keep outside
  edits and roll back completed link updates where they still match. Moving also keeps outgoing
  relative links pointing to their original targets. Delete asks once and moves
  only the Markdown file to the vault’s recoverable `.trash`.
- **Properties**: a two-column list with faint labels. An empty value shows as a faint "—".
- **Callouts**: a surface block with a small uppercase title, no icon, no colour by type.
- **Tasks**: accent-tinted checkboxes. In a note's text they stay disabled; a daily note's page is
  where they are ticked, and that writes the one box back.
- **Periodic pages**: see the section below.
- **Calendar and timer**: see "Calendar and timer" below.
- **Menu bar item and panel**: see "Menu bar item and panel" below.
- **Library and media pages**: see "Library and media pages" below.
- **Home**: a periodic page in all but name (the frame, glass, hero and motion below), shaped like
  the Obsidian homepage, "Kaizen cockpit". The hero shows the rank, `Level N` in the serif, and a 2×2 block
  with XP to the next level, Streak, Life XP and Today; the vault's name and counts faint at its foot. Then the memento mori
  (the year, the month and, with a birth date from Settings, the percentage of a chosen lifetime already lived);
  a row of three cards: the last seven days' averages, their focus as bars (pointing at a day shows
  its categories), and today's tasks with Today, Week and Month; the life spheres, a segment per
  level, beside the lead sphere and the week's sport floor; and one glass shelf with the ten most recently dated library entries, the rating in accent on a
  small glass pill in the cover's corner, the maker faint below, and "See all" to the library.
  Quests start with eight cards and lead to a dedicated month-by-month quest page. Statistics has
  a selectable daily focus grid, a category donut for a chosen period, and habit bars filled by
  completed days out of days elapsed through today for the current month and all calendar days for completed months. Only tasks within an explicit `[!habits]`
  callout count as habits. The focus detail panel stays 240px high, with long days scrolling inside;
  changing days never moves the grid. When the grid overflows, it starts at the most recent days.
  Its hovered or selected dot enlarges within a stationary hit
  area and retains a subtle outline; keyboard focus has the same feedback. Nothing on it writes to
  the vault, except that Today, Week and Month create a missing note with built-in starting text,
  as the calendar does.
- **Summaries**: a Home shortcut opens a year at a glance, with time-in-perspective cards and one
  readable row for each month. Each row combines its monthly reflection with logged focus time,
  XP and the averages of the daily metrics actually recorded in that month. Missing notes and
  metrics are shown as empty rather than zero. A row opens or explicitly creates its monthly note.
  The older Obsidian Home dashboard's JSON summary table is not read or changed; this view reads
  the monthly Markdown notes.
- **Graph**. The canvas fills the workspace. Neutral dots show files, tags and unresolved links,
  with colour reserved for ordered query groups and the focused node. Direct links brighten
  on hover. Labels compete for screen space by priority, so a busy hub keeps its name while
  its neighbours stay dots. Drag a dot to move its neighborhood, drag the background to pan,
  and use the wheel or +/− to zoom. Arrow keys pan and Shift speeds up movement. The inspector
  holds filters, groups, display and forces. Creation-time playback accepts pause and scrubbing.
  The local graph adds depth, incoming/outgoing traversal and links among neighbours.
  Global and local settings persist per vault. Excluded paths apply to both views.

- **Calendar**: a month above the notes in the sidebar, Monday first, with faint ISO week numbers.
  A small accent dot under a day or week that has its note; today in accent; the open note's day
  gets the soft accent background. Days of other months are faint.
- **Editor**: ordinary Markdown notes open in a single editable reading column. Live preview
  renders Obsidian highlights, ink colours, underline and superscript in place. The pencil/book control and ⌘E switch between writing and reading. Settings → Editor controls the initial view and the editing mode (Live Preview by default, or Source).
  Hover along the top of the note pane or keyboard-focus the Editing toolbar for formatting and colour palettes. A selection’s native context menu offers the same formatting commands and a display math block. Both use the editor’s undo history. Note
  edits save after a short pause. A failed write keeps the draft available for recovery.
- **Tabs and the right sidebar**: see "Tabs and the right sidebar" below. Backlinks live there now,
  not under the note.
- **Link suggestions**: after `[[` in the editor, a surface list with a hairline; the matched letters
  in accent, the note's folder faint.
- **Forms**: a label above each field in the label style. Fields are surface fills with a hairline
  that turns accent on focus.
- **Settings**: a quiet, readable preferences page with built-in periodic features, future note locations and naming, homepage, library and quest preferences. Naming patterns apply only to new files. Existing notes are recognized from their dates and known older names; ambiguous numeric dates have an explicit day/month order, and unusual names can be linked to a date without changing Markdown. Duplicate dates require choosing the calendar note. These choices belong to the individual vault. Habits and thought records can be hidden without changing notes.
- **Vaults**: File → Open Vault opens a dialog with recent folders in a narrow rail and actions
  on the right. The selected row and active-vault dot use the workspace accent. Paths distinguish
  folders with the same name. New Vault and Rename share a short name form. Open and Move use
  the macOS folder picker.
- **Vault setup**: a short, skippable questionnaire asks whether daily notes already exist and lets the user choose their folders. A new vault previews its calendar (year, days, weeks, months) and five library shelves before creating ordinary Markdown notes. Attachments are created lazily in `_attachments` beside library notes. No imported note is converted or renamed.
- **Category and reward settings**: under Periodic notes → Daily, task categories form an editable list. The category name supplies its Markdown tag. New and renamed categories reach task and timer pickers through the same catalogue. Quests shows editable life spheres in their Home colours. Selecting a task category reveals its XP rate, a proportional colour bar and one aligned row per sphere and percentage. Home lists active spheres and keeps earned XP for archived spheres behind a disclosure.
- **Podcast settings**: one artwork preference for newly added episodes, defaulting to the show's
  thumbnail. Episode artwork can be chosen instead; either falls back to the other when missing.
  An episode entered by hand uses its selected show's thumbnail. The preference lives in app settings.
- **Date fields**: a faint calendar mark inside the field's right edge. A click or focus opens a small
  month calendar under the field (over it when there's no room), in the pages' glass: the field's
  label small and faint, the month in the serif with the year faint, ‹ › as round chips; weekday
  initials Monday first, today's in accent; six weeks of round days, the other months' faint, today
  a thin sage ring, the chosen day a lit sage disc. Under a hairline, Today and Yesterday as quiet
  chips and the chosen day in the serif's italic. The field keeps the focus, so YYYY-MM-DD can still be
  typed and the calendar follows it; ↓ goes into the days, the arrows move by day and week, Page Up
  and Down by month, Enter picks, Escape closes it and nothing behind it. After Notion's and
  Calendars' date sheets, Timepage and Booking.com, in Epizen's look (`src/components/DateField.tsx`).
- **Empty and error screens**: a label, a title and one or two quiet lines. No illustrations.

## Periodic pages

- **Width**: up to 1000px, wider than a note. Under 760px of pane the grids fold to one or two columns.
- **Glass**: cards are a faint top-lit gradient over the page, a 1px hairline, an inner top light
  and a soft drop shadow, radius 18px (24px for the hero).
- **Hero**: the period's name in the system serif (New York) at 58px, a kicker above it (weekday,
  ISO week, year) and the note's file name faint beside it. A quiet neutral surface keeps the day's summary readable immediately.
  A ring on the right shows the plan done. Below, chips to the day, week or month before and after
  and up a level; a chip whose note doesn't exist yet is dashed, and opening it creates the note
  with built-in starting text, as the calendar does.
- **Tabs**: plain words with a sage line that slides under the chosen one. The page remembers the
  last tab per kind of period for the session.
- **Numbers**: SF Pro Display, semibold, tabular. They show their actual value immediately and glide
  to updates over 420ms, continuing from the displayed value when interrupted.
- **Day**: tiles for XP, time logged (productive and recovery), tasks and habits; a check-in card
  where mood, energy, focus and social are set with a tap on a segment, and sleep and plan done are
  typed; a donut of time by category; the tasks with clear tick feedback. Further tabs: a full-width
  Tasks tab with a 54px progressive-disclosure composer (compact category popover `.composer-category-menu`
  and optional inline draft steps) over unified Open and collapsible Completed editorial sheets, where
  each task supports inline actionable Markdown subtasks (`    - [ ] step`), live step progress, quick
  Pomodoro focus and inline editing; habit rows with illustrated icons and current and record streaks on
  hover or focus, the quests, and the stream (gratitude, important, the stream itself, and thought-record
  sessions). No timeline: the calendar draws time.
- **Thought records**: the Obsidian CBT wizard in five steps, opened from the hero's Thought record
  chip or the Stream tab. A dark sage glass dialog with the bird, serif italic titles, a progress
  line, the emotion wheel (six cores around a soft colour ring, the open one lifted with a white
  ring, its shades as chips below), thinking-trap cards with an Example that shows the thought and a
  reframe, and a finish card, How you felt → now. Escape or a click outside asks before discarding.
  Each session is a card on the Stream tab: its time, the situation in the serif, feelings before
  and after in their core emotion's colour, the traps, and the fairer thought.
- **Quests**: cards in a grid, each with its art (the vault's `Templates/quest-art`) under a dark
  veil, glass chips for the sphere, tier and time left, the scope and XP in mono caps, a round tick
  that fills with a counter's progress, and the title in the serif. Mythic quests sit on top,
  "pinned above every filter", in a still holo foil frame; All / Weekly / Monthly chips
  filter the rest. A quest past its time shows its penalty and a rose edge. On a week's and a month's
  Quests tab, "+ New quest" opens a glass composer above the cards: what counts as done in the serif,
  the life spheres as chips (the first pick filled, as the main sphere, each further one outlined with
  its bonus share, a − / + step for it and the XP it earns), the tiers as chips that set the XP
  (Common 150, Rare 500, Epic 1000, Legendary 2000), the XP, which lights the tier it falls in, and a
  target (0 for done or not).
- **Quest detail**: a quest's art or title opens it, a glass dialog over the window like the thought
  record's, edged in the quest's sphere colour: the art under its veil with the sphere and tier chips
  and the scope in mono caps, the title in the serif, when it started and when it is due (an edit for
  the deadline), what it has earned of its XP with a counter's bar and steps, its description in the
  serif's italic, and the adventure log: each chapter with its date on a thread of dots, rewritten in
  place, deleted on a second click ("Delete?"), XP stamps faint and left as they are; a field to add a
  chapter (⌘ + Enter). Mark complete or Reopen at its foot. Escape or a click outside closes it.
- **Week and month**: totals as tiles, each daily number's average with its line across the days,
  the days as cards (a week) or a heatmap lit by plan done (a month), and covers of what was listened
  to or watched. A week's Overview has Plus, Minus and Next as three cards written in place, in the
  serif, each with its Save, as on the Obsidian weekly dashboard. Further tabs: the days as rows with
  time stacked by category, the quests, the habit grid, and charts (numbers over the days, plan done
  with its spread, time by category). No timeline: the calendar draws time.
- **Motion**: shared tokens in `src/styles.css` set feedback to 140ms, state transitions to 200ms,
  entrances to 280ms and data changes to 420ms, with a smooth ease-out and no overshoot. Reading
  content appears in place; heroes and tab changes use a short fade. Charts draw briefly with
  capped delays. Routine task and
  habit ticks use their control's feedback, while a completed quest may give a small spark.
  Decorative light and foil stay still; the running timer keeps its useful activity pulse.
  Hover targets never shift layout. System reduced motion and the e2e
  `data-motion="off"` switch stop animations and transitions, including pseudo-elements, while
  keeping final selection and focus feedback visible.
- **Writes**: only what is tapped or typed: on a day's page a tick, one property's value, a new task
  under the Tasks heading, or a thought-record row; on a week's page its Plus, Minus or Next section;
  a new quest's line under a week's or month's Quest XP heading; on a quest, its box, done date,
  counter and the day's XP stamp, its deadline, or a chapter added, rewritten or taken out, in the
  quest's own note. Each is written as the vault's Obsidian scripts write it, made over the note as it
  is on disk, and written only while the note still holds that.

### Monthly reflection

Each monthly dashboard has Reflection, Expenses and Life areas tabs. Reflection and Expenses
are free-form Markdown; each life area has a 0–10 rating and its own reflection. The fields live
in ordinary Markdown sections in that monthly note, leaving existing Dataview blocks and other
text intact. Existing `Month Summary`, `Expenses` / `Finance`, and `Spheres of Life` sections
are read and updated in place; expense image embeds are previewed from the vault, and the life-area
format keeps each reflection on one line. A recognized older monthly note that opens as prose offers
an explicit Monthly review button and a way back to the note. The month's Weeks tab shows each
complete seven-day week's logged hours, XP, average mood and sleep, and the weekly note's Plus,
Minus and Next. Quests shows earned, overdue and net XP using the existing quest rules, with a
quiet list of overdue quests; the values describe current progress on quests active in the chosen
month, not an attribution of each XP event to that month.

Edits are conditional on the section still matching what was shown. Drafts remain while switching
tabs, flush on leaving or closing, and failed or conflicting drafts are available for recovery.
Ambiguous sections and unfinished Markdown containers remain in the note editor.

The Money page presents a plain reflection and optional photo cards. Choosing a PNG, JPEG, GIF,
or WebP photo copies it to a new `_attachments` file beside the monthly note; the user never has
to type an image link. Saving stores an ordinary Obsidian embed in the note, while existing embeds
stay intact and can be removed from the page without deleting their files. A failed save keeps the
draft recoverable and leaves any newly copied attachment available in the vault.

## Calendar and timer

Calendar combines Epizen’s on-device Personal calendar with the calendars selected from macOS accounts.
The Calendars button groups iCloud, Google and other EventKit calendars under their account names.
Personal works before permission is granted. Its task category names and colours are editable in Daily preferences.
Each plan has one destination. The picker shows the account, calendar name and colour.

- **Daily note tasks**. Calendar plugin settings select sources for this vault. Each account calendar can contribute all events or just repeating ones. An event whose title matches a task category uses that category, with its first description line as the task. Other titles use the source’s chosen category or are skipped. Category exclusions apply across the selected calendars. Each occurrence is copied on its start date when the note is created. The copy begins unchecked with zero logged minutes. Calendar read failures leave the day usable with an explicit retry.

- **Top**. The system serif (`New York`, `--font-display`) with lining tabular figures gives Calendar's
  date headings the same display voice as periodic pages and Home. SF Pro uses tabular figures for times
  and durations. A fixed left-anchored `[ ‹ | Today | › ]` segmented glass capsule stays stationary across
  all week and month lengths while the date heading aligns right. A single underlined logged-time control
  opens the period's activity, including productive time, recovery, completed tasks, events and every
  category. A weekly summary links to the existing weekly note when available.
- **Time zone**. The city and UTC offset beside the date open a searchable zone picker. The app
  follows the Mac by default. A saved zone applies to timed events, scheduling and the
  current-time line across vaults. All-day entries stay on their calendar dates and daily
  tasks stay with their Markdown notes.
- **Grid**. The clock above the hour labels sets the daily start and end across vaults in
  whole hours. Right-click a folded band to open the corresponding setting. The default
  range is 07:00 to 22:00. A click expands the earlier or later band for the current visit.
  Each band marks the events it folds away. All-day events sit above the hours. The grid
  marks each hour with a hairline, with stronger marks every three hours. Today’s column is
  faintly lit. A timestamp in the hour gutter and a fine line behind the events mark the current time. Hour heights follow the available workspace.
  In a short window or when night hours expand, the grid scrolls with the dates and
  late-hours control pinned.
- **Events**: soft rounded fills in their calendar's colour with a solid rail down the left, side by
  side where they overlap: the title and time on one line, the notes under them (Senioro puts the
  task's words there). Even a short event gets one line for its title. When labels would overlap,
  they share the column side by side. Past events recede (the colour steps down, the words only one notch). An
  event lifts under the pointer and shows its edges. Calendar colours are data here, like the
  categories on the periodic pages.
- **Editing**: double-click a timed block or use its context menu to open the editor with the
  occurrence's scheduled date and time. Linked tasks show their current description, category and
  logged minutes and completion checkbox. Saving completion updates the source note and its plan
  percentage, even after the event moves to another day. Completed blocks show a check beside the title. Writable
  events can save dates, title and description to the original calendar. A first check-in gives an occurrence its own task in the daily note. Repeating events and read-only subscriptions support local completion, steps and minutes. Newly imported tasks carry an occurrence-specific focus ID.
- **Not drawn**: the time blocks under the notes' tasks. They are the timer's record; the minutes
  are what counts, and the calendar is Calendar.
- **Day**: one wide column and, beside it, the day's tasks with their minutes; pointing at one
  lights its events.
- **Timer**. A compact digital readout shows remaining or elapsed time, the timer mode, Pomodoro cycle
  pips (collapsing to `N/M` above 6 rounds) and the task. The session colour ties the progress rail and
  primary transport control to the category. Paused rounds show Resume. Short and long breaks use `--rest`
  and trigger automatically after the configured Pomodoro interval (or present an actionable ready prompt
  when auto-start is off). Settings → Focus timer configures Pomodoro, short break and long break durations,
  rounds per long break, auto-start break / next Pomodoro toggles, break notifications (native macOS banner
  plus a zero-blur in-app `.break-toast`) and synthesized Web Audio break melodies with live preview. Both
  Focus timer settings and Statistics include visual Pomodoro statistics across Today, Week, Month and Year
  with category-stacked bar charts and category breakdowns. Statistics switches between Focus time and Pomodoro in one card. The macOS break-ready banner offers Start break and Skip for the pending round. The sidebar pill carries the task and time while
  the session is active. Daily tasks show the same clock in place of the active task’s start button.
  A paused session shows its frozen time. Foreground completions request both a banner and a
  Notification Center entry. If access is denied, the in-app prompt links to notification settings.
- **Writes**: drawing on empty time (a drag, or a click for half an hour, on 15-minute marks) plans
  a task: an event in Calendar written as Senioro writes one (the category as its title, the task's
  words as its notes, in the category's calendar), linked to the task. The note only gets the task
  (when new) and Senioro's focus-id on its line, never minutes. Moving or resizing an event changes
  Calendar. Deleting a linked task from a timed block or a task list asks once and removes the task,
  its logged minutes and its linked events. Deleting an ordinary event only changes Calendar.
  The timer writes each finished stretch under its task, with its minutes; while that
  note is open in the editor, the stretch waits until editing ends.

## Menu bar item and panel

The menu bar shows the main window’s focus timer and gives quick access to the workspace.

- **Item**. An analog clock face drawn as a monochrome template so macOS tints it. During a focus
  round or rest, compact tabular digits show elapsed or remaining time. The current task’s category
  sits beside the focus time, including when paused. The tooltip carries
  the round’s name and paused or resting state. The clock keeps time while the workspace is hidden.
- **Panel**. Clicking the item opens a 392 × 568 point panel under it (`SF Pro` tabular typography,
  `14px` corner radius flush with `src-tauri/src/tray.rs`). Escape, a second click, or loss of focus
  dismisses it. The panel renders a translucent theme tint over native macOS `Effect::HudWindow` vibrancy
  (richer opacity in solid mode, airier in glass mode, fully opaque under `prefers-reduced-transparency`),
  topped by a subtle specular rim, hairline dividers and an accent timeline.
- **Shortcuts**. Daily note opens today’s note using the usual daily-note action. Calendar opens
  Epizen’s calendar with its tasks and events. These shortcuts are available when their features
  and the vault are ready. Open Epizen and Quit sit in the footer.
- **Sound**. Choose White noise, Brown noise, Rain or Forest birds. The player has a dedicated Play/Pause
  control and volume slider. The two field recordings ship with their CC0 credits. Playback
  continues while the panel is closed. A completed Pomodoro suspends the loop until the
  next round, keeping the sound and volume. A manual pause prevents automatic playback.
  Quitting or disabling the tray stops playback.
- **Tasks**. The active timer has one place to pause, resume, stop, or skip rest. When a Pomodoro
  finishes with Auto-start break disabled (the default), the menu bar shows the ready break duration
  and opens directly to an intuitive completion screen (`You’ve got a Pomo. / Time to relax.`) with
  Relax, Skip (starts the next focus round) and Exit controls. The task list
  shows open tasks in note order with their category and logged time. The category label uses the
  first linked plan’s calendar colour for today, falling back to the task category’s colour. Completed tasks sit under
  a closed disclosure with a count and show struck-through titles when expanded. Ready tasks
  retain 25 min, 42 min, Custom, and Live. Starting a round uses the same timer and note writes as the calendar.

## Library and media pages

Albums, films, books, podcasts and videos: the rated notes in `Rating/music`, `kino`, `books`,
`podcasts` and `youtube`. They are periodic pages in their look (the frame, glass, soft light, serif
display face and restrained motion), opened from "Library" in the sidebar, a
shelf's "See all", or the note itself. Their structure is Bookmory's library and book page and
Letterboxd's film page; their palette is Epizen's. The covers bring the colour.

- **Library**: a hero with the kind's name in the serif ("Library" on All), a line about it, an Add
  for every kind on every tab (the tab's own kind in the primary button, "+ Add film", the others as
  quiet chips beside it: "+ Album", "+ Book", "+ Episode"), and on the right three numbers (in all,
  this year, the average in accent) over the spread of ratings, a bar per tenth of the scale
  (Letterboxd's histogram, in sage). Word tabs below: All, where the library opens, then Albums,
  Films, Books and Podcasts. Then the toolbar, and the latest as covers or all of it as a list.
- **Toolbar**: after the one on Obsidian's bases, in Epizen's look. On the left, Covers or List: its
  mark in accent, the word and a faint ⌃⌄, in a hairline pill, opening a menu of the two ("the
  latest 15", "all of them, as a table"); then the count, muted ("The latest 15 of 533", "533
  results") and, faint, the filters on ("Films · ambient"). On the right, quiet words with their
  line-drawn marks: Sort, Filter, Properties and Search on the list, Filter alone on the covers.
  Each opens a small menu under it in the pages' glass, radius 14px: a check in accent by what is
  chosen, hints faint at the right. Sort: Recent (latest first), Rating (best first), Title (A to
  Z), the maker (A to Z) and Year (newest first). Filter: on All the kinds, each with its mark and
  count, several at once and none on for all; the twelve most used genres with their counts, several at
  a time; "Clear the filters" in accent. Filter lit (its mark in accent, a count on a sage pill)
  while any is on. Properties: the list's columns, ticked to show, the title always. Search: the
  word opens a field in its place (title, maker or genre); Escape empties and closes it. The menus
  take the focus, ↑ ↓ move in them, Escape or a click outside closes them. Covers or List, and the
  columns, are the app's (its settings), not the vault's; the sort is kept per tab for the session,
  and the search until the covers are shown. A row of filter pills exposes the period, recorded years,
  multiple genres, rating ranges or unrated items, release years, kinds and cover availability. New
  vaults start with This year; existing vaults retain the previous all-time view. Filters persist in
  settings, and a failed save leaves the selection visible with an explicit retry.
- **Covers**: fifteen listened to, watched or finished entries in the chosen sort order, then
  "Show 15 more" or "See all 533 in the list →". On All each card says its kind, faint,
  before the maker, and posters and square covers stand on one line with their titles level. The
  covers in a grid, each with its rating on a small glass pill in the top-right corner (a faint dash
  when not rated yet), the title, and the maker and year faint. Mixed views, including Home, add a
  matching top-left pill with a thin-line media-type mark: music note, camera, book, microphone or play. Covers lift under the pointer and load as they
  near the view. A calendar button opens a dimmed dialog with a calendar of covers (Bookmory's book calendar), of everything the filters
  show: the month's name in the serif beside a strip of the year's twelve months, each a small bar of
  how many (the shown month in accent, with a glow), ‹ › to step, and the month's days as a grid,
  Monday first, each day showing the covers of what was listened to, watched or finished: up to
  three fanned like cards in a hand, the best rated in front and the others tilted behind, a little
  darker, spreading when pointed at; "+n" when there were more. It opens on this month, or the
  latest month that has something.
- **List**: everything the tab, the filters and the search show, as a table after a base's, on the
  page without a card: a header in the label style that stays at the top as the list scrolls, then a
  row per note, 64px, a hairline under each short of its rounded ends. The cover small (44px tall,
  posters narrower; without one, its first letter in the serif), the title in the serif, who made it
  ("By" on All, Artist, Director or Author on a kind's tab), the year faint, the kind with its mark
  (on All), the first genre as a hairline chip and "+n" faint for the rest, the rating as a thin sage
  bar out of 100 with the number in accent, and the day ("27 Sep 2026"; Listened, Watched or
  Finished on a kind's tab). An empty value is a faint "—". Title, By, Year, Rating and the day sort
  as Sort does, the chosen one in `--text` with a small accent arrow (down for the latest, the best
  and the newest, up for A to Z). A row lights softly under the pointer and in accent when focused;
  a click opens its page, ↑ ↓ Home End and Page Up and Down move between rows, Enter opens. In a
  narrower pane the genres go first, then the kind, the year and the rating's bar. A search that
  finds nothing says so in one line, with "Clear the search". The list starts with ten rows and offers Show 10 more. Sort direction can be reversed,
  with a second sort for ties. Year filters use the listened, watched or finished date; kind,
  genre and minimum rating filters combine. A calendar icon opens all matching dates in a dimmed dialog.
- **Without a cover**: when notes in view have no cover, a faint line under the toolbar says how
  many of all that are in view (not only the latest fifteen), "533 without a cover · Find covers",
  the last two words in accent. A cover is the note's first
  embedded image before any of its text (after the overview link); an image further down, after a
  heading, is a page of the note, not its cover.
- **Empty tab**: a glass card: a kicker, "Your first book" in the serif, one line on what Add does,
  and the Add button. Videos aren't added from Epizen; their empty card says so.
- **Media page**: a rated note in those folders opens as a page; Edit note opens its text in the
  editor. The hero is the cover large, a soft backdrop of the cover itself blurred far out and veiled
  down to the page, the title in the serif, the maker and year, the genres as glass pills, and the date
  listened, watched or finished (a book's start date too, and how many days it took). On the right the
  rating as a ring out of 100, after the timer's: a thin sage arc with a glowing dot at its end and a
  faint tick every ten; drag round it or use the arrow keys (Shift for tens), or type the number below
  it. An album's favourite tracks follow in a glass card, numbered in accent, in the serif's italic;
  then the note's own text in a glass card (the cover embed left out, since the hero shows it). Its
  backlinks are in the right sidebar. Under a blank cover, a "Find cover" chip; over a cover, when it
  is pointed at, "Change cover" on a dark chip at its foot.
- **Finding covers**: the sheet "Find covers" opens, in Add's dark glass, wider: the count of notes
  without a cover in the serif, a thin sage line of how many were searched, and one honest line of
  where it is ("Searched 120 of 533 · 98 found, 74 sure · about 7 min left. MusicBrainz takes one
  search a second."), then chips to show All, Sure, Unsure, Nothing found or Failed, each with its count.
  A row per note, filling in as its answer lands: a round sage tick, the note's title with its maker
  and year faint, the cover found, and what it is ("Dog Man Star · Suede · 1994") with, faint under
  it, "Sure" and what it fills in ("fills Year, genre"), or why it isn't sure ("from 1961", "no
  director to check", "or Dog Man Star · NERVE · 2026"). A sure one is ticked; an unsure one isn't.
  "1/3 ›" steps to the next match found, × skips the note (Undo brings it back). At the foot, Stop
  (or Go on) and "Save N covers" in the primary button. Albums search Wikipedia first, with MusicBrainz as a fallback; failed searches can be retried. Searches go one note at a time per kind,
  the kinds side by side, at each service's pace: MusicBrainz one a second, iTunes about twenty a
  minute; a busy service is asked again after a pause. Closing with ticked covers unsaved asks first.
  A note is sure only when its title, its maker and its year agree with what was found (or, with
  no maker in the note, its title and year, and nothing else found as well); a title in another
  script ("Скромное обаяние буржуазии") is found by its label on Wikidata. Nothing that came out
  after the day the note was listened to, watched or finished can be it.
- **Finding one cover**: "Find cover" on a media page opens a smaller sheet with the best few covers
  found, each a cover card with its title, maker and year, and "Best match" in accent on a sure one,
  which is chosen; the chosen card is ringed in sage. A field above searches other words. The foot
  says where it saves and what it fills, with Cancel and Save cover.
- **Add**: a dark glass sheet over the window. A large search field that asks the kind's sources as
  typing pauses (a fifth of a second; MusicBrainz, which takes a request a second, waits a little
  longer): MusicBrainz and the Cover Art Archive for albums, Wikipedia for films, Wikipedia and Open
  Library together for books, iTunes for podcasts. Result rows with their cover, the title in
  semibold, the maker and year muted (or, from Wikipedia, its one line: "2023 film by Cord
  Jefferson"), the kind and genres faint; and a dashed "Enter it yourself". Each service's results
  show as soon as they land, the hint naming the one still being asked. Books list Wikipedia's first,
  then Open Library's, a book both have once, and each card says in a faint pill which one it is from.
  A Wikipedia result's director or author, year and genres come from Wikidata, read while it is
  pointed at, so picking it is quick; its poster or cover is saved. Picking one opens the form: the cover and
  a rating ring on the left; title, maker, year, genres (pills to remove, a field to add), rating and
  date on the right, the date set to today; the path it will be saved at, faint, and Save in the
  primary button. Nothing goes out until something is typed, and nothing is written until Save.
  The dates are date fields (above).
- **Adding a podcast episode**: the search finds shows; picking one lists its latest episodes (up to
  the 200 iTunes gives) under the show's own row, with a field that narrows them as it is typed, here,
  without asking again. Each episode is a row with the day it came out as a small leaf (the month in
  accent caps, the day in the serif, the year faint), its title, its date and length muted, and two
  faint lines of what it is about. Picking one fills the form: its title without its number (the
  vault's notes leave "#494 –" and "- #1073" out), the show as Author, the year it came out, the show's
  genre and the episode's artwork as the cover. "Enter it yourself" is there too, with the show filled
  in. Escape steps back: the form, the episodes, the shows.
- **Writes**: on a media page, setting the rating or a date (typed, or picked in the calendar) writes
  that one property, under the key the note already uses (`rating` or `Rating`), over the note as it is
  on disk. Add writes a new note in the vault's format for its kind and its cover as a new file in the
  kind's `_attachments`; neither ever replaces a file. A found cover is saved as a new file in the
  kind's `_attachments` and embedded as a new note's is, `![[name.jpg|240]]` on its own paragraph
  right after the overview link (or at the top of the body); the maker, year and genres it brings
  are written only where the note's property is empty or missing, under the note's own key, and no
  other line changes. The note is written only while it still holds what it held when its cover was
  looked for; one that changed meanwhile is left and says so. Changing a cover points its embed at a
  new image; the old file stays (`src/lib/coverEdits.ts`). A podcast note is one episode, named after it,
  with Author (the show), Rating, Year (only when known, where the vault's notes that have one put it),
  Genre and Listened.

### Library actions and properties

- A right-click on a cover, calendar item or list row opens a compact action menu. Open in new
  tab matches Command-click. Delete note asks once, then moves only the Markdown file into the
  vault's hidden `.trash` folder, where it can be restored. Attachments remain available.
- Genres and tags have an add/edit chip on the media page. Their values are ordinary YAML lists;
  each save checks that the edited property still matches what the dialog opened with.
- The add form accepts local PNG, JPEG, GIF or WebP covers for albums, movies, books and podcast
  episodes. The chosen image previews in the form and is copied beside the note on save. Albums
  accept an ordered list of titles, one per line, which takes precedence over a lookup.
- Saving an album in Library looks up its Wikipedia track listing. The selected Wikipedia album
  page or a unique album-title and artist match supplies the standard listing. An unavailable
  lookup or ambiguous match leaves the manual picker available. Existing albums can choose a
  page and edition, then star favorites. Stars use the sage accent. The full `tracks` list and `favorite tracks` are
  saved together in the Markdown frontmatter; the free-text Thoughts section stays editable below.

## Tabs and the right sidebar

A calm macOS Liquid Glass strip over the matte workspace canvas.

- **Tab bar**: a 44px strip (`--surface-rail`) across the top of the main pane, a subtle hairline under it
  that illuminates with a soft underside cast shadow as content scrolls beneath (`data-scrolled="true"`,
  no `backdrop-filter`). Recessed glass control capsules group the left sidebar toggle with back/forward
  on the left, and the Spike (`22px`) and right sidebar switches on the right. Between them sit floating
  30px pill tabs (`10px` radius, up to 188px each, "…" on overflow) and `+` for a new tab. The active tab
  lifts with `--surface-floating`, a top specular rim and a soft control shadow; inactive neighbors carry
  subtle vertical hairlines. Its × shows on the active tab and under the pointer.
- **Pinned tabs** sit at the left with a small pin in accent where the × would be; a click on the pin
  unpins. A right-click opens a floating Liquid Glass menu (`.tab-menu`, blurred within the `SMALL` guard):
  Pin or Unpin, Close, and Close other unpinned tabs.
- **Right sidebar**: as wide as the left one, `--surface-rail`, a hairline on its left. Its 44px head,
  level with the tab bar, names the note in front in the label style. Below, collapsible panels for
  **Backlinks** and **Local graph** (`248px` recessed framed panel).

### Keyboard shortcuts

⌘7 toggles the left sidebar, ⌘8 the Spike sidebar and ⌘9 the right; both have visible switches in the tab bar.
⌃3 collapses every folder in the file explorer, including nested folders and the selected
note's ancestors, without closing the note. Folder expansion survives hiding the sidebar.
⌘N opens New note, ⌘, opens Settings, and ⇧⌘H, ⇧⌘L and ⇧⌘D open Home, Library and today's
daily note. Today creates its note if needed, just as the calendar does. Existing tab and
history shortcuts remain. ⌥⌘1–8 select a tab and ⌥⌘9 selects the last. ⌃⇧O closes other tabs
while keeping pinned tabs and recovery drafts. ⌘E switches between reading and editing.
In the editor ⌘B and ⌘I format the selection, ⌘K starts a Markdown link, ⇧⌘X strikes text,
⌥⌘C marks inline code, ⌘S saves, and ⌘Return saves and leaves editing. Workspace commands
pause in modal dialogs. Settings includes a searchable shortcut reference with macOS key symbols.

The File menu includes Create new folder, Reveal current file in navigation (⇧⌘R), Show file explorer,
Open recent files and Search in all files (⇧⌘F). Settings → Hotkeys can add, remove or reset
bindings for each command. Search matches vault filenames, Markdown and base text.

### Sleep entry

The daily check-in edits sleep as two labelled fields, hours and minutes. The pair saves together
on Enter or when focus leaves both fields. Minutes are whole numbers from 0 to 59; the total
cannot exceed 24 hours. Empty fields clear the value, while zero remains a recorded duration.
Invalid or failed saves retain the draft for correction or retry. The note keeps its existing
decimal-hour `sleep` property. Weekly and monthly day rows and averages display whole hours and
minutes. Each recorded night contributes its duration in minutes, including a recorded zero.

## Checking a UI change

The e2e run saves every screen to `evidence/`. Hold them against this page: one accent,
nothing cramped, nothing cut off without "…", chevrons that match their folder.

### Monthly decisions, spending and Wheel of Life

Monthly reviews have a dedicated **Decisions** tab, distinct from the reflection: choices, reasons
and next steps. **Expenses** uses one autosaving card for the total, reflection and photo links. The attachment control sits beneath the full-width reflection. The card includes a manually entered total and optional three-letter currency,
kept separately from photos and finance prose. Home Summaries shows Decisions in its own column
and Expenses beside the month's metrics; unrecorded totals remain empty, including on months with
no daily notes. These values live in ordinary `## Decisions` and `## Monthly spending` sections.

**Wheel of Life** replaces Life areas in the interface. Eight coloured axes, a quiet polygon and
labelled scores show the month; zero is different from unrated. Clicking or keyboard-activating an
area selects its reflection. The rating is a row of direct 0–10 buttons with a clear selected state,
not a dropdown. Draft scores update the wheel immediately; changing areas retains drafts. The wheel
and editor sit alongside each other on wide panes and stack in narrow panes. Existing sphere
Markdown remains compatible.

Quest details offer **Edit quest** for title, description, XP, tier and target, with the existing
deadline control retained. Existing progress and log entries stay intact. **Delete quest** requires
a confirmation explaining that its log is also removed. Edits and deletion retain conditional-save
checks; a changed log or unrecognized nested content prevents deletion. Failed edits retain the
form and its draft, and closing with a draft asks before discarding it.

### Check-in status colours and habit history

Mood, energy, focus and social scores use a shared semantic scale: 1–2 red, 3 yellow and 4–5
green. The colour is selected from the unrounded value, with boundaries at 2.5 and 3.5; older
10/100 scales are normalized to five. Sleep below 6 or above 9 hours is red, 6 to below 7 is
yellow, and 7 through 9 is green. Missing values stay faint. `--metric-red`, `--metric-yellow`,
`--metric-green` and `--metric-empty` in `src/styles.css` apply to the daily check-in, Home
averages, period averages, daily rows and monthly summaries. Category and life-sphere colours
still identify their respective data; status colours describe the recorded check-in value.

The sidebar's **Habits** screen owns a daily routine across changing months. Active, Archived
and History collections lead to a selected habit's calendar, current streak, best streak, total
completions and consistency. The selected card, history and milestone bar share the habit's
color. Each card shows its icon and seven recent days. The inspector shows twenty weeks of
activity, daily target bars or a measured-value trend, and a navigable monthly calendar.
When only historical routines exist, the initial Active view opens History and offers to
continue the most recent set. Export journal saves or copies a portable Markdown report.

Definitions are ordinary Markdown notes under `Habits/`, with `type: habit`, a stable `habit_id`,
a name, aliases and dated tracking periods. Completions stay as normal daily checkboxes inside
`[!habits]` callouts, with `[habit::id]` inline fields for new records. Historical names connect
older records without rewriting their notes. Opening a day does not write a habit list; its
scheduled checkboxes are projected from the definitions, and an explicit check-in persists only
that record. The period rollups include scheduled habits even when a daily note is missing,
without treating that date as a written note.

Archiving ends a tracking period on the selected date and keeps past records. Reactivation
continues the same identity; the user can resume the paused streak or start a new current streak
while preserving the previous best. Paused days are not misses. Today is a grace day until checked
in, and a missed scheduled day breaks the streak. The manager provides a navigable calendar for
all past months. Archive, resume and create forms retain failed drafts and report conflicts.

### Focused preferences and file creation

Settings uses a searchable sidebar. Application groups Appearance, Hotkeys and Files & links.
Core Plugins groups Manage all and the individual plugin preferences. In narrow panes, Sections opens
the same grouped directory beside Search settings, with an accent bar marking the current page.
The directory uses the available pane width, including when both sidebars are open. The section title
shares a row with save feedback and enablement. A failed save keeps Retry beside the error.
Daily exclusions and editable category names have separate headings and controls. Shortcut placement
is visible in plugin rows alongside the enable switch, independent of Configure. Workspace and appearance preferences apply automatically. Assistant connection and voice credentials have explicit setup actions.
Core Plugins supports search, on/off filtering and inline configuration. Calendar configuration also
offers the application-wide time zone. Periodic notes uses a Daily / Weekly / Monthly selector.
Homepage shows lifetime progress while editing. Library owns catalogue sources and podcast
artwork. Appearance compares solid and glass surfaces before saving.

Daily notes offers a folder-scoped preview of existing notes before connecting their calendar dates.
The date-order choice uses an actual example. Duplicate-date choices and individual date corrections
sit behind Review existing notes. Connecting saves only app preferences; it never moves or edits notes.

Manual notes default to the current note’s folder. Each periodic note type has its own destination.
For an old vault-root default, use the vault’s Daily Notes configuration and recognized Calendar year
folders. New layouts use dedicated days, weeks and months folders under Calendar. A previously
configured location or naming pattern takes precedence.

The explorer has distinct New note, New folder and Collapse actions. A folder gets an inline name
field with Enter to create and Escape to cancel. Failed creation retains its draft. Empty folders
remain visible after reopening. Files & links stores per-vault defaults for notes, folder parents and
photos added to monthly notes. Periodic notes retain their own locations. Autocomplete supports
shortest, relative and vault paths, with a choice of wikilink or Markdown syntax.

### Markdown core and Core Plugins

A new vault opens as a Markdown workspace: files, editor, wikilinks, backlinks, tabs and history.
Settings → Core Plugins lists the [included workflows](docs/FEATURES.md#core-plugins).
Search is available by default. Existing vaults retain their choices on upgrade. The homepage's profile, memento mori, recent
check-ins, focus, tasks, spheres, quests and library sections can be selected individually.

The plugin list uses grouped rows, leading line icons, brief secondary descriptions and trailing
switches. Configure expands only the relevant options. This follows the AppLlama references for
Sorted³ settings, Endel notification preferences, Opal feature settings and Reeder's organization,
adapted to desktop controls and Epizen's sage palette. The research board is local in the work
artifacts; no mobile UI frameworks or dependencies are added to the app.

Disabled plugins leave Markdown untouched. Their navigation, dashboards and independent timers
or event subscriptions disappear, and expensive library, habit, quest and graph indexes are
skipped. Dependent daily plugins pause when Periodic notes is disabled, retaining their choices.
Switching into a vault without the timer pauses an old session; explicitly disabling an active
timer first requires stopping it and resolving pending saves so logged time cannot disappear.

The daily tab is **CBT**. Disabling CBT removes the tab, its shortcut and thought-record wizard;
an active disabled tab falls back to Overview. Check-ins has one enable switch plus Mood, Energy,
Focus, Social and Sleep selection. Historical values remain in the notes. Monthly and weekly
averages use only recorded days, and unrecorded metrics are omitted from cards, charts and columns.

### Obsidian Bases

The built-in **epiBase** plugin is enabled per vault in Settings → Core Plugins. When disabled,
embedded Bases show a quiet placeholder with a link to plugin settings and collapsed source.
The existing `bases` preference key remains compatible with saved choices.

Bases opens `.base` files directly from the explorer and renders `![[File.base#View name]]`
embeds and fenced `base` blocks. The explorer's New base action creates a normal `.base` file or
imports one without rewriting its bytes or replacing an existing file. Tables, cards and lists
use the original YAML, with no database, migration or sidecar. Reading a base never writes it.

A compact toolbar contains the view picker, result count, Views, Sort, Group, Filter, Properties,
Search, Refresh, New and Source. Configuration panels edit view names/layouts, nested all/any/not
filters for all views or one view, multiple sort priorities, grouping, selected/reordered properties,
column labels, formula columns and summaries. Table headers sort, lists have markers/indentation,
and cards support vault cover images, size, fit and aspect ratio. Imported column widths are honored.
New opens the normal note-creation flow in an unambiguous folder from the base's filters.

Standard file metadata includes names, folder, path, extension, size, timestamps, tags, links,
embeds, backlinks and properties; attachments can participate through their metadata. Formulas
use a bounded interpreter for arithmetic, dates/durations, text, lists, objects, links and file
functions. They cannot invoke JavaScript, Tauri or Obsidian plugins. Formula errors stay local to
cells where possible. Unavailable third-party view types retain their YAML and do not block other
views. Remote image URLs remain offline; HTML is treated as text. Complex regular expressions
are refused rather than allowed to block the app.

Applying view settings patches YAML nodes while preserving comments, unknown options and other
views. All writes are atomic, expected-content checked and scoped to the vault. Table property
edits replace only the selected frontmatter value; the rest of the note remains byte-identical.
Failed configuration saves retain their draft, and navigation exposes unsaved YAML for recovery.
Embedded edits replace only the selected fenced block. Refresh picks up external edits without
silently replacing an unsaved draft. Reading panes can widen to 1040px for embedded bases and
1280px for standalone bases; horizontal overflow belongs to the table.

Older declarative Dataview TABLE queries still render through the same engine. They remain
queries in their original notes; no DataviewJS or Obsidian plugin code is executed.

### Spike assistant and desktop companion

The original Spike artwork is an 8×11 transparent sprite atlas, with its original frame timing.
Spike is an optional per-vault plugin. Existing connected assistants and desktop companions stay
enabled on upgrade; new vaults opt in from Settings → Core Plugins. Configure leads to Spike settings,
including the local companion controls, without discarding other preference drafts. Disabling
Spike first flushes the conversation and refuses to discard a failed save, then removes its
sidebar, companion and listeners while retaining its settings and history.
A small Spike button in the tab bar or ⌘8 opens and closes the conversation sidebar. At wide sizes the sidebar
gets its own 400px column; on smaller windows it overlays the right edge. Messages have clear
speaker labels, readable Markdown, source links and optional read-aloud controls. Action cards
sit beside the turn that produced them, with a destination, a preview, and a confirmed result.
An interrupted turn offers Resume or End this turn. The conversation owner lives outside the
rendering boundary so a view failure cannot discard a draft.

Settings offers ChatGPT subscription through installed Codex CLI and OpenAI API as distinct
connections. Subscription login stays with Codex; it never becomes an API-key requirement or
silently falls back to API billing. Missing CLI/sign-in and exhausted limits remain local errors.
Codex returns proposed actions through the same review, receipts and conditional-save interface.
Its worker has a read-only sandbox and no local shell, computer, plugin or child-agent tools;
only Epizen's typed actions can write notes. The API connection keeps its key in macOS Keychain and offers the
model, current-note sharing, review/automatic action mode, spoken replies, profile note and
link-capture folder. These choices belong to the vault. The speaking voice is clearly identified
as AI-generated. Recording has an explicit listening state, elapsed time, Send voice and Cancel.
Closing the conversation stops the microphone. Failed transcription retains the recording for
retry. Spoken replies are played in complete bounded chunks and stop immediately when cancelled.
Subscription voice uses the Speech framework with on-device recognition required, and the macOS
system voice for replies. It asks for Speech Recognition permission only when transcribing a
user recording. Unsupported languages, denied permission and cancellation leave typed chat available.
Dictation can independently use on-device recognition, OpenAI or OpenRouter. API dictation has
a native transcription-model picker with a Custom model option and a Keychain credential; OpenRouter's key is separate
from OpenAI's. Only an explicit voice send uploads a recording to the selected provider. There
is no fallback between providers. Existing assistant connections retain their prior speech route.
Voice settings can be saved without connecting the conversation provider.

The desktop companion is optional and works even before connecting an AI account. Its transparent
window stays above ordinary apps and joins workspaces without taking keyboard focus. Dragging
moves Spike; clicking him or Talk opens a compact prompt pill, and the small toolbar pauses motion. A right-click hides him and the prompt. `prefers-reduced-motion` always wins. Working, review and error states use the corresponding
original animations, with short generic labels that expose no note content on the desktop.
Closing the main window while the Spike plugin is enabled saves and hides it; explicit Quit exits
the app. The main controller remains the sole owner of agent actions.

Personal context comes from the chosen profile, relevant note excerpts and bounded searches of
past conversations in the current vault. The user can edit or remove remembered facts in ordinary
Markdown. The assistant distinguishes self-reports from suggestions and does not invent a
psychological diagnosis. A supportive CBT conversation uses the existing thought-record format,
keeps unfinished feelings empty, and opens the saved record in today's note. Ambiguous daily-note
dates require choosing a note rather than creating a duplicate.

Ordinary note capture uses the configured Inbox unless the user names a destination. The action
card previews the path and complete Markdown before saving. A successful creation opens the note;
an existing destination is reported without replacing it or silently changing the title.

Conversation history and action receipts live in isolated app settings, outside the vault. Saves
are atomic and revision-checked. A successful note/calendar action is not repeated after a failed
model continuation. Uncertain writes retain recovery text; stopping a retry preserves that text
and prevents replay. Export creates a new Markdown file through a user-selected destination and
never replaces an existing file. A complete export permits moving to a new conversation when the
old conversation cannot be saved.

### Plugin display configuration and isolation

Every plugin has Configure next to its enable switch. Compact/comfortable layout is saved per
vault; module-specific options set daily-note, habit, calendar and statistics starting views and
optional summary sections. Disabled plugins retain these choices. Existing folders/templates
and library setup open from the relevant panel without discarding other preference drafts.
Shared display context carries validated values; modules read only their own choices. Home,
Library, Calendar, Graph, Habits, Quests and Statistics have independent rendering recovery while
workspace navigation remains available. Ordinary note drafts live outside these optional screens.

Spike's atlas wakes only at its original frame boundaries and stops while the page is hidden.
The tab-bar mark is still. Typing in the composer retains the rendered Markdown of earlier
messages. Vault link indexes reuse normalized filename and folder-suffix lookups, including
inside epiBase, with the same duplicate-name, explicit-path and Unicode resolution rules.


### Spike quick prompt

Clicking the desktop companion opens a small rounded prompt with a quiet status, text field,
Speak and Send controls. Dragging never opens it. The global shortcuts are ⇧⌘Space for typing
and ⌥⇧⌘Space for dictation; a second dictation shortcut sends the recording. They are registered
only while the Spike plugin is enabled. A shortcut-registration failure reports a local error, while clicking
Spike remains available. The regular ⌘8 sidebar command stays local to Epizen.

The prompt opens at Spike's position and current workspace without bringing the main app
forward. Preview windows stay with their own workspace in an isolated session. Escape or the close control saves
the draft and stops recording; a failed save keeps the pill open with its text. Its per-vault
app-owned draft survives hiding and restarting. A submitted prompt retains a stable identity until
the main conversation has saved it, so retrying a handoff cannot repeat a request or note action.
Unsent sidebar drafts remain separate. Proposed changes still require the normal review unless
the user enabled automatic actions; the pill links directly to the conversation for review.
Only the main conversation executes tools. The pill has scoped dictation and capture commands.

### Spike capture and appearance

Spike's edge companion offers Speak and Text buttons. Right-click hides him temporarily; ⇧⌘Space summons him with the prompt and hides both on a second press. Hiding retains the startup preference and saves the draft first. Global capture
uses CoreGraphics screen coordinates to locate the cursor's display on Retina Macs, with a fallback
for hidden workspace windows. A stale close never hides a later opening. Capture remains on the
preview's verified display/Space during tests. The prompt appears centered directly below Spike,
with a brief entrance and a small companion hop; Reduce Motion disables both.

The microphone meter reflects measured audio energy. Listening, transcription, failure and retry
remain explicit states. Model and reasoning effort use labelled native dropdowns, with a custom
model escape hatch. Explicit effort reaches both Codex and the API adapter; Connection default preserves legacy routing. App-wide Appearance settings offer Liquid glass, opacity, and optional ambient motion for every vault.
The workspace and native title bar always have an opaque backing. Glass composites the selected local wallpaper inside the workspace. The compact prompt can use native macOS material. Ambient movement is opt-in and respects Reduce Motion.


The default text prompt is a 352px-wide single-row pill, approximately 50px high. It grows with
multiline text (up to 96px) and actionable feedback rather than reserving a large empty window.
Old replies stay hidden on a fresh opening. Native bounds follow measured content; Spike and the prompt move together when dragged or when feedback needs more room, staying within the display work area. The companion toolbar disappears while the prompt is open. Appearance is one global app preference, independent of Spike and vaults.
When local speech reports service failure, guide the user to macOS Keyboard → Dictation and retain
the recording for retry. Never silently route on-device recordings to a cloud provider.

### Spike opens app workflows

“Start CBT” opens today’s existing five-step thought-record form. Opening an existing day does
not write; a missing day uses the ordinary reviewed creation action. A repeated request keeps
any unfinished form text. Saving a conversational record reveals the CBT tab without reopening
an empty wizard. A requested page can reveal the hidden main window; background checks keep it hidden.

Spike adds categorized daily tasks and weekly/monthly quests through the same Markdown writers
as their composers. It saves only supplied personal reflections. Planned minutes never become
completed work. Requested calendar blocks use exact local times or the first free interval in
morning (09–12), afternoon (12–18), evening (18–22), or the day (09–22). The proposal shows the
chosen times, and the native writer rechecks a free slot before creation. No fitting interval is
an explicit error. Successful receipts prevent duplicate events on retry.

The built-in `SPIKE.MD` defines the assistant’s behavior. Root vault `AGENTS.md` and `SPIKE.MD`
are reread for every model request as bounded, user-maintained preferences. Profile and note
sharing remain separate. Hidden archives are not loaded automatically. Disabled plugins reject
their typed actions; an already reviewed action remains recoverable if its plugin is disabled.


Selected assistant catalogue entries use the existing Library metadata and cover workflow.
The proposed note includes the user's watched/read/listened date, 0–100 rating and comments.
Applying downloads the cover through the network boundary, creates one new attachment, then
conditionally creates the Markdown note. Durable cover receipts recover only verified image
bytes after interruption and reuse the attachment on retry. A failed download keeps the note
proposal; it does not silently omit artwork. A failed note creation keeps any saved cover
available for recovery. Saved entries open their media page. Saved calendar blocks reveal their
date once; subsequent calendar navigation remains under the user's control.

### Desktop conversation and wallpapers

Spike keeps a compact Write / Dictate dock below his sprite. Clicking Write or Spike opens the anchored composer. The action menu holds conversation, dictation and close controls. Recording shows a live level meter, elapsed time, cancel and send. Replies to the current request can expand in place. The companion settings show the same dock, visibility, animation and shortcut controls.

Appearance → Liquid glass includes an app-owned library of local pictures, animated GIFs and compatible MP4 or QuickTime movies. Adding makes a copy outside the vault. Save appearance applies the selected background and opacity across vaults. Moving media pauses when the workspace loses focus or is hidden. Still mode and Reduce Motion use a stationary frame, and Reduce Transparency uses the solid workspace. Removing an imported copy leaves the source file intact.

### Core Plugin host

Each optional workflow declares its stable ID in the catalog and its contributions in
`src/lib/builtins/`. The catalog supplies Settings, route ownership, display defaults and
dependencies. Workspace routes consult the active vault's effective plugins on each render,
including when a tab is restored or revisited. Disabling a dependency pauses its dependents
and keeps their saved settings. Markdown editing, the file explorer and workspace navigation
are host services. Core Plugins ship with Epizen.

The vault’s Obsidian Daily Notes folder and filename pattern supply the initial daily destination,
including for older setups with the root/ISO default. Epizen naming overrides take precedence.
New days use the usual built-in Markdown. When a habit is first logged, its row keeps its place
in the daily list. A new habit callout goes before the CBT stream. The stream also recognizes
callouts already stored among older reflections.

**Habits.** Configure Habits → Manage tracked habits opens the routine in Settings. Adding,
archiving, reactivating and continuing an older habit use the same schedule editor and Markdown
definitions as the Habits page. A plugin switch only changes preferences.

**Menu bar.** The Menu bar plugin can run independently of Calendar, Periodic notes and Focus
timer. Its settings control panel density and ambient sound. Daily note and Calendar shortcuts
follow the corresponding plugins. A hidden panel can keep playing sound. Disabling Menu bar
closes the panel and stops sound while Focus timer keeps its own deadline. Existing vaults
inherit the status item's former visibility on upgrade. Focus timer controls and pending-save
recovery are also available from Settings → Focus timer when Calendar is disabled.

**Language.** An opt-in per-vault plugin (`Language`, requiring `Periodic notes` and disabled by
default on both new and upgraded vaults) adds a `Language` tab right after `CBT` on daily notes
(`Overview | Tasks | Habits | Quests | CBT | Language`), a read-only `DailyEssayCard` on that day's
`Overview` tab whenever today has saved or reviewed language practice, visual read-mode pages for
`language-study-note` and `language-lesson` files (switching cleanly to raw Markdown via `⌘E`), and
`/language` + `/english` commands in Spike. All state lives in ordinary Obsidian-compatible Markdown
under the configured vault folder (`English/` by default, validated against hidden or `..` segments):
`Profile.md` (CEFR `A1`–`C2` sub-skill indices, Nation's Four Strands balance and the spaced-retrieval
Error & Concept Ledger), `Assessments/` (the Day-1 adaptive placement diagnostic and periodic
check-ins), `Lessons/` (Writing, Grammar, Vocabulary and Speaking sessions keeping untouched learner
prose or verbatim transcripts under `## Response` / `## Transcript`, structured `## Feedback`, and a
`**Language:** [[...]]` link on that day's note), `Study Notes/`, and an optional `Curriculum
Guide.md`. Study Notes are conscious: neither placement nor AI evaluation ever auto-creates files in
`Study Notes/`. Instead of a generic recommendation hero, the `Language` tab highlights the learner's
clickable `MistakesBoard` (`All / Needs note / Saved`) alongside a streamlined mode bar; clicking a
mistake opens its quick rule, real slips and a conscious `+ Create study note` action (opening
`StudyNoteSheet` with a live visual card preview and optional AI card drafting). Study notes render as
minimalistic, glanceable visual rule cards (`memory_hook` shortcut bar, Core Rule, `Quick Rules`
formula cards, red/green `Don't say → Say` contrast pairs, `Watch Out` traps, `From My Writing`
history and an interactive `10-second check` tap quiz with zero disk writes). Grammar and Vocabulary
use a focused one-at-a-time tap-to-answer stepper (4-option multiple choice and word-chunk tiles, no
answer-spoiling hints). Speaking provides calm cue points and microphone dictation/transcription with
no robotic system TTS playback. Reviewed essays render screenshot-clean marked copy over untouched
learner prose using `:root` `--metric-red` strikethrough cut pills and toggleable `--metric-green`
add pills paired with a synchronized `312px` ADHD-friendly feedback rail (or inline inspector on the
daily overview card and narrow panes, with zero `backdrop-filter`).
