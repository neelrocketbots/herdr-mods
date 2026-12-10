# herdr-mods

[![CI](https://github.com/neelrocketbots/herdr-mods/actions/workflows/ci.yml/badge.svg)](https://github.com/neelrocketbots/herdr-mods/actions/workflows/ci.yml)

Mods and a layout for the [Herdr](https://herdr.dev) desktop app, built around
one git worktree per Linear issue.

![The custom-herdr layout: each pane's header shows its worktree's PR and Linear issue](custom-herdr/screenshot.png)

Desktop app mods (`~/.config/herdr-app`), not TUI plugins. Images are mockups
with made-up data.

## Units

| Unit | What it does |
| --- | --- |
| [`quick-links`](quick-links) | PR (checks, review), Linear and your own links in each pane's header, with hover cards; plus Worktree, GitHub and Linear buttons |
| [`issue-worktree`](issue-worktree) | Worktrees panel: one per issue, PR or branch, with agent, changes, PR and Linear state; sync, push, clean up merged |
| [`linear-panel`](linear-panel) | Linear panel: your issues and cycle, issue details you can edit and comment on, your branch's project, your inbox |
| [`pr-inbox`](pr-inbox) | GitHub panel: PRs that need you, a PR's files, checks and threads, merge and re-run; issues, Actions runs and alerts |
| [`files-md`](files-md) | Herdr's Files panel, plus rendered markdown and Cmd-click to open terminal paths |
| [`changes-editor`](changes-editor) | Herdr's Changes panel, plus open in editor or browser |
| [`usage-limits`](usage-limits) | Claude and Codex rate-limit gauges in the sidebar |
| [`custom-herdr`](custom-herdr) | The layout with all of the above, plus Settings › Look options |

<p>
  <img src="issue-worktree/screenshot.png" alt="The Worktrees panel: four worktrees with agent, changes, PR and Linear state; one expanded, one merged" width="49%">
  <img src="linear-panel/screenshot.png" alt="The Linear panel on its Mine tab with the cycle and three issues" width="45%">
</p>
<p>
  <img src="pr-inbox/screenshot.png" alt="The GitHub panel on PRs › Needs you, with CI and review badges and labels" width="45%">
  <img src="files-md/screenshot.png" alt="The Files panel showing rendered markdown" width="45%">
</p>

## Install

Ask the agent in your Herdr window: *Read ~/.config/herdr-app/AGENTS.md, then
add this mod: &lt;a unit's folder on GitHub&gt;*. Or from a clone:

```sh
git clone https://github.com/neelrocketbots/herdr-mods.git && cd herdr-mods
sh install.sh --switch            # everything, and switch to custom-herdr
sh install.sh pr-inbox files-md   # or some units
```

`install.sh` copies the mods into the app folder and checks them. It merges
`keys.json` without replacing your keys and creates `herdr-mods.json` once.

Needs Herdr 0.1.19+, `git`, `jq`, and `gh` signed in.

## Settings

`~/.config/herdr-app/herdr-mods.json` (applies within seconds):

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

- `editor`: `zed`, `cursor`, `vscode`, `windsurf`, `sublime`, `webstorm`,
  `idea` or `nova`; or `{ "name": "BBEdit", "app": "BBEdit" }`; or
  `{ "name": "Helix", "command": ["wezterm", "start", "--", "hx", "{path}"] }`.
- `linear.workspace`: the part after `linear.app/`.
- `linear.githubOrgs`: orgs whose repos get Linear links (`["*"]` for all).
- `linear.projectBranchPrefixes`: `flight/<slug>` links to the Linear project
  whose URL ends in `<slug>`.

The older `"linear": { "<org>": "<workspace>" }` format still works.

### Linear API key (optional)

Adds issue status, priority and due dates, project links, and the Linear
panel. Make a personal key in Linear (Settings → Account → Security &
access) with **Read** and **Write** access, then store it in the Keychain. A
read-only key works for browsing; the panel's edits, comments, mark read and
snooze then say so and show how to replace it.

```sh
security add-generic-password -a "$USER" -s herdr-mods-linear -w
```

It's piped to `curl` on each request, never written to a file or command line.
`$LINEAR_API_KEY` also works.

## What they run

Trusted code, like any Herdr mod, running as you:

| Mod | Runs | Talks to |
| --- | --- | --- |
| quick-links | `git`, `gh`, your editor; `security` + `curl` with a Linear key | GitHub, Linear |
| issue-worktree | `git` (fetch, worktree, branch -D, rebase, merge, push; never forced), `lsof`, `ps`, `gh`, `hc send`, your editor | GitHub, your remote, Linear |
| pr-inbox | `gh api graphql` (reads, and writes when you merge, close, re-run, reply or resolve), `git worktree`, `hc send`, `open` | GitHub |
| linear-panel | `security`, `curl` (reads, and writes when you edit, comment, mark read or snooze), `git worktree list`, `hc send`, `open` | Linear |
| files-md | Herdr's file reads, your editor, `cp`/`curl`/`sips` for images | remote markdown images |
| changes-editor | Herdr's `git` reads and commit, your editor | nothing new |
| usage-limits | `security`, `curl`, `find`, `stat` | Anthropic's usage endpoint |

Nothing else leaves your machine. Removing a worktree runs `git branch -D`
after a confirm.

## Editing

Edit live in `~/.config/herdr-app/mods` (it hot-reloads), then:

```sh
sh scripts/pull.sh            # app -> repo
sh scripts/check.sh           # what CI runs
sh docs/mockups/render.sh     # screenshots and cards
```

Shared helpers (`editor.js`, `ci.js`, `linear.js`, `core.js`, `browser.js`,
`app-icon.js`) are copied per mod and must stay identical (`scripts/check.sh`
checks).

## License

Apache-2.0. `files-md` and `changes-editor` are modified copies of Herdr's
mods; see [NOTICE](NOTICE).
