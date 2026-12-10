# Quick links

A row of small buttons on the right of the top bar, about the terminal you're
in. It shows the GitHub repo, the branch's pull request with a CI dot, the
branch's Linear issue, and buttons that open the folder in your editor, start a
worktree, and open the PR inbox. Everything comes from the focused terminal's
folder, git remote and branch, and changes as you move between terminals.
Used as a layout's pane header mod, it draws each pane's header with that
pane's links as chips.

![Quick links](preview.png)

## What you see

- One row, right-aligned in its block, on the theme's `chrome` with a 1px
  `border` line along the bottom. Buttons are 26px tall, 8px side padding, 6px
  corners and 3px apart. Each has a 14px icon and a 12px `muted` label of at
  most 160px, truncated. Hovering turns the background `hover` and the label
  `foreground`.
- **GitHub**: the `github` icon and "GitHub". It shows when the layout has a
  `prs` child in its `panel-body` stack, or when the pr-inbox mod is
  installed. Its background is `selected` while that panel is showing,
  otherwise `chrome`. When PRs need you it carries a count pill
  (`shared("github.needs")`, else the older `prinbox.review`): 10.5px text,
  `accent` background, `background` text, 8px corners.
- **Linear** (linear-panel installed or a `linear` slot): the Linear icon,
  "Linear" and a pill with `shared("linear.unread")`; toggles that panel.
- **Worktree** (in a GitHub repo, with issue-worktree installed): the worktree
  icon and "Worktree", beside GitHub and Linear.
- A 1px by 16px `border` divider (only when there are links after it), then the links:
  1. **Repo**: the GitHub icon and the repo name, e.g. `web-app`.
  2. **PR**: the PR icon tinted by state (open `ansi2`, merged `ansi5`, closed
     `ansi1`, draft `dim`), the label `#482`, then for open PRs a 6px CI dot
     (failing `ansi1`, running `ansi3`, passing `ansi2`).
  3. If the branch has no PR in this repo but names a Linear issue, up to two
     open PRs from the owner's other repos that mention it, labelled with the
     repo name, e.g. `ui#91`.
  4. **Merged · clean up** in `ansi5`, on a worktree whose PR is merged.
  5. **Linear**: the Linear icon and the issue ID, e.g. `WEB-140`. With a Linear
     API key: `WEB-140 · In Review` with the Linear icon in the status's Linear color,
     tooltip "In Review: <title>"; an issue moved to another team shows its new
     ID ("(was WEB-140)").
  6. **Editor**, last: a code icon and the editor's name, e.g. "Zed".
- Tooltips: the PR's state and title plus the CI result and the names of the
  failing checks; "owner/repo" on the repo; "Open <folder> in <editor>".
