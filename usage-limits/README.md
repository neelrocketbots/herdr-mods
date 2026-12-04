# usage-limits

Claude and Codex rate limits in the sidebar, like a status line: a row per
account, each limit as a gauge with its % and reset time.

![The Usage block: Claude, Claude 2 and Codex gauges](screenshot.png)

- One row per Claude Code config folder (`~/.claude*`), named by plan, and Codex.
- Green, yellow from 50%, red from 80%.
- Click "Usage" to fold to bars only. In `custom-herdr`, Settings › Look ›
  Usage limits has Full, Slim and Hidden.
- Checked every 5 minutes, not while the window is hidden.

## Install

```sh
sh install.sh usage-limits
```

Add a block above the sidebar footer (it sizes itself):

```json
{ "id": "usage", "type": "block", "size": { "px": 62 },
  "content": { "mod": "usage-limits", "props": { "block": "usage" } } }
```

## What it runs

Claude: `security` reads each folder's Claude Code login from the Keychain and
pipes the token to `curl` for Anthropic's (undocumented) usage endpoint. The
token is never stored. Codex: reads `~/.codex/sessions`, no network.

How it's built: [RECIPE.md](RECIPE.md).
