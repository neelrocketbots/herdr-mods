# GitHub panel

A side panel (or dialog) with three tabs about your GitHub work across every
repo: PRs, Issues and Actions, each with sub-tabs. A PR opens its detail
(Summary, Files, Checks, Timeline) in place of the list, and the panel acts on
GitHub through `gh`: merge, ready / draft, close, re-run failed checks, mark
files viewed, reply to and resolve review threads, and check a PR out into a
worktree.

![GitHub panel](preview.png)

## What you see

- Header (32px with `bare`, else 42px framed): "GitHub", "updated 2m ago", ↻.
  No rules under it: spacing and type separate the parts.
- Parent tabs, 30px row, 13px text: **PRs** `7`, **Issues** `0`, **Actions**
  `2`. The selected one is `foreground` and medium weight, the others `dim`;
  the Actions count is `ansi1` when above 0.
- Sub-tabs, 24px, 11.5px, the selected one on `selected`: PRs › Needs you ·
  Review · Mine · Done; Issues › Assigned · Mentioned · Created; Actions › Runs ·
  Alerts. Each with its count.
- PR rows (8px padding, 8px corners): a 15px state icon (`pr` open `ansi2`,
  `pr-draft` `dim`, `pr-merged` `ansi5`, `pr-closed` `ansi1`) with an 8px
  `ansi3` dot when it conflicts; the title; a review badge (`✓ approved`
  `ansi2`, `✎ changes` `ansi1`, `○ review` `dim`); a CI badge in the mono font
  on a 13% tint (`✓ 14`, `✕ 1/14`, `◌ 6/14`), whose click opens the detail on
  Checks. Under it: `#n` (mono, copy icon on hover), repo, author/team on
  Review, state words, up to two labels (they clip first), `+add −del`
  (mono, `ansi2`/`ansi1`), `space`, the age. Hovered, a third line: Merge
  (your PR, approved, mergeable, CI green: opens the merge sheet), Check out,
  Copy link, ↗.
- Sort (PR tabs): a 32px button beside the filter opens a menu: Default,
  Recently updated, Blocked on me (CI failing, changes requested, threads or
  conflicts, ready to merge, then review requests, re-reviews first),
  Largest. Sorting is within each group; kept in `pr-inbox.view`.
- Other rows: a 14px icon (issue; run ✕ `ansi1`,
  dashed circle `ansi3`, ✓ `ansi2`; shield by severity), the title, on the
  right a CI dot and ↗ (or **log**); under it, 11.5px `dim`: `repo#n`, then per
  kind author, `+add −del`, `team: …`, colored state words (`CI failing · Unit
  tests`, `changes requested · 2 threads`, `approved · ready to merge`,
  `re-review`), `space`, labels on a tint of their color, `#482` links, a 56px
  progress bar for running runs, and the age on the right.
- Group headings (11.5px `dim`): Your PRs, Review requested, Merged, Failing 2,
  Running 1, Critical/High/Moderate; folds: Waiting on others, Bots, No
  activity for 30+ days, Passed, PRs idle for 30+ days, Low.

- Detail (detail.js): the header becomes `← PRs`, Copy link, ↗, ↻. Then a
  state pill, `#n`, repo · author · age; the 16px title; head → base (mono);
  buttons: Merge split button (`ansi2`; the label is the repo's default
  method, ▾ lists the allowed methods and Auto-merge when green), or Ready
  for review (`solid`) on drafts; Check out ▾ (In a new worktree, Copy branch
  name); ⋯ (Copy link, Copy branch name, Convert to draft, Close PR…, Open on
  GitHub, Go to its space). Tabs (12.5px, a 2px underline): Summary,
  Files n, Checks n (or "1 failed" in `ansi1`), Timeline n.
  - Summary: Reviewers (initials avatars; verdicts from
    `latestOpinionatedReviews`, ", before the latest commits" when submitted
    before the head commit, requests as "○ Requested"); Checks: a 6px bar, one
    segment per check, and a mergeable line from `mergeStateStatus`;
    Description: 320 characters of plain text, Show all renders the Markdown;
    Linked: `closingIssuesReferences` and the space on its branch; Latest
    comments: the newest three of conversation and thread comments.
  - Checks: every check (✓ ✕ ◌ –), workflow · name, duration; skipped ones
    folded; Re-run failed.
  - Timeline: commits (a run by one author is one "pushed N commits"),
    reviews, review requests, comments, ready/draft, merged, closed,
    reopened, force-pushes; oldest first, on a rail.
  - Files: `+A −D · k of n viewed`, Open in Changes (when a space is on the
    branch: selects it and shows the Changes panel); rows with A/M/D/R, path,
    thread count (`ansi3` while unresolved), size, a viewed toggle. Opening a
    row shows its patch with line numbers (400 lines, then a link) and its
    review threads after the line they're on: Reply (an input), Resolve,
    Send to agent, ↗.
