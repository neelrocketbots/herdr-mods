# herdr-mods

[![CI](https://github.com/neelrocketbots/herdr-mods/actions/workflows/ci.yml/badge.svg)](https://github.com/neelrocketbots/herdr-mods/actions/workflows/ci.yml)

Mods and a layout for the [Herdr](https://herdr.dev) desktop app, built around
one git worktree per Linear issue: GitHub, PR, CI and Linear links for the
focused terminal and in every pane's header, a worktrees panel with each
worktree's agent status, a Linear panel (your issues, your branch's project,
your notifications), a GitHub panel (PRs that need you, issues, Actions runs and alerts), markdown previews, rate-limit gauges, and
"open in your editor" everywhere.

![The custom-herdr layout: each pane's header shows its worktree's PR and Linear issue, the Worktrees panel open on the right](custom-herdr/screenshot.png)

These are **desktop app mods** (`~/.config/herdr-app`), not herdr TUI plugins.
All images are mockups with made-up data.

## Units

Each folder is one installable unit in Herdr's sharing format (`mods/<name>/`,
`RECIPE.md`, `preview.png`, sometimes `keys.json` or `layouts/`), with a README
and a screenshot. Take one or all.

| Unit | What it is |
| --- | --- |
| [`quick-links`](quick-links) | Top bar, or each pane's header: GitHub repo, the branch's PR with a CI dot, open PRs in other repos that name the branch's Linear issue, the Linear issue, your editor. Linear chips add priority, due date or project progress. Adds **GitHub**, **Linear**, **Worktree** and **Merged · clean up** when `pr-inbox` / `linear-panel` / `issue-worktree` are installed |
| [`issue-worktree`](issue-worktree) | Side panel, or dialog (⌘⌥N): make `<repo>/.worktrees/<name>` on branch `<name>` from a fresh `origin/master`; list worktrees with PR, CI, Linear title and status, and their agent's state; rename, remove, open in your editor |
| [`linear-panel`](linear-panel) | Side panel: your open Linear issues (one click to a worktree), the Linear project your branch belongs to (progress, milestones, issues with PRs), and your Linear notifications, counted on the top bar's Linear button |
| [`pr-inbox`](pr-inbox) | The GitHub panel: PRs (needs you, review, yours), Issues (assigned, mentioning you, yours), Actions (runs on your PRs, failing first; Dependabot alerts). A side panel in `custom-herdr`, a dialog (⌘⌥P) anywhere else. Read only |
| [`files-md`](files-md) | Herdr's Files panel, plus rendered markdown (images included), Ctrl/Cmd-clicked terminal file paths opening in it at their line, wrap, and open in your editor |
| [`changes-editor`](changes-editor) | Herdr's Changes panel, plus open in your editor |
| [`usage-limits`](usage-limits) | Sidebar: Claude (each account) and Codex rate limits as status-line style gauges with reset times |
| [`spaces-compact`](spaces-compact) | Herdr's older Spaces list (before 0.1.19's sheet look) with smaller rows and text, so more spaces fit |
| [`agents-compact`](agents-compact) | Herdr's older Agents list (before 0.1.19's sheet look) with smaller rows and text, so more agents fit |
| [`custom-herdr`](custom-herdr) | Layout: Herdr's main layout (0.1.19+ sheet look) with all of the above wired in except the two older lists, plus Settings › Look options (bundles its own copies of the mods) |

<p>
  <img src="issue-worktree/screenshot.png" alt="The Worktrees panel: a name field, then the existing worktrees with their Linear titles, PRs, CI, Linear status and agent state, one confirming Remove" width="49%">
  <img src="linear-panel/screenshot.png" alt="The Linear panel on its Project tab: progress, milestones, and the project's issues with assignee and linked PRs" width="45%">
</p>
<p>
  <img src="quick-links/screenshot.png" alt="The top bar: PRs, Linear and Worktree with counts, then the repo, the branch's PR with a CI dot, a PR in another repo, the Linear issue with its due date, and Zed" width="94%">
</p>
<p>
  <img src="files-md/screenshot.png" alt="The Files panel showing a rendered markdown file with Source and Open in Zed buttons" width="45%">
</p>

## Install

Ask the agent in your Herdr window: *Read ~/.config/herdr-app/AGENTS.md, then add
this mod: &lt;the unit's folder on GitHub&gt;*. Or from a clone:

```sh
git clone https://github.com/neelrocketbots/herdr-mods.git
cd herdr-mods
sh install.sh --switch             # everything, then switch to the custom-herdr layout
sh install.sh pr-inbox files-md    # or just some units
```

`install.sh` copies each unit's mods (and layout) into the app folder
(`$HERDR_APP_HOME`, else `~/.config/herdr-app`) and runs `herdr-app check` on
them. Layout files that differ are backed up first. A unit's `keys.json` is merged
into yours without replacing keys you already use. Your settings file,
`herdr-mods.json`, is created from `herdr-mods.example.json` once and never
overwritten.

Requires Herdr 0.1.18 or newer, `git`, `jq`, and `gh` signed in (`gh auth status`).

## Settings: `~/.config/herdr-app/herdr-mods.json`

```json
{
  "editor": "zed",
  "linear": {
    "workspace": "your-linear-workspace",
    "githubOrgs": ["your-github-org"],
    "projectBranchPrefixes": ["flight/"]
  }
}
```

- `editor`: what the editor buttons open. One of `zed`, `cursor`, `vscode`,
  `windsurf`, `sublime`, `webstorm`, `idea`, `nova` (its CLI, else its macOS
  app); a macOS app, `{ "name": "BBEdit", "app": "BBEdit" }`; or a command,
  `{ "name": "Helix", "command": ["wezterm", "start", "--", "hx", "{path}"] }`.
  Buttons are labelled with its name.
