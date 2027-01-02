<p align="center"><img src="assets/branding/epizen.png" width="160" alt="Epizen — aqua glass brain" /></p>

# Epizen

A calm, macOS-first Markdown workspace for knowledge work and agentic workflows. Open an
Obsidian-compatible vault, write and connect ideas, then enable only the workflows you want.
Built with Tauri 2, Rust, React and TypeScript.

[Download the latest release](https://github.com/botsiti/epiZen/releases/latest) ·
[All features & shortcuts](docs/FEATURES.md) · [Changelog](CHANGELOG.md) · [Release process](RELEASING.md) ·
[Contributor guide](#develop-and-verify)

Ordinary notes open in Live Preview by default. Switch between reading and editing with the book or pencil button. Settings → Editor controls the default view and editing mode.

## What you can do

- **[Switch between Life and Business](docs/business-workspace.md).** Start a project with a brief or link a folder. Move work across the board, schedule private tasks by week and turn a passage in a document into a task. Your Life editor and tabs stay open.
- **Write and connect notes.** Frontmatter, wikilinks, embeds, callouts, tasks, highlights and a live
  Markdown preview. Tabs, history, backlinks and graphs keep navigation close at hand.
- **Manage files safely.** Rename from the title with automatic incoming-link updates, duplicate,
  reveal in Finder, or move a note to recoverable trash from the sidebar. Saves check for external
  edits, and failed saves preserve your text.
- **Choose your [Core Plugins](docs/FEATURES.md#core-plugins).** Settings → Core Plugins lists
  the workflows included with Epizen. Enable them per vault. Existing choices survive upgrades.
- **Use your Obsidian Bases with epiBase.** Open or import `.base` files and embed named views in notes.
  Configure tables, cards and lists with properties, nested filters, sorting, grouping, formulas
  and summaries. Edits remain ordinary YAML and Markdown with conflict-checked saves.
- **Track your routines.** Use a daily checkbox, set a target with a unit, or log a measurement.
  See streak milestones, consistency, and charts for each habit. Export their definitions and history as Markdown.
- **Make the workspace your own.** Preview 24 color themes or paste your own in Settings → Appearance.
  Choose fonts for the interface, note text and code. Change the note font size independently
  or zoom the whole interface with ⌘+ and ⌘−. Use ⌘0 to return to 100%.
  Dedicated settings pages for periodic notes, Homepage,
  Library, Quests, Files & links and Hotkeys. Create folders inline and drag notes between them.
  Choose where new notes go, how links are inserted, and whether links follow moved notes.
- **Keep Home focused.** A compact overview of your day, life spheres, eight quests at a time and
  ten recent library entries, with dedicated views for the full collections. Choose which sections
  to display and set a lifetime horizon for Home and Summaries.
- **Review your year.** Open Year in review from Home, Summaries or Statistics to compare months, inspect
  daily activity and browse the year's library. ⌘-click the year arrows to compare years in tabs.
  Expand individual months to read their reflections and decisions.
  Monthly pages include money notes, optional local photos, life-area ratings and weekly reflections.
  Open Wheel of Life to read all eight comments together. The yearly wheel compares each area
  across months and links back to the original notes.
- **Customize the editor.** In Settings → Editing toolbar, pin the toolbar or let it hide,
  arrange your buttons, and choose a highlight style and colors. Assign each color in Hotkeys.
- **Date an entry.** New albums, films and books use the local day when you opened Add.
  Choose Add only to leave it undated or Log now to record a timed activity.
- **Review quests and statistics.** Browse quests by month, track progress and XP, inspect daily
  focus by task and category, and see habit completion as proportionally filled monthly bars.
  Configure XP per logged minute and split task rewards across your own life spheres.
- **Bring your own notes.** Open a vault directly. When you enable Periodic notes, its settings
  connect existing folders, recognize older names and resolve duplicate dates without renaming notes.
- **Choose your check-ins.** Enable or hide mood, energy, focus, social and sleep. Averages count
  only recorded days; a month without a metric omits it. Disabling CBT removes its daily tab.
- **Build your library.** Albums, films, books, podcast episodes and videos, with covers, ratings,
  metadata, advanced filters, paginated covers and a calendar view. Mixed shelves identify each kind with a small cover badge.
  Add notes, find covers, suggest existing genres, and keep favorite album tracks and thoughts.
- **Plan and focus.** Built-in daily, weekly and monthly pages, an offline Personal calendar and a choice of iCloud and Google calendars through macOS,
  and a focus timer. Focus uses the calendar’s time zone to choose today’s tasks and log their times. The optional menu-bar
  timer shows the active category beside the time. Its panel opens your daily note or calendar
  and plays offline rain, forest birds, white noise or brown noise. Logged time stays in your daily notes.
- **Follow your character’s progress.** Compare life spheres, see the next level within reach
  and revisit completed quests by tier. Weekly and monthly charts show the values for each day.
- **Connect a local agent.** The [agent connector](docs/agent-connector.md) lets you grant
  access to the open vault and review proposed changes.

![The mixed library with media-type badges](docs/images/library.png)


## English practice from a terminal

Install the English skill once in each vault where you want to practice. From the vault root, run:

```sh
python3 /Applications/Epizen.app/Contents/Resources/scripts/install-english-skill.py .
```

From a source checkout, run `python3 scripts/install-english-skill.py "/path/to/vault"`. The installer copies the skill and its reference material into the vault and registers the Claude Code command. It preserves existing files and reports naming conflicts.

Start a terminal agent in the vault. In Codex, try `$english grammar past perfect`. In Claude Code, try `/english grammar past perfect`. For another agent, ask it to read `.agents/skills/english/SKILL.md` and create an exercise. The agent can use the same profile and Markdown lessons as Epizen.

## Your vault stays yours

Notes remain plain Obsidian-compatible Markdown. There is no app-managed account, database,
sync or execution of Obsidian plugins. Settings live outside the vault.
Calendar access uses local EventKit. Epizen contacts external services for requested Library lookups,
Language review and optional transcription. Language practice works offline. In Settings → Language,
choose a ChatGPT subscription through the installed Codex CLI or a separately billed OpenAI API key
for review. Choose dictation separately. API credentials stay in macOS Keychain.

The [feature guide](docs/FEATURES.md) covers setup, limits and keyboard shortcuts.

Every plugin row has Configure. Display preferences belong to the vault: compact or comfortable
layout, the initial daily tab, habit collection, calendar view and statistics range, plus optional
progress, activity and history sections. Existing folder, template and source setup is reachable
from the same panels. Disabling a plugin retains its choices and leaves Markdown untouched.

## Install

For 0.27.0 and later, download the **macOS universal ZIP** from the release, unzip it and drag
**Epizen.app** into Applications. The same app contains the Intel and Apple Silicon executables
and its Core Plugins. The web interface targets the macOS WebKit shipped with Safari 16.4 or newer. Earlier releases offer an Apple Silicon ZIP. The release notes identify
the signing status. An ad-hoc signed build may require approval in System Settings → Privacy &
Security on first launch. Each archive has a SHA-256 checksum. [GitHub Releases](https://github.com/botsiti/epiZen/releases)

Open a vault and choose **Settings → Core Plugins** to enable the workflows you want. Search is
available immediately with **⌘⇧F**. For example, enter `path:"Meeting notes/" file:review`
or `task-todo:(call OR email)`. To keep an iCloud calendar out of daily tasks, open **Settings →
Calendar → Daily note tasks** and choose **Calendar only** for that calendar. Routine calendars
start with this choice unless they already have an explicit import preference.


## Local agent connector

[Connect a desktop agent](docs/agent-connector.md) to the open vault using the optional plugin bundled with the app.
Access starts off and ends when you switch vaults or quit.

## Develop and verify

Epizen keeps notes, journals, tasks and media records in an Obsidian-compatible vault. Open an
existing folder, create and edit notes in the workspace, or capture through the optional
[local agent connector](docs/agent-connector.md). Retrieve notes from Files, sidebar search,
wikilinks and backlinks.

Start in [src/main.tsx](src/main.tsx) and [src/App.tsx](src/App.tsx) for the workspace. Search
rules live in [src/lib/fileSearch.ts](src/lib/fileSearch.ts). The [typed bridge](src/lib/api.ts)
connects the UI to [Tauri commands](src-tauri/src/lib.rs). The [vault decision record](docs/desktop-workspace-decisions.md#adr-0001--markdown-vault-boundary)
explains how Rust owns vault I/O and keeps user notes separate from app configuration.

Use the Node version in `.nvmrc` and Rust toolchain in `rust-toolchain.toml`. Install dependencies once
with `npm ci`. For a change to note retrieval or saving, run the relevant focused checks on the Mac.

    npm test -- src/lib/fileSearch.test.ts src/lib/linkIndex.test.ts src/lib/saving.test.ts
    npm run test:rust -- vault::tests

The Vitest fixtures cover search, backlinks and save coordination. Rust uses temporary files
to check byte-preserving reads, path checks and save conflicts. The first Rust run builds the
test binaries. `npm run check:fast` runs the wider headless suite and serves as the PR gate.

After `npm run tauri -- build --bundles app`, run `npm run smoke:local` for a hidden Mac check of
the production app on a disposable vault. Visible desktop journeys belong on a hosted Mac.
Use the manual workflow for the intended pushed revision.

    gh workflow run full-check.yml --ref main

Use the intended branch in place of `main`. To exercise local changes in a dedicated Mac test
login or VM, run `EPIZEN_ISOLATED_DESKTOP=1 npm run check`. Both paths run the overnight suite
with disposable vaults and screenshots in `evidence/`.

See the [working agreement](AGENTS.md) for runner policy and validation details, the
[Core Plugin guide](docs/module-design.md#add-or-change-a-core-plugin) for feature modules,
[DESIGN.md](DESIGN.md) and [REVIEW.md](REVIEW.md) for review, and [RELEASING.md](RELEASING.md)
for production packaging and publishing.
