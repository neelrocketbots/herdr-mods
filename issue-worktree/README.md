# issue-worktree

One git worktree per issue. Type `WEB-140`, press Enter: it fetches
`origin/master`, creates `.worktrees/WEB-140` on branch `WEB-140`, and opens
a space there.

![The Worktrees panel: four worktrees with Linear titles, PRs, CI, Linear status and agent state; one confirming Remove](screenshot.png)

## Each worktree shows

- its Linear title and status (or a `flight/` branch's project and progress);
- its PR with a CI dot;
- its agent: `Claude working · 6m`, `needs you`, `done`;
- **rename**, **remove**, and open in your editor.

`hotfix/WEB-140` keeps the prefix on the branch only. Remove warns about
uncommitted changes and anything still running, then deletes the worktree,
its local branch and its space. Locked worktrees are unlocked first.

## Install

```sh
sh install.sh issue-worktree
```

Open with **⌘⌥N**, the Worktree button, or as a `panel-body` child `worktrees`
with `{ "bare": true }`. Without the slot it opens as a dialog.

Runs `git fetch/worktree/branch`, `gh api graphql`, and adds `.worktrees/` to
`.git/info/exclude` if needed. The base branch is `BASE` in `main.js`.

How it's built: [RECIPE.md](RECIPE.md).
