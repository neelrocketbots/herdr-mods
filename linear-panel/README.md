# linear-panel

Linear in a side panel. The top bar's **Linear** button toggles it and counts
unread notifications.

![The Linear panel on its Project tab](screenshot.png)

## Tabs

- **Mine**: your open issues by status, urgent first, with due dates.
  **worktree** creates `.worktrees/<ID>` for one (through `issue-worktree`).
- **Project**: on a `flight/<slug>` branch, that project's progress,
  milestones, resource chips (its links and Linear documents), and issues with
  assignee and PRs.
- **Inbox**: your notifications, unread first.

A filter box under the tabs narrows each tab's list as you type: every word
must appear in the issue's ID, title, description, state, assignee or project
(Inbox: the person, issue or comment). Each tab keeps its own filter.

⌘⇧P has an entry per tab.

## Install

```sh
sh install.sh linear-panel
```

Add a `panel-body` child
`{ "id": "linear", "type": "block", "content": { "mod": "linear-panel", "props": { "bare": true } } }`,
or the Linear button opens it as a dialog.

Needs the [Linear API key](../README.md#linear-api-key-optional);
`linear.projectBranchPrefixes` turns on the Project tab. Read only: `curl` to
Linear's API, every 2 minutes while shown.

How it's built: [RECIPE.md](RECIPE.md).
