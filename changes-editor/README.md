# changes-editor

Herdr's Changes panel with **Open in &lt;editor&gt;** and **Open in browser**
buttons for the selected changed file.

![The Changes panel: three changed files, a diff, and an open-in-editor button in the header](screenshot.png)

## What it adds

- **Open in &lt;editor&gt;** next to the `+42 −7` totals, for the selected file.
  Hidden for deleted files and repos on other machines.
- **Open in browser** beside it for pages, PDFs, images and video (`.html`,
  `.svg`, `.pdf`, `.png`, `.mp4` and the like), in your default browser.
  On macOS the two buttons show the apps' own icons (your default browser's and
  your editor's), trimmed to the logo, with "Open in Chrome" / "Open in Zed" on hover; elsewhere, or
  until the icon is ready, a plain globe and `</>`.
- Everything else is Herdr's Changes panel as shipped (0.1.20), including `bare` for sheet layouts: changed files,
  their diffs in your terminal font size, committing from the panel, and one git
  scan shared with Files that pauses while Herdr isn't focused.

It's a copy of Herdr's shipped `changes` mod (Apache-2.0), because Herdr rewrites
its own mods on every start.

## Install

```sh
sh install.sh changes-editor
```

Or ask your Herdr agent to add this folder. Then point the layout's Changes block
at it: `"content": { "mod": "changes-editor" }` on the `changes` child of
`panel-body` (`custom-herdr` does).

## Settings

`editor` in `~/.config/herdr-app/herdr-mods.json`; the button shows its name.

## What it runs

Herdr's own `git` reads and commit, plus your editor's CLI or `open`. Open in
browser reads the default browser with `plutil` and runs `open -b` (`xdg-open`
on Linux). The button icons: `mdfind` finds the app, `plutil` reads its icon
name, `sips` and `osascript` (JavaScript for Automation) convert and trim it
into `~/.config/herdr-app/data/changes-editor/icons`.

How it's built: [RECIPE.md](RECIPE.md). Part of [herdr-mods](../README.md).
