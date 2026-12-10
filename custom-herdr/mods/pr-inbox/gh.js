// GitHub for the GitHub panel (pr-inbox): the PR detail query and its packing,
// CI counts, the writes (merge, ready, draft, close, re-run, viewed, reply,
// resolve) and checking a PR out into a worktree. Everything goes through
// `gh` with its own login; no token is ever on a command line.
import { exec, hc, spaces, panes, agents } from "herdr";
import { spaceAt } from "./core.js";

// A check's state, from a check run's conclusion or a status context's state.
export const FAILED_CHECK = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "CANCELLED", "ACTION_REQUIRED", "ERROR"]);
const PENDING_CHECK = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "EXPECTED", "REQUESTED"]);

// The cheap CI aggregate for list rows: counts by state, no per-check nodes.
export const ROLLUP = `statusCheckRollup { state contexts(first: 0) { totalCount
  checkRunCountsByState { state count } statusContextCountsByState { state count } } }`;

// { total, failed, pending } from ROLLUP, or null without checks.
export function ciCounts(rollup) {
  const c = rollup?.contexts;
  if (!c?.totalCount) return null;
  let failed = 0, pending = 0;
  for (const x of [...(c.checkRunCountsByState ?? []), ...(c.statusContextCountsByState ?? [])]) {
    if (FAILED_CHECK.has(x.state)) failed += x.count;
    else if (PENDING_CHECK.has(x.state)) pending += x.count;
  }
  return { total: c.totalCount, failed, pending };
}

const REVIEWER = `... on User { login } ... on Team { name } ... on Bot { login } ... on Mannequin { login }`;
// One PR, on demand (never part of the list's query: that one already costs
// enough that GitHub answers 502 when it grows).
export const DETAIL_QUERY = `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) {
  squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed deleteBranchOnMerge viewerDefaultMergeMethod autoMergeAllowed
  pullRequest(number: $n) { id number title url body state isDraft createdAt updatedAt headRefName baseRefName isCrossRepository
    author { login } additions deletions changedFiles mergeable mergeStateStatus reviewDecision viewerCanUpdate
    autoMergeRequest { mergeMethod }
    labels(first: 10) { nodes { name color } }
    latestOpinionatedReviews(first: 20) { nodes { author { login } state submittedAt } }
    reviewRequests(first: 20) { nodes { requestedReviewer { ${REVIEWER} } } }
    closingIssuesReferences(first: 5) { nodes { number title url state repository { nameWithOwner } } }
    commits(last: 1) { totalCount nodes { commit { oid committedDate statusCheckRollup { state contexts(first: 100) { totalCount nodes { __typename
      ... on CheckRun { name status conclusion startedAt completedAt detailsUrl checkSuite { workflowRun { databaseId workflow { name } } } }
      ... on StatusContext { context state targetUrl createdAt description } } } } } } }
    files(first: 100) { totalCount nodes { path additions deletions changeType viewerViewedState } }
    reviewThreads(first: 60) { nodes { id isResolved isOutdated path line originalLine diffSide viewerCanResolve viewerCanReply
      comments(first: 20) { nodes { author { login } body createdAt url } } } }
    comments(last: 10) { totalCount nodes { author { login } body createdAt url } }
    timelineItems(last: 60, itemTypes: [PULL_REQUEST_COMMIT, PULL_REQUEST_REVIEW, REVIEW_REQUESTED_EVENT, ISSUE_COMMENT, READY_FOR_REVIEW_EVENT,
      CONVERT_TO_DRAFT_EVENT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT, HEAD_REF_FORCE_PUSHED_EVENT]) { nodes { __typename
      ... on PullRequestCommit { commit { abbreviatedOid messageHeadline committedDate author { name user { login } } } }
      ... on PullRequestReview { author { login } state body submittedAt }
      ... on ReviewRequestedEvent { actor { login } createdAt requestedReviewer { ${REVIEWER} } }
      ... on IssueComment { author { login } body createdAt }
      ... on ReadyForReviewEvent { actor { login } createdAt }
      ... on ConvertToDraftEvent { actor { login } createdAt }
      ... on MergedEvent { actor { login } createdAt mergeRefName commit { abbreviatedOid } }
      ... on ClosedEvent { actor { login } createdAt }
      ... on ReopenedEvent { actor { login } createdAt }
      ... on HeadRefForcePushedEvent { actor { login } createdAt beforeCommit { abbreviatedOid } afterCommit { abbreviatedOid } } } } } } }`;

