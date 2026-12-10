# pr-inbox (GitHub panel)

GitHub in a side panel, across every repo: your PRs, reviews, issues and CI,
and a PR's detail with the actions to move it along (merge, ready, close,
re-run, reply, resolve, check out). The top bar's **GitHub** button toggles it and counts
what needs you.

<p>
  <img src="screenshot.png" alt="The GitHub panel on PRs › Needs you, with CI and review badges and labels" width="49%">
  <img src="detail.png" alt="A PR's detail: merge and check out, reviewers, checks, description, linked issue and a comment thread" width="49%">
</p>

## Tabs

- **PRs**
  - *Needs you*: your PRs with failing CI, changes requested, open threads,
    conflicts or ready to merge; then review requests.
  - *Review*: requests with size, re-review and team.
  - *Mine*: all your open PRs.
  - *Done*: yours merged or closed in the last 14 days.
- **Issues**: *Assigned*, *Mentioned*, *Created*, with labels and closing PRs.
- **Actions**
  - *Runs*: runs on your PRs, failing first with the failed check.
  - *Alerts*: Dependabot alerts in your PRs' repos, by severity.

PR rows show their state, review and CI (`✓ 14`, `✕ 1/14`, `◌ 6/14`), labels
and size; hover for Merge (your ready PRs), Check out and Copy link. Sort by
Recently updated, Blocked on me or Largest.

Click a PR for its detail:

- **Summary**: reviewers and their verdicts, checks and whether it can
  merge, the description, linked issues, the latest comments.
- **Files**: each changed file with its diff and review threads; mark files
  viewed, reply, resolve, or send a thread to the agent on that branch.
- **Checks**: every check with its duration; re-run the failed ones.
- **Timeline**: commits, reviews, comments and state changes.

Its buttons merge (a sheet with the repo's allowed methods and auto-merge;
branches are never deleted by the panel), mark ready or draft, close, and
check the PR out into `.worktrees/<branch>` in its own space (from a space
open in a clone of the repo). Going to the PR's space is in ⋯. Bots and anything idle
30+ days fold away. A filter box under the sub-tabs narrows the list as you
type (title, `#number`, repo, branch, author, labels; runs by workflow and
branch; alerts by package); each sub-tab keeps its own. ⌘⇧P has an entry per tab.

## Install

```sh
sh install.sh pr-inbox
```

Open with **⌘⌥P**, the GitHub button, or as a side panel: a `panel-body` child
`{ "id": "prs", "type": "block", "content": { "mod": "pr-inbox", "props": { "bare": true } } }`.

Runs `gh api graphql` with your `gh` login, every 3 minutes while shown and
10 while hidden.

How it's built: [RECIPE.md](RECIPE.md).
