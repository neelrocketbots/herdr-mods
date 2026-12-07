# Linear panel

A side panel with three tabs: your open Linear issues, the Linear project the
focused branch belongs to, and your Linear notifications.

![Linear panel](preview.png)

## What you see

- A 32px header (`bare`) or 42px framed one: "Linear", "updated 2m ago", ↻.
- Tabs: **Mine** (count of open, non-backlog issues), **Project** (only when
  the focused branch names a project; its progress, "42%"), **Inbox** (unread
  count).
- Mine and Project rows: line one, the title (13px), with `!!` (urgent,
  `ansi1`) or `!` (high, `ansi3`) and `overdue` / `due 6 Dec` before it, then
  **worktree** / **open** / **space** and ↗ on the right. Line two (11.5px,
  `dim`): ID, a 6px dot in the status's Linear color with its name, then the
  project (Mine) or assignee (Project), and up to two linked PRs as `#482` in
  `ansi2`. Groups: In progress, Todo, Triage, Backlog (folded), Done (folded),
  each a `▾ Todo  3` line that folds.
- Project header card (`raised`, 8px corners): Linear logo and name, status in
  its color, a 4px progress bar, "Lead …" and "Target …", then each milestone
  with a small bar and %. Click opens the project.
- Inbox rows: a 6px `accent` dot when unread, the actor, what happened
  ("mentioned you", "commented", "posted a project update"), age; the issue or
  project; the comment's first 160 characters, `dim`.

- Filter box (core.js `makeFilters`, `filterFor`, `filterBox`, `matches`): under
  the tabs, 32px, 8px corners, 10px side margin, `border` (`accent` while
  typing), a 14px `search.svg` magnifier (`dim`, `foreground` while filtering),
  12.5px text, × to clear. One input per tab, made in `init` (Herdr makes
  inputs only there), each with its own placeholder and text. A match: every
  space-separated word, case-insensitive, appears in one of the fields.
  While filtering, folded groups open, counts are of matches, and no match
  says "Nothing matches “…”".
  Fields: ID, title, description (the first 2,000 characters, fetched with
  the Mine and Project lists), state, assignee, project, linked PR numbers;
  Inbox: actor, what, subject, comment. The Project card and chips hide while
  filtering.

## How it behaves

- Data (linear.js, one GraphQL request each): `viewer.assignedIssues` (open
  states, 100, by update), `project(id: <slugId>)` with milestones and 150
  issues (with up to 5 attachments, GitHub PR URLs picked out), and
  `notifications(first: 40)`. The project's slugId comes from
  `projectStatus(slug)`: the slug is the branch minus a
  `linear.projectBranchPrefixes` prefix.
- A 30s timer, skipped while `window()?.visible` is false: the inbox refreshes
  after 2 min shown / 5 min hidden; Mine and Project after 2 min, only while
  shown. Opening the panel refreshes data over a minute old. Results go to
  `localStorage` (`linear-panel.cache.v1`).
- The unread count is published as `shared("linear.unread")` (only on change).
- Worktrees: `git worktree list --porcelain` in the focused folder (30s),
  mapping each branch's Linear ID to its folder. **worktree** sets
  `shared("issue-worktree.create")` to `{ name: <ID> }` (or `{ path }` for an
  existing one) and shows the `worktrees` panel; issue-worktree creates or
  opens it. Hidden outside a git repo and for remote spaces.
- Commands (`nextCommand`): `mine`, `project`, `inbox` select that tab and
  show the panel (palette entries in mod.json).
- Adds `linear` to `shared("workspace.panels")`, so Herdr's sheet tabs
  remember it per space.
- No key: a line saying how to add one.

## Built from

- A `panel-body` child `{ id: "linear", content: { mod: "linear-panel", props: { bare: true } } }`,
  or a dialog (`mod.open`, mod.json `overlay`).
- herdr: `exec`, `run`, `theme`, `spaces`, `panes`, `focused`, `shared`,
  `setShared`, `checking`, `layout`, `props`, `window`, `nextCommand`.
- Files: `linear.js`, `editor.js` and `core.js` (identical copies of quick-links'),
  `linear.svg`.

## Watch out

- `setShared` re-renders every mod: write the unread count only on change.
- The project's progress is 0 to 1; a milestone's is 0 to 100.
- Linear's search is fuzzy: the project must match the slug exactly
  (`/project/<slug>-<hash>`).

## Done when

- Mine lists your open issues, urgent first, with due dates.
- In a `flight/<slug>` worktree, Project shows that project's progress,
  milestones and issues with their PRs.
- Inbox shows your mentions, and the top bar's Linear button counts the
  unread ones.
- **worktree** on an issue opens the Worktrees panel and creates
  `.worktrees/<ID>`.