- With `props.sheet` (beside Herdr 0.1.19's `sheet-tabs`): no bottom line, the
  buttons 28px tall, 9px padding, 7px corners, 12.5px text, in a 35px strip at
  the bottom of the block, level with the tabs' Files and Changes.
- As a pane header (props has `pane`): a copy of Herdr's `sheet-pane` header
  (32px; program icon, name, zoom chip, `folder · branch` in `dim`, agent
  status, split/zoom/close on hover, text that reads on a program's own
  background), with the links before the hover buttons as 22px chips: 11.5px
  text, 13px icons, 6px corners, `hover` on hover. Order: repo,
  preview, pinned links, PR, clean up, Linear, Finder, editor, `⋯`. Repo,
  Finder, editor and `⋯` are icon-only.
  - **PR chip**: `#20962` then, in 11px, `✕ 1/14` (failing/total, `ansi1`),
    `◌ 6/14` (done/total, `ansi3`) or `✓ 14` (`ansi2`), then `· changes` or
    `· approved` from the review decision; `merged` (`ansi5`) or `closed`.
    Nothing to say: the CI dot as before.
  - **Hover cards** (`HoverCard`, 450ms open, 250ms close, anchored
    top-right; 340px, `popover` with a `border` line, 10px corners): on the PR
    chip a state pill (Open/Draft/Merged/Closed tinted 15%), `#n → base` in
    monospace, the title, up to four failing checks (`workflow · job` and how
    long it ran) then "N other checks passed" (or "N checks passed", "N
    running"), each reviewer's latest verdict with its age and the reviews
    still asked; buttons **Open in GitHub panel** (`accent`, only with a
    `prs` slot), **Re-run failed** (only with failing Actions runs) and ↗. On
    a Linear issue chip (with status): the status pill in its color,
    priority, assignee, the ID, title, project/cycle/due; **Open in Linear
    panel** (only with a `linear` slot) and ↗.
  - **Preview**: `◆` in `ansi5`, "Preview": the open PR's latest successful
    deployment.
  - **Your links** with `"pin": true`: `◇` and the label.
  - **⋯** (a `Popover`, 290px): "<repo> links" (Preview deploy and each link with its host), a rule, "Edit links
    in herdr-mods.json". Shown only when there's a preview or a link.
  - Width: from 760px everything is full; under 760 Linear, preview and
    pinned links go icon-only; under 620 repo, Finder and editor go and every
    chip but the PR (and clean up) is icon-only; under 460 only the PR is
    left, as `#n` and its CI dot; under 340 nothing.

## How it behaves

- A 300ms timer compares the focused terminal's machine, folder and branch with
  the last ones. It works only when they change, or every 20s otherwise.
  Focus on an overlay keeps what's shown. While `window()?.visible` is false
  (minimized, hidden, covered) the timer does nothing.
- The repo comes from `git remote get-url origin` (GitHub URLs only). The branch
  comes from the pane, else `git branch --show-current`. There's no PR lookup
  on `main`, `master`, `dev`, `develop`, `staging` or `production`.
- The PR comes from `gh pr view <branch>`. Results stay fresh for 30s while CI
  runs, 60s while the PR is open, 10 minutes once merged or closed, and 2
  minutes when there's no PR.
- The same `gh pr view` also asks for `baseRefName`, `headRefOid`,
  `reviewDecision`, `reviews` and `reviewRequests` (no extra request).
  `extras.js` `packPr` keeps the rollup's counting fields, each reviewer's
  latest verdict (approve or request changes over comments; dismissed and
  pending dropped; reviewers asked again left out) and the names asked.
- Header click on a PR chip: with a `prs` slot, `setShared("pr-inbox.open",
  { repo, number, tab, pr: { title, url, state, draft, base }, at })` (tab
  `checks` while CI fails, else `summary`) and `showPanel("prs")`; pr-inbox
  opens that detail. On the Linear chip of an issue: `setShared(
  "linear-panel.open", { id, at })` and `showPanel("linear")`. No slot, or a
  Linear project: the browser, as in the top bar (which keeps opening URLs).
- Re-run failed: the Actions run IDs in the failing checks' `detailsUrl`
  (`/actions/runs/<id>/`), then `gh run rerun <id> --failed -R owner/repo`
  for each, one toast for the result, and the PR looked up again. The button
  reads "Re-running…" meanwhile.
- Preview: for an open PR in a header, `gh api repos/O/R/deployments?sha=<head
  commit>` (Vercel and most deploy a SHA), else `?ref=<branch>`; of the three
  newest, the first whose latest status is `success` with an
  `environment_url`. Cached 4 minutes per `owner/repo#branch`.
- Links: `herdr-mods.json` `"links": { "owner/repo": [{ label, url, pin? }] }`,
  read with the other settings. `{branch}` is replaced with the
  URL-encoded branch; entries without a string label and url are skipped; a
  `{branch}` link needs a branch. The menu's edit item runs `openInEditor` on
  the file. The mod never writes it.
- CI keeps the latest run of each check name (reruns repeat a name). Any failure
  means failing, else anything unfinished means running, else passing. Clicking
  the PR while failing opens the failing run, preferring a GitHub Actions run;
  otherwise it opens the PR.
- Linear ID: a `<TEAM>-<number>` between `/`, `_`, `.` or `-` anywhere in the
  branch. One written in uppercase wins, else the first. Words such as `node`,
  `vue`, `step` and `sprint` never count as a team. The Linear button and the
  cross-repo search only appear for owners mapped in settings. The search is
  `gh search prs <ID> --owner <owner> --state open --limit 10`. It keeps PRs
  whose title or body really contains the ID, newest first, and takes two at
  most, each with its own `gh pr view --json statusCheckRollup`. Those results
  stay fresh for 5 minutes.
- Clean up: once a PR shows as merged, `git rev-parse --show-toplevel --git-dir
  --git-common-dir` decides whether the folder is a linked worktree. If it is,
  the chip sets `shared("issue-worktree.remove")` to `<top>` and shows the
  worktrees panel, which goes straight to that row's Remove (no panel slot: the
  issue-worktree dialog with `{ cwd, remove: <top> }`).
- Worktree toggles the layout's `worktrees` panel (`layout.select` on
  `panel-body` + `layout.show`/`layout.hide` of `panel`), highlighted in
  `selected` while shown. A badge after its label (10.5px on `accent`, like
  the PRs count) shows how many linked worktrees the repo has (`git worktree
  list --porcelain`, minus the main checkout and prunable ones), cached 60s per
  folder and recounted when issue-worktree bumps `shared("issue-worktree.changed")`
  after a create, rename or remove; none at 0. A layout without that slot gets the issue-worktree
  dialog (`openOverlay`, a dialog 460px wide) with `{ cwd }`. The key command
  `quick-links.worktrees` (from `nextCommand()`) does the same for the focused
  terminal's folder. `mod.json`'s `"palette"` lists `quick-links.<command>`
  entries titled `Custom: …`: `new-worktree` (shows the panel without
  toggling), `worktrees`, `prs`, `repo`, `pr` (the PR page, not the failing
  run), `linear` and `editor`; a missing link shows an info toast. Worktree and clean up only appear when
  `mods/issue-worktree/mod.json` exists. They are local only: nothing for
  spaces on other machines.
