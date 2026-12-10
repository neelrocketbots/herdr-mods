// Git reads and writes for the worktree rows: each row's state (uncommitted
// count, ahead/behind, last commit), the expanded row's detail (files, commits
// ahead of its base), and the row actions (sync with base, push). Reads use
// --no-optional-locks so they never take git's index lock from under a
// running agent. Nothing here force-pushes or deletes.
import { exec } from "herdr";
import { parseStatus, parseNumstat } from "./wtparse.js";

export const BASE = { remote: "origin", branch: "master" };
export const DEFAULT_BASE = `${BASE.remote}/${BASE.branch}`;

const git = (args, cwd, timeout = 30_000) =>
  exec("git", ["--no-optional-locks", ...args], { cwd, timeout }).catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));

// Run `fn` over `items`, at most `n` at once (a repo's worth of `git status`
// at the same time makes each one slower).
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// The base a worktree's branch is compared with: the one recorded when it was
// created (git config branch.<b>.herdrBase), else origin/master.
export async function baseOf(root, branch) {
  return (await recordedBase(root, branch)) ?? DEFAULT_BASE;
}
export async function recordedBase(root, branch) {
  if (!branch) return null;
  const r = await git(["config", "--get", `branch.${branch}.herdrBase`], root, 5000);
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

export const recordBase = (root, branch, base) => git(["config", `branch.${branch}.herdrBase`, base], root, 5000);

// A row's state, kept per path in module scope (copies of the mod share it;
// a reload shows the last one at once): { at, dirty, ahead, behind, upstream,
// subject, head, base }. ahead/behind are against the upstream, or against the
// base when there's none (upstream null).
const STATE = new Map();
export const STATE_TTL = 30_000;
export const cachedState = (path) => STATE.get(path);
export const forgetState = (path) => STATE.delete(path);

export async function rowState(root, c) {
  const [st, log, recorded] = await Promise.all([
    git(["status", "--porcelain=v2", "--branch"], c.path, 20_000),
    git(["log", "-1", "--format=%s%x09%ct"], c.path, 10_000),
    recordedBase(root, c.branch),
  ]);
  if (st.code !== 0) return null;
  // No recorded base: its PR's base branch, else origin/master.
  const base = recorded ?? (c.pr?.baseRefName ? `${BASE.remote}/${c.pr.baseRefName}` : DEFAULT_BASE);
  const s = parseStatus(st.stdout);
  const [subject = "", at = "0"] = log.stdout.replace(/\n$/, "").split("\t");
  // An upstream under another name (`worktree add -b x origin/master` tracks
  // origin/master) isn't where the branch was pushed: no upstream.
  let upstream = s.upstream && c.branch && s.upstream.endsWith(`/${c.branch}`) ? s.upstream : null;
  // Pushed without tracking (git push origin <b>): origin/<b> is its upstream in all but name.
  if (!upstream && c.branch && (await git(["rev-parse", "--verify", "--quiet", `refs/remotes/${BASE.remote}/${c.branch}`], c.path, 5000)).code === 0) {
    upstream = `${BASE.remote}/${c.branch}`;
    const ab = await git(["rev-list", "--left-right", "--count", `${upstream}...HEAD`], c.path, 15_000);
    const [behind, ahead] = ab.stdout.trim().split(/\s+/).map(Number);
    s.ahead = ab.code === 0 ? ahead : null; s.behind = ab.code === 0 ? behind : null;
  }
  const out = { at: Date.now(), dirty: s.files.length, ahead: s.ahead, behind: s.behind, upstream,
    head: s.head, subject, committed: Number(at) || 0, base, recorded };
  if (!upstream) {
    const ab = await git(["rev-list", "--left-right", "--count", `${base}...HEAD`], c.path, 15_000);
    const [behind, ahead] = ab.stdout.trim().split(/\s+/).map(Number);
    out.ahead = ab.code === 0 ? ahead : null; out.behind = ab.code === 0 ? behind : null;
  }
  STATE.set(c.path, out);
  return out;
}

// Commits on HEAD that a merged PR doesn't have: 0 when HEAD is the PR's head
// commit or behind it. When that commit isn't here (never fetched), commits
// not on any remote branch. null when git can't say.
export async function unpushedSince(path, oid) {
  if (oid) {
    const anc = await git(["merge-base", "--is-ancestor", "HEAD", oid], path, 10_000);
    if (anc.code === 0) return 0;
    if (anc.code === 1) {
      const n = await git(["rev-list", "--count", `${oid}..HEAD`], path, 10_000);
      return n.code === 0 ? Number(n.stdout.trim()) : null;
    }
  }
  const n = await git(["rev-list", "--count", "HEAD", "--not", "--remotes"], path, 10_000);
  return n.code === 0 ? Number(n.stdout.trim()) : null;
}

// The expanded row: uncommitted files with +/- lines, and up to 5 commits
// ahead of the base with the ahead/behind counts against it.
export async function rowDetail(c, base) {
  const [st, num, log, ab, up] = await Promise.all([
    git(["status", "--porcelain=v2", "--untracked-files=all"], c.path, 20_000),
    git(["diff", "HEAD", "--numstat"], c.path, 20_000),
    git(["log", "--format=%h%x09%s%x09%ct", "-5", `${base}..HEAD`], c.path, 10_000),
    git(["rev-list", "--left-right", "--count", `${base}...HEAD`], c.path, 10_000),
    git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], c.path, 5000),
  ]);
  const lines = parseNumstat(num.stdout);
  const files = parseStatus(st.stdout).files.map((f) => ({ ...f, ...(lines.get(f.path) ?? {}) }));
  // Untracked files have no diff: count their lines (the first 20).
  await pool(files.filter((f) => f.kind === "?").slice(0, 20), 4, async (f) => {
    const wc = await exec("wc", ["-l", f.path], { cwd: c.path, timeout: 5000 }).catch(() => null);
    f.added = Number(wc?.stdout.trim().split(/\s+/)[0]) || 0; f.removed = 0;
  });
  const [behind, ahead] = ab.code === 0 ? ab.stdout.trim().split(/\s+/).map(Number) : [null, null];
  return { at: Date.now(), base, files, ahead, behind, upstream: up.code === 0 ? up.stdout.trim() : null,
    commits: log.stdout.split("\n").filter(Boolean).map((l) => { const [h, m, t] = l.split("\t"); return { hash: h, subject: m, at: Number(t) * 1000 }; }) };
}

