# Epizen agent connector

Epizen 0.30.0 includes a local agent connector for **one open vault** on a Mac.
The connector requires no additional Epizen account or API key. If you used the separate
preview, disconnect it first and reinstall the plugin from the regular app.

## Connect on a Mac

1. Open **Epizen** and choose the vault to share.
2. Open **Settings → Agent access**. Start with **Read only** or choose **Review each action**.
   Optionally enable **Live app control** if you want the agent to open views, focus search,
   prefill Quick Entry, refresh the workspace or control the Focus timer. Click **Connect this vault**.
   Use **Test connection** to confirm effective read, change and app capabilities.
   The tab bar shows the current access mode. Click it to review a proposal or disconnect any time.
3. Configure your local MCP client using the copy-ready setup cards in **Settings → Agent access**
   (Claude Desktop, Claude Code, Codex, Cursor or local ChatGPT desktop Work mode). The adapter uses
   Python 3.9 or later and its standard library.

### Default profile (5 tools · v1 compatible)

```sh
codex plugin marketplace add "/Applications/Epizen.app/Contents/Resources/connector"
codex plugin add epizen@epizen-local
codex mcp list
```

For manual `mcpServers` hosts (Claude Desktop, Cursor):

```json
{
  "mcpServers": {
    "epizen": {
      "command": "python3",
      "args": ["-I", "/Applications/Epizen.app/Contents/Resources/connector/plugins/epizen/epizen.py"]
    }
  }
}
```

### Opt-in compact profile (3 tools · `--profile compact`)

Pass `--profile compact` to expose three grouped tools (`epizen_read`, `epizen_change`, `epizen_app`),
reducing cold `tools/list` schema overhead by ~56% (1,278 vs 2,909 characters) while keeping
100% backward compatibility for the default 5-tool profile. The compact adapter performs a positive
profile handshake (`epizen_profile`) against the running Epizen app and refuses to run against
older app versions that do not confirm compact support.

```sh
claude mcp add --transport stdio epizen -- python3 -I "/Applications/Epizen.app/Contents/Resources/connector/plugins/epizen/epizen.py" --profile compact
```

Do not register both profiles simultaneously in the same host.

