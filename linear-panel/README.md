# linear-panel

Linear in a side panel. The top bar's **Linear** button toggles it and counts
unread notifications.

![The Linear panel on its Mine tab: the cycle, then issues grouped by status, one showing its hover actions](screenshot.png)

## Tabs

- **Mine**: your issues in three lists: **Open** (assigned, not done),
  **Created** (open ones you made) and **Recently done** (completed in the last
  14 days). **Group** by status, project, cycle or priority; **sort** by
  priority, due date, last update or estimate (both remembered). Your team's
  active cycle sits on top: days left and points done. Each row shows
  priority, title, due date, estimate, ID, project, labels, linked PRs (with
  their review state), sub-issues done and age. Hover a row for **Status ▾**,
  **Worktree** (makes or opens `.worktrees/<ID>` through `issue-worktree`)
  and **Copy branch**.
- **Project**: on a `flight/<slug>` branch, that project's progress,
  milestones, resource chips (its links and Linear documents), and issues with
  assignee and PRs.
- **Inbox**: your notifications as **Unread**, **All** and **Snoozed**, with
  **Mark all read**. Click one to open it in place: the comment thread, a
  reply box, **Open issue**, **Mark read**, **Snooze ▾** (in an hour, tomorrow
  9:00, next Monday 9:00) and **Send to agent**.

Click an issue to open its **detail** in the panel (← goes back): status,
priority, assignee, estimate, cycle and due date, each a picker that changes
it; **Open worktree**, **Go to space** and ⋯ (copy branch, link or ID; open in
Linear). **Summary** has the description, sub-issues, pull requests, links
and relations; **Activity** has the history and comments, oldest first, with
**Reply** and **Send to agent** on each comment and a comment box (⌘↩ sends).

**Send to agent** pastes the comment into the agent whose terminal is on a
branch with the issue's ID (`hc send`); it's greyed out when there's none.

A filter box under the tabs narrows each tab's list as you type: every word
must appear in the issue's ID, title, description, state, project, labels or
PR numbers (Inbox: the person, issue or comment). Each tab keeps its own
filter.

⌘⇧P has an entry per tab. Other mods can open an issue here by setting
`shared("linear-panel.open")` to `{ id: "VOICE-44", tab: "activity", at: Date.now() }`
(quick-links' pane header chips do).

## Install

```sh
sh install.sh linear-panel
```

Add a `panel-body` child
`{ "id": "linear", "type": "block", "content": { "mod": "linear-panel", "props": { "bare": true } } }`,
or the Linear button opens it as a dialog.

Needs the [Linear API key](../README.md#linear-api-key-optional);
`linear.projectBranchPrefixes` turns on the Project tab. It reads with `curl`
from Linear's API every 2 minutes while shown. Changes (status, fields,
comments, marking read, snoozing) need a key with **Write** access; with a
read-only key the panel says so and shows the command that replaces it:
`security add-generic-password -U -a "$USER" -s herdr-mods-linear -w`.

How it's built: [RECIPE.md](RECIPE.md).
