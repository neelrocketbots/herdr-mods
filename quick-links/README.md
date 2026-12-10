# quick-links

Repo, PR and Linear links for the branch you're on: in each pane's header, or
in the top bar. Plus buttons for the Worktrees, GitHub and Linear panels.

![The top bar with Worktree, GitHub and Linear; below it a pane header with the repo, the PR chip with checks and review state, the Linear issue, a preview link and a custom link, and the PR's hover card](screenshot.png)

## Links

| Link | Opens |
| --- | --- |
| repo | the GitHub repo |
| `#482` + CI dot | the PR, or the failing run while CI fails |
| `ui#91` | a PR in another repo that names the branch's Linear issue |
| `WEB-128 · In Review` | the Linear issue, with `!!` priority or `due 6 Dec` |
| `Voice: Routing… 42%` | the Linear project of a `flight/<slug>` branch |
| **Merged · clean up** | the Worktrees panel on its Remove |
| editor | the folder in your editor |

The CI dot is green, yellow or red; its tooltip names failing checks. Links
refresh when an agent in the folder finishes a turn.

After the branch, **↑3 ↓1 ±5**: commits to push, commits to pull, files not
committed (nothing when clean). In the pane header, or on the repo button in
top bar mode.

## In a pane header

The PR chip reads `#20962 ✕ 1/14 · changes`: failing / total checks (`✓ 14`
when green, `◌ 6/14` while running), then `approved` or `changes`; `merged`
or `closed` once done. Resting the pointer on the PR or Linear chip shows a
card (failing checks, reviews, status, assignee) with **Open in GitHub
panel**, **Re-run failed** and ↗. A click opens the PR or issue in its side
panel (the browser in layouts without one).

Before the PR, the links:

- `◆ Preview`: the PR's latest successful deployment.
- Your pinned links. `⋯` lists the preview and all your links.

Your links go in `~/.config/herdr-app/herdr-mods.json`, per repo:

```json
"links": {
  "respond-io/respond-io-web": [
    { "label": "Sentry", "url": "https://sentry.io/issues/?query={branch}" },
    { "label": "Staging", "url": "https://staging.respond.io" },
    { "label": "Storybook", "url": "http://localhost:6006", "pin": true }
  ]
}
```

`{branch}` becomes the branch (URL-encoded). `"pin": true` makes a chip;
the others are in `⋯`, whose last item opens the file in your editor.

## Pane headers or top bar

As the layout's pane header mod, each pane shows its own branch's links:

```json
"header": { "content": { "mod": "quick-links" }, "program_background": true, "height": 32 }
```

In `custom-herdr`, Settings › Look › Branch links picks pane headers or top
bar.

## Install

```sh
sh install.sh quick-links
```

Add a block after the tabs (it sizes itself; add `"sheet": true` beside
Herdr 0.1.19's sheet tabs):

```json
{ "id": "quick-links", "type": "block", "size": { "px": 0 }, "window_drag": true,
  "content": { "mod": "quick-links", "props": { "block": "quick-links" } } }
```

Linear links need `linear` in [settings](../README.md#settings); status
needs the [API key](../README.md#linear-api-key-optional). Runs `git` and `gh`
in the focused folder.

How it's built: [RECIPE.md](RECIPE.md).