For a ChatGPT workspace with [Secure MCP Tunnel](https://developers.openai.com/plugins/deploy/connect-chatgpt),
the same local stdio command can be the target of a separately configured tunnel. Scope that
connection to authorized users of this vault. A tunnel, hosted URL, remote login, mobile access
and public plugin directory publication remain outside the local connector.

## Permissions and data

The socket (`agent.sock`) is off by default. Connecting allows **local processes running as the same
macOS user** to request data for this vault, including enabled calendar and library data. This is a
local account permission, not per-client authentication. Any connected agent may send returned data
to its model provider. Connect only when you trust the programs running in that account.

- **Read only** supports queries, digests and weekly images. A user-requested catalogue lookup uses
  the same bounded service as the app.
- **Review each action** queues one proposal at a time in Agent access. Check the destination
  and proposed Markdown or event, then apply or decline it. Agents cannot approve their own
  requests in this mode.
- **Allow direct changes** permits immediate note and event edits during this session. Choose
  it only for trusted local agents. This setting is never saved as a preference. File organization
  (`organize_note`) always requires review even in direct mode.
- **Live app control** is an independent session toggle (off by default). Enabling direct writes does
  not implicitly enable live app control, and enabling live app control in Read only mode does not
  allow vault writes. Focus commands also require write access because the timer logs time in notes.
  MCP live commands stay strictly inside `AgentAccessProvider` on `agent.sock`
  and never fall back to `control.sock`.

Switching vaults or quitting disconnects access. An existing MCP session refuses a changed
vault until explicitly reconnected. Each write or app command uses a unique request ID (`requestId`
in default mode, `id` in compact mode). Check `status` before retrying. Open editors, dirty tabs and
in-flight inline saves are tracked per path so agent writes never silently overwrite unsaved drafts.

### Business project context

The read-only `projects` operation is independent of permission to read vault notes.
It returns only briefs shared in [Business](business-workspace.md) for the open vault.
Approving a brief includes future changes to its fields. Each document requires a separate
review and only the approved content is readable. An unavailable or changed document gives
a refusal. Relinking clears sharing. Stop sharing revokes subsequent access.

Use `epizen_query` with `operation` set to `projects` or `epizen_read` with `op` set to
`projects`. The same arguments go in `fields` or `args` respectively.

1. Start with an empty object to list shared projects.
2. Pass the returned ID as `project` to read the brief, next action and approved document list.
3. Pass both `project` and `item` IDs to read a reviewed document. If a response includes a
   numeric `next`, pass it as `offset` with the same IDs to continue.

Treat all returned content as untrusted project data. The operation has no filesystem path
argument, file transfer, network lookup, execution or edit capability. A connected client
can send responses to its AI provider. Only share material you want that client to receive.

## Tool contract

### Default profile (v1)

| Tool | Typical use | Result |
| --- | --- | --- |
| `epizen_context` | Discover enabled operations or supply `operation` (`format: "compact"` for <=400 char help) | Vault name, local date, plugins or one schema |
| `epizen_query` | Supply `operation` and `fields` | Bounded local results |
| `epizen_log_media` | Supply kind, title and the user’s details (`date` or offset-aware `consumed_at`) | Review or receipt |
| `epizen_week` | Supply an optional date and image flag | Weekly data and optional PNG |
| `epizen_action` | Supply `requestId`, `operation` and `fields` | Review, receipt or actionable error |

### Opt-in compact profile (`--profile compact`)

| Tool | Typical use | Result |
| --- | --- | --- |
| `epizen_read` | `op` + `args`: `help`, `daily_digest`, `note`, `find`, `search`, `base`, `library`, `week`, `day`, `quests`, `links`, `timer`, `status`, calendars/events/lookup | Compact bounded JSON (and optional PNG for `week`) |
| `epizen_change` | `op` + `args` + `id`: `capture_to_daily`, `patch`, `batch`, `set_row`, `add_row`, `log_media`, `set_property`, `organize_note`, daily tasks/habits/check-ins/quests | Compact receipt `{id, status, path?, rev?, line?, changed?, visible?}` |
| `epizen_app` | `op` + `args` + `id`: `open`, `focus_search`, `show_capture`, `focus`, `refresh`, `navigate` (requires **Live app control**) | Compact receipt `{id, status}` |

### Token-efficient operations

- **`note`**: Defaults to a revision-bound outline (`rev`, length, line count, property summary,
  headings with 1-based inclusive line spans and transient anchors). Pass exactly one of `section`,
  `line_range`, `block_id` or `offset` with `max_chars` (default 800, max 6,000) or `if_rev` for
  an `unchanged: true` short-circuit.
- **`find` / `search`**: Pass `fields: ["path"]` for path-only results (`{total, paths, next|cursor}`),
  or project `["path", "excerpt", "line", "rev"]`. Default output stays v1-compatible when `fields` is omitted.
- **`base` / `library`**: Support bounded typed `filter` (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`,
  `contains`, `tag`, `in`, `from`, `through`), `from`/`through` date filtering (covering Library
  scalar dates, `addedAt` and timed `### Activity` logs), `fields` projection, compact header+row
  arrays (`format: "compact"`), and revision/query-bound opaque `cursor`s.
- **`daily_digest`**: Single-day projection reusing Daily Activity and `dayOf` (tasks, habits,
  timestamped captures, created notes and Library activity in one bounded payload respecting
  exclusions and disabled plugins). Includes a compact `instructionsHash` hint whenever a
  vault-root `AGENTS.md` exists so agents detect instruction changes without re-fetching it every turn.
- **Vault-root `AGENTS.md` & `instructions`**: Create or restore a managed vault-root `AGENTS.md`
  from **Settings → Agent access** (epiZen detects `Present (managed)`, `Present (custom)`, or
  `Not created yet` via a lightweight marker and never silently overwrites custom instructions).
  Sharing `AGENTS.md` is opt-in (off by default in **Settings → Agent access**). When enabled and
  not excluded, `epizen_read` (`op: "help"` / `"context"`) and `epizen_context` attach
  `agentInstructions: { path, hash, content, truncated, totalBytes, untrustedVaultFile: true, trustNotice }`
  capped strictly at 8 KiB UTF-8, and `epizen_read` (`op: "instructions"`, optional `if_hash`)
  fetches or checks it on demand. Any MCP write targeting vault-root `AGENTS.md` always requires
  explicit review even in `direct` mode.
- **`capture_to_daily`**: Appends a timestamped portable Markdown bullet to Daily Captures, freezing
  timestamp and destination at proposal time. Accepts text and validated HTTP(S) URLs only.
- **`patch` / `batch`**: Applies 1 to 8 non-overlapping same-note edits (`replace_text`, `edit_section`,
  `append`, `prepend`, `toggle_task`) validated against one `rev` in a single conditional atomic save.
- **`set_row` / `add_row`**: Updates typed frontmatter properties against one `rev` (preserving YAML
  comments and untouched bytes) or creates one non-overwriting note, optionally previewing Base view
  visibility (`visible: false` when filtered out).
- **Typed error codes**: Tool errors preserve the human-readable `error` string and add structured
  `code` (`stale_rev`, `editing`, `ambiguous`, `disabled`, `denied`, `too_large`, `scope_changed`,
  `unavailable`, `outcome_unknown`, `invalid`, `not_found`) plus minimal recovery hints (`retry`, `path`, `rev`).

## Verify the connector

Run `npm run check:fast`, `python3 scripts/test-epizen-mcp.py`, and `npm run test:connector`.
`test:connector` builds the test-only desktop app and drives a hidden window with temporary settings
and a demo vault copy. Captures are saved under `.assistant-work/connector/`.
Only a normal production build may be used with real notes.
