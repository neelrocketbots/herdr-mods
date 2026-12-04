# custom-herdr

Herdr's main layout (the 0.1.19 sheet look) with the whole kit wired in:
each pane's header carries its branch's PR, CI and Linear issue
(`quick-links`), the side panel holds `files-md`, `changes-editor`, `pr-inbox`,
`issue-worktree` and `linear-panel`, `usage-limits` sits above the sidebar footer, and there are shortcuts for the Worktrees panel and the PR
inbox.

![The custom-herdr layout: spaces with their worktrees and agents on the left, framed panes with 8px gaps whose headers show the worktree's PR and Linear issue, and slim usage gauges above the sidebar footer](screenshot.png)

## What's in it

- `layouts/custom-herdr.json`: Herdr's `main` layout (0.1.20) with:
  - pane headers drawn by `quick-links`: Herdr's header plus chips for the
    pane's repo, PR (with its CI dot), Linear issue and editor;
  - a `quick-links` block beside the tabs: **GitHub**, **Linear** and **Worktree**, plus the
    branch links when you put them in the top bar (see Settings › Look);
  - the side panel stack holding `files` (`files-md`), `changes`
    (`changes-editor`), `prs` (`pr-inbox`, the GitHub panel), `worktrees` (`issue-worktree`) and
    `linear` (`linear-panel`),
    all embedded frameless (`bare`) like Herdr's own;
  - a `usage` block (`usage-limits`) above the sidebar footer;
  - panes you're not in fade a little more than Herdr's (`"veil": 0.4`);
  - Ctrl/Cmd-clicking a file path in a terminal opens it in the Files panel
    (`"link_handlers": ["files-md"]`).
- `layouts/custom-herdr.svg`: its picture in Settings.
- `mods/`: copies of all seven mods, so the layout installs on its own.
- `keys.json`: **⌘⌥N** worktrees panel, **⌘⌥P** GitHub panel.

## Settings › Look

Herdr's own options (pane gaps, sidebar button, space marks, helpers), plus:

| Option | Choices | |
| --- | --- | --- |
| Branch links | **Pane headers**, Top bar | where the repo, PR, CI and Linear buttons go |
| Usage limits | Full, **Slim**, Hidden | slim: one line of gauges per account |

Defaults in bold. The layout also starts with **Pane gaps 8** (Herdr's own
default is off): framed, rounded panes, each with its own links in its header.
Gaps off, Full and Top bar is closest to Herdr's own look.

## Install

```sh
sh install.sh custom-herdr --switch
```

Or ask your Herdr agent: *Read ~/.config/herdr-app/AGENTS.md, then add this
layout:* this folder. Switch back to Herdr's own with **ctrl-shift-l** or
Settings; deleting the files removes it. Needs Herdr 0.1.19 or later.

## Settings

`~/.config/herdr-app/herdr-mods.json`: `editor` and `linear` (see the
[root README](../README.md#settings-configherdr-appherdr-modsjson)).

How it's built: [RECIPE.md](RECIPE.md). Part of [herdr-mods](../README.md).
