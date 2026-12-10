# Issue worktree

A side panel, or a dialog in layouts without a slot for it, for working one
git worktree per issue, PR or branch. One box creates them: typing suggests
your open Linear issues, the repo's open PRs and the text as a new branch,
and the pick becomes `<repo>/.worktrees/<name>` from a fresh base, opened as
a space. Below it the repo's worktrees, each with its agent, git state, PR,
CI and Linear status; a row expands in place to work on it.

![Issue worktree](preview.png)

## What you see

Colors are theme keys, never fixed hex values.

- Panel, list mode (the WtList mockup): a header ("Worktrees", the repo's
  folder name in 11.5px `dim`, ↻ on the right forcing a reload of PRs, Linear
  and git state). Then a 32px box (8px corners, `border`), placeholder
  "New worktree: issue, branch or PR…", with a 32px "New" on `solid`. Typing
  into it, Enter, or New switches to create mode.
- Merged banner, when any row's PR merged: "N worktrees have merged PRs" in
  `ansi2` on `raised` with a `border`, and "Clean up merged" (`ansi2` fill).
  It becomes the one confirm: what goes (names in `ansi2`), then
  "Skipped X: 3 uncommitted changes / 2 unpushed commits / running: node
  (4211) / locked" in `ansi3`, Cancel and "Remove N".
- "Worktrees N" and "newest commit first" (11.5px `dim`), then rows: 10px
  sides, 9px top and bottom, 8px corners; the row whose space is shown sits
  on `selected`.
  - Line one: an 8px agent dot (`ansi1` needs you, `ansi3` working, `ansi2`
    done, `dim` idle or none), the folder label (medium), the PR chip
    (mono 11px, `#482 open` tinted `ansi2`/`ansi5`/`ansi1`, drafts `dim`,
    CI dot), the Linear chip, then Finder and editor icons (in the dialog also
    rename and remove) that always keep their space and fade in on hover
    (`.transition("opacity", 120)`, acting only while hovered), then
    "open" (`accent`) or the last commit's age, then a ▸/▾ chevron.
  - Line two (11.5px, 15px indent, clipped): "Claude working · 6m" in the
    dot's color (click: `agent.focus`), "● 3 changed" in `ansi3`, `↑2 ↓5`
    (mono; against the upstream, else "↑7 · no upstream" against the base),
    then the last commit's subject in `muted`, truncated.
  - Merged rows add: "Merged 2h ago" in `ansi5`, then "· clean, nothing
    unpushed" (`dim`) or what's in it (`ansi3`), and a "Clean up" button that
    opens that row's Remove confirm.
- Expanded row (the WtExpand mockup): the row on `raised` with a `border` and
  10px corners; under its two lines, "branch · ~/path" in mono `dim`, then:
  - **Agent:** a box (`ansi1` border when it needs you): "Needs you" /
    "Working" / "Done" / "Idle" in the dot's color, the agent's terminal
    title (its last reported line) and age, "Go to it" (`accent`,
    `agent.focus`). Under it a message box and Send (`hc send`). No agent:
    "No agent here" and "Start Claude".
  - **Uncommitted N** with "Open in Changes": up to 8 files, a kind letter
    (A `ansi2`, M `ansi3`, D `ansi1`, R `ansi4`), the folder in `dim` and the
    name, `+12 −3` in `ansi2`/`ansi1`; "+N more".
  - **Branch** with "N ahead · M behind <base>": up to 5 commits ahead of the
    base (hash, subject, age), then "Sync with base ▾", "Push" ("Push (new
    upstream)" when it has none), and Rename and Remove as links. The sync
    menu opens in place: "Rebase onto <base>", "Merge <base> in" (both
    greyed "Commit or stash the N changes first" when dirty; rebase warns
    that a pushed branch would then need a force-push), "Ask Claude to do it".
  - A result or error line (`ansi2`/`ansi1`) at the bottom.
