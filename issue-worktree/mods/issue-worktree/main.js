// Worktrees: a side panel (or a dialog) for working one git worktree per
// issue, PR or branch. See RECIPE.md for the whole design.
//
//   <repo>/.worktrees/<name>   on branch <name>, from a fresh base (origin/master,
//                              or the issue's flight/<project> branch)
//
// The list: each row shows its agent (a dot: needs you, working, done, none),
// its PR and CI, its Linear status, uncommitted count, ahead/behind and last
// commit. Clicking a row goes to its space (or opens one); its chevron expands
// it in place: the agent (go to it, message it), the uncommitted files (open
// in Changes), the branch's commits ahead of its base, sync with base, push,
// rename and remove. Merged PRs get a banner that removes every merged
// worktree that's clean with nothing unpushed, after one confirm.
//
// Create: one box. Typing suggests your open Linear issues, the repo's open
// PRs, and the text as a new branch; ↑↓ pick, ↩ creates, ⇥ picks the plain
// branch. Then a preview (branch, folder, base) and what to do after
// (copy .env files, run setup, start an agent; saved per repo).
//
// Panel: the layout's panel-body child "worktrees", following the focused
// terminal's repo. Dialog: in layouts without that slot, opened with
// props { cwd } or `mod.open:issue-worktree`. Other mods hand work over with
// shared keys: "issue-worktree.create" ({ name } or { path }),
// "issue-worktree.remove" (a path whose Remove to open); this mod sets
// "issue-worktree.changed" after it adds or removes worktrees.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar } from "gpui-base";
import { exec, hc, run, props, closeOverlay, theme, checking, focused, spaces, panes, agents, home, notify, shared, setShared, settings } from "herdr";
import { prInfo, parseGitHub, CI_COLOR, CI_WORD, PR_COLOR } from "./ci.js";
import { openInEditor, revealInFinder, editorName, readSettings, linearOf } from "./editor.js";
import { linearId, issueStatus, projectSlug, projectStatus, describe, STATUS_COLOR } from "./linear.js";
import { panelSlot, registerPanel, spaceAt as spaceOf, inside, openUrl, ago, panelFrame, panelHeader, panelTitle, actionButton, copyButton, loadJSON, saveJSON } from "./core.js";
import { BASE, DEFAULT_BASE, pool, baseOf, recordedBase, recordBase, rowState, cachedState, forgetState, STATE_TTL, unpushedSince, rowDetail,
  fetchBase, syncWithBase, push, remoteBranches, envFiles, copyEnv, guessSetup, addPrWorktree } from "./wtgit.js";
import { suggestions, projectBranch } from "./wtparse.js";
import { issuesNow, loadIssues, prsNow, loadPrs, priorityGlyph } from "./suggest.js";

const LIST_MAX = 320; // px of worktree list before it scrolls (dialog)
const REMOVE_KEY = "issue-worktree.remove"; // panel: a worktree path whose Remove to open
// Panel: { name } to create (or open) the worktree <name>, or { path } to open
// an existing one, handed over by another mod (the Linear panel's "worktree").
const CREATE_KEY = "issue-worktree.create";
const AFTER_KEY = "issue-worktree.after.v1"; // localStorage: { [repo root]: { env, setup, cmd, agent } }
const AGENT_ARGV = ["claude"];
// One part of a name, safe as both a folder and a branch name part.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// "hotfix/WEB-140" -> { branch: "hotfix/WEB-140", folder: "WEB-140" }; null when invalid.
function parseName(id) {
  const parts = id.split("/");
  if (!id || id.includes("..") || !parts.every((p) => SEGMENT.test(p) && !p.endsWith(".lock"))) return null;
  return { branch: id, folder: parts[parts.length - 1] };
}
// A row's title: its folder under .worktrees/ (FRONT-504/web), else the folder's name.
function folderLabel(path, root) {
  const under = `${root}/.worktrees/`;
  return path.startsWith(under) ? path.slice(under.length) : path.split("/").pop();
}

const git = (args, cwd, timeout = 60_000) => exec("git", args, { cwd, timeout });
const stop = (_e, cx) => cx.stop_propagation();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// After a worktree at `path` is removed or moved: delete the parent folders it
// left empty, deepest first, never .worktrees/ itself or anything outside it.
// rmdir only removes empty folders, so anything with files in it stays.
async function pruneEmptyParents(path, root) {
  const top = `${root}/.worktrees`;
  for (let dir = path.slice(0, path.lastIndexOf("/")); dir.startsWith(`${top}/`); dir = dir.slice(0, dir.lastIndexOf("/"))) {
    if ((await exec("rmdir", [dir])).code !== 0) return;
  }
}

// Programs whose working folder is inside `path` (a dev server, a shell, an
// agent): "node (4211)". Removing a worktree under them can stop partway.
async function runningIn(path) {
  const r = await exec("lsof", ["-a", "-d", "cwd", "-F", "pcn"], { timeout: 10_000 }).catch(() => null);
  if (!r?.stdout) return [];
  const out = [];
  let pid = null, cmd = null;
  for (const line of r.stdout.split("\n")) {
    if (line[0] === "p") pid = line.slice(1);
    else if (line[0] === "c") cmd = line.slice(1);
    else if (line[0] === "n" && (line.slice(1) === path || line.slice(1).startsWith(`${path}/`))) out.push([pid, cmd]);
  }
  if (!out.length) return [];
  // lsof gives the process title, which some tools rewrite (Claude Code's is
  // its version, "2.1.327"); ps gives the program's own name.
  const pids = [...new Set(out.map(([pid]) => pid))];
  const ps = await exec("ps", ["-o", "pid=,comm=", "-p", pids.join(",")], { timeout: 5_000 }).catch(() => null);
  const names = new Map((ps?.stdout ?? "").trim().split("\n").map((l) => l.trim().match(/^(\d+)\s+(.+)$/)).filter(Boolean)
    .map(([, pid, comm]) => [pid, comm.slice(comm.lastIndexOf("/") + 1)]));
  // git and Herdr: this panel's own probes (a git status, an exec still
  // forking), seen mid-flight; real work there is a shell, node, an agent.
  return [...new Set(out.filter(([pid, cmd]) => !["git", "Herdr"].includes(names.get(pid) || cmd))
    .map(([pid, cmd]) => `${names.get(pid) || cmd} (${pid})`))];
}

// PRs per branch, by repo root, kept in module scope on purpose: each dialog
// open is a new copy of this mod, and module state is shared by copies (until
// the mod's code changes), so reopening shows the last known PRs at once and
// only asks GitHub again after PR_TTL.
const PR_CACHE = new Map(); // root -> { at, prs: { [branch]: pr | null } }
const PR_TTL = 60_000;
// Linear status per issue ID, the same way; no API key: {} (asked again after STATUS_TTL).
const STATUS_CACHE = { at: 0, issues: {}, projects: {} }; // projects: slug -> status (linear.projectBranchPrefixes)
const STATUS_TTL = 60_000;
// A merged row's unpushed commits, by "<path> <HEAD> <PR head>".
const UNPUSHED = new Map();

// One GraphQL request for every branch's latest PR (open, merged or closed)
// with its checks, instead of one `gh pr list` per worktree.
const PR_FIELDS = `nodes { number state isDraft url title mergedAt headRefOid baseRefName
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name status conclusion detailsUrl startedAt completedAt }
    ... on StatusContext { context state targetUrl createdAt } } } } } } } }`;