- PRs: in a layout with the `prs` slot it toggles the panel (`layout.select` on
  `panel-body`, then `layout.show`/`layout.hide` on `panel`). Otherwise it runs
  `mod.open` on `pr-inbox`. The count is `shared("prinbox.review")`.
- Projects: settings' `linear.projectBranchPrefixes` (e.g. `["flight/"]`). A branch
  with no issue ID that starts with one gives a slug (the rest of the branch,
  lowercased). `projectStatus` (linear.js) asks Linear's `searchProjects` for
  the slug's words and keeps the project whose URL ends in
  `/project/<slug>-<hash>`. The Linear chip then shows the project's name,
  the logo in its status color, tooltip "Linear project · <status>: <name>".
  Found projects stay fresh 2 min, misses 30 min; cached with the rest.
- The editor button opens the terminal's folder in the configured editor.
- Settings come from `~/.config/herdr-app/herdr-mods.json`, re-read every 5s.
  `linear` gives the Linear `workspace`, the `githubOrgs` it applies to (`"*"`
  for any) and `projectBranchPrefixes`; `linearOf()` in editor.js also reads
  the older `{ "<org>": "<workspace>" }` map with top-level `linearProjectPrefixes`. `editor` names the editor. Linear status comes from `linear.js` (shared
  with issue-worktree): a shell reads the API key (Keychain service
  `herdr-mods-linear`, else `$LINEAR_API_KEY`) and pipes it to `curl -H @-`;
  one GraphQL request with an aliased `issue(id:)` per ID (moved issues answer
  to old IDs). A missing ID nulls Linear's whole answer, so IDs named in the
  errors are marked not found and the rest asked again. Status is cached 2 min;
  with no key (or a refused one), Linear is asked again after 5 min. The editor's name is published once per
  change as `shared("herdr-mods.editor")`. Invalid JSON gives one error toast
  until it's fixed.
- The block resizes itself to its content plus 10px (`layout.resize`).
- ↑↓± counts: `git status --porcelain=v2 --branch` in the folder, at most every
  10s per folder (module-scope cache `C.git`, shared by every instance):
  `# branch.ab +A -B` gives ↑A ↓B (none without an upstream), and lines starting
  `1 `, `2 `, `u ` or `? ` count as ±. Shown in monospace 11.5px `dim` after
  `folder · branch` in pane headers (tooltip "3 commits to push · …"), and after
  the repo button's label in the top bar; nothing when all are 0. Use
  `flex_shrink_1()` for the folder text: `flex_shrink()` takes a number and
  throws without one.
- Pane headers: one instance per pane, each looking up its own pane's folder
  and branch (`panes()`, the machine from the space holding its tab). Caches,
  settings and in-flight lookups live at module scope, shared by every
  instance, so a branch is looked up once. Settings are read by whichever
  instance's timer comes first (one read per 5s); only the top-bar instance
  takes `nextCommand()`.
