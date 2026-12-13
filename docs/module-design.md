# Module design

Epizen applies the [Codebase Design principles](https://github.com/mattpocock/skills/tree/main/skills/engineering/codebase-design)
at its existing feature seams. A module owns behavior and its tests; its callers should not need
to know its internal sequencing or dependencies. Feature modules ship as [Core Plugins](FEATURES.md#core-plugins) in the macOS application.

## Assistant

The workspace talks to `AssistantWorkspace`; original artwork is exposed separately by `Spike`.
The controller owns conversation state, pending actions and save ordering outside the rendering
recovery subtree. Pure rules in `src/lib/assistant` prepare changes without performing I/O.
The typed bridge and native assistant module validate requests before delegating them.

There are two real model adapters: fixed-endpoint OpenAI API requests and a bounded Codex CLI
process using its managed ChatGPT login. Both return the same conversation/action contract.
Neither gets a shortcut around reviewed writes or vault path checks. The process module owns
bounded I/O, cancellation and child cleanup for Codex and local speech synthesis. Speech owns
permission handling, on-device recognition and temporary audio cleanup.

## Core Plugin preferences and lifecycle

The `CORE_PLUGINS` catalog in `src/lib/pluginCatalog.ts` owns names, identifiers and dependencies.
Only modules imported from the application bundle run. The existing `plugins` preferences key and
each manifest ID stay stable across display-name changes. `effectivePlugins` determines
what can run; a disabled parent pauses dependents while preserving their configured choices.
Per-vault display settings are validated in `pluginDisplay.ts`. Settings owns one editable draft;
the runtime context exposes saved values, not another mutable store. Feature screens consume
their own view and section choices. Presentation changes never rewrite notes.

Module failure recovery belongs around optional screens, with ordinary note editing and workspace
navigation outside. Timers, native calendar listeners and expensive indexes keep their existing
enable/disable lifecycle guards. Disabling an active timer still requires settling its pending saves.

## Enforced seams and verification

`test/module-seams.test.ts` prevents feature UI/native invocation in domain rules, rejects external
imports into private assistant implementation, and detects runtime cycles among domain modules.
Behavior tests cover independent vault preferences, disabled dependencies, failed-save drafts,
provider failure, process cancellation and a failed optional screen beside an unaffected note draft.
Native journeys prove changes against disposable vault copies and keep all unrelated files identical.

`App.tsx` continues to compose existing modules and shared navigation. Further extraction should
move coherent behavior behind a smaller interface, not move its parameter list into another file.

## Add or change a Core Plugin

1. Give the feature a stable ID and a manifest under `src/lib/builtins/`. Register it in `src/lib/pluginCatalog.ts` and add a symbol in `src/components/PluginIcon.tsx`. Settings builds the switch and display controls from the catalog. Stored IDs belong to the vault, so keep the ID stable when renaming a feature.
2. Declare standalone workspace views in `routes`. The workspace checks their owner on navigation, reload and Back. If the feature embeds content inside a core Markdown note, keep its plain-text representation available and check the effective plugin state at the embed and command entry points.
3. Use `requires` for a feature that cannot run independently. For example, Language uses daily notes for its practice tab and lesson links. Enabling Language enables Periodic notes. Turning Periodic notes off pauses Language and retains its saved choices. Use `integrations` for extra capabilities shared with another module. Calendar can create events by itself. When Periodic notes is active too, it can also plan daily tasks. Gate both the control and the underlying I/O for that integration.
4. Implement the view in its feature folder and keep parsing and update rules in its domain module. Use the existing typed bridge for vault, calendar or settings operations. Scope subscriptions to the active vault and unmount cleanup to the active view. Keep recoverable drafts outside any screen-level error boundary.
5. Declare `views` and `sections` in the manifest for saved presentation choices. Read them with `usePluginDisplay(id)` and scope CSS to the feature surface. See the Calendar manifest for a starting view and the Habits manifest for configurable sections. The shared appearance tokens keep custom layouts consistent with the active theme.
6. Cover the feature alone, with its integrations enabled, with each required parent paused, and after reload. Update the expected dependency behavior in `src/lib/plugins.test.ts` when adding a dependency. The pairwise test enables and removes every pair of switches. Add an interaction test that observes cleanup or absence of I/O, and run a disposable-vault journey when the integration can write a file.

Search defaults on for both upgraded and fresh vaults. A saved off switch takes precedence. Navigation, Markdown editing and the recent-file picker remain workspace services when optional plugins are off.