const branchOfBase = (base) => base.startsWith(`${BASE.remote}/`) ? base.slice(BASE.remote.length + 1) : null;

// Fetch the base's branch when it's a remote one (origin/<b>); a local base
// needs nothing.
export async function fetchBase(root, base) {
  const b = branchOfBase(base);
  if (!b) return;
  const f = await git(["fetch", BASE.remote, b], root, 120_000);
  if (f.code !== 0) throw new Error(f.stderr.trim() || `git fetch ${BASE.remote} ${b} failed`);
}

// Sync a worktree with its base: "rebase" or "merge", after a fetch. Refused
// with uncommitted changes (an aborted merge would take them too). A
// conflict is aborted, leaving the branch as it was.
export async function syncWithBase(root, path, base, how) {
  const st = await git(["status", "--porcelain"], path, 15_000);
  if (st.code !== 0) throw new Error(st.stderr.trim() || "git status failed");
  const n = st.stdout.split("\n").filter(Boolean).length;
  if (n) throw new Error(`Commit or stash the ${n} uncommitted change${n === 1 ? "" : "s"} first`);
  await fetchBase(root, base);
  const r = await git(how === "rebase" ? ["rebase", base] : ["merge", "--no-edit", base], path, 120_000);
  if (r.code === 0) return r.stdout.trim().split("\n").pop() ?? "";
  await git([how, "--abort"], path, 30_000);
  const why = (r.stdout + "\n" + r.stderr).includes("CONFLICT") ? "it hit conflicts" : (r.stderr.trim().split("\n").pop() || "it failed");
  throw new Error(`The ${how} was stopped and undone: ${why}. Ask the agent, or resolve it in a terminal.`);
}