const REPO_QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
  squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed deleteBranchOnMerge viewerDefaultMergeMethod autoMergeAllowed } }`;

const lastLine = (s) => (s ?? "").trim().split("\n").filter(Boolean).pop() ?? "";

// Runs gh; its stdout, or throws its last error line.
export async function gh(args, timeout = 60_000) {
  const r = await exec("gh", args, { timeout });
  if (r.code !== 0) throw new Error(lastLine(r.stderr) || lastLine(r.stdout) || `gh ${args.slice(0, 2).join(" ")} failed`);
  return r.stdout;
}

// gh api graphql with variables (-F for numbers, -f for strings); the answer's
// data, or throws GitHub's first error.
export async function graphql(query, vars = {}) {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push(typeof v === "number" ? "-F" : "-f", `${k}=${v}`);
  const r = await exec("gh", args, { timeout: 60_000 });
  let body = null;
  try { body = JSON.parse(r.stdout || "null"); } catch {}
  if (body?.errors?.length) throw new Error(body.errors[0].message);
  if (r.code !== 0 || !body?.data) throw new Error(lastLine(r.stderr) || "gh api graphql failed (is gh signed in?)");
  return body.data;
}

// The repo's merge settings: { methods: [[id, label]], def, auto, deletes }.
const METHODS = [["squash", "Squash and merge", "squashMergeAllowed"], ["merge", "Create a merge commit", "mergeCommitAllowed"],
  ["rebase", "Rebase and merge", "rebaseMergeAllowed"]];
export const methodLabel = (id) => METHODS.find((m) => m[0] === id)?.[1] ?? "Merge";
export function packRepo(r) {
  const methods = METHODS.filter((m) => r[m[2]]).map(([id, label]) => [id, label]);
  const want = (r.viewerDefaultMergeMethod ?? "").toLowerCase();
  return { methods, def: methods.find((m) => m[0] === want)?.[0] ?? methods[0]?.[0] ?? null,
    auto: Boolean(r.autoMergeAllowed), deletes: Boolean(r.deleteBranchOnMerge) };
}
export async function repoSettings(repo) {
  const [owner, name] = repo.split("/");
  return packRepo((await graphql(REPO_QUERY, { owner, name })).repository);
}

// Markdown or HTML -> one line of plain text.
export function plain(md) {
  return (md ?? "").replace(/<!--[\s\S]*?-->/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>|]+/g, "")
    .replace(/​/g, "").replace(/\s+/g, " ").trim();
}

const CHANGE = { ADDED: "A", DELETED: "D", RENAMED: "R", COPIED: "C", MODIFIED: "M", CHANGED: "M" };
const checkState = (n) => n.__typename === "CheckRun"
  ? (n.status !== "COMPLETED" ? "pending" : FAILED_CHECK.has(n.conclusion) ? "failed" : n.conclusion === "SUCCESS" ? "passed"
    : n.conclusion === "SKIPPED" || n.conclusion === "NEUTRAL" ? "skipped" : "other")
  : (n.state === "SUCCESS" ? "passed" : FAILED_CHECK.has(n.state) ? "failed" : "pending");
const CHECK_ORDER = { failed: 0, pending: 1, passed: 2, other: 3, skipped: 4 };
const who = (r) => (r?.login ?? (r?.name ? `${r.name} team` : null));

// The detail answer -> plain data for the view.
export function packDetail(repo) {
  const p = repo.pullRequest;
  const commit = p.commits.nodes[0]?.commit;
  const headAt = commit?.committedDate ?? null;
  const checks = (commit?.statusCheckRollup?.contexts?.nodes ?? []).map((n) => ({
    name: n.__typename === "CheckRun" ? n.name : n.context, workflow: n.checkSuite?.workflowRun?.workflow?.name ?? null,
    runId: n.checkSuite?.workflowRun?.databaseId ?? null, state: checkState(n),
    started: n.startedAt ?? n.createdAt ?? null, done: n.completedAt ?? null, url: n.detailsUrl ?? n.targetUrl ?? null, note: n.description ?? null,
  })).sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state] || a.name.localeCompare(b.name));
  const reviews = p.latestOpinionatedReviews.nodes.filter((r) => r.author).map((r) => ({ who: r.author.login, state: r.state,
    at: r.submittedAt, stale: Boolean(headAt && r.state !== "APPROVED" && Date.parse(r.submittedAt) < Date.parse(headAt)) }));
  const requested = p.reviewRequests.nodes.map((r) => who(r.requestedReviewer)).filter(Boolean);
  const threads = p.reviewThreads.nodes.map((t) => ({ id: t.id, resolved: t.isResolved, outdated: t.isOutdated, path: t.path,
    line: t.line ?? t.originalLine, side: t.diffSide, anchored: t.line != null, canResolve: t.viewerCanResolve, canReply: t.viewerCanReply,
    comments: t.comments.nodes.map((c) => ({ who: c.author?.login ?? "ghost", body: c.body, at: c.createdAt, url: c.url })) }));
  return {
    id: p.id, number: p.number, title: p.title, url: p.url, body: p.body ?? "",
    state: p.isDraft && p.state === "OPEN" ? "draft" : p.state.toLowerCase(), draft: p.isDraft, created: p.createdAt, updated: p.updatedAt,
    branch: p.headRefName, base: p.baseRefName, cross: p.isCrossRepository, author: p.author?.login ?? null,
    add: p.additions, del: p.deletions, mergeable: p.mergeable, mergeState: p.mergeStateStatus, decision: p.reviewDecision,
    canUpdate: p.viewerCanUpdate, autoMerge: p.autoMergeRequest?.mergeMethod?.toLowerCase() ?? null, head: commit?.oid ?? null, headAt,
    labels: p.labels.nodes.map((l) => ({ name: l.name, color: `#${l.color}` })),
    reviews, requested, checks, threads,
    issues: p.closingIssuesReferences.nodes.map((i) => ({ number: i.number, title: i.title, url: i.url, state: i.state, repo: i.repository.nameWithOwner })),
    files: p.files.nodes.map((f) => ({ path: f.path, add: f.additions, del: f.deletions, kind: CHANGE[f.changeType] ?? "M", viewed: f.viewerViewedState === "VIEWED" })),
    filesTotal: p.files.totalCount,
    comments: p.comments.nodes.map((c) => ({ who: c.author?.login ?? "ghost", body: c.body, at: c.createdAt, url: c.url })),
    commentsTotal: p.comments.totalCount,
    events: timeline(p.timelineItems.nodes),
    settings: packRepo(repo),
  };
}