- Confirm sheet: an absolute card at the panel's bottom over a dimmed
  backdrop. Merge: "Squash and merge #n?", into base, checks and approvals,
  and whether the repo deletes branches on merge; method pills limited to the
  repo's allowed methods, plus Auto-merge when green (disabled when the repo
  doesn't allow it). Close: "Close #n without merging?".
- Filter box (core.js `makeFilters`, `filterFor`, `filterBox`, `matches`): under
  the tabs, 32px, 8px corners, 10px side margin, `border` (`accent` while
  typing), a 14px `search.svg` magnifier (`dim`, `foreground` while filtering),
  12.5px text, × to clear. One input per tab, made in `init` (Herdr makes
  inputs only there), each with its own placeholder and text. A match: every
  space-separated word, case-insensitive, appears in one of the fields.
  While filtering, folded groups open, counts are of matches, and no match
  says "Nothing matches “…”".
  Fields: PRs title, `#number`, repo, branch, author, team; issues title,
  `#number`, repo, author, labels; runs name, branch, repo, `#pr`; alerts
  package, summary, repo, ecosystem. "N more on GitHub" lines hide while
  filtering.

## How it behaves

- Refresh: one `gh api graphql` with `viewer`, `mine` and `review` PR searches
  (50 each: review decision, mergeable, size, unresolved threads, review
  requests and your reviews, last commit's check rollup) and three issue
  searches (30 each: labels, `closedByPullRequestsReferences`). Then a second
  request for Actions: your 30 newest PRs' last commit's check suites from the
  GitHub Actions app (`filterBy: { appId: 15368 }`) with up to 20 check runs
  each; the latest run per workflow name is kept. Together they made GitHub
  answer 502.
- Needs you: your non-draft PRs with failing CI, changes requested, unresolved
  threads, approved + mergeable + CI not running, or conflicts; plus review
  requests that aren't from bots or idle 30+ days. Its size goes to
  `shared("github.needs")` (only on change) for the top bar.
- List rows also get `state baseRefName isCrossRepository`, `labels(first: 4)`
  and the CI aggregate `statusCheckRollup { contexts(first: 0) { totalCount
  checkRunCountsByState statusContextCountsByState } }` (counts only, no
  per-check nodes). Cancelled, timed out, startup failure and action required
  count as failed; queued, in progress, waiting, pending and expected as
  running.
- Done: its own search, `is:pr is:closed author:@me closed:>=<14 days ago>`
  (50), loaded when the tab opens, cached 10 minutes; merged shown, closed
  without merging folded.
- Detail: its own `gh api graphql` per PR (gh.js `DETAIL_QUERY`: repo merge
  settings, reviews, requests, closing issues, the head commit's 100 checks,
  100 files with `viewerViewedState`, 60 review threads, 10 comments, 60
  timeline items), on open, cached a minute (12 kept), errors retried after
  10s. Patches come from REST, `gh api repos/O/R/pulls/N/files --paginate`,
  when the first file is opened, kept while the head commit is the same.
- Writes (gh.js), each with progress, then its result or error inline (in the
  sheet while one is open); afterwards the list and the detail reload:
  `gh pr merge N -R repo --squash|--merge|--rebase [--auto]` (never
  `--delete-branch`), `gh pr ready [--undo]`, `gh pr close`, `gh run rerun
  <id> --failed -R repo` per workflow run with a failed check, and the
  mutations `markFileAsViewed` / `unmarkFileAsViewed` (optimistic),
  `addPullRequestReviewThreadReply`, `resolveReviewThread`. Variables go as
  `-f`/`-F` fields; no token on a command line.
- Check out: finds the clone from an open space's folder (then a terminal's)
  whose `origin` is the repo (remembered in `pr-inbox.clones`); else says to
  open one. A worktree already on the branch (main checkout included) is
  reused: its space is selected or opened. Otherwise `git fetch origin
  +refs/heads/<b>:refs/remotes/origin/<b>` (forks: `refs/pull/N/head` as
  `origin/pr/N`, branch `pr-N`), `.worktrees/` added to `info/exclude` as
  issue-worktree does, and `git worktree add --track -b <b>
  <root>/.worktrees/<last segment> origin/<b>` (an existing local branch is
  used as is), then `space.new { folder }`.
