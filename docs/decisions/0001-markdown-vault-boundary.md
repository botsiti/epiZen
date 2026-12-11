# ADR-0001 · Keep user notes in the vault and route access through Rust

- **Recorded** 2026-12-11
- **Status** In effect. Records an existing boundary.

## Context

Epizen opens folders people can also edit in Obsidian or a text editor. The workspace and
plugins need to read and update notes safely while those tools can change files independently.
[The original vault change](https://github.com/botsiti/epiZen/commit/b6d117aa5c97c90f38a45edd06f500aeca8e939a)
introduced opening, creating and editing files in place. It is evidence of the implementation,
with no contemporaneous decision record identified.

## Decision

Keep Markdown files in the selected folder as the source of truth for notes. Send vault I/O
through the typed [frontend bridge](../../src/lib/api.ts), the
[Tauri commands](../../src-tauri/src/lib.rs) and the Rust [Vault](../../src-tauri/src/vault.rs).
Vault checks paths against the canonical root, creates files without replacing existing ones,
and compares the previous text during atomic saves. Keep Epizen-managed settings and assistant
history in the [app configuration directory](../../src-tauri/src/settings.rs).

## Consequences

The current rationale is that people can edit the same files elsewhere and retain readable
notes independently of Epizen. Search and backlinks derive from the vault's current contents
and can be rebuilt. App-only preferences and conversation history travel separately from the
vault folder. External edits can cause save conflicts, so features that write notes must handle
that result and preserve the user's draft. Reuse the guarded vault API for new write paths.

Existing Rust tests exercise stale saves, note creation and root containment with temporary
files. The [demo-vault integration tests](../../src-tauri/tests/demo_vault.rs) verify that feature
writes change only the intended paths in a disposable copy.
