# quick-links

Repo, PR and Linear links for the branch you're on: in each pane's header, or
in the top bar. Plus buttons for the GitHub, Linear and Worktrees panels.

![The top bar: GitHub, Linear and Worktree with counts, then the repo, the PR with a CI dot, the Linear issue and Zed](screenshot.png)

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