// Push the branch to origin/<branch> (same name) and track it. Always named:
// worktrees made with `worktree add -b x origin/master` track origin/master,
// and a bare `git push` could aim there. Never forced: a rejected push says so.
export async function push(path, branch) {
  const r = await git(["push", "-u", BASE.remote, `refs/heads/${branch}:refs/heads/${branch}`], path, 120_000);
  if (r.code !== 0) {
    const msg = r.stderr.trim();
    throw new Error(/non-fast-forward|fetch first|rejected/.test(msg)
      ? "The push was rejected: the remote has commits this branch doesn't (or history was rewritten). Pull or merge first; this panel never force-pushes."
      : msg.split("\n").pop() || "git push failed");
  }
}

// The remote's branches (origin/...), newest commit first: for the Base picker.
// Local refs only, no network.
export async function remoteBranches(root) {
  const r = await git(["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", `refs/remotes/${BASE.remote}`], root, 10_000);
  return r.stdout.split("\n").filter((b) => b && b !== BASE.remote && !b.endsWith("/HEAD"));
}

// .env files at the repo's root that git doesn't track (.env, .env.local, …).
export async function envFiles(root) {
  const ls = await exec("ls", ["-A", root], { timeout: 5000 }).catch(() => null);
  const names = (ls?.stdout ?? "").split("\n").filter((n) => /^\.env/.test(n));
  if (!names.length) return [];
  const tracked = await git(["ls-files", "--", ...names], root, 5000);
  const t = new Set(tracked.stdout.split("\n").filter(Boolean));
  const files = [];
  for (const n of names) if (!t.has(n) && (await exec("test", ["-f", `${root}/${n}`]).catch(() => null))?.code === 0) files.push(n);
  return files;
}

// Copy those into a new worktree, never over a file that's there.
export async function copyEnv(root, dir, names) {
  for (const n of names) await exec("cp", ["-n", `${root}/${n}`, `${dir}/${n}`], { timeout: 10_000 }).catch(() => null);
}

// The setup command a repo probably wants, from its lockfile.
export async function guessSetup(root) {
  for (const [file, cmd] of [["pnpm-lock.yaml", "pnpm install"], ["yarn.lock", "yarn install"], ["bun.lockb", "bun install"],
    ["package-lock.json", "npm install"], ["Gemfile.lock", "bundle install"], ["uv.lock", "uv sync"]]) {
    if ((await exec("test", ["-f", `${root}/${file}`]).catch(() => null))?.code === 0) return cmd;
  }
  return "";
}

// Check out a PR's existing head branch into `dir`: fetch it (the branch on
// origin, or pull/<n>/head for a fork), then add a worktree on that branch,
// tracking origin's when there is one. No branch under a new name.
export async function addPrWorktree(root, dir, pr) {
  const head = pr.headRefName;
  const local = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${head}`], root, 5000);
  if (!pr.isCrossRepository) {
    const f = await git(["fetch", BASE.remote, `+refs/heads/${head}:refs/remotes/${BASE.remote}/${head}`], root, 120_000);
    if (f.code !== 0) throw new Error(f.stderr.trim() || `git fetch ${BASE.remote} ${head} failed`);
    const add = local.code === 0
      ? await git(["worktree", "add", dir, head], root, 60_000)
      : await git(["worktree", "add", "--track", "-b", head, dir, `${BASE.remote}/${head}`], root, 60_000);
    if (add.code !== 0) throw new Error(add.stderr.trim() || "git worktree add failed");
    return;
  }
  const f = await git(["fetch", BASE.remote, `pull/${pr.number}/head`], root, 120_000);
  if (f.code !== 0) throw new Error(f.stderr.trim() || `git fetch ${BASE.remote} pull/${pr.number}/head failed`);
  const add = local.code === 0
    ? await git(["worktree", "add", dir, head], root, 60_000)
    : await git(["worktree", "add", "-b", head, dir, "FETCH_HEAD"], root, 60_000);
  if (add.code !== 0) throw new Error(add.stderr.trim() || "git worktree add failed");
}
