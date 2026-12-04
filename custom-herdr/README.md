# custom-herdr

Herdr's main layout (the 0.1.19 sheet look) with every mod here wired in.

![The custom-herdr layout: framed panes whose headers show the worktree's PR and Linear issue, slim usage gauges above the sidebar footer](screenshot.png)

## What's in it

- Pane headers with each pane's repo, PR + CI and Linear chips (`quick-links`).
- **GitHub**, **Linear** and **Worktree** buttons beside the tabs.
- Side panels: Files (`files-md`), Changes (`changes-editor`), GitHub
  (`pr-inbox`), Worktrees (`issue-worktree`), Linear (`linear-panel`).
- Usage gauges above the sidebar footer (`usage-limits`).
- Cmd-click a file path in a terminal to open it in Files.
- Inactive panes fade a little more than Herdr's (`veil` 0.4).
- Keys: **⌘⌥N** Worktrees, **⌘⌥P** GitHub.
- `mods/` has copies of every mod, so it installs on its own.

## Settings › Look

Herdr's options (pane gaps, sidebar button, space marks, helpers), plus:

| Option | Choices |
| --- | --- |
| Branch links | **Pane headers** · Top bar |
| Usage limits | Full · **Slim** · Hidden |

Starts with pane gaps 8. Defaults in bold.

## Install

```sh
sh install.sh custom-herdr --switch
```

Switch back with **ctrl-shift-l**. Needs Herdr 0.1.19+. Settings: see the
[root README](../README.md#settings).

How it's built: [RECIPE.md](RECIPE.md).