// Timeline items -> [{ glyph, tone, who, what, at, detail }], oldest first; a
// run of commits by one author is one "pushed N commits".
function timeline(nodes) {
  const out = [];
  const actor = (n) => n.actor?.login ?? n.author?.login ?? "someone";
  const firstLine = (s) => plain((s ?? "").split(/\n\s*\n/)[0]).slice(0, 160);
  for (const n of nodes) {
    switch (n.__typename) {
      case "PullRequestCommit": {
        const c = n.commit, by = c.author?.user?.login ?? c.author?.name ?? "someone";
        const last = out[out.length - 1];
        if (last?.commits && last.who === by) {
          last.commits++; last.what = `pushed ${last.commits} commits`; last.at = c.committedDate;
          last.detail = `${c.abbreviatedOid}  ${c.messageHeadline}`; last.code = true;
        } else out.push({ glyph: "↑", tone: "accent", who: by, what: "pushed a commit", at: c.committedDate, detail: `${c.abbreviatedOid}  ${c.messageHeadline}`, code: true, commits: 1 });
        break;
      }
      case "PullRequestReview": {
        const [glyph, tone, what] = n.state === "APPROVED" ? ["✓", "ansi2", "approved"] : n.state === "CHANGES_REQUESTED" ? ["✎", "ansi1", "requested changes"]
          : n.state === "DISMISSED" ? ["–", "dim", "had a review dismissed"] : ["“", "muted", "reviewed"];
        const body = firstLine(n.body);
        out.push({ glyph, tone, who: actor(n), what, at: n.submittedAt, detail: body ? `“${body}”` : null });
        break;
      }
      case "ReviewRequestedEvent":
        out.push({ glyph: "?", tone: "muted", who: actor(n), what: `asked ${who(n.requestedReviewer) ?? "someone"} to review`, at: n.createdAt });
        break;
      case "IssueComment": {
        const body = firstLine(n.body);
        out.push({ glyph: "“", tone: "muted", who: actor(n), what: "commented", at: n.createdAt, detail: body || null });
        break;
      }
      case "ReadyForReviewEvent": out.push({ glyph: "●", tone: "ansi2", who: actor(n), what: "marked it ready for review", at: n.createdAt }); break;
      case "ConvertToDraftEvent": out.push({ glyph: "○", tone: "dim", who: actor(n), what: "converted it to a draft", at: n.createdAt }); break;
      case "MergedEvent": out.push({ glyph: "✓", tone: "ansi5", who: actor(n), what: `merged it into ${n.mergeRefName}`, at: n.createdAt, detail: n.commit?.abbreviatedOid ?? null, code: true }); break;
      case "ClosedEvent": out.push({ glyph: "✕", tone: "ansi1", who: actor(n), what: "closed it", at: n.createdAt }); break;
      case "ReopenedEvent": out.push({ glyph: "↺", tone: "ansi2", who: actor(n), what: "reopened it", at: n.createdAt }); break;
      case "HeadRefForcePushedEvent": out.push({ glyph: "↻", tone: "ansi3", who: actor(n), what: "force-pushed", at: n.createdAt,
        detail: n.beforeCommit && n.afterCommit ? `${n.beforeCommit.abbreviatedOid} → ${n.afterCommit.abbreviatedOid}` : null, code: true }); break;
    }
  }
  return out.filter((e) => e.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// Each file's patch (REST: the GraphQL API has none): { path: patch | null }.
export async function patches(repo, number) {
  const out = await gh(["api", `repos/${repo}/pulls/${number}/files?per_page=100`, "--paginate", "-q", ".[] | {f: .filename, p: .patch}"], 90_000);
  const map = {};
  for (const line of out.split("\n")) {
    if (!line.trim()) continue;
    try { const x = JSON.parse(line); map[x.f] = x.p ?? null; } catch {}
  }
  return map;
}

// A unified diff patch -> rows: { kind: "@" | "+" | "-" | " ", o, n, text }.
export function parsePatch(patch) {
  const rows = [];
  let o = 0, n = 0;
  for (const line of (patch ?? "").split("\n")) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (m) { o = Number(m[1]); n = Number(m[2]); rows.push({ kind: "@", text: line }); continue; }
    if (line.startsWith("\\")) continue;
    const s = line[0], text = line.slice(1).replace(/\t/g, "    ");
    if (s === "+") rows.push({ kind: "+", n: n++, text });
    else if (s === "-") rows.push({ kind: "-", o: o++, text });
    else rows.push({ kind: " ", o: o++, n: n++, text });
  }
  return rows;
}

// Writes. Each resolves with a line saying what happened.
const pr = (p) => [String(p.number), "-R", p.repo];
export async function merge(p, method, auto) {
  await gh(["pr", "merge", ...pr(p), `--${method}`, ...(auto ? ["--auto"] : [])], 120_000);
  return auto ? `#${p.number} merges when its checks pass` : `Merged #${p.number}`;
}
export async function ready(p, undo) {
  await gh(["pr", "ready", ...pr(p), ...(undo ? ["--undo"] : [])]);
  return undo ? `#${p.number} is a draft again` : `#${p.number} is ready for review`;
}
export async function closePr(p) {
  await gh(["pr", "close", ...pr(p)]);
  return `Closed #${p.number}`;
}
// Re-runs the failed jobs of every workflow run with a failed check.
export async function rerunFailed(p, checks) {
  const ids = [...new Set(checks.filter((c) => c.state === "failed" && c.runId).map((c) => c.runId))];
  if (!ids.length) throw new Error("No failed GitHub Actions runs to re-run");
  for (const id of ids) await gh(["run", "rerun", String(id), "--failed", "-R", p.repo]);
  return `Re-running ${ids.length} workflow run${ids.length === 1 ? "" : "s"}`;
}
export const markViewed = (prId, path, viewed) => graphql(`mutation($id: ID!, $path: String!) {
  ${viewed ? "markFileAsViewed" : "unmarkFileAsViewed"}(input: { pullRequestId: $id, path: $path }) { clientMutationId } }`, { id: prId, path });
export const replyThread = (threadId, body) => graphql(`mutation($id: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $body }) { comment { id } } }`, { id: threadId, body });
export const resolveThread = (threadId) => graphql(`mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }`, { id: threadId });

// The agent working on `branch`: in a pane on that branch (or a space whose
// branch it is), idle or done ones first. Null when there's none.
export function agentOnBranch(branch) {
  if (!branch) return null;
  const paneBranch = new Map(panes().map((p) => [p.pane, p.branch]));
  const spaceBranch = new Map(spaces().map((s) => [s.id, s.branch]));
  const list = agents().filter((a) => (paneBranch.get(a.pane) ?? spaceBranch.get(a.space)) === branch);
  return list.find((a) => a.status === "idle" || a.status === "done") ?? list[0] ?? null;
}
export async function sendToAgent(agent, text) {
  const r = await hc(["send", agent.address, text]);
  if (r.code !== 0) throw new Error(lastLine(r.stderr) || "hc send failed");
  return `Sent to ${agent.program?.name ?? "the agent"} in ${agent.space_name}`;
}

// owner/repo from a remote URL (https or ssh), lowercase; null if not GitHub.
const slug = (url) => /github\.com[:/]+([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim())?.[1]?.toLowerCase() ?? null;

// The local clone of `repo`: a space's folder (then a terminal's) whose origin
// is it. { root, gitDir } or null. `cache` (repo -> it) skips the search.
export async function findClone(repo, cache) {
  const want = repo.toLowerCase();
  const hit = cache[want];
  if (hit && (await exec("test", ["-d", hit.gitDir])).code === 0) return hit;
  const remote = new Set(spaces().filter((s) => s.machine).map((s) => s.id));
  const dirs = [...new Set([...spaces().filter((s) => !s.machine && s.folder).map((s) => s.folder),
    ...panes().filter((p) => p.cwd && !remote.has(spaces().find((s) => (s.tabs ?? []).some((t) => t.id === p.tab))?.id)).map((p) => p.cwd)])];
  for (const dir of dirs) {
    const r = await exec("git", ["-C", dir, "remote", "get-url", "origin"]).catch(() => null);
    if (r?.code !== 0 || slug(r.stdout) !== want) continue;
    const c = await exec("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (c.code !== 0) continue;
    const gitDir = c.stdout.trim();
    const root = gitDir.endsWith("/.git") ? gitDir.slice(0, -5) : (await exec("git", ["-C", dir, "rev-parse", "--show-toplevel"])).stdout.trim();
    return (cache[want] = { root, gitDir });
  }
  return null;
}

// Check a PR out in a worktree and open (or go to) its space. An existing
// worktree on the branch is reused; else the PR's head is fetched and a
// worktree made at <root>/.worktrees/<last branch segment>, tracking it.
// p: { repo, number, branch, cross }. step(text) reports progress.
export async function checkout(p, cache, step) {
  step("Finding the repo…");
  const clone = await findClone(p.repo, cache);
  if (!clone) throw new Error(`No open space is in a clone of ${p.repo}. Open one, then check out again.`);
  const { root, gitDir } = clone;
  const git = (args, timeout) => exec("git", ["-C", root, ...args], timeout ? { timeout } : undefined);
  const local = p.cross ? `pr-${p.number}` : p.branch;
  const list = (await git(["worktree", "list", "--porcelain"])).stdout.split(/\n\n+/).map((b) => b.split("\n"))
    .map((lines) => ({ path: lines.find((l) => l.startsWith("worktree "))?.slice(9), branch: lines.find((l) => l.startsWith("branch "))?.slice(18) }))
    .filter((w) => w.path);
  const open = (path) => {
    const s = spaceAt(path, list.slice(1));
    return s ? { space: s.id, path } : { space: null, path };
  };
  const existing = list.find((w) => w.branch === local);
  if (existing) return { ...open(existing.path), existed: true };

  const folder = p.cross ? local : p.branch.split("/").filter(Boolean).pop();
  const dir = `${root}/.worktrees/${folder}`;
  if ((await exec("test", ["-e", dir])).code === 0) throw new Error(`.worktrees/${folder} already exists and isn't on ${local}`);
  step(`Fetching ${p.cross ? `#${p.number}` : p.branch}…`);
  const [ref, start] = p.cross ? [`+refs/pull/${p.number}/head:refs/remotes/origin/pr/${p.number}`, `origin/pr/${p.number}`]
    : [`+refs/heads/${p.branch}:refs/remotes/origin/${p.branch}`, `origin/${p.branch}`];
  const fetch = await git(["fetch", "origin", ref], 120_000);
  if (fetch.code !== 0) throw new Error(lastLine(fetch.stderr) || "git fetch failed");
  // Keep .worktrees/ out of `git status` in repos that don't ignore it (as issue-worktree does).
  if ((await git(["check-ignore", "-q", `.worktrees/${folder}`])).code !== 0) {
    await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && printf "\\n.worktrees/\\n" >> "$1"', "sh", `${gitDir}/info/exclude`]);
  }
  step(`Adding .worktrees/${folder}…`);
  const has = (await git(["show-ref", "--verify", "--quiet", `refs/heads/${local}`])).code === 0;
  const add = has ? await git(["worktree", "add", dir, local]) : await git(["worktree", "add", "--track", "-b", local, dir, start]);
  if (add.code !== 0) throw new Error(lastLine(add.stderr) || "git worktree add failed");
  return { space: null, path: dir, existed: false };
}
