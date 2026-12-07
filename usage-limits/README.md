# usage-limits

Claude and Codex rate limits in the sidebar, like a status line: a row per
account, each limit as a gauge with its % and reset time.

![The Usage block: Claude, Claude 2 and Codex gauges](screenshot.png)

- One row per Claude Code config folder (`~/.claude*`), named by plan and the
  command that opens it (`Claude Max · claude2`, from your shell's
  `alias claude2="CLAUDE_CONFIG_DIR=~/.claude2 claude"`), and Codex.
- A folder signed in with an API key (`ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN` or `apiKeyHelper` in its `settings.json`) has no plan
  limits, so it shows estimated spend instead: today, a bar per day for the
  last week, and the 7-day total, priced from its transcripts' token counts.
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
token is never stored. API-key folders: `jq` sums token counts from the
folder's `projects/*.jsonl` transcripts; the key is never read. Codex: reads `~/.codex/sessions`, no network.

How it's built: [RECIPE.md](RECIPE.md).
