# Epizen agent connector

This separate preview connects a local agent to **one open Epizen vault** on a Mac.
Use the included Epizen Agent Preview build. The public 0.29.0 app does not contain
the agent interface. No API key, second AI account or vault copy is required for normal use.

## Connect on a Mac

1. Open **Epizen Agent Preview** and choose the vault to share. This separate preview uses
   its own settings. Start with a copy of the demo vault. Avoid editing the same vault in
   two apps at once. To build the preview from source, run `npm ci` and `npm run build:connector`.
2. Open **Settings → Agent access**. Start with **Read only** or choose **Review each action**.
   Click **Connect this vault**. The tab bar shows the current access mode. Click it to review a proposal or disconnect any time.
3. Install the local Epizen plugin from the preview folder in a compatible agent. Python 3.9 or
   later runs the included standard-library adapter. In Terminal, open the extracted folder containing `plugins` and run these commands with Codex installed.

```sh
codex plugin marketplace add "$PWD"
codex plugin add epizen@epizen-local
codex mcp list
```

For ChatGPT desktop Work mode or Codex, choose the Epizen source in the Plugins Directory
after adding the local marketplace. A restart may be needed to discover a new source.
See [OpenAI’s local plugin packaging guide](https://developers.openai.com/plugins/build/plugins).
For any other local MCP host, set transport to stdio, executable to `python3` and arguments
to `["-I", "/absolute/path/to/plugins/epizen/epizen.py", "--preview"]`.

For a ChatGPT workspace with [Secure MCP Tunnel](https://developers.openai.com/plugins/deploy/connect-chatgpt),
the same local stdio command can be the target of a separately configured tunnel. Scope that
connection to authorized users of this vault. A tunnel, hosted URL, remote login, mobile access
and public plugin directory publication are outside this preview.

## Try it

- “I listened to Glasshouse Weather yesterday. Give it 70/100 and add my comment ‘I really liked it.’”
  This takes one tool call for a new entry. Epizen selects the music folder, local date,
  artist field, rating type and year overview. A matching title requires choosing an existing
  entry before updating it. Catalogue artwork is optional.
- “Show me last week by day, with an image and the leading categories.” The PNG is drawn from
  Epizen’s Monday–Sunday rollup. It contains no desktop, note body or unrelated window pixels.
- “Find unfinished tasks mentioning the launch. Add a step to the one about release notes.”
  Ask the agent to identify the exact day and task before editing.

## Permissions and data

The socket is off by default. Connecting allows **local processes running as the same macOS user**
to request data for this vault, including enabled calendar and library data. This is a local
account permission, not per-client authentication. Any connected agent may send returned data
to its model provider. Connect only when you trust the programs running in that account.

- **Read only** supports queries and weekly images. A user-requested catalogue lookup uses the
  same bounded service as the app.
- **Review each action** queues one proposal at a time in Agent access. Check the destination
  and proposed Markdown or event, then apply or decline it. Agents cannot approve their own
  requests in this mode.
- **Allow direct changes** permits immediate edits and controls during this session. Choose
  it only for trusted local agents. This setting is never saved as a preference.

Switching vaults or quitting disconnects access. An existing MCP session refuses a changed
vault until explicitly reconnected. Each action uses a unique request ID. Check status before
retrying. A save already in flight can complete during disconnect. The app checks the current
vault and expected note text, rejects overwrites and uses durable native write receipts.
No operation exposes arbitrary Tauri commands, shell access, Keychain data or assistant
conversation history. The adapter does not listen on an HTTP port.

## Tool contract

| Tool | Typical use | Result |
| --- | --- | --- |
| `epizen_context` | Discover enabled operations or supply one operation name | Vault name, local date, plugins or one schema |
| `epizen_query` | Supply `operation` and `fields` | Bounded local results |
| `epizen_log_media` | Supply kind, title and the user’s details | Review or receipt |
| `epizen_week` | Supply an optional date and image flag | Weekly data and optional PNG |
| `epizen_action` | Supply requestId, operation and fields | Review, receipt or actionable error |

The default search returns six matches with short excerpts. `find` indexes words in Markdown
and all filenames on demand. Repeated searches reuse postings. `search` accepts Epizen search
operators and can include Base YAML and Canvas text. `read_note` starts with 1,600 characters.
Use the returned offset for more. Structured queries include a selected Base view, links, library,
day, quests, timer, calendars, events, catalogue lookup and request status.

Actions cover Markdown creation, append and exact edits, property changes, link capture, daily
tasks and steps, minutes and completion, check-ins, habits, weekly and monthly quests, period
sections, thought records, Language exercises and study notes, calendar creation and planning,
focus controls and navigation to enabled Core Plugins. Use `epizen_context` with an operation
name for the exact fields. The adapter does not expose every UI command.
The `organize_note` action supports rename, duplicate, move and recoverable trash.
Those actions always require approval in Epizen, even in direct mode. Source text is checked
again before the existing file workflow runs. Moving a vault, permanently deleting data,
account settings, installing plugins and granting permissions stay outside the connector.

## Verify the preview

Run `npm run check:fast` and `npm run test:connector`. The latter builds the test-only
desktop app and drives a hidden window with temporary settings and a demo vault copy. It verifies
the real stdio exchange, a PNG review, a reviewed album write, duplicate protection, unrelated
file integrity and disconnect. Captures are saved under `.assistant-work/connector/`.
Only a normal production build may be used with real notes.