- Layout option `links`: in a pane header, chips show unless it's `topbar` (a
  header with `topbar` does no lookups); in the top bar, the links after the
  divider show unless it's `headers`. Without the option, both show.
- Agent turns: each tick takes the latest `since` of agents whose pane is in
  the folder and isn't working. When it moves on, lookups made before it count
  as stale and run again at once.

## Built from

- A layout block with `{ "mod": "quick-links" }`. `props.block` names the block
  to resize; the default is `quick-links`. `props.sheet` for the sheet tab row.
  Or a pane frame's `header.content` `{ "mod": "quick-links" }`.
- herdr: `focused`, `panes`, `spaces`, `agents`, `layoutOptions`, `home`, `exec`, `run` (`layout.resize`,
  `layout.select`, `layout.show`, `layout.hide`, `mod.open`), `openOverlay`,
  `layout`, `shared`, `setShared`, `readTextFile`, `appHome`, `notify`,
  `theme`, `window`, `checking`, `props`.
- Programs: `git`, `gh` (signed in), `open` (macOS), `xdg-open` (Linux) or
  `cmd /c start` (Windows) for links, and the editor's CLI or `open -a`.
- `gpui-base`: `HoverCard`, `Popover`, `h_flex`, `v_flex`.
- Files: `extras.js` (quick-links only: PR facts and the chip's words,
  preview deployments, your links), `ci.js` (CI summary, PR state, GitHub remotes), `editor.js`
  (settings plus opening in the editor), `core.js` (the shared core: side-panel
  slots, caching, opening links, chips), and the icons `github`, `pr`, `linear`, `worktree` and `editor`,
  as `.svg` strokes tinted with the text color.
- Cache: `localStorage` key `quick-links.cache.v1` holds the repo, PR,
  cross-repo PR, worktree and preview lookups. It's written at most every 15s, only when
  something changed, and keeps 7 days or 200 entries per map, newest first.

## Watch out

- Never hide the block: a mod only starts once its block shows, and a hidden
  block is remembered across restarts. Resize it to 0 instead.
- `setShared` re-renders every mod, so write the editor name only when it
  changes.
- Mods can't import from another mod's folder, so `editor.js` (also in
  issue-worktree, files-md and changes-editor), `ci.js` (also in
  issue-worktree) and `core.js` (also in issue-worktree, pr-inbox,
  linear-panel and usage-limits) are copied and must stay identical.
- GitHub's PR search is fuzzy: `WEB-14` matches `WEB-140`. Check the ID again
  with a word boundary.
- Show cached links first and refresh behind them. Use a generation counter so
  a slow lookup for a terminal you've left doesn't overwrite the current one.
- `gh pr view <branch>` exits non-zero when there's no PR. Treat that as "no
  PR", not as an error.
- A pane header must never call `layout.resize`: only the top-bar instance
  fits its block.
- Never `cx.notify()` from render: hover cards and the ⋯ menu are built in
  render, so their state lives on the instance and their clicks notify.
- A Popover's trigger must not stop the click itself: the ⋯ trigger has no
  `on_click` of its own.
- Re-run is a real GitHub write: don't press it while testing.
- Re-copy the header part from Herdr's `sheet-pane` after a Herdr update that
  changes it.

## Done when

- In a repo on a branch with an open PR, the bar shows the repo, `#<n>` in
  green with a CI dot, and the Linear ID when the owner is mapped.
- Clicking the PR while its CI fails opens the failing Actions run.
- As the pane header mod, two panes on different branches show their own PR
  and Linear chips, and an agent opening a PR makes it show within seconds of
  its turn ending.
- On a branch with no PR here, an open PR in another repo whose body says
  `WEB-140` shows as `<repo>#<n>`.
- On a worktree whose PR is merged, "Merged · clean up" opens the worktrees
  panel on that worktree's Remove.
- Changing `editor` in `herdr-mods.json` relabels the editor button within 5s.
- After a restart, the links show before any `gh` call returns.
- In a header, a failing PR reads `#n ✕ 1/14`; hovering shows its card, and a
  click opens its Checks in the GitHub panel.
- `python3 -m http.server 5199` started in a pane's folder shows `● :5199`
  within about 10s, and goes when it stops.
- A `"links"` entry with `"pin": true` shows as a chip; the rest are in `⋯`.
