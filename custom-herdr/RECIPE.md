# custom-herdr

Herdr's main layout (the 0.1.19 sheet look) set up for one worktree per
issue. Each pane's header shows its branch's PR, CI and Linear issue. The side
panel holds four stacked views: Files with markdown, Changes with an editor
button, the PR inbox and Worktrees. Spaces and agents stay on the left, with
rate-limit gauges above the sidebar footer. Settings › Look switches between
the roomy and the dense look.

![custom-herdr](preview.png)

## What you see

- Left, the sidebar (268px; the sidebar button folds it to a rail or hides
  it): Herdr's search row, Spaces and Agents sharing the height, the
  usage-limits block (sized to its rows) and the footer, all Herdr's
  `sheet-side` except the usage block.
- Right, from top to bottom:
  - A 46px row: Herdr's sheet tabs (`sheet-tabs`: tabs, Files, Changes) taking
    the width, then the quick-links block: **GitHub** with a count of PRs that
    need you, **Linear** with unread notifications, **Worktree** with a count of the repo's worktrees, and in
    "Top bar" mode the branch links. quick-links sizes the block to its
    buttons.
  - The sheet: the active tab's panes, 32px pane headers, and to their right
    the side panel (368px, 280 to 900, hidden until a panel button opens it).
    Panes other than the selected one fade by 0.4 (`veil`).
- Pane headers (quick-links): the program's icon and name, folder · branch,
  agent status, then chips: repo (icon), PR `#482` with a CI dot,
  "Merged · clean up" on a merged worktree, Linear `WEB-128 · In Review`,
  editor (icon). Narrow panes drop the repo and editor chips first, then
  Linear; under 340px no chips. Split, zoom and close show on hover.
- The side panel shows `files` (files-md), `changes` (changes-editor), `prs`
  (pr-inbox) or `worktrees` (issue-worktree), each with a 32px header and no
  frame of its own (`props.bare`).

## Options (Settings › Look)

Herdr's `pane_gaps` (default changed from `off` to `8`), `sidebar_button`,
`space_marks` and `helpers`, copied from `main`, plus two of ours. Mods read them with `layoutOptions()`.

- `links` (Branch links): `headers` (default) or `topbar`. quick-links in a
  pane header shows chips unless it's `topbar`; the top-bar block shows the
  branch links unless it's `headers`.
- `usage` (Usage limits): `full`, `slim` (default) or `hidden`. usage-limits
  draws one line per account when slim; `hidden` sets `hidden` on the `usage`
  block through the option's `set`.

## How it behaves

- Files, Changes, PRs and Worktree show the side panel on their view, or hide
  it when that view is showing. Herdr's sheet tabs remember the open view per
  space for every id in `shared("workspace.panels")`; pr-inbox adds `prs` and
  issue-worktree adds `worktrees`.
- Pane headers look up their own folder's links. All headers and the top-bar
  block share one cache, so a branch is looked up once.
- When an agent in a pane's folder finishes a turn, that folder's PR, CI and
  Linear status are looked up again (it may have just pushed or opened a PR).
- `cmd-alt-n` toggles the Worktrees panel and `cmd-alt-p` opens the PR inbox
  as a dialog (keys.json).
- Settings for all the mods are in `~/.config/herdr-app/herdr-mods.json`:
  `editor` and `linear`.

## Built from

Clone Herdr's `main` (`layout.clone`), then:

- Root: set `pane_gaps`' default to `"8"`, add the two options above to `options`, `preview:
  "layouts/custom-herdr.svg"`, `link_handlers: ["files-md"]`.
- Insert a `usage` block (`usage-limits`, `{ block: "usage" }`, px 62; it sizes itself) before
  `sidebar-footer`.
- Wrap the `tabs` block in a `topbar` row (its 46px, `window_drag`): `tabs`
  (weight 1), then a `quick-links` block (`{ block: "quick-links", sheet:
  true }`, px 0, `window_drag`).
- `main` block: `pane.header.content` → `{ mod: "quick-links" }`, `veil: 0.4`.
- `panel-body`: `files` → files-md, `changes` → changes-editor (both keep
  `bare: true`), then add `prs` (pr-inbox), `worktrees` (issue-worktree) and
  `linear` (linear-panel), all `{ bare: true }`.
- Mods: `quick-links`, `issue-worktree`, `pr-inbox`, `files-md`,
  `changes-editor`, `usage-limits`, `linear-panel` (in `mods/`), plus Herdr's shipped
  `sheet-side`, `sheet-tabs`, `pane` (header icons) and `workspace-chrome`
  (icons).
- `keys.json`: `cmd-alt-n` → `mod.open:issue-worktree`, `cmd-alt-p` →
  `mod.open:pr-inbox` (global), and in section `layout:custom-herdr`
  `cmd-alt-n` → `quick-links.worktrees`, which quick-links' `nextCommand()`
  loop treats like a Worktree button click.

## Watch out

- The panel's child ids must stay `files`, `changes`, `prs`, `worktrees` and `linear`:
  Herdr's sheet tabs and quick-links select the stack children by these ids.
- Never set `hidden` on the quick-links block. A mod only starts once its block
  shows, and a hidden block is remembered across restarts. It sits at px 0 and
  sizes itself.
- An option's `set` can change looks, sizes and visibility, not which mod a
  block runs: that's why the mods read `layoutOptions()` themselves.
- Layout names allow only letters, digits, `-` and `_`.
- Herdr won't update a cloned layout when its own `main` changes: redo the
  clone after a Herdr update that changes `main`.
- The mods in `mods/` are copies of the single-mod folders in this repo. Keep
  them identical.

## Done when

- Switching to the layout shows the sheet look with the usage gauges above
  the sidebar footer and PRs and Worktree beside Files and Changes.
- A pane in a repo shows its PR and Linear issue in its header; two panes on
  different worktrees show different ones.
- Each option in Settings › Look changes the window at once: chips move to the
  top bar, gauges slim down or go, panes get gaps.
- Files, Changes, PRs and Worktree each open the side panel on their view and
  close it on a second click.
- The preview in Settings shows the layout's picture instead of a blank frame.