- Create mode (the WtCreate mockup): "← Worktrees" and the repo name, "New
  worktree" (16px semibold), the 34px box (`accent` border, "issue, PR or
  any name" on the right), and while something is typed the suggestions on
  `background` with a `border`: "Linear issues" (priority glyph `!!` `ansi1`,
  `!` `ansi3`, `·` medium; the ID in mono; "open" in `accent` when its
  worktree exists, else its state), "Pull requests" (⑂, `#n`, title,
  "existing branch" or "open"), "New branch" (+, the text, "from <base>" or
  "not a valid name" in `ansi1`), and "↑↓ pick ↩ create ⇥ use as typed".
  The picked option is on `selected`. Then the preview on `raised`: Branch,
  Folder (or "exists, opens it"), Base: a button with the base and "▾" that
  opens a list in place (origin/master, the project's branch, `flight/`
  branches, the 12 newest remote branches), "the project's branch" beside it
  when that's the automatic pick; for a PR the PR's base, "doesn't apply".
  Then "After creating · saved for this repo": checkboxes (16px, `accent`
  when on) for "Copy .env files" (the files found, or "none at the repo
  root", disabled), "Run setup" (an editable command, mono), "Start an
  agent" (`claude`). Footer: Cancel and "Create and open" ("Open" when it
  exists, "Working…" while busy). Esc, Cancel and ← go back to the list.
- Dialog (460px on `popover`): "New worktree" and "Esc", the same create
  view, Cancel and Create and open, then "Existing worktrees" filtered by the
  typed text, as tall as its rows (62px each, 26 more for a merged one), at
  most 320px. Rows there have no chevron; rename and remove show on hover.
- Hover never changes a row's size or shifts anything: hover controls hold
  fixed space and fade; copy icons are `invisible()` until hovered. Only a
  click (the chevron) expands a row; the expanded section fades in.
- Work on a row (checking, removing, renaming, rebasing, merging, pushing)
  dims it to 70% with a 12px ring spinner (`spinner.svg`) and the step.

## How it behaves

- The repo: `git rev-parse --git-common-dir` finds the main checkout even from
  inside a worktree. Worktrees come from `git worktree list --porcelain`
  (not the main checkout, prunable or bare ones), newest commit first.
  The panel follows the focused terminal's folder while shown, reloads when
  shown again after 60s, and focuses the box on showing.
- Row state (`wtgit.js` rowState): `git status --porcelain=v2 --branch` (one
  call: file count, upstream, ahead/behind), `git log -1`, and the recorded
  base. An upstream under another name (old worktrees track
  `origin/master`) doesn't count; `origin/<branch>` does even untracked.
  No upstream: `git rev-list --left-right --count <base>...HEAD`. Every read
  uses `--no-optional-locks`. Cached per path in module scope for 30s, read
  6 worktrees at a time after the list shows, never more than one pass at
  once, on the same cadence as the list (follow, show after 60s, ↻, and after
  every action). Render never waits for them.
- Agent: the most urgent agent (needs you, working, done, idle) whose pane's
  folder is inside the worktree and not inside a deeper one; local spaces only.
- PRs: one `gh api graphql` request for every branch's latest PR with its
  checks, `mergedAt`, `headRefOid` and `baseRefName`, cached 60s in module
  scope. Linear status: one request for all rows, cached 60s.
