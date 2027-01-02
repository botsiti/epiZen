# Life and Business

Select **Business** above the sidebar or choose **Open Business projects** in Commands.
With the sidebar hidden, the same switch appears beside the tabs. Return to **Life** for
your vault. The open editor stays mounted, with its draft, tabs and scroll position intact.
During the same session, switching back to Business returns to the project section or
filtered list you left. Restarting opens the project index on your next visit.
Drag the sidebar edge or press **⌘7** to hide or show it. Both workspaces remember
the same width and visibility. With the sidebar hidden, use the toolbar to switch back.

## Start without a folder

Choose **New project** and enter a name. The default status is **Planning**. You can
add a brief and next action immediately, then link material from **Sources** when ready.
The first location you link becomes the main source. Projects start private. Saving a
project never creates a folder on your drive.

## Work across projects

Choose **Gallery**, **List** or **Board** above the project list. Drag a card between
Planning, Active, Waiting, Paused and Done, or use the status menu on the card. The
menu works from the keyboard. Use **Edit** to archive a project. You can restore it
from **Archive** by choosing another status.

The project color follows its name from the sidebar to the gallery, board and calendar.
The progress ring counts completed tasks. The date shows the next unfinished task.

**My tasks** brings together the private checklists of all non-archived projects.
Choose a day to see its tasks. **Add task** starts with that date while the day is
selected. Choose **All dates** to see overdue and upcoming work, including tasks without
a date. Drag an open task onto a day or click its title to edit it. Open a row’s
project name to see the rest of that project’s tasks.

The checkmark completes a task. Switch to **Completed** to reopen one. Use **Undo** or
**⌘Z** while the confirmation is visible to reverse a move or completion. Due dates
use your app’s calendar zone. They do not create events or reminders in Apple Calendar.

In Life, open **Calendar** and look above the hours in **Day** or **Week**. Dated
tasks from non-archived projects appear under **Projects**. Click the checkmark
to complete or reopen a task, the task title to edit it, or the project name to
open the matching task list in Business. Moving a due date updates both views.

To schedule a task here, choose **New task**, a day and a **Project**. A project
task lives in Business. Choose **None · Daily note** to create a regular note task.

Tasks are private even when the brief is shared. The **Next action** field in the
brief is separate, and it is included when you share that brief. If another window
changes a project, **Review latest** keeps the draft open. Epizen combines separate
edits and offers **Use saved** and **Keep mine** for each competing field.

| Shortcut in Business | Action |
| --- | --- |
| ⌘7 | Hide or show the sidebar |
| ⌘K | Jump to a project, open task or command |
| ⌘F | Search the current list or document, or open Jump to |
| ⌘G / ⇧⌘G | Next or previous match in the document reader |
| ⌘N | Start a project, or add a task in a task list |
| Escape | Close a dialog, clear a search, or go back from a project |

## Link local projects

1. Choose **Link project** and select folders or files in Finder. Select several to create
   separate projects. Each project starts private. Pick a specific project root instead of
   a parent containing unrelated repositories.
2. Open **Edit** to name the project, group it under a business, set a status, write a
   brief and choose a next action. Pinned projects stay first. Search works across these
   fields and source names. Use **List** for a compact portfolio.
3. In **Sources**, choose **Link source** for an additional location, such as a script
   in another folder. A file-only project can provide context. Choose a folder as the main
   source when the project needs to receive copied skills or plugins.
4. Choose **Refresh projects** after making external changes. Use **Relink** if a drive moved
   or Epizen can no longer identify its folder. Check the replacement carefully. Sharing
   resets when you relink. **Archived** projects retain their briefs. **Unlink project**
   removes the local record and its sharing permissions. The original files stay on disk.

Links and project briefs are stored in the Mac app configuration for the current vault.
They do not sync with Markdown or create a database in a project. Back up the configuration
and original project files separately. The catalog supports up to 512 projects with up to
32 sources and 512 tasks per project, subject to the 8 MB project list limit.

