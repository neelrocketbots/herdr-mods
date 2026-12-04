# quick-links

The focused terminal's GitHub, PR, CI and Linear links, as buttons on the right
of Herdr's top bar, plus a button that opens the folder in your editor. As a
pane header mod it puts each pane's own links in its header instead.

![quick-links in the top bar: PRs with a count, the repo, the branch's PR with a red CI dot and its tooltip, a PR in another repo, the Linear issue, Worktree and Zed](screenshot.png)

## What it shows

| Button | When | Click |
| --- | --- | --- |
| **GitHub** `3` | `pr-inbox` is installed | toggles the GitHub panel; the count is PRs that need you (yours to act on, reviews asked) |
| **Linear** `2` | `linear-panel` is installed | toggles the Linear panel; the count is unread Linear notifications |
| repo | the folder has a GitHub `origin` | opens the repo |
| `#482` + CI dot | the branch has a PR | opens the PR; while CI fails, the failing run |
| `ui#91` | no PR here, but an open PR in another repo of the org names the branch's Linear issue | opens that PR |
| `WEB-128` | the branch names a Linear issue and the owner is mapped in settings | opens the issue |
| `WEB-128 · In Review`, logo in the status color | the same, with a Linear API key in the Keychain | opens the issue; `!!`/`!` for urgent/high priority and `overdue`/`due 6 Dec` follow it; the tooltip adds title, assignee, priority, due date, cycle and project |
| `Voice: Routing Fallback & …` `42%`, logo in the status color | the branch starts with a `linear.projectBranchPrefixes` prefix (`flight/<slug>`) and a Linear project's URL ends in that slug; needs the API key | opens the project |
| **Merged · clean up** | the PR merged and you're in a worktree (needs `issue-worktree`) | opens the worktrees panel (or dialog) on its Remove |
| **Worktree** | in a GitHub repo (needs `issue-worktree`) | toggles the worktrees panel (dialog in layouts without one); badge = the repo's worktree count |
| editor | always, for local folders | opens the folder in your editor |

CI dot: green passing, yellow running, red failing. The tooltip lists the failing
checks. Lookups are cached on disk, so the buttons show at once after a restart,
and paused while the Herdr window is minimized, hidden or covered. When an agent
in the folder finishes a turn, the PR, CI and Linear status are looked up again
(it may have just pushed or opened a PR).

## In pane headers

Set it as the layout's pane header mod and every pane gets Herdr's header
(program, folder · branch, agent status, split/zoom/close on hover) plus chips
for that pane's branch: repo, PR with CI dot, Merged · clean up, Linear issue,
editor. Two panes on different worktrees show different PRs. Narrow panes drop
the repo and editor chips first, then Linear.

```json
"header": { "content": { "mod": "quick-links" }, "program_background": true, "height": 32 }
```

With a layout option `links` (`custom-herdr` has it as Settings › Look ›
Branch links), `headers` keeps only **GitHub**, **Linear** and **Worktree** in the top bar and
`topbar` leaves the pane headers plain.

## Command palette

**⌘⇧P** lists these, all starting with `Custom:` so they're easy to find:
New worktree, Toggle Worktrees panel, Toggle PRs panel, Open repo on GitHub,
Open this branch's PR, Open this branch's Linear issue, Open folder in editor.
They act on the focused terminal's folder, like the buttons.

## Install

```sh
sh install.sh quick-links
```

Or ask your Herdr agent: *Read ~/.config/herdr-app/AGENTS.md, then add this mod:*
this folder. Then put it in the top bar row, after the tabs (it sizes itself):

```json
{ "id": "quick-links", "type": "block", "size": { "px": 0 }, "window_drag": true,
  "content": { "mod": "quick-links", "props": { "block": "quick-links" } } }
```

Beside Herdr 0.1.19's sheet tabs, add `"sheet": true` to the props: no line
under it, and buttons sized and aligned like the tabs' Files and Changes.

The `custom-herdr` layout already has it.

## Settings

In `~/.config/herdr-app/herdr-mods.json` (see the [root README](../README.md#settings-configherdr-appherdr-modsjson)):
`editor` picks the editor button's app; `linear` names your Linear workspace,
the GitHub orgs whose repos get Linear links, and the branch prefixes that
name projects. Without it there are no Linear links. A Linear API key adds
the issue's status ([setup](../README.md#linear-issue-status-optional)).

## What it runs

`git` (remote, branch, rev-parse) in the focused folder; `gh pr view` and
`gh search prs` (GitHub, with `gh`'s own login); your editor's CLI or `open`.
With a Linear key: `security` reads it from the Keychain, `curl` asks Linear's API.
Reads `herdr-mods.json` and other mods' `mod.json`.

How it's built: [RECIPE.md](RECIPE.md). Part of [herdr-mods](../README.md).