- Merged rows: unpushed = commits on HEAD that the PR's head commit doesn't
  have (`git merge-base --is-ancestor HEAD <headRefOid>`, else `rev-list
  --count <oid>..HEAD`; when that commit isn't local, `rev-list HEAD --not
  --remotes`), cached by HEAD and PR head.
- Clean up merged: checks each merged row afresh, one at a time: `git
  status`, unpushed, then `lsof` (after git, so the panel's own probes
  aren't caught), and locked. Only clean rows with nothing unpushed, nothing
  running and no lock go; the rest are listed as skipped. Confirming removes
  them one by one with the same steps as Remove, never `--force` (git
  refuses a worktree that changed since), and toasts the result.
- Base of a worktree: `git config branch.<b>.herdrBase`, written at create
  time (and carried over by rename); else its PR's base branch; else
  `origin/master`.
- Create (`plan()` then `createItem()`):
  - Issue: branch and folder are the ID. Base: the picked one, else
    `origin/flight/<slug>` when the issue's Linear project name (as slug
    words, filler words dropped) matches a remote branch under the
    `linear.projectBranchPrefixes` (default `flight/`), else origin/master.
  - Name: split on `/`; every part `^[A-Za-z0-9][A-Za-z0-9._-]*$`, no `.lock`
    end, no `..`. The last part is the folder.
  - A worktree already on that folder or branch opens instead. Otherwise:
    `git check-ref-format --branch`, `.worktrees/` into `info/exclude` if
    needed, then a local branch of that name already there is checked out as
    it is; else `git fetch origin <base branch>` and `git worktree add
    --no-track -b <branch> <dir> <base>`, and the base recorded.
  - PR: its `headRefName`; folder its last part. A worktree on that branch
    opens; a folder holding another branch is an error. Same-repo PRs:
    `git fetch origin +refs/heads/<b>:refs/remotes/origin/<b>`, then
    `worktree add <dir> <b>` (local branch exists) or `worktree add --track
    -b <b> <dir> origin/<b>`. Forks: `git fetch origin pull/<n>/head` and
    `-b <b> FETCH_HEAD`. Base recorded as `origin/<baseRefName>`.
  - After: copy the untracked `.env*` files at the repo root with `cp -n`;
    then `space.new { folder, argv }`: setup and agent `sh -c "<setup> &&
    exec claude"`, setup alone `sh -c "<setup>"`, agent alone `["claude"]`.
    The terminal stays in your shell after the command ends. The setup
    command is guessed from the lockfile (pnpm, yarn, bun, npm, bundle, uv).
    Choices live in localStorage `issue-worktree.after.v1`, keyed by repo root.
  - Suggestions (`suggest.js`): `myIssues()` (linear.js) and `gh pr list
    --state open --limit 200 --json number,title,headRefName,baseRefName,
    isDraft,isCrossRepository`, each fetched once and cached 3 minutes in
    module scope; typing filters them locally (`wtparse.js` suggestions:
    every word in the ID or title; PRs by number prefix, title or branch), 5
    per group. ↑↓ move the pick, Enter creates it, Tab picks the plain
    branch.
- Expanded row (`rowDetail`): `git status --porcelain=v2
  --untracked-files=all`, `git diff HEAD --numstat` (untracked files: `wc
  -l`), `git log -5 <base>..HEAD`, `rev-list --left-right --count`. Read on
  expanding and on every reload while expanded.
  - Message: `hc send <terminal> <text>`; refused while the agent waits on a
    question ("go to it to answer first"), never `--force`.
  - Open in Changes: go to its space, then 200ms later `layout.select
    {stack: panel-body, child: changes}` and `layout.show {id: panel}`.
  - Sync: refused while anything is uncommitted. `git fetch origin <base>`,
    then `git rebase <base>` or `git merge --no-edit <base>`; a failure runs
    `--abort` and says it hit conflicts. Ask the agent: `hc send` a request
    to fetch, rebase or merge, resolve, test, and not force-push.
  - Push: `git push -u origin refs/heads/<b>:refs/heads/<b>`, always naming
    the branch (old worktrees track origin/master, which a bare `git push`
    could aim at). Never forced; a rejection says to pull or merge first.
- Remove (single row): `git status --porcelain`, then `lsof`, decide the
  prompt (clean, or "Uncommitted changes will be lost" in `ansi1`, running
  programs, locked). Confirming closes the space, unlocks if locked, `git
  worktree remove` (`--force` only when the confirm said dirty), prunes
  emptied parents inside `.worktrees/`, `git branch -D`, and drops its
  `herdrBase`. A removal that stopped partway is cleaned up as before.
- Rename: unchanged: an inline input, the move-folder checkbox, the pushed
  warning (only for an upstream of the same name).
- `props.bare` (sheet layouts): no frame, a 32px header.

## Built from

- A layout block (`panel-body` child `worktrees`) or an overlay (`mod.json`
  dialog, 460 wide, `props` `cwd` and `remove`). `keys.json` binds `cmd-alt-n`.
- Shared keys: `issue-worktree.create` (`{ name }`: created as if typed,
  an issue ID it knows gets its project's base; `{ path }`: opened),
  `issue-worktree.remove` (a path whose Remove to open), and it sets
  `issue-worktree.changed` after adding or removing.
- herdr: `exec`, `hc` (`send`), `run` (`space.new` with `argv`,
  `space.select`, `space.close`, `tab.new`, `agent.focus`, `layout.select`,
  `layout.show`), `agents`, `panes`, `spaces`, `focused`, `props`,
  `closeOverlay`, `notify`, `shared`, `settings` (the mono font), `theme`,
  `checking`; gpui-base `InputState` (four, all made in `init`), `Input`,
  `Scrollbar`.
- Files: `main.js` (the view), `wtgit.js` (git reads and actions),
  `wtparse.js` (pure parsers and matching, tested by
  `test/wtparse.test.mjs`), `suggest.js` (issue and PR caches), and the
  shared copies `ci.js`, `editor.js`, `core.js`, `linear.js`.

## Watch out

- Saving a mod file reloads it in place: its tasks stop, but this copy's state
  can survive. A busy flag set by a task that died would spin for ever, so each
  busy job keeps its task (`this.busyTask`) and `render` drops a busy flag whose
  task is gone. Likewise a list load cut off by a reload (`this.followTask`
  done, `this.followed` not the folder) is started again.
- A content-sized dialog gives a list no height, so `max_h` with
  `overflow_y_scrollbar` never scrolls. Use a `relative()` box with an explicit
  `h(...)`, an `absolute` `size_full` list with `overflow_y_scroll`, and a
  `Scrollbar.vertical` over it.
- Each open is a new copy of the mod with fresh instance state and
  localStorage. The PR cache lives in module scope, which copies share.
- Inner controls (PR chip, editor, rename, remove, the rename box) must stop
  click propagation, or the row's click opens the space.
- `InputState.new` needs a live host call: create both inputs in `init`, never
  in `render`.
- The editor icon is the mod's own `editor.svg` (`mods/issue-worktree/editor.svg`):
  loading it from another mod's folder leaves it blank when that mod isn't installed.
- `BASE` (`origin/master`) is a constant at the top of `wtgit.js`.

- A process running inside the worktree (a dev server, an agent's shell) can make
  `git worktree remove` stop partway: git drops its record and the `.git` file but
  files stay, and every retry fails with "is not a working tree". The confirm lists
  such processes (`lsof -a -d cwd`, named by `ps -o comm`: lsof gives the process
  title, and Claude Code's is its version, like "2.1.327"); on failure the mod runs `git worktree prune`
  and, if git no longer lists the path and it's inside `<repo>/.worktrees/`,
  deletes the folder.

- Never `cx.notify()` inside render: `track()` runs there, so a pending
  Remove or create from shared state starts through `cx.spawn`.
- `InputState.set_value` doesn't fire `change`: code that sets the box also
  sets `this.issue` (and the mode) itself.
- A mod reload stops tasks but keeps state: an expanded row whose detail read
  died is read again from render (`detailTask` done, `detailFor` not that path).
- The create box takes the keyboard when the panel shows: arrow keys, Tab and
  Esc are handled on the create view's `on_key_down` and stop there.
- `lsof` running alongside the panel's own `git status` lists that git (and a
  Herdr exec still forking) as running in the worktree: run it after git, and
  ignore `git` and `Herdr`.

## Done when

- Typing `routing` shows matching Linear issues (with "open" for existing
  worktrees), open PRs ("existing branch") and `routing` as a new branch; ↑↓
  moves, Enter creates the pick and opens a space there.
- Picking an issue whose project has `origin/flight/<slug>` bases it there;
  the Base picker can change it; `branch.<id>.herdrBase` records it.
- Picking a PR checks out its own branch tracking origin's.
- With Copy .env, Run setup and Start an agent on, the new folder has the
  `.env` files and its space runs `pnpm install && claude`.
- Rows show the agent dot, uncommitted count, ↑↓ and last commit without
  slowing the list; merged rows say whether they're clean.
- "Clean up merged" asks once, removes only clean rows, lists the skipped ones.
- A row's chevron shows its agent, files and branch; Send reaches the agent;
  Rebase refuses with changes and undoes a conflict; Push never forces.
- `node --test issue-worktree/test/wtparse.test.mjs` passes.
