# pr-inbox (GitHub panel)

GitHub in a side panel, across every repo. Read only: it opens GitHub pages and
changes nothing there. The top bar's **GitHub** button toggles it and counts
what needs you.

![The GitHub panel on PRs › Needs you](screenshot.png)

## Tabs

- **PRs**
  - *Needs you*: your PRs with failing CI, changes requested, open threads,
    conflicts or ready to merge; then review requests.
  - *Review*: requests with size, re-review and team.
  - *Mine*: all your open PRs.
- **Issues**: *Assigned*, *Mentioned*, *Created*, with labels and closing PRs.
- **Actions**
  - *Runs*: runs on your PRs, failing first with the failed check.
  - *Alerts*: Dependabot alerts in your PRs' repos, by severity.

Click a PR to go to its branch's space, else GitHub. Bots and anything idle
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
