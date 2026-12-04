# linear-panel

Linear in a side panel: your open issues, the Linear project your branch
belongs to, and your notifications. The top bar's **Linear** button
(`quick-links`) toggles it and counts unread notifications.

![The Linear panel on its Project tab: the project's status, progress, lead, target and milestones, then its issues by status with assignee and linked PRs](screenshot.png)

## What it shows

- **Mine**: your open assigned issues, grouped In progress, Todo, Triage and
  Backlog (folded), urgent first. Each row: title, ID, status, project, and
  `!!` / `!` for urgent / high priority, `overdue` or `due 6 Dec`.
  **worktree** makes `.worktrees/<ID>` from `origin/master` in the focused
  terminal's repo (or opens the one there is), through `issue-worktree`.
  Click a row: go to its worktree's space, else open it in Linear.
- **Project** (when the branch names one, see `linear.projectBranchPrefixes`): the
  project's status, progress, lead, target date and milestones, then its
  issues by status with assignee and linked GitHub PRs.
- **Inbox**: your latest Linear notifications (mentions, comments,
  assignments, project updates), unread ones marked. Click opens the issue or
  project.

It refreshes every 2 minutes while shown, and the inbox every 5 minutes while
hidden (for the count). Nothing while the Herdr window is hidden. The last
results are kept on disk. ⌘⇧P has **Custom: Linear · my issues / this
branch's project / notifications**.

## Install

```sh
sh install.sh linear-panel
```

Then add it to your layout's side panel stack (`custom-herdr` has it):

```json
{ "id": "linear", "type": "block", "content": { "mod": "linear-panel", "props": { "bare": true } } }
```

Without that slot, the top bar's Linear button opens it as a dialog.

## Settings

Needs a Linear personal API key in the Keychain
([setup](../README.md#linear-issue-status-optional)). `linear.projectBranchPrefixes`
in `herdr-mods.json` turns on the Project tab for branches such as
`flight/<project slug>`.

## What it runs

`security` reads the Linear key from the Keychain and `curl` asks Linear's
GraphQL API (read only); `git worktree list` in the focused folder; `open`
for links.

How it's built: [RECIPE.md](RECIPE.md). Part of [herdr-mods](../README.md).
