<p align="center"><img src="assets/branding/epizen.png" width="160" alt="Epizen — aqua glass brain" /></p>

# Epizen

Epizen is a macOS-first second brain built with Tauri 2, Rust, React and TypeScript. Open an
Obsidian-compatible vault to keep notes, journals, tasks and media records as Markdown. Create or
edit notes in the workspace, bring in an existing folder, or capture through the optional Spike
text and voice prompt. Find things again through the file tree, vault search, wikilinks and
backlinks. Optional plugins add views for journals, habits, media and more.

[Download the latest release](https://github.com/botsiti/epiZen/releases/latest) ·
[All features & shortcuts](docs/FEATURES.md) · [Changelog](CHANGELOG.md) · [Release process](RELEASING.md) ·
[Develop and verify](#develop-and-verify)

Ordinary notes open in Live Preview by default. Switch between reading and editing with the book or pencil button. Settings → Editor controls the default view and editing mode.

## What you can do

- **Write and connect notes.** Frontmatter, wikilinks, embeds, callouts, tasks, highlights and a live
  Markdown preview. Tabs, history, backlinks and graphs keep navigation close at hand.
- **Manage files safely.** Rename from the title with automatic incoming-link updates, duplicate,
  reveal in Finder, or move a note to recoverable trash from the sidebar. Saves check for external
  edits, and failed saves preserve your text.
- **Choose your plugins.** New vaults start with Markdown. Enable Homepage, epiBase, Library,
  Graph, Spike, Periodic notes, Habits, CBT, Check-ins, Quests, Statistics, Calendar, Focus timer and Menu bar in
  Settings → Plugins. Existing vaults keep their workflow choices on upgrade.
- **Use your Obsidian Bases with epiBase.** Open or import `.base` files and embed named views in notes.
  Configure tables, cards and lists with properties, nested filters, sorting, grouping, formulas
  and summaries. Edits remain ordinary YAML and Markdown with conflict-checked saves.
- **Track your routines.** Use a daily checkbox, set a target with a unit, or log a measurement.
  See streak milestones, consistency, and charts for each habit. Export their definitions and history as Markdown.
- **Make the workspace your own.** Preview 24 color themes or paste your own in Settings → Appearance.
  Dedicated settings pages for periodic notes, Homepage,
  Library, Quests, Files & links and Hotkeys. Create folders inline and drag notes between them.
  Choose where new notes go, how links are inserted, and whether links follow moved notes.
- **Keep Home focused.** A compact overview of your day, life spheres, eight quests at a time and
  ten recent library entries, with dedicated views for the full collections. Choose which sections
  to display and set a lifetime horizon for Home and Summaries.
- **Review your year.** Open Summaries from Home to see each month's reflection and daily averages.
  Monthly pages include money notes, optional local photos, life-area ratings and weekly reflections.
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
- **Talk to Spike anywhere.** Enable the Spike plugin and click the desktop companion to open
  a compact text or voice prompt. Drag Spike to move him. The prompt follows and fits above him near the bottom edge. Right-click hides Spike; ⇧⌘Space shows or hides him and the prompt. A separate shortcut opens dictation;
  **⌘8** opens and closes the full conversation sidebar. Choose on-device, OpenAI or OpenRouter
  transcription with your own model and Keychain credential. Type or record a voice message to add library entries, create or edit notes, capture links, schedule
  calendar blocks, or open today’s CBT form. Library captures keep the supplied date, rating and comments and use the catalogue’s cover. Daily tasks, quests and monthly fields use the same Markdown formats as the app’s composers. Spike can recall
  relevant past conversations and preferences you choose to keep in an editable profile note.
  Proposed changes can be reviewed or applied automatically when you enable that preference.

![The mixed library with media-type badges](docs/images/library.png)

![Spike’s compact quick prompt, shown with demo content](docs/images/spike-quick-prompt.png)

## English practice from a terminal

Install the English skill once in each vault where you want to practice. From the vault root, run:

```sh
python3 /Applications/Epizen.app/Contents/Resources/scripts/install-english-skill.py .
```

From a source checkout, run `python3 scripts/install-english-skill.py "/path/to/vault"`. The installer copies the skill and its reference material into the vault and registers the Claude Code command. It preserves existing files and reports naming conflicts.

Start a terminal agent in the vault. In Codex, try `$english grammar past perfect`. In Claude Code or Spike, try `/english grammar past perfect`. For another agent, ask it to read `.agents/skills/english/SKILL.md` and create an exercise. The agent can use the same profile and Markdown lessons as Epizen.

## Your vault stays yours

Notes remain plain Obsidian-compatible Markdown. There is no app-managed account, database,
sync or execution of Obsidian plugins. Settings and conversation history live outside the vault.
Network requests are limited to library lookups and optional assistant requests you trigger;
calendar access uses local EventKit. Spike can use the installed Codex CLI with your existing
ChatGPT subscription, or an OpenAI API key stored in macOS Keychain. Choose the connection in
Spike's settings. For a subscription, install Codex CLI and run `codex login` once; normal plan
limits apply. Messages and relevant context are sent through the selected provider when used.
Codex owns its login; Epizen does not read or copy its tokens. Dictation is configured separately
from the assistant connection: use on-device recognition or send recordings to your chosen OpenAI
or OpenRouter transcription model. API usage is billed by that provider. On-device recognition
uses Apple’s local speech model on supported macOS 26+ systems. macOS can download the language on first use. Older systems use Keyboard Dictation with Speech Recognition permission. Subscription spoken replies use the macOS
system voice; API spoken replies are AI-generated.

Enable **Settings → Plugins → Spike**, then choose **Configure → Set up Spike** to connect the
assistant, choose a profile note, configure dictation and show the desktop companion. The companion can be shown before connecting an AI
account. Conversation history is scoped to the vault, and Export creates an ordinary Markdown
transcript, including unsent text and unresolved changes, without replacing an existing file.

The quick prompt keeps unsent drafts when hidden or restarted. Submitted requests enter the same
conversation and review flow without replacing an unfinished sidebar draft. Closing the main
window saves and hides it while Spike is enabled; use **Quit Epizen** to exit the app.

| Shortcut | Action |
| --- | --- |
| ⌘7 / ⌘9 | Toggle the left / right workspace sidebar |
| ⌘8 | Toggle the Spike conversation sidebar |
| ⇧⌘Space | Show or hide Spike and his prompt from any app |
| ⌥⇧⌘Space | Start or finish Spike dictation from any app |

Spike’s global shortcuts are active while its plugin is enabled. The [feature guide](docs/FEATURES.md)
contains the complete plugin list, setup details, limits and keyboard reference.

Every plugin row has Configure. Display preferences belong to the vault: compact or comfortable
layout, the initial daily tab, habit collection, calendar view and statistics range, plus optional
progress, activity and history sections. Existing folder, template and source setup is reachable
from the same panels. Disabling a plugin retains its choices and leaves Markdown untouched.

## Install

For 0.27.0 and later, download the **macOS universal ZIP** from the release, unzip it and drag
**Epizen.app** into Applications. The same app contains the Intel and Apple Silicon executables
and its built-in plugins. The web interface targets the macOS WebKit shipped with Safari 16.4 or newer. Earlier releases offer an Apple Silicon ZIP. The release notes identify
the signing status. An ad-hoc signed build may require approval in System Settings → Privacy &
Security on first launch. Each archive has a SHA-256 checksum. [GitHub Releases](https://github.com/botsiti/epiZen/releases)

Open a vault and choose **Settings → Plugins** to enable the workflows you want. Search is
available immediately with **⌘⇧F**. For example, enter `path:"Meeting notes/" file:review`
or `task-todo:(call OR email)`. To keep an iCloud calendar out of daily tasks, open **Settings →
Calendar → Daily note tasks** and choose **Calendar only** for that calendar. Routine calendars
start with this choice unless they already have an explicit import preference.


## Develop and verify

Start in [src/main.tsx](src/main.tsx) and [src/App.tsx](src/App.tsx) for the React workspace, or
[src/lib/fileSearch.ts](src/lib/fileSearch.ts) for search rules. The typed
[src/lib/api.ts](src/lib/api.ts) bridge calls commands in [src-tauri/src/lib.rs](src-tauri/src/lib.rs).
The Rust [Vault](src-tauri/src/vault.rs) owns filesystem access to vault files. App settings and
conversation history live in a separate [configuration directory](src-tauri/src/settings.rs).
The [module guide](docs/module-design.md) describes plugin and testing seams, and
[decision records](docs/decisions/README.md) explain the boundaries to preserve.

Use the Node version in `.nvmrc` and the Rust toolchain in `rust-toolchain.toml`. On the Mac, install
dependencies with `npm ci`. Start with the tests closest to the change, without opening the app:

    npm test -- src/lib/fileSearch.test.ts src/lib/linkIndex.test.ts src/lib/saving.test.ts
    npm run test:rust -- vault::tests

The first command exercises search, backlinks and save coordination. The Rust tests use disposable
files to cover note creation, byte-preserving reads, conflicts and path checks. Run `npm run check:fast`
for the broad headless pass and the PR gate. It also checks versions, lint, types, all Vitest and Rust
tests, and the demo fixture's integrity.

For a change that needs desktop coverage, verify the built-in display and Desktop 2 before launching
anything. Build once with `npm run build:e2e` and run the relevant WebdriverIO suite, for example
`EPIZEN_TEST_DISPLAY=builtin npm exec -- wdio run e2e/wdio.base-files.conf.ts`. The harness creates
its own disposable vault and configuration. For manual development, use a temporary demo-vault copy
and separate configuration:

    EPIZEN_DEMO=$(mktemp -d /tmp/epizen-demo.XXXXXX)
    cp -R demo-vault "$EPIZEN_DEMO/vault"
    EPIZEN_VAULT="$EPIZEN_DEMO/vault" EPIZEN_CONFIG_DIR="$EPIZEN_DEMO/config" \
      EPIZEN_PREVIEW_DESKTOP_ONLY=1 npm run tauri dev

The overnight entry point is `EPIZEN_TEST_DISPLAY=builtin npm run check` on the Mac, or
`gh workflow run full-check.yml --ref main` for the pushed default branch. It adds a debug Tauri build
and all native journeys, with screenshots in `evidence/`. The GitHub workflow is manual. Use the
[working agreement](AGENTS.md) for display rules and validation details, [DESIGN.md](DESIGN.md)
for visual review, and [RELEASING.md](RELEASING.md) for production packaging and publishing.
