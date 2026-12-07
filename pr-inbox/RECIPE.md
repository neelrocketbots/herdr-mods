# GitHub panel

A side panel (or dialog) with three tabs about your GitHub work across every
repo: PRs, Issues and Actions, each with sub-tabs. Read only.

![GitHub panel](preview.png)

## What you see

- Header (32px with `bare`, else 42px framed): "GitHub", "updated 2m ago", ↻.
  No rules under it: spacing and type separate the parts.
- Parent tabs, 30px row, 13px text: **PRs** `7`, **Issues** `0`, **Actions**
  `2`. The selected one is `foreground` and medium weight, the others `dim`;
  the Actions count is `ansi1` when above 0.
- Sub-tabs, 24px, 11.5px, the selected one on `selected`: PRs › Needs you ·
  Review · Mine; Issues › Assigned · Mentioned · Created; Actions › Runs ·
  Alerts. Each with its count.
- Rows: a 14px icon (PR `ansi2`, `dim` for drafts; issue; run ✕ `ansi1`,
  dashed circle `ansi3`, ✓ `ansi2`; shield by severity), the title, on the
  right a CI dot and ↗ (or **log**); under it, 11.5px `dim`: `repo#n`, then per
  kind author, `+add −del`, `team: …`, colored state words (`CI failing · Unit
  tests`, `changes requested · 2 threads`, `approved · ready to merge`,
  `re-review`), `space`, labels on a tint of their color, `#482` links, a 56px
  progress bar for running runs, and the age on the right.
- Group headings (11.5px `dim`): Your PRs, Review requested, Failing 2,
  Running 1, Critical/High/Moderate; folds: Waiting on others, Bots, No
  activity for 30+ days, Passed, PRs idle for 30+ days, Low.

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
- Re-review: you reviewed before, and the last commit is newer than your last
  review. Team: the requested team when you weren't requested by name.
- Alerts: `repository.vulnerabilityAlerts(states: OPEN, first: 50)` for the
  repos of your PRs (10 at most), aliased in one request; repos you can't read
  alerts for are skipped. Cached 15 minutes; "N more on GitHub" when a repo has
  over 50.
- Timers: every 30s, refresh after 3 minutes shown or 10 hidden; nothing while
  `window()?.visible` is false; opening the panel refreshes data over a minute
  old. Cache `pr-inbox.cache.v2`, view `pr-inbox.view` (localStorage).
- `refresh` can be called from render: it requests the redraw from its task,
  never synchronously (gpui forbids `cx.notify()` while rendering). A loading
  flag left by a reload is ignored once its task is gone.
- Commands (`nextCommand`): `prs`, `issues`, `actions`, or a sub-tab (`needs`,
  `review`, `mine`, `assigned`, `mentioned`, `created`, `runs`, `alerts`)
  select it and show the panel; mod.json lists four in the palette.
- `props.bare` (sheet layouts): no rounded frame or border, 32px header.
- Adds `prs` to `shared("workspace.panels")`, so Herdr's sheet tabs remember it
  per space.

## Built from

- A `panel-body` child `{ id: "prs", content: { mod: "pr-inbox", props: { bare: true } } }`,
  or a dialog (`mod.open`, mod.json `overlay`).
- herdr: `exec`, `run`, `theme`, `spaces`, `shared`, `setShared`, `checking`,
  `layout`, `props`, `window`, `nextCommand`. `gh` signed in (`repo` scope).
- Icons: `pr`, `issue`, `check-circle`, `x-circle`, `run`, `shield` (.svg).
- Files: `core.js` (the shared core: panel frame, header, list, fold headers, rows, caching, opening links, times; an identical copy of quick-links').

## Watch out

- Keep the Actions request separate from the main one: together they cost
  enough that GitHub answers 502.
- Never `cx.notify()` synchronously in a method render can call.
- Read only for now: re-run, cancel and worktree buttons would write through
  `gh`.

## Done when

- PRs › Needs you lists your PRs that need action and review requests, and
  the top bar's GitHub button shows the same count.
- Actions › Runs shows failing runs with the failed check; **log** opens it.
- Actions › Alerts lists Dependabot alerts by severity.
- Opening the panel never shows a render error.
