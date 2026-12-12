# Desktop workspace decisions

Recorded 2026-12-12 for the local desktop branch.

## Vault search

Use a workspace sidebar view and the existing query grammar shared with Graph. Filename is
the default scope in the sidebar and explicit content operators make wider searches
intentional. Quotes preserve literal case in sidebar search, irrespective of the Aa setting.
Only a submitted query or an opened result is recorded in the per-vault search history.
This supersedes the all-files modal and its combined implicit path and content match.
The existing Recent Files command and Graph query semantics keep their own entry points.
