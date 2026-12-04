# changes-editor

Herdr's Changes panel, plus **Open in editor** and **Open in browser** buttons
for the selected file, with the apps' icons.

![The Changes panel with an open-in-editor button](screenshot.png)

Everything else is Herdr's Changes panel (0.1.20): a copy, because Herdr
rewrites its own mods on start.

## Install

```sh
sh install.sh changes-editor
```

Point the layout's `changes` block at `"mod": "changes-editor"`
(`custom-herdr` does).

How it's built: [RECIPE.md](RECIPE.md).
