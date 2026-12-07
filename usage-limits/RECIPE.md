# Usage limits

Claude and Codex rate limits in a sidebar block, a row per account, every limit
shown as a small gauge with its reset time, like a Claude Code status line.

![Usage limits](preview.png)

## What you see

- A block on `chrome` with a 1px `border` line on top, 10px side padding.
  "Usage" in 11px `dim` with a chevron on the right (▾ expanded, ▸ collapsed;
  `foreground` on hover). Clicking that line toggles; the state is kept in
  localStorage (`usage-limits.collapsed`).
- Collapsed: a 20px line per account, its icon then its bars only (no names,
  % or countdowns), same widths and colors, same tooltip.
- A row per account, 4px by 8px padding, 7px corners, `hover` background:
  - Line one: a 16px icon and the name in 12.5px `foreground`. Claude rows: a
    tile with 4px corners in the plan's color (`ultra` #8b5cf6, `team`
    #3b82f6, `max` #d97706, `enterprise` #0d9488, else Claude's #d97757)
    holding the program table's Claude icon at 11px, drawn white with `svg()`.
    Codex: its own icon (14px) from Herdr's program table. Claude rows are named by the account's current
    plan from Anthropic's profile endpoint: `organization.plan_display_name`
    ("Ultra": "Claude Ultra"), else `organization.organization_type` without
    `claude_` ("claude_team": "Claude Team"); none yet: "Claude". (The
    Keychain's `subscriptionType` is only as new as the last login, so it's not
    used.) Two rows with the same name:
    Every name ends " · <command>" in `muted`: the alias that opens the folder, found by
    `alias <name>=["']CLAUDE_CONFIG_DIR=<folder> claude` lines in `~/.zshrc`,
    `~/.zprofile`, `~/.zshenv`, `~/.bashrc`, `~/.bash_profile`, `~/.aliases`
    (`~` and `$HOME` expanded); none: the folder name without its dot
    (`claude`, `claude2`). Then "Codex · codex".
  - API-key folders: settings.json sets `env.ANTHROPIC_API_KEY`,
    `env.ANTHROPIC_AUTH_TOKEN` or `apiKeyHelper` (`jq` prints only the
    `ANTHROPIC_BASE_URL` host). Named "API key · <command>" on a slate
    (#64748b) tile. Line two, 11px: "today" in `dim` and its $ in
    `foreground`, then 7 bars sharing the spare width, 3px apart, up to 10px
    tall by the day's share of the week's top day (today in `foreground`,
    others `dim`; a day without spend a 2px `input` track), then "7d" and the
    total. Collapsed: the bars alone, full width. Tooltip: host, today's $ / tokens /
    replies, the 7-day $ and tokens, "Estimated from list prices".
  - Line two, full width: a gauge per limit, sharing the width equally, 10px
    apart, 11px text: the short name in `dim` (`5h`, `7d`, a model's weekly
    limit as 3 letters: `fbl` for Fable, `ops` for Opus), a 3px bar on `input`
    filled to the % (taking the gauge's spare width), the % and the countdown
    in `dim` (`47m` under 90 minutes, `3h` under 2 days, else `5d`).
  - Colors by %: `ansi2` under 50, `ansi3` from 50, `ansi1` from 80.
  - A model's weekly limit hides its countdown when it resets with `7d`.
  - Tooltip: the account and folder, "as of 3m ago", then each limit in full
    ("7-day Fable: 2%, resets in 5d 4h").
- Claude accounts first (by folder, numbers in order: `.claude2` before
  `.claude10`), then Codex. No data at all: "No usage yet:
  sign in to Claude Code or Codex".

## How it behaves

- Claude and Codex, every 5 minutes, skipped while `window()?.visible` is
  false; `render` polls once the window is back. Claude: `sh` lists `~/.claude` and `~/.claude?*` folders.
  For each, a shell finds the Keychain item `Claude Code-credentials` (plus
  `-<first 8 hex of sha256(folder path)>` for any folder but `~/.claude`), pulls
  `claudeAiOauth.accessToken` and `expiresAt` with `plutil`, skips an expired
  token; once an hour per account, and at once when the folder's account
  changed, it asks `GET /api/oauth/profile` and prints
  only the plan (the profile holds the email and name); then and pipes `Authorization: Bearer <token>` to `curl -H @-` with
  `anthropic-beta: oauth-2025-04-20` for `GET /api/oauth/usage`. The mod gets
  only the JSON and the HTTP status. `limits[]` maps: `session` to 5h,
  `weekly_all` to 7d, `weekly_scoped` to its `scope.model.display_name`. A 429
  waits 15 minutes; other failures keep the last answer.
- API-key folders, same poll: `find` the folder's `projects/**/*.jsonl` from
  the last 8 days, `jq -R 'fromjson?'` keeps assistant lines with usage, one
  per `message.id` (Claude Code repeats a message's usage on each content
  block's line), summed per UTC hour, model and `usage.speed`. The mod buckets
  hours into local days and prices them: $/MTok input, output, cache read for
  Fable 5.2 8/40/0.2, other Fable 10/50/1, Opus 5.5 4/20/0.2, other Opus
  5/25/0.5, Sonnet 5.5 2/10/0.1, Sonnet 5 2/10/0.2, other Sonnet 3/15/0.3,
  Haiku 5.5 0.1/0.5/0.01, other Haiku 1/5/0.1; cache writes 1.25x input (2x for
  1-hour), fast mode 2x; unknown models $0.
- Codex: the 5 newest `.jsonl` files from the last 8 days in
  `~/.codex/sessions`, the last line with `"rate_limits":{` in the newest that
  has one, parsed only when that file changed. `primary` / `secondary` windows
  map by `window_minutes` (300 to 5h, 10080 to 7d).
- A limit past its reset time shows 0%. Countdowns re-render every minute.
- Account change: the shell prints first a 12-character sha256 of
  `oauthAccount.accountUuid` and `.organizationUuid` from the folder's
  `.claude.json` (`~/.claude.json` for `~/.claude`), and asks for the plan
  whenever it differs from the row's `account`. A changed account never keeps
  the old account's plan: if the profile can't be read it shows "Claude".
- Rows are kept in localStorage (`usage-limits.v2`) and shown at start.
- The block resizes to its content height (`layout.resize` on `props.block`,
  default `usage`).
- Layout option `usage` = `slim` (read with `layoutOptions()` in render): no
  "Usage" heading or chevron, and the collapsed one-line rows with each limit's
  label and % kept (no reset time). The block refits to the new height.

## Built from

- A layout block in the sidebar column: `{ "mod": "usage-limits", "props":
  { "block": "usage" } }`, `size.px` 62 to start.
- herdr: `exec`, `home`, `theme`, `run` (`layout.resize`), `props`,
  `checking`, `knownAgents` (icons); gpui-kit `svg`, `image`.
- Programs: `sh`, `security`, `plutil`, `shasum`, `curl`, `find`, `grep`, `stat`, `sed`, `jq`.
- Files: `core.js` (caching, pausing while the window is hidden; an identical
  copy of quick-links').

## Watch out

- Never let a token leave the shell: no argv (`curl -H @-` from stdin), no file,
  no return value.
- Claude Code names a non-default config folder's Keychain item with a hash of
  the folder's path; `~/.claude` has no suffix.
- The usage endpoint is undocumented and rate-limited: ask rarely and back off.

## Done when

- Each signed-in Claude config folder and Codex has a row whose numbers match
  that account's status line.
- Nothing is written outside the mod's own storage, and no token shows in `ps`.