async function prsFor(root, branches) {
  const remote = await git(["remote", "get-url", "origin"], root, 5000);
  const gh = parseGitHub(remote.stdout);
  if (!gh || !branches.length) return {};
  const fields = branches.map((b, i) => `b${i}: pullRequests(headRefName: ${JSON.stringify(b)}, first: 1, ` +
    `states: [OPEN, MERGED, CLOSED], orderBy: {field: UPDATED_AT, direction: DESC}) { ${PR_FIELDS} }`).join("\n");
  const query = `query { repository(owner: ${JSON.stringify(gh.owner)}, name: ${JSON.stringify(gh.repo)}) { ${fields} } }`;
  const r = await exec("gh", ["api", "graphql", "-f", `query=${query}`], { cwd: root, timeout: 30_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "gh api failed");
  const repo = JSON.parse(r.stdout).data?.repository ?? {};
  const out = {};
  branches.forEach((b, i) => {
    const n = repo[`b${i}`]?.nodes?.[0];
    out[b] = n ? { number: n.number, state: n.state, isDraft: n.isDraft, url: n.url, title: n.title, mergedAt: n.mergedAt,
      headRefOid: n.headRefOid, baseRefName: n.baseRefName,
      statusCheckRollup: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [] } : null;
  });
  return out;
}

// The repo a folder belongs to: its git dir and main checkout, even from inside
// another worktree.
async function repoOf(cwd) {
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  if (common.code !== 0) throw new Error("Not inside a git repository");
  const gitDir = common.stdout.trim();
  const root = gitDir.endsWith("/.git") ? gitDir.slice(0, -5) : (await git(["rev-parse", "--show-toplevel"], cwd)).stdout.trim();
  return { gitDir, root };
}

// The repo's worktrees (not the main checkout), most recently committed first:
// { path, branch, at, locked } (locked: null, or the lock's reason, maybe "").
async function worktrees(root) {
  const list = await git(["worktree", "list", "--porcelain"], root);
  if (list.code !== 0) return [];
  const refs = await git(["for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "refs/heads"], root);
  const when = new Map(refs.stdout.trim().split("\n").map((l) => l.split("\t")).map(([b, at]) => [b, Number(at) || 0]));
  const out = [];
  for (const [i, block] of list.stdout.trim().split(/\n\n+/).entries()) {
    const lines = block.split("\n");
    const path = lines.find((l) => l.startsWith("worktree "))?.slice(9);
    if (i === 0 || !path || lines.some((l) => l === "bare" || l.startsWith("prunable"))) continue;
    const branch = lines.find((l) => l.startsWith("branch "))?.slice(7).replace(/^refs\/heads\//, "") ?? null;
    const lock = lines.find((l) => l === "locked" || l.startsWith("locked "));
    out.push({ path, branch, at: branch ? (when.get(branch) ?? 0) : 0, locked: lock === undefined ? null : lock.slice(7) });
  }
  return out.sort((a, b) => b.at - a.at);
}

// The agent in a worktree (its pane's folder is inside it, not in a deeper
// worktree), the most urgent first: needs you, working, done, then idle.
const URGENT = { blocked: 4, working: 3, done: 2, idle: 1 };
function agentIn(path, all) {
  const cwd = new Map(panes().map((p) => [p.pane, p.cwd]));
  const remote = new Set(spaces().filter((s) => s.machine).map((s) => s.id));
  let best = null;
  for (const a of agents()) {
    const at = cwd.get(a.pane);
    if (!URGENT[a.status] || remote.has(a.space) || !at || !inside(at, path)) continue;
    if (all.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path))) continue;
    if (!best || URGENT[a.status] > URGENT[best.status] || (a.status === best.status && (a.since ?? 0) > (best.since ?? 0))) best = a;
  }
  return best;
}
// The agent's dot color (a theme key) and words: "Claude needs you".
const AGENT_COLOR = { blocked: "ansi1", working: "ansi3", done: "ansi2", idle: "dim" };
function agentWords(a) {
  if (!a) return "no agent";
  const name = a.program?.name ?? "Agent";
  return a.status === "blocked" ? `${name} needs you` : `${name} ${a.status}`;
}

// "6m", "2h", "3d" since an epoch-ms time.
const lasted = (since) => {
  const m = Math.max(0, Math.round((Date.now() - since) / 60_000));
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

// "↑2 ↓5" against the upstream, "↑7 · no upstream" against the base.
function syncWords(s) {
  if (!s || s.ahead == null) return "";
  const ab = `↑${s.ahead}${s.behind ? ` ↓${s.behind}` : ""}`;
  return s.upstream ? ab : `${ab} · no upstream`;
}

export default class IssueWorktree extends View {
  init(_props, cx) {
    this.issue = "";
    this.busy = null;   // what it's doing now, or null
    this.busyPath = null; // the worktree row it's working on (rename, remove, sync, push), or null
    this.error = null;
    this.repo = null;   // { gitDir, root } once found
    this.list = undefined;
    this.cwd = undefined; // the folder whose repo is shown
    this.onScreen = false; // panel: on screen at the last render
    this.loadedAt = 0;
    this.home = checking() ? "" : home();
    this.mono = (checking() ? null : settings()?.font_family) ?? "JetBrains Mono";
    this.mode = "list"; // panel: "list" or "create"
    this.pick = 0;      // the highlighted suggestion
    this.baseChoice = null; // a base picked by hand, or null (automatic)
    this.baseOpen = false;
    this.remotes = [];  // origin/... branches, for the Base picker
    this.env = [];      // untracked .env files at the repo root
    this.setupGuess = "";
    this.prefixes = [];
    this.expanded = null; // the expanded row's path
    this.detail = null;   // its { path, files, commits, ahead, behind, base } once read
    this.syncOpen = false;
    this.rowMsg = null;   // { path, text, error } under an expanded row
    this.cleanup = null;  // { checking } | { remove: [c], skip: [{ c, why }] } while "Clean up merged" waits
    this.issueInput = InputState.new({ placeholder: "New worktree: issue, branch or PR…" });
    this.issueInput.on("change", (_e, cx) => {
      this.issue = this.issueInput.value(); this.error = null; this.pick = 0; this.baseOpen = false;
      if (this.panel() && this.issue.trim() && this.mode === "list") this.enterCreate(cx);
      cx.notify();
    });
    this.issueInput.on("submit", (_e, cx) => this.submit(cx));
    this.setupInput = InputState.new({ placeholder: "pnpm install" });
    this.setupInput.on("change", (_e, cx) => { this.saveAfter({ cmd: this.setupInput.value() }); cx.notify(); });
    this.msgInput = InputState.new({ placeholder: "Message the agent…" });
    this.msgInput.on("submit", (_e, cx) => this.sendMessage(cx));
    this.handle = cx.focus_handle();
    this.editor = "editor";
    this.confirm = null; // { path, dirty } while a Remove waits for confirmation
    this.renaming = null; // { path, branch, move, pushed } while a row is being renamed
    this.renameText = "";
    this.renameInput = InputState.new({ placeholder: "new name, e.g. hotfix/WEB-140-export-timeout" });
    this.renameInput.on("change", (_e, cx) => { this.renameText = this.renameInput.value(); this.error = null; cx.notify(); });
    this.renameInput.on("submit", (_e, cx) => this.rename(cx));
    if (checking()) return;
    cx.spawn(async (cx) => { this.editor = await editorName(); cx.notify(); });
    if (this.panel()) {
      // Let the tab bar keep this panel per space like Files, Changes and PRs.
      registerPanel("worktrees");
      return; // render() follows the focused terminal while shown
    }
    this.issueInput.focus();
    cx.timer.after(600, () => this.issueInput.focus());
    this.follow(props()?.cwd ?? focused()?.cwd, cx);
  }

  // A panel in the layout, or a dialog?
  panel() { return !props()?.overlay; }

  // Is it on screen (a dialog, or the layout's panel shown on this child)?
  visible() {
    return !this.panel() || panelSlot("worktrees").shown;
  }

  // Show the repo around `cwd`: find it, then list its worktrees. The same
  // repo again just reloads (PRs stay cached for PR_TTL).
  follow(cwd, cx) {
    this.cwd = cwd;
    if (!cwd) { this.repo = null; this.repoError = "No folder: focus a terminal inside a repo first"; this.list = []; this.followed = cwd; return; }
    this.followTask = cx.spawn(async (cx) => {
      let repo;
      try {
        repo = await repoOf(cwd);
      } catch (e) {
        if (this.cwd !== cwd) return;
        this.repo = null; this.repoError = String(e?.message ?? e); this.list = []; this.followed = cwd;
        cx.notify();
        return;
      }
      if (this.cwd !== cwd) return;
      if (repo.root !== this.repo?.root) {
        this.list = undefined; this.confirm = null; this.renaming = null; this.expanded = null; this.detail = null; this.cleanup = null;
        this.repo = repo;
        if (this.mode === "create" || !this.panel()) this.loadCreateData(cx);
      }
      this.repo = repo; this.repoError = null;
      try { await this.reload(cx); } finally { this.followed = cwd; } // a failed reload mustn't retry on every render
      this.loadedAt = Date.now();
      // Opened from the top bar's "merged · clean up": go straight to its Remove.
      const target = props()?.remove && this.list.find((c) => c.path === props().remove);
      if (target) this.askRemove(target, cx);
    });
  }

  // Panel: follow the focused terminal while shown, reload when shown again
  // after PR_TTL, focus the name field on showing, and take a pending Remove
  // or create. Runs in render: anything that notifies goes through cx.spawn.
  track(cx) {
    const shown = this.visible();
    if (shown) {
      const cwd = focused()?.cwd ?? this.cwd ?? spaces().find((s) => s.active)?.folder;
      // Also again when the last follow never finished (a mod reload stops it).
      const lost = this.followed !== cwd && !(this.followTask && !this.followTask.is_done());
      if (cwd !== this.cwd || lost || (!this.onScreen && Date.now() - this.loadedAt > PR_TTL)) this.follow(cwd, cx);
      if (!this.onScreen) cx.timer.after(50, () => this.issueInput.focus());
      const want = shared(REMOVE_KEY);
      const target = want && this.list?.find((c) => c.path === want);
      if (target) { setShared(REMOVE_KEY, null); cx.spawn(async (cx) => this.askRemove(target, cx)); }
      const make = shared(CREATE_KEY);
      if (make && !this.busy && this.repo && this.followed === cwd) {
        setShared(CREATE_KEY, null);
        if (make.path) this.open(make.path);
        else if (make.name) cx.spawn(async (cx) => this.createName(make.name, cx));
      }
    }
    this.onScreen = shown;
  }

  // Read the worktrees and show them with the PRs and git state known so far,
  // then refresh what's stale: PRs (older than PR_TTL, or a branch is new) in
  // one request, Linear status in one, and each row's git state (STATE_TTL),
  // a few at a time. force: after a create, rename or remove.
  async reload(cx, force = false) {
    if (force) setShared("issue-worktree.changed", Date.now()); // the top bar's badge recounts
    const root = this.repo.root;
    const list = await worktrees(root);
    const cached = PR_CACHE.get(root);
    // herdr-mods.json linear.projectBranchPrefixes: a `flight/<slug>` branch shows its Linear project's status.
    this.prefixes = await readSettings().then((s) => linearOf(s).prefixes, () => []);
    for (const c of list) {
      c.pr = c.branch ? cached?.prs[c.branch] : undefined;
      c.issue = c.branch ? linearId(c.branch) : null;
      c.project = c.branch ? projectSlug(c.branch, this.prefixes) : null;
      c.status = c.issue ? STATUS_CACHE.issues[c.issue] : c.project ? STATUS_CACHE.projects[c.project] : undefined;
      c.state = cachedState(c.path);
    }
    this.list = list;
    cx.notify();
    this.reloadStatus(cx, force);
    this.reloadState(cx, force);
    if (this.expanded && list.some((c) => c.path === this.expanded)) this.loadDetail(this.expanded, cx);
    const branches = list.map((c) => c.branch).filter(Boolean);
    const stale = force || !cached || Date.now() - cached.at > PR_TTL || branches.some((b) => !(b in cached.prs));
    if (!stale) return;
    try {
      const prs = await prsFor(root, branches);
      PR_CACHE.set(root, { at: Date.now(), prs });
      for (const c of this.list) if (c.branch) c.pr = prs[c.branch];
    } catch {}
    cx.notify();
    this.checkMerged(cx);
  }

  // Each row's git state (uncommitted, ahead/behind, last commit), the stale
  // ones only, 6 at a time; never more than one pass at once.
  async reloadState(cx, force) {
    if (this.stateBusy) { this.stateAgain = true; return; }
    this.stateBusy = true;
    try {
      do {
        this.stateAgain = false;
        const root = this.repo?.root, list = this.list ?? [];
        const stale = list.filter((c) => force || !(Date.now() - (cachedState(c.path)?.at ?? 0) < STATE_TTL));
        force = false;
        if (!root || !stale.length) break;
        let done = 0;
        await pool(stale, 6, async (c) => {
          await rowState(root, c).catch(() => null);
          // Show them as they come, a few at a time.
          if (++done % 3 === 0 || done === stale.length) {
            for (const r of this.list ?? []) r.state = cachedState(r.path) ?? r.state;
            cx.notify();
          }
        });
      } while (this.stateAgain);
    } finally { this.stateBusy = false; }
    this.checkMerged(cx);
  }

  // Merged rows: how many commits HEAD has that the PR didn't (0: nothing
  // unpushed), cached by HEAD and the PR's head commit.
  async checkMerged(cx) {
    const rows = (this.list ?? []).filter((c) => c.pr?.state === "MERGED" && c.state?.head);
    let changed = false;
    await pool(rows, 4, async (c) => {
      const key = `${c.path} ${c.state.head} ${c.pr.headRefOid ?? ""}`;
      if (!UNPUSHED.has(key)) UNPUSHED.set(key, await unpushedSince(c.path, c.pr.headRefOid));
      if (c.unpushed !== UNPUSHED.get(key)) { c.unpushed = UNPUSHED.get(key); changed = true; }
    });
    if (changed) cx.notify();
  }

  // Every row's Linear issue status in one request (none without a Linear API key).
  async reloadStatus(cx, force) {
    const ids = [...new Set(this.list.map((c) => c.issue).filter(Boolean))];
    const slugs = [...new Set(this.list.map((c) => c.project).filter(Boolean))];
    if (!ids.length && !slugs.length) return;
    if (!force && Date.now() - STATUS_CACHE.at < STATUS_TTL && ids.every((id) => id in STATUS_CACHE.issues)
      && slugs.every((p) => p in STATUS_CACHE.projects)) return;
    if (!force && Date.now() - STATUS_CACHE.at < STATUS_TTL && STATUS_CACHE.out) return;
    try {
      if (ids.length) STATUS_CACHE.issues = { ...STATUS_CACHE.issues, ...(await issueStatus(ids)) };
      if (slugs.length) STATUS_CACHE.projects = { ...STATUS_CACHE.projects, ...(await projectStatus(slugs)) };
      STATUS_CACHE.out = false;
    } catch {
      STATUS_CACHE.out = true; // no API key, or Linear unreachable
    }
    STATUS_CACHE.at = Date.now();
    for (const c of this.list) {
      if (c.issue) c.status = STATUS_CACHE.issues[c.issue];
      else if (c.project) c.status = STATUS_CACHE.projects[c.project];
    }
    cx.notify();
  }

  // ---- Create -------------------------------------------------------------

  enterCreate(cx) {
    this.mode = "create"; this.pick = 0; this.baseChoice = null; this.baseOpen = false; this.error = null;
    this.loadCreateData(cx);
  }

  leaveCreate(cx) {
    this.mode = "list"; this.issue = ""; this.error = null; this.baseOpen = false; this.baseChoice = null;
    this.issueInput.set_value("");
    cx.notify();
  }

  // What the create view needs: suggestions (cached, refreshed in the
  // background), the remote's branches, .env files, the setup command.
  loadCreateData(cx) {
    const root = this.repo?.root;
    cx.spawn(async (cx) => { await loadIssues(); cx.notify(); });
    if (!root) return;
    cx.spawn(async (cx) => { await loadPrs(root); cx.notify(); });
    cx.spawn(async (cx) => {
      const [remotes, env, setup] = await Promise.all([remoteBranches(root), envFiles(root), guessSetup(root)]);
      if (this.repo?.root !== root) return;
      this.remotes = remotes; this.env = env; this.setupGuess = setup;
      if (!this.setupInput.value()) this.setupInput.set_value(this.afterFor().cmd ?? setup);
      cx.notify();
    });
  }

  // "After creating" for this repo, saved in localStorage.
  afterFor() {
    const all = loadJSON(AFTER_KEY, {});
    return { env: true, setup: false, agent: false, cmd: null, ...(all[this.repo?.root ?? ""] ?? {}) };
  }
  saveAfter(patch) {
    if (!this.repo) return;
    const all = loadJSON(AFTER_KEY, {});
    all[this.repo.root] = { ...this.afterFor(), ...patch };
    saveJSON(AFTER_KEY, all);
  }

  // The suggestion groups and the flat list ↑↓ moves through.
  groups() {
    const s = suggestions(this.issue, issuesNow(), this.repo ? prsNow(this.repo.root) : []);
    return { ...s, flat: [...s.issues, ...s.prs, ...s.branch] };
  }
  picked() {
    const { flat } = this.groups();
    return flat[Math.min(this.pick, flat.length - 1)] ?? null;
  }

  flightPrefixes() { return this.prefixes.length ? this.prefixes : ["flight/"]; }

  // The base a new branch starts from: picked by hand, else the issue's Linear
  // project branch (origin/flight/<slug>) when the remote has one, else origin/master.
  autoBase(item) {
    if (item?.kind === "issue" && item.issue.project) {
      const b = projectBranch(item.issue.project, this.remotes, this.flightPrefixes(), BASE.remote);
      if (b) return { base: b, why: "the project's branch" };
    }
    return { base: DEFAULT_BASE, why: "" };
  }
  baseFor(item) { return this.baseChoice ? { base: this.baseChoice, why: "" } : this.autoBase(item); }

  // What creating `item` would do: { kind, branch, folder, dir, base, pr,
  // existing (a worktree path to open instead), error }.
  plan(item) {
    if (!item || !this.repo) return null;
    const root = this.repo.root, list = this.list ?? [];
    if (item.kind === "pr") {
      const pr = item.pr, branch = pr.headRefName, folder = branch.split("/").pop();
      const dir = `${root}/.worktrees/${folder}`;
      const on = list.find((c) => c.branch === branch);
      const clash = !on && list.find((c) => c.path === dir);
      return { kind: "pr", pr, branch, folder, dir, base: `${BASE.remote}/${pr.baseRefName}`, existing: on?.path ?? null,
        error: clash ? `.worktrees/${folder} already holds ${clash.branch ?? "a detached checkout"}` : null };
    }
    const name = item.kind === "issue" ? { branch: item.issue.id, folder: item.issue.id } : parseName(item.name.trim());
    if (!name) return { kind: "branch", error: "Use letters, numbers, dot, dash or underscore; / separates a prefix (hotfix/WEB-140)" };
    const dir = `${root}/.worktrees/${name.folder}`;
    const on = list.find((c) => c.path === dir) ?? list.find((c) => c.branch === name.branch);
    return { kind: "branch", ...name, dir, ...this.baseFor(item), existing: on?.path ?? null, error: null };
  }

  submit(cx) {
    if (!this.panel() || this.mode === "create") return this.createItem(this.picked(), cx);
    if (this.issue.trim()) this.enterCreate(cx);
  }

  // The Linear panel's "worktree": a name, as if typed and created as a branch
  // (an issue ID it knows gets its project's base).
  createName(name, cx) {
    this.issueInput.set_value(name); this.issue = name;
    const issue = (issuesNow() ?? []).find((i) => i.id === name);
    this.createItem(issue ? { kind: "issue", issue } : { kind: "branch", name }, cx);
  }

  createItem(item, cx) {
    if (this.busy) return;
    if (!this.repo) { this.error = this.repoError ?? "Still finding the repo…"; cx.notify(); return; }
    if (!item) { this.error = "Type an issue, a PR or a branch name"; cx.notify(); return; }
    const p = this.plan(item);
    if (p.error) { this.error = p.error; cx.notify(); return; }
    if (p.existing) { this.open(p.existing); this.done(cx); return; }
    const { gitDir, root } = this.repo, after = this.afterFor();
    this.busy = "Checking…"; this.error = null; cx.notify();
    this.busyTask = cx.spawn(async (cx) => {
      const step = (text) => { this.busy = text; cx.notify(); };
      try {
        if ((await exec("test", ["-e", p.dir])).code === 0) { this.open(p.dir); this.busy = null; this.done(cx); return; }
        if ((await git(["check-ref-format", "--branch", p.branch], root)).code !== 0) throw new Error(`"${p.branch}" isn't a valid branch name`);
        // Keep .worktrees/ out of `git status` in repos that don't ignore it.
        if ((await git(["check-ignore", "-q", `.worktrees/${p.folder}`], root)).code !== 0) {
          await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && printf "\\n.worktrees/\\n" >> "$1"', "sh", `${gitDir}/info/exclude`]);
        }
        if (p.kind === "pr") {
          step(`Fetching #${p.pr.number} (${p.branch})…`);
          await addPrWorktree(root, p.dir, p.pr);
          await recordBase(root, p.branch, p.base);
        } else {
          const local = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${p.branch}`], root)).code === 0;
          if (local) {
            // The branch is already here (not in a worktree): check it out as it is.
            step(`Adding ${p.branch}…`);
            const add = await git(["worktree", "add", p.dir, p.branch], root);
            if (add.code !== 0) throw new Error(add.stderr.trim() || "git worktree add failed");
          } else {
            step(`Fetching ${p.base}…`);
            await fetchBase(root, p.base);
            step(`Creating ${p.branch}…`);
            // --no-track: the base isn't where this branch gets pushed.
            const add = await git(["worktree", "add", "--no-track", "-b", p.branch, p.dir, p.base], root);
            if (add.code !== 0) throw new Error(add.stderr.trim() || "git worktree add failed");
            await recordBase(root, p.branch, p.base);
          }
        }
        if (after.env && this.env.length) { step("Copying .env files…"); await copyEnv(root, p.dir, this.env); }
        const cmd = (this.setupInput.value() || "").trim();
        const setup = after.setup && cmd, agent = after.agent;
        const argv = setup && agent ? ["sh", "-c", `${cmd} && exec ${AGENT_ARGV.join(" ")}`]
          : setup ? ["sh", "-c", cmd] : agent ? AGENT_ARGV : null;
        setShared("issue-worktree.changed", Date.now());
        this.busy = null; this.busyPath = null;
        run("space.new", { folder: p.dir, ...(argv ? { argv } : {}) });
        this.done(cx);
        if (this.panel()) await this.reload(cx, true);
      } catch (e) {
        this.failed(e, cx);
      }
    });
  }

  // After a create or open: the dialog closes; the panel goes back to its list.
  done(cx) {
    if (!this.panel()) { closeOverlay(props()?.overlay); return; }
    this.leaveCreate(cx);
  }

  // ---- Rows ---------------------------------------------------------------

  startRename(c, cx) {
    this.confirm = null;
    this.renaming = { path: c.path, branch: c.branch, move: !c.branch, pushed: false };
    this.renameText = c.branch ?? c.path.split("/").pop();
    this.renameInput.set_value(this.renameText);
    this.renameInput.focus();
    cx.notify();
    if (!c.branch) return;
    cx.spawn(async (cx) => {
      const up = await git(["rev-parse", "--abbrev-ref", `${c.branch}@{u}`], this.repo.root);
      // Only an upstream under the same name means it was pushed (new worktrees used to track origin/master).
      if (this.renaming?.path === c.path) { this.renaming.pushed = up.code === 0 && up.stdout.trim().endsWith(`/${c.branch}`); cx.notify(); }
    });
  }

  // Rename the branch; with `move`, also move the folder to .worktrees/<last
  // part of the name> (closing and reopening its space, whose terminals end).
  rename(cx) {
    const r = this.renaming;
    if (!r || this.busy) return;
    const name = this.renameText.trim(), folder = name.split("/").pop();
    const c = (this.list ?? []).find((x) => x.path === r.path);
    if (!c) return;
    const dir = `${this.repo.root}/.worktrees/${folder}`;
    const branchChanges = Boolean(r.branch) && name !== r.branch, moves = r.move && dir !== r.path;
    if (!branchChanges && !moves) { this.renaming = null; cx.notify(); return; }
    this.busy = "Renaming…"; this.busyPath = r.path; this.error = null; cx.notify();
    this.busyTask = cx.spawn(async (cx) => {
      try {
        if (branchChanges) {
          const ok = await git(["check-ref-format", "--branch", name], this.repo.root);
          if (ok.code !== 0) throw new Error(`"${name}" isn't a valid branch name`);
          const base = await recordedBase(this.repo.root, r.branch);
          const mv = await git(["branch", "-m", r.branch, name], this.repo.root);
          if (mv.code !== 0) throw new Error(mv.stderr.trim() || "git branch -m failed");
          if (base) await recordBase(this.repo.root, name, base);
        }
        if (moves) {
          if ((await exec("test", ["-e", dir])).code === 0) throw new Error(`.worktrees/${folder} already exists`);
          const s = spaceOf(r.path, this.list ?? []);
          if (s) run("space.close", { id: s.id, confirmed: true });
          const wm = await git(["worktree", "move", r.path, dir], this.repo.root);
          if (wm.code !== 0) throw new Error(wm.stderr.trim() || "git worktree move failed");
          await pruneEmptyParents(r.path, this.repo.root);
          if (s) run("space.new", { folder: dir });
          if (this.expanded === r.path) this.expanded = dir;
        }
        forgetState(r.path);
        this.renaming = null;
        this.busy = null; this.busyPath = null;
        await this.reload(cx, true);
      } catch (e) {
        this.failed(e, cx);
        await this.reload(cx).catch(() => {});
      }
    });
  }

  askRemove(c, cx) {
    if (this.busy) return;
    this.renaming = null;
    // git status and lsof can take a moment: show it on the row meanwhile.
    this.busy = "Checking…"; this.busyPath = c.path;
    cx.notify();
    const started = Date.now();
    this.checking = started;
    // However the checks end (done, failed, or stuck past 20s), the spinner goes.
    // The cx of each async callback, never the caller's: that one is dead
    // once the click or render that started this has returned.
    const finish = (cx, confirm, error) => {
      if (this.checking !== started) return;
      this.checking = null; this.busy = null; this.busyPath = null;
      if (confirm) this.confirm = confirm;
      if (error) this.error = error;
      cx.notify();
    };
    cx.timer.after(20_000, (cx) => finish(cx, null, "Checking this worktree took too long (git status or lsof didn't answer). Try Remove again."));
    this.busyTask = cx.spawn(async (cx) => {
      try {
        // One after the other: lsof would otherwise list that git status as running there.
        const status = await git(["--no-optional-locks", "status", "--porcelain"], c.path, 15_000).catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));
        const running = await runningIn(c.path);
        finish(cx, { path: c.path, dirty: status.code !== 0 || status.stdout.trim() !== "", running, locked: c.locked });
      } catch (e) {
        finish(cx, null, `Couldn't check this worktree: ${e?.message ?? e}`);
      }
    });
  }

  // Close its space, remove the worktree, delete its local branch. `force`:
  // the confirm said there are uncommitted changes and Remove means lose them.
  async removeOne(c, { force, locked }) {
    const root = this.repo.root;
    const s = spaceOf(c.path, this.list ?? []);
    if (s) run("space.close", { id: s.id, confirmed: true });
    // Locked (git worktree lock): the confirm said so, and Remove means unlock first.
    if (locked) await git(["worktree", "unlock", c.path], root);
    const rm = await git(["worktree", "remove", ...(force ? ["--force"] : []), c.path], root);
    if (rm.code !== 0) {
      // A removal that stopped partway (a dev server still running in the
      // folder, say) leaves files git no longer tracks, and every retry then
      // fails with "is not a working tree". Once git has let go of it, clear
      // the leftovers, but only inside <repo>/.worktrees/.
      await git(["worktree", "prune"], root);
      const listed = (await git(["worktree", "list", "--porcelain"], root)).stdout
        .split("\n").some((l) => l === `worktree ${c.path}`);
      if (listed || !c.path.startsWith(`${root}/.worktrees/`)) throw new Error(rm.stderr.trim() || "git worktree remove failed");
      const left = await exec("rm", ["-rf", c.path]);
      if (left.code !== 0) throw new Error(`Couldn't delete the leftover folder: ${left.stderr.trim()}`);
      notify({ title: "Worktree removed", body: "git had already let go of it; its leftover files were deleted.", level: "info" });
    }
    await pruneEmptyParents(c.path, root);
    if (c.branch) {
      const br = await git(["branch", "-D", c.branch], root);
      if (br.code !== 0) notify({ title: "Worktree removed, branch kept", body: br.stderr.trim(), level: "warning" });
      else await git(["config", "--unset", `branch.${c.branch}.herdrBase`], root).catch(() => null);
    }
    forgetState(c.path);
    if (this.expanded === c.path) { this.expanded = null; this.detail = null; }
  }

  remove(c, cx) {
    const force = this.confirm?.dirty, locked = this.confirm?.locked != null;
    this.confirm = null;
    this.busy = "Removing…"; this.busyPath = c.path;
    cx.notify();
    this.busyTask = cx.spawn(async (cx) => {
      try {
        await this.removeOne(c, { force, locked });
        this.busy = null; this.busyPath = null;
        await this.reload(cx, true);
      } catch (e) {
        this.failed(e, cx);
      }
    });
  }

  // "Clean up merged": check every merged row afresh (uncommitted, unpushed,
  // programs running in it, locked) and ask once, listing what goes and
  // what's skipped.
  askCleanup(cx) {
    if (this.busy) return;
    const merged = (this.list ?? []).filter((c) => c.pr?.state === "MERGED");
    this.cleanup = { checking: true }; this.confirm = null; this.renaming = null;
    this.busy = "Checking merged worktrees…"; cx.notify();
    this.busyTask = cx.spawn(async (cx) => {
      try {
        const checked = await pool(merged, 1, async (c) => {
          const [st, unpushed] = await Promise.all([
            git(["--no-optional-locks", "status", "--porcelain"], c.path, 15_000).catch(() => ({ code: -1, stdout: "" })),
            unpushedSince(c.path, c.pr.headRefOid),
          ]);
          // After the git checks: lsof would otherwise see them as running there.
          const running = await runningIn(c.path);
          const dirty = st.code !== 0 ? -1 : st.stdout.split("\n").filter(Boolean).length;
          const why = dirty === -1 ? "git status failed" : dirty ? `${plural(dirty, "uncommitted change")}`
            : unpushed == null ? "couldn't tell what's unpushed" : unpushed ? `${plural(unpushed, "unpushed commit")}`
            : running.length ? `running: ${running.join(", ")}` : c.locked != null ? "locked" : null;
          return { c, why };
        });
        this.cleanup = { remove: checked.filter((x) => !x.why).map((x) => x.c), skip: checked.filter((x) => x.why) };
      } catch (e) {
        this.cleanup = null; this.error = `Couldn't check the merged worktrees: ${e?.message ?? e}`;
      }
      this.busy = null; cx.notify();
    });
  }

  // Remove the clean ones, one by one, never forced: git itself refuses a
  // worktree that got changes since the check.
  runCleanup(cx) {
    const list = this.cleanup?.remove ?? [];
    if (!list.length || this.busy) return;
    this.cleanup = null;
    this.busyTask = cx.spawn(async (cx) => {
      const failed = [];
      for (const [i, c] of list.entries()) {
        this.busy = `Removing ${i + 1}/${list.length}…`; this.busyPath = c.path; cx.notify();
        try { await this.removeOne(c, { force: false, locked: false }); } catch (e) { failed.push(`${folderLabel(c.path, this.repo.root)}: ${e?.message ?? e}`); }
      }
      this.busy = null; this.busyPath = null;
      if (failed.length) this.error = `Not removed: ${failed.join("; ")}`;
      else notify({ title: `Removed ${plural(list.length, "merged worktree")}`, level: "success" });
      await this.reload(cx, true);
    });
  }

  // A task failed: not busy any more, its error shown (under its row when it
  // was a row's).
  failed(e, cx) {
    const text = String(e?.message ?? e);
    if (this.busyPath && this.busyPath === this.expanded) this.rowMsg = { path: this.busyPath, text, error: true };
    else this.error = text;
    this.busy = null; this.busyPath = null;
    cx.notify();
  }

  // A row job (sync, push): spinner on the row, then its git state and detail again.
  rowJob(c, label, fn, cx) {
    if (this.busy) return;
    this.busy = label; this.busyPath = c.path; this.error = null; this.rowMsg = null; this.syncOpen = false;
    cx.notify();
    this.busyTask = cx.spawn(async (cx) => {
      try {
        const note = await fn();
        this.busy = null; this.busyPath = null;
        if (note) this.rowMsg = { path: c.path, text: note, error: false };
        forgetState(c.path);
        await this.reload(cx, label.startsWith("Push"));
      } catch (e) {
        this.failed(e, cx);
        forgetState(c.path);
        this.reloadState(cx);
      }
    });
  }

  toggleExpand(c, cx) {
    this.syncOpen = false; this.rowMsg = null;
    if (this.expanded === c.path) { this.expanded = null; this.detail = null; cx.notify(); return; }
    this.expanded = c.path; this.detail = null; this.detailFor = null; this.msgInput.set_value("");
    // It mounts transparent and fades in: a transition only animates a change.
    this.expandIn = false;
    cx.notify();
    cx.timer.after(16, (cx) => { this.expandIn = true; cx.notify(); });
    this.loadDetail(c.path, cx);
  }

  loadDetail(path, cx) {
    const c = (this.list ?? []).find((x) => x.path === path);
    if (!c) return;
    this.detailTask = cx.spawn(async (cx) => {
      const base = c.state?.recorded ?? (c.pr?.baseRefName ? `${BASE.remote}/${c.pr.baseRefName}` : null) ?? c.state?.base ?? await baseOf(this.repo.root, c.branch);
      let d = null;
      try { d = await rowDetail(c, base); } catch (e) {
        if (this.expanded === path) { this.rowMsg = { path, text: `Couldn't read its details: ${e?.message ?? e}`, error: true }; cx.notify(); }
      }
      this.detailFor = path;
      if (this.expanded !== path || !d) return;
      this.detail = { path, ...d };
      cx.notify();
    });
  }

  sendMessage(cx) {
    const text = this.msgInput.value().trim();
    const c = (this.list ?? []).find((x) => x.path === this.expanded);
    const a = c && agentIn(c.path, this.list);
    if (!text || !a) return;
    this.sendToAgent(c, a, text, cx, () => this.msgInput.set_value(""));
  }

  // hc send: pasted and submitted. It won't type into an agent that's waiting
  // on a dialog (blocked): go to it instead.
  sendToAgent(c, a, text, cx, sent) {
    this.rowMsg = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await hc(["send", a.address, text]).catch((e) => ({ code: -1, stderr: String(e?.message ?? e) }));
      if (r.code === 0) { sent?.(); this.rowMsg = { path: c.path, text: `Sent to ${a.program?.name ?? "the agent"}.`, error: false }; }
      else this.rowMsg = { path: c.path, error: true, text: a.status === "blocked"
        ? "It's waiting on a question: go to it to answer first." : (r.stderr?.trim() || "hc send failed") };
      cx.notify();
    });
  }

  // Start an agent there: a tab in its space, or a new space.
  startAgent(c) {
    const s = spaceOf(c.path, this.list ?? []);
    if (s) run("tab.new", { space: s.id, folder: c.path, argv: AGENT_ARGV });
    else run("space.new", { folder: c.path, argv: AGENT_ARGV });
  }

  // Its space, then the Changes panel (after the switch, which brings that
  // space's own panel choice).
  openChanges(c, cx) {
    this.open(c.path);
    cx.timer.after(200, () => { run("layout.select", { stack: "panel-body", child: "changes" }); run("layout.show", { id: "panel" }); });
  }

  shown() {
    // The dialog's list follows the typed name; the panel's shows all.
    const f = this.panel() ? "" : this.issue.trim().toLowerCase();
    return (this.list ?? []).filter((c) => !f || `${c.branch ?? ""} ${c.path}`.toLowerCase().includes(f));
  }

  // Go to the worktree's space, or open one there with a terminal.
  open(path) {
    if (this.busyPath === path) return;
    const s = spaceOf(path, this.list ?? []);
    if (!this.panel()) closeOverlay(props()?.overlay);
    if (s) run("space.select", { id: s.id });
    else run("space.new", { folder: path });
  }

  // ---- Render: list -------------------------------------------------------

  renderRow(t, c, i) {
    const all = this.list, panel = this.panel(), pr = c.pr, st = c.state;
    const there = spaceOf(c.path, all), confirming = this.confirm?.path === c.path;
    const renaming = this.renaming?.path === c.path ? this.renaming : null;
    const expanded = panel && this.expanded === c.path;
    const { word: prWord = null, ci = null, url: prUrl } = pr ? prInfo(pr) : {};
    const label = folderLabel(c.path, this.repo?.root ?? "");
    const current = Boolean(there?.active), working = this.busyPath === c.path;
    const agent = agentIn(c.path, all);
    const dot = t[AGENT_COLOR[agent?.status] ?? "dim"];
    const hovered = this.hoverPath === c.path, issueId = c.issue ? (c.status?.id ?? c.issue) : null;
    const copy = (id, text) => copyButton(t, this, `iw-cp-${id}-${i}`, text, "issue-worktree", hovered || expanded);
    const action = (id, child, onClick, hover) => actionButton(t, id, child, onClick, hover).cursor_pointer();
    const merged = pr?.state === "MERGED";
    const tilde = (p) => (this.home && p.startsWith(this.home) ? `~${p.slice(this.home.length)}` : p);

    const line1 = h_flex().gap(7).items_center().overflow_hidden()
      .child(div().id(`iw-dot-${i}`).flex_none().size(8).rounded(4).bg(dot).tooltip(agent ? `${agentWords(agent)}${agent.since ? ` · ${lasted(agent.since)}` : ""}` : "No agent running"))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().id(`iw-name-${i}`).min_w(0).truncate().font_medium().text_color(t.foreground).tooltip(tilde(c.path)).child(label))
        .when(Boolean(c.status?.title) && c.status.title !== label && !panel, (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(c.status.title))))
      .child(div().flex_none().text_size(11.5).text_color(there ? t.accent : t.dim).child(there ? "open" : c.at > 0 ? ago(c.at * 1000) : ""))
      .when(panel, (el) => el.child(div().id(`iw-chev-${i}`).flex_none().w(18).h(18).flex().items_center().justify_center().rounded(5)
        .text_size(11).text_color(expanded ? t.foreground : t.dim).cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
        .tooltip(expanded ? "Collapse" : "Details: agent, changes, branch")
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleExpand(c, cx); })
        .child(expanded ? "▾" : "▸")));

    // Line two: the agent, uncommitted count, ahead/behind, last commit.
    const line2 = h_flex().gap(8).pl(15).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
      .child(div().id(`iw-agent-${i}`).flex_none().text_color(agent ? dot : t.dim)
        .when(Boolean(agent), (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground))
          .tooltip(`${agent.tab_name || agent.space_name}: go to it`)
          .on_click((_e, cx) => { cx.stop_propagation(); run("agent.focus", { terminal: agent.address }); }))
        .child(agent?.since && agent.status !== "idle" ? `${agentWords(agent)} · ${lasted(agent.since)}` : agentWords(agent)))
      .when(Boolean(st?.dirty), (el) => el.child(div().flex_none().text_color(t.ansi3).child(`● ${st.dirty} changed`)))
      .when(Boolean(syncWords(st)), (el) => el.child(div().id(`iw-sync-${i}`).flex_none().font_family(this.mono).text_size(11)
        .tooltip(st.upstream ? `Against ${st.upstream}` : `Against ${st.base}; not pushed yet`).child(syncWords(st))))
      .when(Boolean(st?.subject), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(st.subject)))
      .when(!st, (el) => el.child(div().flex_1().min_w(0).truncate().child(c.branch && c.branch !== label ? c.branch : "")))
      .when(working, (el) => el.child(h_flex().flex_none().gap(5).items_center().px(5).text_size(11).text_color(t.muted)
        .child(svg("mods/issue-worktree/spinner.svg").size(12).text_color(t.working ?? t.accent).spin(900)).child(this.busy ?? "Working…")));


    // Line three: the PR and Linear chips, then the hover actions on the right
    // (always there, faded, so the row never changes size).
    const line3 = h_flex().gap(7).pl(15).items_center().overflow_hidden()
      .when(Boolean(pr), (el) => el.child(h_flex().id(`iw-pr-${i}`).flex_none().gap(4).items_center().px(5).py(1).rounded(5)
        .text_size(11).font_family(this.mono).text_color(pr.isDraft ? t.dim : t[PR_COLOR[pr.state]] ?? t.muted).cursor_pointer().hover((s) => s.bg(t.raised))
        .tooltip(`${pr.title}${ci ? ` · ${CI_WORD[ci.state]}` : ""}`)
        .on_click((_e, cx) => { cx.stop_propagation(); openUrl(prUrl); })
        .child(`#${pr.number} ${prWord}`)
        .when(Boolean(ci), (el) => el.child(div().size(6).rounded(3).bg(t[CI_COLOR[ci.state]]))))
        .child(copy("pr", `#${pr.number}`)))
      .when(Boolean(c.status), (el) => el.child(h_flex().id(`iw-st-${i}`).flex_none().gap(4).items_center().px(5).py(1).rounded(5)
        .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
        .tooltip(`${describe(c.status).tip}${c.issue && c.status.id !== c.issue ? `\n(was ${c.issue})` : ""}`)
        .on_click((_e, cx) => { cx.stop_propagation(); openUrl(c.status.url); })
        .child(svg("mods/issue-worktree/linear.svg").size(12).text_color(c.status.color ?? t[STATUS_COLOR[c.status.type] ?? "muted"]))
        .child(c.status.state)
        .when(Boolean(describe(c.status).note), (el) => el.child(div().text_color(t[describe(c.status).noteColor] ?? t.dim).child(describe(c.status).note))))
        .when(Boolean(issueId), (el) => el.child(copy("issue", issueId))))
      .when(c.locked != null, (el) => el.child(div().id(`iw-lock-${i}`).flex_none().text_size(11).text_color(t.blocked)
        .tooltip(c.locked ? `Locked: ${c.locked}` : "Locked (git worktree lock)").child("locked")))
      .child(div().flex_1())
      // Finder and editor always keep their space and fade in on hover, so the
      // title never re-truncates; they only act while shown.
      .when(!working, (el) => el.child(h_flex().flex_none().items_center().opacity(hovered ? 1 : 0).transition("opacity", 120)
        .child(action(`iw-finder-${i}`, svg("mods/issue-worktree/finder.svg").size(13), () => { if (this.hoverPath === c.path) revealInFinder(c.path); }).when(hovered, (el) => el.tooltip("Show in Finder")))
        .child(action(`iw-editor-${i}`, svg("mods/issue-worktree/editor.svg").size(13), () => { if (this.hoverPath === c.path) openInEditor(c.path); }).when(hovered, (el) => el.tooltip(`Open in ${shared("herdr-mods.editor") ?? this.editor}`)))
        // The dialog's rows have no expanded view: rename and remove sit here, the same way.
        .when(!panel, (el) => el
          .child(action(`iw-rn-${i}`, "rename", (cx) => { if (this.hoverPath === c.path) this.startRename(c, cx); }))
          .child(action(`iw-rm-${i}`, "remove", (cx) => { if (this.hoverPath === c.path) this.askRemove(c, cx); }, t.ansi1)))));

    // A merged PR: when, and whether it's safe to clean up.
    const unpushedWord = c.unpushed == null ? "checking…" : c.unpushed ? plural(c.unpushed, "unpushed commit") : null;
    const mergedNote = !merged ? null : st?.dirty ? `${plural(st.dirty, "uncommitted change")}${unpushedWord && c.unpushed ? `, ${unpushedWord}` : ""}`
      : unpushedWord ?? "clean, nothing unpushed";
    const mergedLine = merged && h_flex().gap(8).pl(15).pt(4).items_center().overflow_hidden().text_size(12)
      .child(div().flex_none().text_color(t.ansi5).child(`Merged${pr.mergedAt ? ` ${ago(pr.mergedAt)} ago` : ""}`))
      .child(div().flex_1().min_w(0).truncate().text_color(st?.dirty || c.unpushed ? t.ansi3 : t.dim).child(`· ${mergedNote}`))
      .when(!working, (el) => el.child(div().id(`iw-clean-${i}`).flex_none().px(9).py(2).rounded(6).border_1().border_color(t.border)
        .text_size(11.5).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip("Remove this worktree, its local branch and its space (asks first)")
        .on_click((_e, cx) => { cx.stop_propagation(); this.askRemove(c, cx); }).child("Clean up")));

    return v_flex().id(`iw-wt-${i}`).flex_none().px(10).py(9).gap(4).rounded(8).cursor_pointer()
      .when(!panel, (el) => el.min_h(44))
      .when(current && !confirming && !renaming && !expanded, (el) => el.bg(t.selected))
      .when(expanded, (el) => el.my(2).bg(t.raised).border_1().border_color(t.border).rounded(10).px(12).py(10))
      .when(confirming || Boolean(renaming), (el) => el.bg(t.raised)).when(!confirming && !renaming && !expanded, (el) => el.hover((s) => s.bg(t.hover)))
      .when(working, (el) => el.opacity(0.7))
      .on_click(() => this.open(c.path))
      .on_hover((on, cx) => { const was = this.hoverPath; this.hoverPath = on ? c.path : was === c.path ? null : was; if (this.hoverPath !== was) cx.notify(); })
      .child(line1)
      .child(line2)
      .child(line3)
      .when(Boolean(mergedLine), (el) => el.child(mergedLine))
      .when(expanded, (el) => el.child(this.renderExpanded(t, c, i, agent, tilde)))
      .when(confirming, (el) => el.child(this.renderConfirm(t, c, i, there)))
      .when(Boolean(renaming), (el) => el.child(this.renderRename(t, c, i, renaming, there)));
  }

  renderConfirm(t, c, i, there) {
    const action = (id, child, onClick) => actionButton(t, id, child, onClick).cursor_pointer();
    return h_flex().pt(6).gap(6).items_center()
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(this.confirm.dirty || this.confirm.running?.length || this.confirm.locked != null ? t.ansi1 : t.muted)
        .child((this.confirm.running?.length ? `Still running in it: ${this.confirm.running.join(", ")}. Stop them first. ` : "") +
          (this.confirm.locked != null ? `It's locked${this.confirm.locked ? ` (${this.confirm.locked})` : ""}: Remove unlocks it first. ` : "") +
          (this.confirm.dirty ? "Uncommitted changes will be lost. Remove anyway?" : `Remove the worktree${c.branch ? " and its local branch" : ""}${there ? ", and close its space" : ""}?`)))
      .child(action(`iw-rm-no-${i}`, "cancel", (cx) => { this.confirm = null; cx.notify(); }))
      .child(div().id(`iw-rm-yes-${i}`).flex_none().px(8).py(2).rounded(5).text_size(11).bg(t.ansi1).text_color(t.background).cursor_pointer()
        .on_click((_e, cx) => { cx.stop_propagation(); this.remove(c, cx); }).child("Remove"));
  }

  renderRename(t, c, i, renaming, there) {
    const action = (id, child, onClick) => actionButton(t, id, child, onClick).cursor_pointer();
    const folder = this.renameText.trim().split("/").pop() || "—";
    const box = div().size(12).rounded(3).border_1().border_color(renaming.move ? t.accent : t.input).bg(renaming.move ? t.accent : t.background);
    return v_flex().pt(6).gap(6).on_mouse_down("left", stop).on_click(stop)
      .child(Input.new(this.renameInput).h(30).px(8).rounded(7).border_1().border_color(t.accent).bg(t.background).text_size(12).text_color(t.foreground))
      .when(Boolean(c.branch), (el) => el.child(h_flex().id(`iw-rn-move-${i}`).gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.muted)
        .on_click((_e, cx) => { cx.stop_propagation(); renaming.move = !renaming.move; cx.notify(); })
        .child(box).child(`Also move the folder to .worktrees/${folder}${there ? " (closes and reopens its space)" : ""}`)))
      .when(renaming.pushed, (el) => el.child(div().text_size(11.5).text_color(t.blocked)
        .child("Pushed branch: the remote keeps the old name, and an open PR stays on it. Push the new name and open a new PR.")))
      .child(h_flex().gap(6).justify_end()
        .child(action(`iw-rn-no-${i}`, "cancel", (cx) => { this.renaming = null; cx.notify(); }))
        .child(div().id(`iw-rn-yes-${i}`).flex_none().px(8).py(2).rounded(5).text_size(11).bg(t.solid).text_color(t.solid_foreground).cursor_pointer()
          .on_click((_e, cx) => { cx.stop_propagation(); this.rename(cx); }).child("Rename")));
  }

  // The expanded row: Agent, Uncommitted, Branch.
  renderExpanded(t, c, i, agent, tilde) {
    const d = this.detail?.path === c.path ? this.detail : null, st = c.state;
    const busy = Boolean(this.busy);
    const heading = (text) => div().flex_1().text_size(11.5).font_semibold().text_color(t.dim).child(text);
    const link = (id, text, onClick, enabled = true) => div().id(id).flex_none().text_size(12).text_color(enabled ? t.accent : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.8)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
      .child(text);
    const button = (id, text, onClick, enabled = true) => div().id(id).flex_none().px(10).py(4).rounded(7).border_1().border_color(t.border)
      .text_size(12).text_color(enabled ? t.foreground : t.dim)
      .when(enabled && !busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
      .child(text);
    const base = d?.base ?? st?.base ?? DEFAULT_BASE;
    const shortBase = base.startsWith(`${BASE.remote}/`) ? base.slice(BASE.remote.length + 1) : base;
    const dirty = d ? d.files.length : st?.dirty ?? 0;

    // Agent
    const blocked = agent?.status === "blocked";
    const agentWord = !agent ? "No agent here" : blocked ? "Needs you" : agent.status === "working" ? "Working" : agent.status === "done" ? "Done" : "Idle";
    const agentBox = v_flex().gap(6)
      .child(h_flex().child(heading("Agent")))
      .child(h_flex().gap(8).items_center().px(10).py(8).rounded(8).border_1()
        .border_color(blocked ? t.ansi1 : t.border).bg(t.background).text_size(12.5).overflow_hidden()
        .child(div().flex_none().font_semibold().text_color(agent ? t[AGENT_COLOR[agent.status]] : t.dim).child(agentWord))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
          .child(agent ? `${agent.title || agent.tab_name || ""}${agent.since ? ` · ${lasted(agent.since)}` : ""}` : ""))
        .child(agent ? link(`iw-x-go-${i}`, "Go to it", () => run("agent.focus", { terminal: agent.address }))
          : link(`iw-x-start-${i}`, "Start Claude", () => this.startAgent(c))))
      .when(Boolean(agent), (el) => el.child(h_flex().gap(6).items_center().on_mouse_down("left", stop)
        .child(div().flex_1().min_w(0).h(30).px(9).flex().items_center().rounded(7).border_1().border_color(t.border).bg(t.background)
          .child(Input.new(this.msgInput).w_full().text_size(12.5).text_color(t.foreground)))
        .child(button(`iw-x-send-${i}`, "Send", (cx) => this.sendMessage(cx)))));

    // Uncommitted
    const files = d?.files ?? [];
    const KIND = { "?": ["A", "ansi2"], A: ["A", "ansi2"], D: ["D", "ansi1"], R: ["R", "ansi4"], U: ["U", "ansi1"] };
    const filesBox = v_flex().gap(4)
      .child(h_flex().items_center().child(heading(`Uncommitted ${dirty}`))
        .when(dirty > 0, (el) => el.child(link(`iw-x-changes-${i}`, "Open in Changes", (cx) => this.openChanges(c, cx)))))
      .when(!d, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("Reading…")))
      .when(Boolean(d) && !files.length, (el) => el.child(div().text_size(12).text_color(t.dim).child("Nothing uncommitted")))
      .children(files.slice(0, 8).map((f) => {
        const [k, color] = KIND[f.kind] ?? ["M", "ansi3"];
        const cut = f.path.lastIndexOf("/") + 1;
        return h_flex().gap(8).items_center().text_size(12).overflow_hidden()
          .child(div().flex_none().w(12).font_family(this.mono).text_size(11.5).text_color(t[color]).child(k))
          .child(h_flex().flex_1().min_w(0).overflow_hidden().font_family(this.mono).text_size(11.5)
            .child(div().flex_shrink().min_w(0).truncate().text_color(t.dim).child(f.path.slice(0, cut)))
            .child(div().flex_none().text_color(t.foreground).child(f.path.slice(cut))))
          .when(f.added != null, (el) => el.child(h_flex().flex_none().gap(4).font_family(this.mono).text_size(11.5)
            .child(div().text_color(t.ansi2).child(`+${f.added}`)).child(div().text_color(t.ansi1).child(`−${f.removed ?? 0}`))));
      }))
      .when(files.length > 8, (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`+${files.length - 8} more`)));

    // Branch
    const pushedLabel = st?.upstream ? "Push" : "Push (new upstream)";
    const syncMenu = this.syncOpen && v_flex().mt(4).p(4).gap(2).rounded(9).border_1().border_color(t.border).bg(t.popover)
      .child(this.menuItem(t, `iw-x-rebase-${i}`, `Rebase onto ${shortBase}`,
        dirty ? `Commit or stash the ${plural(dirty, "change")} first` : st?.upstream ? "Rewrites history: pushing it after needs a force-push, which this panel won't do" : "Replays your commits on top",
        !dirty, (cx) => this.rowJob(c, "Rebasing…", async () => { await syncWithBase(this.repo.root, c.path, base, "rebase"); return `Rebased onto ${shortBase}.`; }, cx)))
      .child(this.menuItem(t, `iw-x-merge-${i}`, `Merge ${shortBase} in`,
        dirty ? `Commit or stash the ${plural(dirty, "change")} first` : "Keeps history; no force-push needed",
        !dirty, (cx) => this.rowJob(c, "Merging…", async () => { await syncWithBase(this.repo.root, c.path, base, "merge"); return `Merged ${shortBase} in.`; }, cx)))
      .child(this.menuItem(t, `iw-x-ask-${i}`, agent ? `Ask ${agent.program?.name ?? "the agent"} to do it` : "Ask the agent to do it",
        agent ? null : "No agent in this worktree", Boolean(agent), (cx) => {
          this.syncOpen = false;
          this.sendToAgent(c, agent, `Please bring this branch up to date with ${base}: fetch it, then rebase onto it (or merge it in if rebasing gets messy), resolve any conflicts, and run the tests. Don't force-push.`, cx);
        }));
    const branchBox = v_flex().gap(4)
      .child(h_flex().items_center().gap(8).overflow_hidden().child(heading("Branch"))
        .child(div().min_w(0).truncate().font_family(this.mono).text_size(11.5).text_color(t.muted)
          .child(d && d.ahead != null ? `${d.ahead} ahead · ${d.behind} behind ${shortBase}` : "")))
      .children((d?.commits ?? []).map((m) => h_flex().gap(8).items_center().text_size(12).overflow_hidden()
        .child(div().flex_none().font_family(this.mono).text_size(11.5).text_color(t.muted).child(m.hash))
        .child(div().flex_1().min_w(0).truncate().child(m.subject))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(ago(m.at)))))
      .when(Boolean(d) && !d.commits.length, (el) => el.child(div().text_size(12).text_color(t.dim).child(`No commits ahead of ${shortBase}`)))
      .child(h_flex().gap(6).mt(6).items_center()
        .child(button(`iw-x-sync-${i}`, "Sync with base ▾", (cx) => { this.syncOpen = !this.syncOpen; cx.notify(); }, Boolean(c.branch)))
        .child(button(`iw-x-push-${i}`, pushedLabel, (cx) => this.rowJob(c, "Pushing…", async () => { await push(c.path, c.branch); return `Pushed to ${BASE.remote}/${c.branch}.`; }, cx), Boolean(c.branch)))
        .child(div().flex_1())
        .child(link(`iw-x-rn-${i}`, "Rename", (cx) => this.startRename(c, cx), !busy))
        .child(link(`iw-x-rm-${i}`, "Remove", (cx) => this.askRemove(c, cx), !busy)))
      .when(Boolean(syncMenu), (el) => el.child(syncMenu));

    const msg = this.rowMsg?.path === c.path ? this.rowMsg : null;
    return v_flex().id(`iw-x-${i}`).pt(4).gap(12).cursor_default().on_click(stop)
      .opacity(this.expandIn === false ? 0 : 1).transition("opacity", 120)
      .child(div().truncate().font_family(this.mono).text_size(11.5).text_color(t.dim).child(`${c.branch ?? "detached"} · ${tilde(c.path)}`))
      .child(agentBox)
      .child(filesBox)
      .child(branchBox)
      .when(Boolean(msg), (el) => el.child(div().text_size(11.5).text_color(msg.error ? t.ansi1 : t.ansi2).child(msg.text)));
  }

  menuItem(t, id, title, note, enabled, onClick) {
    return v_flex().id(id).gap(2).px(10).py(7).rounded(7)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }))
      .child(div().text_size(12.5).text_color(enabled ? t.foreground : t.dim).when(enabled, (el) => el.font_medium()).child(title))
      .when(Boolean(note), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(note)));
  }

  // "N worktrees have merged PRs · Clean up merged", then its one confirm.
  renderBanner(t) {
    const merged = (this.list ?? []).filter((c) => c.pr?.state === "MERGED");
    const cl = this.cleanup;
    if (!merged.length && !cl) return null;
    const name = (c) => folderLabel(c.path, this.repo?.root ?? "");
    const btn = (id, text, primary, onClick) => div().id(id).flex_none().px(10).py(3).rounded(6).text_size(12).cursor_pointer()
      .when(primary, (el) => el.bg(t.ansi2).text_color(t.background).font_semibold())
      .when(!primary, (el) => el.border_1().border_color(t.border).text_color(t.foreground))
      .hover((s) => s.opacity(0.85)).on_click((_e, cx) => onClick(cx)).child(text);
    const box = v_flex().flex_none().mx(12).mb(8).px(10).py(8).gap(6).rounded(8).border_1().border_color(t.border).bg(t.raised).text_size(12.5);
    if (!cl || cl.checking) {
      return box.child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(t.ansi2)
          .child(`${plural(merged.length, "worktree")} ${merged.length === 1 ? "has a" : "have"} merged PR${merged.length === 1 ? "" : "s"}`))
        .child(cl?.checking ? h_flex().gap(5).items_center().text_size(11.5).text_color(t.muted)
          .child(svg("mods/issue-worktree/spinner.svg").size(12).text_color(t.working ?? t.accent).spin(900)).child("Checking…")
          : btn("iw-clean-all", "Clean up merged", true, (cx) => this.askCleanup(cx))));
    }
    return box
      .child(div().text_color(cl.remove.length ? t.foreground : t.muted).child(cl.remove.length
        ? `Remove ${plural(cl.remove.length, "worktree")}, ${cl.remove.length === 1 ? "its" : "their"} local branch${cl.remove.length === 1 ? "" : "es"} and space${cl.remove.length === 1 ? "" : "s"}?`
        : "Nothing to clean up: every merged worktree has work in it."))
      .when(cl.remove.length > 0, (el) => el.child(div().text_size(12).font_family(this.mono).text_color(t.ansi2).child(cl.remove.map(name).join(", "))))
      .children(cl.skip.map(({ c, why }) => div().text_size(11.5).text_color(t.ansi3).child(`Skipped ${name(c)}: ${why}`)))
      .child(h_flex().gap(6).justify_end()
        .child(btn("iw-clean-no", cl.remove.length ? "Cancel" : "OK", false, (cx) => { this.cleanup = null; cx.notify(); }))
        .when(cl.remove.length > 0, (el) => el.child(btn("iw-clean-yes", `Remove ${cl.remove.length}`, true, (cx) => this.runCleanup(cx)))));
  }

  renderList(t) {
    const all = this.list, rows = this.shown(), panel = this.panel();
    const count = all === undefined ? "loading…" : rows.length === all.length ? `${all.length}` : `${rows.length}/${all.length}`;
    // A content-sized dialog gives the list no height to scroll in, so it gets
    // one: its rows' height, at most LIST_MAX (then it scrolls). The panel's
    // list takes whatever height is left.
    const box = panel ? div().flex_1().min_h(0).relative()
      : div().relative().h(Math.min(LIST_MAX, Math.max(40, rows.reduce((h, c) =>
          h + 62 + (c.pr?.state === "MERGED" ? 26 : 0) + (this.renaming?.path === c.path ? 120 : 0) + (this.confirm?.path === c.path ? 36 : 0), 0))));
    const heading = h_flex().gap(6).items_center()
      .child(div().text_size(11.5).text_color(t.dim).child(panel ? "Worktrees" : "Existing worktrees"))
      .child(div().text_size(11.5).text_color(t.dim).child(count))
      .child(div().flex_1())
      .when(panel, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("newest commit first")));
    return v_flex().when(panel, (el) => el.flex_1().min_h(0)).when(!panel, (el) => el.pt(16))
      .child(panel ? heading.flex_none().px(20).pt(2).pb(4) : heading.pb(6).border_t(1).border_color(t.border).pt(12))
      .child(box
        .child(v_flex().id("iw-list").size_full().overflow_y_scroll().gap(2).when(panel, (el) => el.px(6).pb(6))
          .children(rows.map((c, i) => this.renderRow(t, c, i)))
          .when(all !== undefined && rows.length === 0, (el) => el.child(div().px(10).py(8).text_size(12).text_color(t.dim)
            .child(this.repoError ?? (all.length ? "No worktree matches" : "No worktrees yet")))))
        .child(Scrollbar.vertical("iw-list").absolute().inset_0()));
  }

  // ---- Render: create -----------------------------------------------------

  // The box, its suggestions, the preview and the options. `dialog`: inside the dialog.
  renderCreate(t, dialog) {
    const g = this.groups(), item = this.picked(), p = this.plan(item);
    const typed = this.issue.trim();
    const issues = issuesNow(), prs = this.repo ? prsNow(this.repo.root) : null;
    const option = (it, idx, glyph, glyphColor, id, title, note, noteColor) => h_flex().id(`iw-opt-${idx}`).gap(8).px(8).py(6).rounded(6)
      .items_center().overflow_hidden().cursor_pointer().text_size(12.5)
      .when(idx === this.pick, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.pick = idx; this.baseOpen = false; cx.notify(); })
      .child(div().flex_none().w(14).text_size(12).font_bold().text_color(t[glyphColor] ?? t.muted).child(glyph))
      .when(Boolean(id), (el) => el.child(div().flex_none().font_family(this.mono).text_size(11.5).text_color(t.muted).child(id)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
      .when(Boolean(note), (el) => el.child(div().flex_none().text_size(11.5).text_color(t[noteColor] ?? t.dim).child(note)));
    const groupTitle = (text) => div().px(8).pt(6).pb(3).text_size(11.5).text_color(t.dim).child(text);
    let idx = 0;
    const list = this.list ?? [];
    const issueOpts = g.issues.map((it) => {
      const [glyph, color] = priorityGlyph(it.issue.priority);
      const has = list.some((c) => c.branch === it.issue.id || c.path.endsWith(`/.worktrees/${it.issue.id}`));
      return option(it, idx++, glyph, color, it.issue.id, it.issue.title, has ? "open" : it.issue.state, has ? "accent" : "dim");
    });
    const prOpts = g.prs.map((it) => option(it, idx++, "⑂", it.pr.isDraft ? "dim" : "ansi2", `#${it.pr.number}`, it.pr.title,
      list.some((c) => c.branch === it.pr.headRefName) ? "open" : "existing branch", list.some((c) => c.branch === it.pr.headRefName) ? "accent" : "dim"));
    const branchOpts = g.branch.map((it) => option(it, idx++, "+", "muted", null, it.name,
      parseName(it.name) ? `from ${this.baseFor(it).base}` : "not a valid name", parseName(it.name) ? "dim" : "ansi1"));

    const suggest = typed && v_flex().p(4).rounded(9).border_1().border_color(t.border).bg(t.background)
      .when(issueOpts.length > 0 || issues === null, (el) => el.child(groupTitle(issues === null ? "Linear issues · loading…" : "Linear issues")).children(issueOpts))
      .when(prOpts.length > 0 || prs === null, (el) => el.child(groupTitle(prs === null ? "Pull requests · loading…" : "Pull requests")).children(prOpts))
      .child(groupTitle("New branch")).children(branchOpts)
      .child(h_flex().gap(12).mt(4).px(8).pt(7).pb(4).border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .child("↑↓ pick").child("↩ create").child("⇥ use as typed"));

    const field = h_flex().h(34).px(10).gap(8).items_center().rounded(8).border_1().border_color(t.accent).bg(t.background)
      .on_mouse_down("left", stop)
      .child(div().flex_1().min_w(0).h_full().child(Input.new(this.issueInput).h_full().text_size(12.5).text_color(t.foreground)))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child("issue, PR or any name"));

    // Preview: Branch, Folder, Base.
    const prow = (labelText, value) => h_flex().gap(10).items_center().overflow_hidden()
      .child(div().flex_none().w(56).text_color(t.dim).child(labelText))
      .child(typeof value === "string" ? div().flex_1().min_w(0).truncate().font_family(this.mono).text_size(12).child(value) : value);
    const base = p && p.kind === "branch" && !p.existing && !p.error ? this.baseFor(item) : null;
    const baseOptions = () => {
      const auto = this.autoBase(item).base;
      const flights = this.remotes.filter((b) => this.flightPrefixes().some((x) => b.startsWith(`${BASE.remote}/${x}`)));
      return [...new Set([DEFAULT_BASE, auto, ...flights.slice(0, 8), ...this.remotes.slice(0, 12)])];
    };
    const preview = p && v_flex().gap(8).p(12).rounded(9).bg(t.raised).text_size(12.5)
      .when(Boolean(p.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(p.error)))
      .when(!p.error, (el) => el
        .child(prow("Branch", p.kind === "pr" ? `${p.branch}  (existing)` : p.branch))
        .child(prow("Folder", p.existing ? `${folderLabel(p.existing, this.repo.root)} · exists, opens it` : `.worktrees/${p.folder}`))
        .when(p.kind === "pr" && !p.existing, (el) => el.child(prow("Base", h_flex().flex_1().min_w(0).gap(8).items_center()
          .child(div().min_w(0).truncate().font_family(this.mono).text_size(12).text_color(t.muted).child(p.base))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child("the PR's; doesn't apply")))))
        .when(Boolean(base), (el) => el.child(prow("Base", h_flex().flex_1().min_w(0).gap(8).items_center()
          .child(div().id("iw-base").min_w(0).px(8).py(2).rounded(6).border_1().border_color(this.baseOpen ? t.accent : t.border).cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.baseOpen = !this.baseOpen; cx.notify(); })
            .child(div().truncate().font_family(this.mono).text_size(12).child(`${base.base} ▾`)))
          .when(Boolean(base.why), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(base.why)))))
          .when(this.baseOpen, (el) => el.child(v_flex().id("iw-base-list").max_h(220).overflow_y_scroll().p(4).rounded(8).border_1().border_color(t.border).bg(t.popover)
            .children(baseOptions().map((b, k) => h_flex().id(`iw-base-${k}`).px(8).py(5).rounded(6).gap(8).cursor_pointer().overflow_hidden()
              .when(b === base.base, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => { this.baseChoice = b === this.autoBase(item).base ? null : b; this.baseOpen = false; cx.notify(); })
              .child(div().flex_1().min_w(0).truncate().font_family(this.mono).text_size(12).child(b))
              .when(b === this.autoBase(item).base && Boolean(this.autoBase(item).why), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child("project")))))))));

    // After creating: saved per repo.
    const after = this.afterFor();
    const check = (id, on, enabled, labelText, detail, toggle) => h_flex().id(id).gap(9).items_center().text_size(12.5)
      .when(enabled, (el) => el.cursor_pointer().on_click((_e, cx) => { toggle(); cx.notify(); }))
      .child(div().flex_none().size(16).rounded(4).border_1().flex().items_center().justify_center()
        .border_color(on && enabled ? t.accent : t.input).bg(on && enabled ? t.accent : t.background)
        .text_size(11).font_bold().text_color(t.background).child(on && enabled ? "✓" : ""))
      .child(div().flex_none().text_color(enabled ? t.foreground : t.dim).child(labelText))
      .child(div().flex_1())
      .child(detail);
    const muted = (text) => div().min_w(0).truncate().font_family(this.mono).text_size(11.5).text_color(t.dim).child(text);
    const options = p && !p.existing && !p.error && v_flex().gap(8)
      .child(div().text_size(11.5).text_color(t.dim).child("After creating · saved for this repo"))
      .child(check("iw-after-env", after.env, this.env.length > 0, "Copy .env files", muted(this.env.length ? this.env.join(", ") : "none at the repo root"),
        () => this.saveAfter({ env: !after.env })))
      .child(check("iw-after-setup", after.setup, true, "Run setup",
        div().w(150).h(24).px(7).flex().items_center().rounded(6).border_1().border_color(t.border).bg(t.background).on_mouse_down("left", stop).on_click(stop)
          .child(Input.new(this.setupInput).w_full().font_family(this.mono).text_size(11.5).text_color(t.foreground)),
        () => this.saveAfter({ setup: !after.setup })))
      .child(check("iw-after-agent", after.agent, true, "Start an agent", muted(AGENT_ARGV.join(" ")), () => this.saveAfter({ agent: !after.agent })));

    const busyLine = Boolean(this.busy) && !this.busyPath && h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted)
      .child(svg("mods/issue-worktree/spinner.svg").size(12).text_color(t.working ?? t.accent).spin(900)).child(this.busy ?? "");

    return v_flex().gap(14)
      .on_key_down((e, cx) => {
        const n = this.groups().flat.length;
        if (e.key === "down" && n) this.pick = (Math.min(this.pick, n - 1) + 1) % n;
        else if (e.key === "up" && n) this.pick = (Math.min(this.pick, n - 1) + n - 1) % n;
        else if (e.key === "tab" && typed) this.pick = n - 1; // the typed text, as a branch
        else if (e.key === "escape" && !dialog) { this.leaveCreate(cx); cx.stop_propagation(); return; }
        else return;
        this.baseOpen = false;
        cx.stop_propagation(); cx.notify();
      })
      .when(!dialog, (el) => el.child(div().text_size(16).font_semibold().child("New worktree")))
      .child(v_flex().gap(6).child(field).when(Boolean(suggest), (el) => el.child(suggest)))
      .when(Boolean(preview), (el) => el.child(preview))
      .when(Boolean(options), (el) => el.child(options))
      .when(Boolean(busyLine), (el) => el.child(busyLine))
      .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)));
  }

  createLabel() {
    const p = this.plan(this.picked());
    return this.busy && !this.busyPath ? "Working…" : p?.existing ? "Open" : "Create and open";
  }

  render(cx) {
    // A busy flag with no live task behind it (a mod reload stops tasks but can
    // keep this state) would spin for ever: drop it.
    if (this.busy && !(this.busyTask && !this.busyTask.is_done())) { this.busy = null; this.busyPath = null; this.checking = null; if (this.cleanup?.checking) this.cleanup = null; }
    if (this.panel() && !checking()) this.track(cx);
    // An expanded row whose detail read was stopped (a mod reload): read it again.
    if (this.expanded && this.detailFor !== this.expanded && this.detail?.path !== this.expanded && !(this.detailTask && !this.detailTask.is_done()) && this.list) {
      const path = this.expanded; this.detailTask = cx.spawn(async (cx) => this.loadDetail(path, cx));
    }
    const t = theme(), panel = this.panel();
    const repoName = this.repo?.root.split("/").pop();
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .when(primary && Boolean(this.busy), (el) => el.opacity(0.6))
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);

    if (panel) {
      // bare: embedded in a layout's sheet (Herdr 0.1.19+), no frame of its own, a 32px header.
      const bare = props()?.bare === true;
      const frame = panelFrame("issue-worktree", t, bare).track_focus(this.handle);
      if (this.mode === "create") {
        return frame
          .child(panelHeader(t, bare, false)
            .child(div().id("iw-back").flex_none().px(4).py(1).rounded(5).text_color(t.muted).cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.leaveCreate(cx)).child("← Worktrees"))
            .child(div().flex_1())
            .when(Boolean(repoName), (el) => el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(repoName))))
          .child(div().flex_1().min_h(0).relative()
            .child(v_flex().id("iw-create-scroll").absolute().inset_0().overflow_y_scroll().px(16).pt(4).pb(12)
              .child(this.renderCreate(t, false)))
            .child(Scrollbar.vertical("iw-create-scroll").absolute().inset_0()))
          .child(h_flex().flex_none().gap(8).justify_end().px(16).py(12).border_t(1).border_color(t.border)
            .child(button("iw-cancel", "Cancel", false, (_e, cx) => this.leaveCreate(cx)))
            .child(button("iw-create", this.createLabel(), true, (_e, cx) => this.createItem(this.picked(), cx))));
      }
      const banner = this.renderBanner(t);
      return frame
        .child(panelHeader(t, bare, false)
          .child(panelTitle(bare, "Worktrees").flex_none())
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(repoName ?? ""))
          .child(div().id("iw-refresh").flex_none().px(6).py(1).rounded(5).cursor_pointer().text_color(t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh: PRs, Linear and git state")
            .on_click((_e, cx) => { if (this.repo) cx.spawn(async (cx) => this.reload(cx, true)); }).child("↻")))
        .child(h_flex().flex_none().px(12).pt(2).pb(10).gap(6).items_center()
          .child(h_flex().flex_1().min_w(0).h(32).px(10).items_center().rounded(8).border_1().border_color(t.border)
            .on_mouse_down("left", stop)
            .child(div().flex_1().min_w(0).h_full().child(Input.new(this.issueInput).h_full().text_size(12.5).text_color(t.foreground))))
          .child(h_flex().id("iw-new").h(32).px(12).flex_none().items_center().rounded(8).bg(t.solid)
            .text_color(t.solid_foreground).text_size(12.5).font_semibold().cursor_pointer().hover((s) => s.opacity(0.88))
            .on_click((_e, cx) => { this.enterCreate(cx); this.issueInput.focus(); cx.notify(); }).child("New")))
        .when(Boolean(this.error), (el) => el.child(div().flex_none().px(14).pb(8).text_size(11.5).text_color(t.ansi1).child(this.error)))
        .when(Boolean(this.busy) && !this.busyPath && !this.cleanup, (el) => el.child(h_flex().flex_none().px(14).pb(8).gap(6).items_center()
          .text_size(11.5).text_color(t.muted).child(svg("mods/issue-worktree/spinner.svg").size(12).text_color(t.working ?? t.accent).spin(900)).child(this.busy)))
        .when(Boolean(banner), (el) => el.child(banner))
        .child(this.renderList(t));
    }

    return v_flex().id("issue-worktree").track_focus(this.handle).w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().gap(8).pb(12)
        .child(div().flex_1().text_size(15).font_semibold().child("New worktree"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(this.renderCreate(t, true))
      .child(h_flex().pt(18).gap(8).items_center().justify_end()
        .child(button("iw-cancel", "Cancel", false, () => closeOverlay(props()?.overlay)))
        .child(button("iw-create", this.createLabel(), true, (_e, cx) => this.createItem(this.picked(), cx))))
      .child(this.renderList(t));
  }
}
