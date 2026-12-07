# files-md

Herdr's Files panel, plus:

- **Rendered markdown** with images, task checkboxes (they edit the file),
  colored code blocks, footnotes, GitHub alerts, `<details>` and more.
  **Source** shows the raw text.
- **Cmd-click a file path in a terminal** (`src/app.ts:42`) to open it here at
  that line.
- **Wrap** for long lines.
- **Open in editor** (the file, or the project from the file list) and **Open in
  browser** buttons, with the apps' icons.

![The Files panel showing rendered markdown](screenshot.png)

Everything else is Herdr's Files panel (0.1.20): a copy, because Herdr
rewrites its own mods on start.

## Install

```sh
sh install.sh files-md
```

Point the layout's `files` block at `"mod": "files-md"` (`custom-herdr`
does). Remote markdown images are downloaded with `curl` into
`data/files-md/img`.

How it's built: [RECIPE.md](RECIPE.md).
