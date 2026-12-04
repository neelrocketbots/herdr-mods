# pr-inbox (GitHub panel)

GitHub in a side panel: the PRs that need you, your issues, and Actions runs
and Dependabot alerts, across every repo. The top bar's **GitHub** button
(`quick-links`) toggles it and counts what needs you. Read only: it opens
GitHub pages and never changes anything there.

![The GitHub panel on PRs › Needs you: your PRs that need action (CI failing, changes requested, ready to merge), then review requests, the rest folded](screenshot.png)

## What it shows

Three tabs, each with sub-tabs:

- **PRs**
  - **Needs you**: your PRs that need you (CI failing with the failed check,
    changes requested, unresolved review threads, ready to merge, conflicts),
    then review requests; the rest of yours fold under "Waiting on others".
  - **Review**: review requests with author, size (`+84 −12`), **re-review**
    when the author pushed after your review, and the team asked when it
    wasn't you by name. Bots and PRs idle for 30+ days fold away.
  - **Mine**: all your open PRs.
- **Issues**: open GitHub issues **Assigned** to you, **Mentioned** you, or
  **Created** by you, with labels and the PRs that close them.
- **Actions**
  - **Runs**: GitHub Actions runs on your open PRs: Failing (with the failed
    checks), Running (jobs done of total), Passed folded; runs on PRs idle for
    30+ days fold away too. **log** opens the run.
  - **Alerts**: open Dependabot alerts in the repos of your PRs, by severity,
    with the fixed version and Dependabot's PR. Loaded when you open the tab.

Counts: PRs = what needs you (also on the top bar's button), Issues = assigned
to you, Actions = failing runs (red). Click a PR: go to your space for its
branch, else open it on GitHub; ↗ always opens GitHub. The tab you were on is
remembered. ⌘⇧P has **Custom: GitHub · PRs that need you / issues / Actions
runs / Dependabot alerts**.

Refreshes every 3 minutes while shown, every 10 while hidden (for the count),
and when you open it with data over a minute old; Alerts every 15 minutes.
Nothing while the Herdr window is hidden. The last result is kept on disk.

## Install

```sh
sh install.sh pr-inbox
```

Or ask your Herdr agent to add this folder. Open it with **⌘⌥P** (from
`keys.json`), `quick-links`' GitHub button, or `mod.open:pr-inbox`. As a side
panel, add a child
`{ "id": "prs", "type": "block", "content": { "mod": "pr-inbox", "props": { "bare": true } } }`
to the layout's `panel-body` stack (`custom-herdr` has it).

## What it runs

Two `gh api graphql` requests per refresh (PRs and issues; Actions runs), one
more for Dependabot alerts, all with `gh`'s own login (`repo` scope); `open`
for links. No files outside its own.

How it's built: [RECIPE.md](RECIPE.md). Part of [herdr-mods](../README.md).
