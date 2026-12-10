# Linear panel

A side panel with three tabs: your Linear issues, the Linear project the
focused branch belongs to, and your Linear notifications. A click on an issue
opens its detail in the panel, where you can change it, comment, and hand a
comment to the agent working on it.

![Linear panel](preview.png)

## What you see

- A 32px header (`bare`) or 42px framed one: "Linear", "updated 2m ago", ↻.
- Tabs: **Mine** (count of open, non-backlog issues), **Project** (only when
  the focused branch names a project; its progress, "42%"), **Inbox** (unread,
  not snoozed count, `accent` when above 0).
- Sub-tabs (26px, 6px corners, `selected` when on, count `dim`): Mine has
  **Open**, **Created**, **Recently done**; Inbox has **Unread**, **All**,
  **Snoozed** and, on the right, an `accent` **Mark all read** link.
- Filter box (core.js `makeFilters`, `filterFor`, `filterBox`, `matches`): 32px,
  8px corners, `border` (`accent` while typing), a 14px `search.svg`, 12.5px
  text, × to clear. One input per tab, made in `init`. Every space-separated
  word must appear in one of the fields: ID, title, description (first 2,000
  characters), state, project, labels, PR numbers (Mine); plus assignee
  (Project); actor, what, subject, comment (Inbox). While filtering, folded
  groups open and no match says "Nothing matches “…”". On Mine, two 32px
  `raised` buttons follow it: **Group: Status ▾** and **Priority ▾** (the sort).
- Cycle bar (Mine › Open, not while filtering): up to two of your teams'
  active cycles, those holding your issues first. `raised`, 8px corners:
  "Cycle 48" semibold, "VOICE · ends Fri · 4 days" `dim`, a 4px `accent`
  bar, "7 / 12 pts" (issues when the team has no estimates).
- Mine groups: a `▾`/`▸` line, 11.5px `dim`: by status, a 9px ring in the
  state's Linear color (filled when done), name, count; by priority, the
  glyph. Backlog (and canceled or duplicate) folds by default. Order: in
  progress, todo, triage, backlog, done; within a type, Linear's position.