Existing project lists stay in the original format until you save a task or an
unlinked project. Those records require format 2 and Epizen 0.42 or later. A save
uses the original format again when the last task is gone and every project has at
least one linked location. Opening Business alone never converts a catalog.

## What appears in Business

If a drive reconnects and an older link stops working, open **Sources → Relink**
and choose the same folder once. New links use a persistent volume identifier
where available and still verify the folder identity. A skill alias pointing outside
that folder stays unavailable until you explicitly link the original location.

The gallery reads the catalog. Opening a project reads a limited inventory of known
locations. Epizen skips worktrees, package dependencies and builds. It never needs a
recursive scan of your coding or video collection. The inventory includes up to 600 items
and displays a notice when a limit is reached.

- **Context** shows instructions including `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`,
  `.claude/CLAUDE.md` and `GEMINI.md`, Markdown and text at the selected root, plus one
  level of `docs`, `brain`, `.claude/rules` and `.cursor/rules`. Link nested folders
  individually for their local rules. Preview opens UTF-8 text up to 256 KB as plain text.
  Use **⌘F** for literal text search. Select up to 500 characters and choose **Task from
  selection** to open an editable, private task. Only **Add task** saves it.
- **Skills** finds folders containing `SKILL.md` under `.agents/skills`, `.claude/skills`,
  `.codex/skills` and `skills`, including recognized plugin skill folders. An individually
  selected skill folder works too. Aliases pointing to one manifest share a row. Separate
  installs keep their locations. An outside link needs explicit selection of its original.
- **Plugins** recognizes portable `plugin.json`, `.claude-plugin/plugin.json` and
  `.codex-plugin/plugin.json` manifests, including project plugin folders. These are local
  files. Each client decides what it can activate.
- **Sources** keeps links, media filenames and file sizes. Use the arrow to reveal the file
  in Finder. Epizen does not open the contents of footage, render a timeline or transcribe
  media. Attach text transcripts or subtitle files alongside the project.
- **Global** inspects personal agent skill directories and the Claude and Codex plugin
  caches on demand. A cached version may be inactive. Global files remain outside
  the connector’s project list.

## Transfer a skill or plugin

Choose **Copy to…** on the item or press ⌘C on a focused skill or plugin. You can also use
the copy icon. Open the destination and choose **Paste here…** or press ⌘V. This temporary
selection belongs to Epizen and leaves the system clipboard alone. Review the destination,
file list and executable count, then choose **Confirm copy**.

A skill can go to an Agents, Codex or Claude skill folder under a linked project or to a
personal skill folder on this Mac. A plugin copies to the destination project’s `plugins`
folder. Epizen never activates a plugin or runs a copied script. Some agents automatically
discover skills in these locations. Only copy packages you trust.

A transfer creates a new package only. The destination must be unused. Changed contents,
unsupported hidden files, nested symlinks, special files, bundles over 32 MB, more than
512 entries or over 12 nested folders stop the operation. Remove a copied package yourself
in Finder if you no longer want it. Unlinking a source does not delete copies.

## Decide what AI can see

**Ask** uses your existing assistant settings for one question. Choose up to five documents
with the brief and review the exact text. The total limit is 40,000 characters. Sending is
explicit. Codex uses your installed CLI. OpenAI API requests use your configured key and
may incur charges. The answer is read-only. This flow grants no ongoing connector access.

**Share brief** allows clients connected through [Agent access](agent-connector.md) to
request the project’s name, type, status, business, brief and next action, including future
changes to these fields. Documents require individual approval. Open a file and choose
**Share this version**. A change to the text pauses access until review. Stop sharing
blocks future reads and removes those approvals. An agent may retain earlier responses.
Review content for confidential material before sharing it.

Try asking a connected client to “Use Epizen’s projects query to list shared projects that
are waiting and summarize the next actions.” The connector cannot browse arbitrary folders,
transfer a bundle, change a project or run its instructions.