- `linear.workspace`: your Linear workspace (the part after `linear.app/`).
- `linear.githubOrgs`: the GitHub orgs (the `org` in `github.com/org/repo`)
  whose repos get Linear links; `["*"]` for every repo. Linear links, and the
  lookup of PRs in other repos that name the branch's issue, only appear in
  these repos, so personal repos with branch names like `plan-1/...` stay quiet.
- `linear.projectBranchPrefixes` (optional): branch prefixes that name a Linear
  project rather than an issue. `flight/voice-routing-fallback-and-distribution`
  shows the project whose URL is
  `linear.app/<workspace>/project/voice-routing-fallback-and-distribution-<hash>`,
  with its status (an exact match, so similarly named projects don't count).
  Needs the Linear API key below; branches with an issue ID keep the issue.

The older format still works: `"linear": { "<github org>": "<workspace>" }`
with `"linearProjectPrefixes": [...]` at the top level.

Changes apply within a few seconds. Other knobs are constants at the top of each
`main.js` (see each unit's RECIPE.md).

## Linear issue status (optional)

With a Linear API key, the Linear chip (in the top bar or a pane header) reads
`WEB-140 · In Review` with the Linear logo in the status's color, plus
priority and due date; each worktree row shows its issue's title and status;
`flight/` branches show their project (see `linear.projectBranchPrefixes`); and the
Linear panel lists your issues, the branch's project and your notifications.

1. In Linear, **Settings → Account → Security & access → Personal API keys →
   New key**. Give it **Read** permission only: the mods never write to Linear.
2. Put it in your macOS Keychain (this prompts for it, so it stays out of your
   shell history):

   ```sh
   security add-generic-password -a "$USER" -s herdr-mods-linear -w
   ```

The mods read the key in a shell on each request and hand it to `curl` on stdin,
so it's never in a file, a command line or the mod. `$LINEAR_API_KEY` works too,
if the app's environment has it. To remove it:
`security delete-generic-password -s herdr-mods-linear`, then revoke it in Linear.

## What these mods run

They're trusted code, like any Herdr mod, and run as you:

| Mod | Programs | Network | Files outside its folder |
| --- | --- | --- | --- |
| quick-links | `git` (remote, branch, rev-parse), `gh pr view`, `gh search prs`, your editor, `open`; with a Linear key: `security`, `curl` | GitHub, through `gh`; Linear's API | reads `herdr-mods.json` and other mods' `mod.json`; reads the Linear key from the Keychain |
| issue-worktree | `git` (fetch, worktree add/move/remove, branch -m/-D, status), `lsof` and `ps` (what's running in a worktree), `gh api graphql`, your editor; with a Linear key: `security`, `curl` | GitHub (`gh`), your git remote (`git fetch`), Linear's API | appends `.worktrees/` to the repo's `.git/info/exclude` when it isn't ignored; reads `herdr-mods.json`; reads the Linear key from the Keychain |
| pr-inbox | `gh api graphql` (read only), `open` | GitHub, through `gh` | none |
| linear-panel | `security`, `curl`, `git worktree list`, `open` | Linear's API (read only) | reads the Linear key from the Keychain and `herdr-mods.json` |
| files-md | Herdr's own (`git`, file reads), your editor, `cp`/`curl`/`sips` for markdown images, `test -f` on a Cmd-clicked terminal path | remote images in markdown files (`curl`) | reads `herdr-mods.json`; caches images in `data/files-md/img` |
| changes-editor | Herdr's own (`git`, file reads) plus your editor | none added | reads `herdr-mods.json` |
| usage-limits | `security`, `plutil`, `shasum`, `curl`; `find`, `grep`, `stat` | Anthropic's usage endpoint, with each Claude Code login's token | reads Claude Code's Keychain logins (token piped to `curl`, never stored) and `~/.codex/sessions` |
| spaces-compact, agents-compact | what Herdr's own `spaces` / `agents` run | as Herdr's | as Herdr's |

Nothing is sent anywhere else. `gh` uses its own login; the Linear key, if you
add one, stays in your Keychain. usage-limits reads Claude Code's own Keychain
logins only to ask Anthropic for your usage; it stores no token.
Removing a worktree runs `git branch -D` (after a confirm that warns about
uncommitted changes).

## How it stays fast

- quick-links keeps its lookups in localStorage, so links show at once after a
  restart and refresh behind. A PR is looked up again after 30 s while its CI
  runs, 60 s while open, 10 min once merged or closed.
- The worktrees panel fetches every worktree's PR in one GitHub request and
  remembers it between opens for a minute.
- The GitHub panel refreshes every 3 minutes while shown, every 10 while hidden, and
  keeps its last result on disk. Shared values are written only when they change
  (every write re-renders every mod).

## Editing

The app hot-reloads `~/.config/herdr-app/mods`, so edit there, then:

```sh
sh scripts/pull.sh    # app -> units, units -> custom-herdr bundle; prints git status
sh scripts/check.sh   # what CI runs: scripts parse, JSON valid, copies identical, recipes present
```

`editor.js` (4 copies), `ci.js` and `linear.js` (2 copies each) must stay identical: mods can't
import from each other's folders. Regenerate the images with
`sh docs/mockups/render.sh` (headless Chrome): each unit's `screenshot.png` and
`preview.png`.

## License

Apache-2.0. `files-md` and `changes-editor` are modified copies of mods shipped
with Herdr (Apache-2.0); see [NOTICE](NOTICE).
