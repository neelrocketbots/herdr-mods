# issue-worktree

One git worktree per issue, PR or branch, with what's going on in each.
Type into the box: it suggests your open Linear issues, the repo's open PRs
and the text as a new branch. Pick one and it creates `.worktrees/<name>`
from a fresh base, then opens a space there.

![The Worktrees panel: four worktrees with agent, changes, PR and Linear state; one expanded with its agent and branch, one merged and ready to clean up](screenshot.png)

## Each worktree shows

- a dot for its agent (needs you, working, done, none) and `Claude working · 6m`;
- uncommitted changes, `↑2 ↓5` against its upstream (or base) and the last commit;
- its Linear title and status (or a `flight/` branch's project and progress);
- its PR with a CI dot, and for a merged PR whether it's clean to remove.

Click a row to go to its space. Its chevron opens the details:
- **Agent:** what it's doing, Go to it, and a box to message it.
- **Uncommitted:** the files with +/−, and Open in Changes.
- **Branch:** the commits ahead of its base, Sync with base (rebase, merge
  or ask the agent), Push, Rename and Remove.

"Clean up merged" removes every worktree whose PR merged and that has nothing
uncommitted or unpushed, after one confirm that lists what it skips.

## Creating

- **An issue:** branch and folder are its ID, based on its Linear project's
  `flight/<project>` branch when the remote has one, else `origin/master`.
- **A PR:** checks out its existing branch (no new name), tracking origin's.
- **A name:** `hotfix/WEB-140` is the branch; `.worktrees/WEB-140` the folder.

Afterwards it can copy the repo's `.env*` files, run a setup command
(`pnpm install`) and start `claude` in the new space. These choices are
saved per repo.

## Install

```sh
sh install.sh issue-worktree
```

Open with **⌘⌥N**, the Worktree button, or as a `panel-body` child `worktrees`
with `{ "bare": true }`. Without the slot it opens as a dialog.

Runs `git fetch/worktree/branch/rebase/merge/push` (never a force-push),
`gh api graphql`, `gh pr list` and `hc send`, and adds `.worktrees/` to
`.git/info/exclude` if needed.

How it's built: [RECIPE.md](RECIPE.md).