- Mine row (8px corners, `hover` background while hovered):
  - Line one: the priority glyph in a 16px column (`!!` `ansi1`, `!` `ansi3`,
    `≡` `muted`, `–` `dim`), the title (truncates), the due note (`overdue`
    `ansi1`, `due today` / `due Fri` `ansi3` within 3 days, `muted` within 6,
    else `due 6 Dec` `dim`), an estimate chip (bordered, 11px; T-shirt teams
    show the size).
  - Line two, 24px in, 11.5px `dim`: ID (`muted`), project (truncates), up to
    two label chips (the label's color on the same color at 13%), up to two
    PRs as `#20962` plus a mark (✓ approved `ansi2`, ✕ changes requested
    `ansi1`, ◌ draft `dim`, "merged" `ansi5`), `◫ 2/4` sub-issues done, then
    the age (created; completed on Recently done) at the right.
  - Hovered: the row turns `hover`, and **In Progress ▾** (the status
    picker), **Worktree** / **Open worktree** and **Copy branch** (flashes
    "Copied ✓") fade in (`transition("opacity", 120)`) over the right end of
    line two: absolutely placed, 22px bordered buttons on a `hover` strip laid
    over an opaque `background` one (`hover` alone is see-through), covering
    the meta behind them. The row never changes size. They stay while
    the status picker is open, and while hidden they're drawn without
    handlers, so a click there opens the row.
- Project header card and rows as before: card (`raised`, 8px corners) with
  logo, name, status, 4px progress, lead, target and milestones; resource
  chips; rows with `!!`/`!` and due note, **worktree** / **open** / **space**
  and ↗, then ID, copy icon, status dot, assignee and PRs.
- Inbox row: a 6px `accent` dot when unread, the actor (semibold), what
  happened, age (or "until Mon 09:00" when snoozed); line two: issue ID
  `muted` and title; line three: the comment's first 160 characters `dim`.
  Open (`raised`, bordered): the thread (20px initial avatars, name · age,
  Markdown body), a 32px reply input with **Reply to Sam**, then **Open
  issue** (or **Open in Linear** for a project), **Mark read** (unread only),
  **Snooze ▾** and, on the right, **Send to agent**.
- Dropdowns (ui.js `dropdown`): a `Popup` under the trigger, `popover`
  background, `border`, 10px corners, a large shadow, a `dim` heading, 28px
  items with a 16px glyph column (✓ `ansi2` on the current one, or the
  state's colored ●) and a `dim` note on the right.
- Issue detail (replaces everything under the frame):
  - Top bar (32px bare, else 40px): `← Mine` (or `← Inbox`, `← Project`, or
    the previous issue's ID), then "refreshing…"/"saving…", **Copy branch**,
    ↻ and ↗.
  - Header, 16px sides: ID `muted` with "project · created by X · 3d" `dim`;
    the title, 16px semibold, wrapping; field chips (26px, 7px corners,
    `border`, `accent` border and `selected` while open): status (ring),
    priority (glyph), assignee (● `accent`), estimate (◇, only when the team
    estimates), cycle (↻, only when the team has cycles), due (◷, `ansi1`
    when overdue). Buttons: **New worktree** / **Open worktree** (`solid`),
    **Go to space** (when its worktree's space exists), **⋯** (Copy branch,
    Copy link, Copy ID, Open in Linear).
  - Tabs: **Summary**, **Activity 9** (events plus comments), 12.5px, a 2px
    `foreground` underline on the current one.
  - Summary: label chips; **Description** (Markdown, clipped at 150px with a
    **Show all** / **Show less** link when long); **Sub-issues** with "2 of 4
    done", each a 12px ring, ID, title (`dim` when done) and assignee;
    **Pull requests** as cards (9px corners, `border`): a state pill (Draft,
    Open, Approved, Changes requested, Merged, Closed) and title, then
    `#20962`, repo, "✎ Sam requested changes" `ansi1`, "conflicts" `ansi3`,
    and **Open in GitHub panel** (**Open on GitHub** without one); **Links** (other attachments); **Related**: an
    84px kind column (Blocked by `ansi3`, Blocks `ansi1`, Related `dim`,
    Duplicate of / Duplicated by), ring, ID, title.
  - Activity, oldest first: events as a 22px glyph column in the event's
    color, who `muted`, what `dim`, "· 3d"; comments as a 22px avatar and a
    bordered card (9px corners; `accent` while it's the reply target) with
    who · age, the Markdown body, **Reply** and **Send to agent**, and the
    replies under a rule inside the same card.
  - Comment box (Activity only, under a rule): "Replying to Sam’s thread ×"
    when replying, a bordered textarea (3 to 10 rows, `accent` while
    focused), "Markdown · ⌘↩ to send" `dim` and a `solid` **Comment** /
    **Reply** button ("Sending…" greyed while it goes).
- A failed write shows under the tabs: with a read-only key, an `ansi1`
  bordered box saying the key needs Write access, the command that replaces
  it (`security add-generic-password -U -a "$USER" -s herdr-mods-linear -w`)
  with a copy button, and ×; any other failure, one `ansi1` line with ×.

## How it behaves

- Reads (linear-detail.js unless noted, one GraphQL request each):
  - Mine: `viewer { open: assignedIssues (not completed, canceled or
    duplicate, 100), created: createdIssues (same, 50), done: assignedIssues
    (completedAt within -P14D, 50), teams { states, estimate scale,
    activeCycle } }`. Each issue: state, priority, due, estimate, branchName,
    created/updated/completed, assignee, creator, cycle, project, team, 8
    labels, children's state types, 8 attachments (GitHub PR metadata: draft,
    status, reviews, merged/closed, conflicts).
  - Project (linear.js): `projectStatus(slug)` then `projectDetail(slugId)`.
  - Inbox: `notifications(first: 60)` with readAt, snoozedUntilAt, the issue
    (id and identifier), the comment id and body, or the project.
  - Detail (`issueDetail(ID)`, on opening, kept 60s in memory, ↻ forces): the
    issue plus its team (states, active members, cycles not past, estimate
    scale), children, relations and inverse relations, 150 comments and 100
    history entries.
  - Thread (`commentThread(id)`, on opening a notification): the comment's
    top comment and its replies.
- Writes (only on a click; each first shows the change, then undoes it if
  Linear refuses):
  - Field pickers and the row's Status ▾: `issueUpdate(id, { stateId |
    priority | assigneeId | estimate | cycleId | dueDate })`, then the detail
    and Mine reload.
  - Comment box: `commentCreate({ issueId, body, parentId? })`; Reply sets
    `parentId` to the thread's top comment.
  - Inbox reply: the same, into the notification's thread.
  - Mark read / Mark all read: one request with an aliased
    `notificationUpdate(id, { readAt: now })` per notification.
  - Snooze: `notificationUpdate(id, { snoozedUntilAt })`: in an hour,
    tomorrow 9:00, next Monday 9:00 (local time).
  - After each, `shared("linear.unread")` is recounted: unread and not
    snoozed (`setSharedIfChanged`).
- A write whose error mentions scope, permission, forbidden or read-only is a
  read-only key (`WriteDenied`): the Write-access box shows. An
  `AUTHENTICATION_ERROR` otherwise means no usable key.
- Send to agent: `agents()` whose pane's branch (`panes()`, else the space's)
  names the issue (`linearId(branch)` or the ID anywhere in it), idle or
  done ones first; `hc(["send", address, text])` pastes "Sam commented on
  VOICE-44 (title): body, URL" and presses Enter, then a toast. None: the
  button is greyed with a tooltip.
- PRs (row marks, detail cards): with a `prs` panel slot in the layout
  (`panelSlot("prs").has`), a click sets `shared("pr-inbox.open")` to
  `{ repo: "owner/name", number, at: Date.now() }` and pr-inbox opens that
  PR's detail and shows its panel; otherwise it opens the PR on GitHub.
- Clicks: a Mine or Project row opens the detail (from Project too). A
  sub-issue or related issue opens its detail on top; ← goes back one. An
  inbox row opens or closes in place; **Open issue** opens the detail. PR
  marks and cards open GitHub. Dropdowns close on a pick or a press outside.
- Remembered in `localStorage`: `linear-panel.view.v1` (group, sort, Mine and
  Inbox sub-tab) and `linear-panel.cache.v2` (Mine, Inbox, projects).
- A 30s timer, skipped while `window()?.visible` is false: the inbox refreshes
  after 2 min shown / 5 min hidden; Mine, Project and an open detail (after
  1 min) only while shown. Opening the panel refreshes data over a minute old.
- Worktrees: `git worktree list --porcelain` in the focused folder (30s),
  mapping each branch's Linear ID to its folder. Worktree buttons set
  `shared("issue-worktree.create")` to `{ name: <ID> }` (or `{ path }`) and
  show the `worktrees` panel. Hidden outside a git repo and for remote spaces.
- Open from another mod: set `shared("linear-panel.open")` to `{ id: "VOICE-44",
  tab?: "summary" | "activity", at: Date.now() }`. On a new `at` (the one
  there at start is ignored), the panel opens that issue's detail (fetched by
  identifier) on that tab and shows itself (`showPanel("linear")`) if hidden.
  quick-links' pane header chips use it. It needs a copy of the panel to be
  running: a `linear` panel slot in the layout, or the dialog open.
- Commands (`nextCommand`): `mine`, `project`, `inbox` close the detail,
  select that tab and show the panel (palette entries in mod.json).
- Adds `linear` to `shared("workspace.panels")`.
- No key: a line saying how to add one.

## Built from

- A `panel-body` child `{ id: "linear", content: { mod: "linear-panel", props: { bare: true } } }`,
  or a dialog (`mod.open`, mod.json `overlay`).
- herdr: `exec`, `hc`, `run`, `notify`, `theme`, `spaces`, `panes`, `agents`,
  `focused`, `shared`, `setShared`, `checking`, `layout`, `props`, `window`,
  `nextCommand`.
- gpui-base: `Popup` (dropdowns), `TextView.markdown` (descriptions and
  comments), `TextareaState`/`Textarea` (comment box), `InputState`/`Input`
  (filters, inbox reply), `Scrollbar`.
- Files: `main.js` (state, data, Mine and Project), `detail.js` (the issue
  detail), `inbox.js` (Inbox), `ui.js` (dropdown, buttons, rings, avatars,
  PR badge, due and estimate text), `linear-detail.js` (the panel's own
  queries and writes); `linear.js`, `editor.js` and `core.js` (identical
  copies of quick-links'), `linear.svg`, `search.svg`, `copy.svg`,
  `check.svg`.

## Watch out

- `linear.js` must stay identical across mods and doesn't export its request
  helper, so `linear-detail.js` has its own copy of the curl pattern: the key
  goes to curl on stdin as a header, the body (query and variables) is the
  argument. User text goes in GraphQL variables, never into the query.
- `setShared` re-renders every mod: write the unread count only on change.
- Inputs and textareas are made in `init`, never in render; their
  placeholders can't change later.
- `flex_shrink` takes a number (`flex_shrink(1)`); with no argument the view
  fails with "expected a number, got nil".
- `tooltip()` takes only a string: an undefined tip breaks the whole render.
- A dropdown's trigger press also reaches the close-on-outside-press handler:
  `menuShut` remembers the closing for 400ms so the same click doesn't reopen
  it. Menu items stop propagation so the row under them doesn't open.
- Hover must never change a row's size (it makes the list jump): hover
  actions are an absolute overlay that fades in, not an extra line. The
  overlay would hide when the pointer moves onto its open status menu, so it
  also shows while `menu === "st-<ID>"`. There's no pointer-events switch:
  hidden, the buttons are drawn without ids or handlers.
- The open request is read in `render` (shared changes re-render every mod),
  so opening it goes through `cx.spawn`: render must not call `cx.notify()`.
- Linear's `duplicate` is its own state type: keep it out of the open lists.
- `theme().hover` is translucent: an overlay on it needs an opaque
  `background` layer underneath, or the text below shows through.
- Linear stores PR reviews and state, not CI results, so the marks are
  review states.
- `notificationMarkReadAll` marks one entity's notifications read, not the
  whole inbox: Mark all read sends one aliased `notificationUpdate` each.
- A key with only Read access fails every write; the box says how to
  replace it.
- The project's progress is 0 to 1; a milestone's is 0 to 100.
- Linear's search is fuzzy: the project must match the slug exactly
  (`/project/<slug>-<hash>`).

## Done when

- Mine › Open lists your open issues grouped by status, urgent first, with
  due dates, estimates, labels and PRs; Created and Recently done fill;
  Group and Sort change the list and survive a restart.
- Hovering a row fades in Status ▾, Worktree and Copy branch; Copy branch puts
  the issue's branch name on the clipboard.
- Clicking a row opens its detail with fields, description, sub-issues, PRs
  and relations; ← Mine goes back.
- With a Write key, changing the status in the detail moves the issue in
  Linear and in the list; a comment from the box appears in Activity. With a
  read-only key, the Write-access box shows instead.
- In a `flight/<slug>` worktree, Project shows that project's progress,
  milestones and issues with their PRs.
- Inbox › Unread shows unread notifications; opening one shows its thread;
  Mark read and Snooze lower the top bar's Linear count.
- Send to agent is greyed unless an agent's branch has the issue's ID; with
  one, the comment lands in that agent's prompt.
- Setting `shared("linear-panel.open")` to `{ id, at: Date.now() }` from
  another mod shows the panel with that issue's detail.
- Hovering a Mine row doesn't move the rows below it.
- **Worktree** on an issue opens the Worktrees panel and creates
  `.worktrees/<ID>`.