- Send to agent: the agent whose pane (else space) is on the PR's branch,
  idle or done first; `hc send <terminal> "Review comment on path:line (url):
  …"`. Disabled with a tooltip when there's none.
- Re-review: you reviewed before, and the last commit is newer than your last
  review. Team: the requested team when you weren't requested by name.
- Alerts: `repository.vulnerabilityAlerts(states: OPEN, first: 50)` for the
  repos of your PRs (10 at most), aliased in one request; repos you can't read
  alerts for are skipped. Cached 15 minutes; "N more on GitHub" when a repo has
  over 50.
- Timers: every 30s, refresh after 3 minutes shown or 10 hidden; nothing while
  `window()?.visible` is false; opening the panel refreshes data over a minute
  old. Cache `pr-inbox.cache.v3`, view `pr-inbox.view` (localStorage).
- `refresh` can be called from render: it requests the redraw from its task,
  never synchronously (gpui forbids `cx.notify()` while rendering). A loading
  flag left by a reload is ignored once its task is gone.
- Commands (`nextCommand`): `prs`, `issues`, `actions`, or a sub-tab (`needs`,
  `review`, `mine`, `assigned`, `mentioned`, `created`, `runs`, `alerts`)
  select it and show the panel; mod.json lists four in the palette.
- `props.bare` (sheet layouts): no rounded frame or border, 32px header.
- Adds `prs` to `shared("workspace.panels")`, so Herdr's sheet tabs remember it
  per space.

- Hand-off from quick-links: `shared("pr-inbox.open")` = `{ repo, number,
  tab?, pr?, at }`. On render, a new `at` opens that PR's detail
  (`openDetail`, in a `cx.spawn`) on `tab` (`summary` by default): the PR from
  the lists (mine, review, done) when there, else a minimal one from `repo`,
  `number` and quick-links' `pr` fields. A copy that starts takes a request
  made in the 5s before (the panel was shown for it) and ignores older ones.

## Built from

- A `panel-body` child `{ id: "prs", content: { mod: "pr-inbox", props: { bare: true } } }`,
  or a dialog (`mod.open`, mod.json `overlay`).
- herdr: `exec`, `hc`, `run`, `theme`, `settings` (mono font), `spaces`,
  `panes`, `agents`, `shared`, `setShared`, `checking`, `layout`, `props`,
  `window`, `nextCommand`. gpui-base: `Popover` (controlled menus),
  `InputState`/`Input` (the reply box, made on click), `TextView`,
  `Scrollbar`. `gh` signed in (`repo` scope).
- Icons: `pr`, `pr-draft`, `pr-merged`, `pr-closed`, `sort`, `issue`, `check-circle`, `x-circle`, `run`, `shield` (.svg).
- Files: `main.js` (list, state, actions), `detail.js` (the detail, menus,
  buttons, badges, the sheet), `gh.js` (queries, packing, writes, check out),
  `core.js` (the shared core: panel frame, header, list, fold headers, rows, caching, opening links, times; an identical copy of quick-links').

## Watch out

- Keep the Actions request separate from the main one: together they cost
  enough that GitHub answers 502.
- Never `cx.notify()` synchronously in a method render can call.
- Never fold the detail into the list's QUERY, and never ask for per-check
  nodes in the list: both push GitHub to 502.
- Writes are real: test them by reading the code, not on live PRs.
- Popover triggers must not stop the click (detail.js `button(..., null)`).
- `flex_shrink` takes a number.

## Done when

- PRs › Needs you lists your PRs that need action and review requests, and
  the top bar's GitHub button shows the same count.
- Actions › Runs shows failing runs with the failed check; **log** opens it.
- Actions › Alerts lists Dependabot alerts by severity.
- Clicking a PR opens its detail; every tab renders; ← PRs goes back.
- Merge, Close and Check out ask or report inline; nothing writes without a
  click.
- Opening the panel never shows a render error.
