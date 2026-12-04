// Quick links: GitHub repo, PR and Linear issue for the focused terminal,
// as buttons on the right of the top bar, plus an editor button that opens the
// terminal's folder in your editor. Every link comes from context (the
// terminal's folder, git remote and branch).
// On a worktree whose PR is merged, "Merged · clean up" opens the worktree
// dialog on its Remove. The PR button carries a CI dot (click while failing opens the failing run).
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, focused, panes, spaces, agents, run, theme, window, checking, props, notify, openOverlay, layout, layoutOptions, shared, setShared, readTextFile, appHome, nextCommand, home } from "herdr";
import { ciSummary, CI_COLOR, CI_WORD } from "./ci.js";
import { readSettings, editorOf, linearOf, openInEditor, SETTINGS } from "./editor.js";
import { linearId, issueStatus, projectSlug, projectStatus, describe, NoLinearKey, STATUS_COLOR } from "./linear.js";

// Settings come from herdr-mods.json in the app folder (see editor.js),
// re-read every SETTINGS_MS. `linear` maps a GitHub owner to its Linear
// workspace slug, "*" for any owner. Linear links and issue-PR lookups only
// happen for mapped owners, so personal repos with names like `plan-1/...`
// stay quiet. No mapping, no Linear links. `editor` picks the editor button's app.
// With a Linear API key in the Keychain, the Linear button shows the issue's
// status (see linear.js).
const SETTINGS_MS = 5000;
// No PR lookup on these: they are merge targets, not PR heads.
const BASE_BRANCHES = new Set(["main", "master", "dev", "develop", "staging", "production"]);
const REPO_TTL = 60_000;
const ISSUE_TTL = 5 * 60_000;
// Linear status: asked again after STATUS_TTL; without a key, checked again after NO_KEY_TTL.
const STATUS_TTL = 2 * 60_000;
const NO_KEY_TTL = 5 * 60_000;
const PROJECT_MISS_TTL = 30 * 60_000; // a project prefix branch with no matching project
// How long a PR lookup stays fresh: running CI changes fast, a merged or
// closed PR not at all, a branch without a PR yet somewhere between.
function prTtl(pr) {
  if (!pr) return 2 * 60_000;
  if (pr.state !== "OPEN") return 10 * 60_000;
  return ciSummary(pr.statusCheckRollup)?.state === "pending" ? 30_000 : 60_000;
}
// Lookups are kept in localStorage (a file that survives restarts and mod
// reloads), so links show at once and refresh behind; written at most every
// SAVE_MS, entries older than CACHE_DAYS or past CACHE_MAX per map dropped.
const CACHE_KEY = "quick-links.cache.v1";
const SAVE_MS = 15_000;
const CACHE_DAYS = 7;
const CACHE_MAX = 200;
// Focus check: a string compare, no programs run. Work only happens on a
// change, or every REFRESH_MS to catch a new or merged PR.
const TICK_MS = 300;
const WT_TTL = 60_000; // worktree counts for the Worktree badge
const WT_CHANGED = "issue-worktree.changed"; // issue-worktree bumps it after create/rename/remove
const REFRESH_MS = 20_000;
const GIT_MS = 10_000; // ↑↓± counts: git status is local, so check often
const icon = (name) => `mods/quick-links/${name}.svg`;
const PR_COLOR = { OPEN: "ansi2", MERGED: "ansi5", CLOSED: "ansi1" };

function parseGitHub(url) {
  const m = url.trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

function openUrl(url) {
  const platform = window()?.platform;
  const [cmd, args] = platform === "macos" ? ["open", [url]]
    : platform === "windows" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  // Always on this computer, even for a space on another machine.
  exec(cmd, args).catch(() => {});
}

async function output(cmd, args, ctx, timeout) {
  try {
    const r = await exec(cmd, args, { cwd: ctx.cwd, on: ctx.machine, timeout });
    return r.code === 0 ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

// Lookups, settings and caches live at module scope: one copy for the top-bar
// block and every pane header (one instance per pane), so each lookup runs once.
const C = {
  repos: new Map(),    // machine|cwd -> { value, at }
  prs: new Map(),      // machine|owner/repo#branch -> { value, at }
  issuePrs: new Map(), // machine|owner#ISSUE-ID -> { value: [pr], at }: open PRs naming the issue, any repo
  trees: new Map(),    // machine|cwd -> { top, linked }: is it a worktree (not the main checkout)
  wtCounts: new Map(), // machine|cwd -> { value: linked worktrees in its repo, at }
  statuses: new Map(), // ISSUE-ID -> { value: { id, title, url, state, type, color } | null, at }
  projects: new Map(), // project slug -> { value: { id: "Project", title, url, state, type, color } | null, at }
  projectPrefixes: [], // herdr-mods.json linear.projectBranchPrefixes: branches that name a Linear project
  noKeyAt: 0,          // when Linear last had no key (or refused it)
  inflight: new Map(), // same keys -> Promise, so one lookup per key
  linear: {},          // from herdr-mods.json
  editor: "Zed",       // the editor's name, for its button
  settingsKey: null,   // last settings read, to rebuild only on change
  settingsBad: false,
  settingsAt: 0,       // when an instance last read them (one read per SETTINGS_MS)
  settingsGen: 0,      // bumped when they change: instances rebuild
  installed: { "issue-worktree": false, "pr-inbox": false, "linear-panel": false }, // companion mods present?
  dirty: false,        // caches changed since the last save
  restored: false,
  git: new Map(),      // machine|cwd -> { value: { ahead, behind, dirty, upstream } | null, at }: ↑↓± counts
};

// ↑ commits not pushed, ↓ commits to pull, ± files not committed; "" when clean.
function gitCounts(g) {
  if (!g) return { text: "", tip: "" };
  const parts = [], tips = [];
  if (g.ahead) { parts.push(`↑${g.ahead}`); tips.push(`${g.ahead} commit${g.ahead === 1 ? "" : "s"} to push`); }
  if (g.behind) { parts.push(`↓${g.behind}`); tips.push(`${g.behind} commit${g.behind === 1 ? "" : "s"} to pull`); }
  if (g.dirty) { parts.push(`±${g.dirty}`); tips.push(`${g.dirty} file${g.dirty === 1 ? "" : "s"} not committed`); }
  if (!g.upstream) tips.push("no upstream branch");
  return { text: parts.join(" "), tip: tips.join(" · ") };
}

export default class QuickLinks extends View {
  init(_props, cx) {
    this.links = [];
    this.key = null;
    this.gen = 0;
    this.at = 0;
    this.px = 0;
    this.hovered = false;
    this.width = Infinity;   // a pane header's width, to drop chips when narrow
    this.agentMark = null;   // latest agent state change seen in this folder
    this.staleBefore = 0;    // lookups older than this count as stale
    if (checking()) return;
    if (!C.restored) { C.restored = true; this.restore(); }
    cx.timer.every(SAVE_MS, () => this.save());
    this.loadSettings(cx);
    cx.timer.every(SETTINGS_MS, (cx) => this.loadSettings(cx));
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
    if (this.header()) return;
    // Key and palette commands (mod.json "palette"; cmd-alt-n in custom-herdr
    // is "quick-links.worktrees"), for the focused terminal's folder.
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand());
        cx.notify();
      }
    });
  }

  command(c) {
    const cwd = focused()?.cwd ?? undefined;
    const link = (test) => this.links.find((l) => test(l.id));
    const open = (l, what) => l ? openUrl(l.page ?? l.url) : notify({ title: `No ${what} for this folder`, level: "info" });
    if (c === "worktrees") this.activate({ dialog: "issue-worktree", cwd });
    else if (c === "new-worktree") {
      if (this.slot("worktrees").has) this.showSlot("worktrees", false);
      else openOverlay({ mod: "issue-worktree", kind: "dialog", width: 460, props: { cwd } });
    } else if (c === "prs") {
      if (this.slot("prs").has) this.showSlot("prs", true);
      else run("mod.open", { name: "pr-inbox" });
    } else if (c === "linear-panel") {
      if (this.slot("linear").has) this.showSlot("linear", true);
      else run("mod.open", { name: "linear-panel" });
    } else if (c === "repo") open(link((id) => id === "repo"), "GitHub repo");
    else if (c === "pr") open(link((id) => id === "pr") ?? link((id) => id.startsWith("pr-issue-")), "pull request");
    else if (c === "linear") open(link((id) => id === "linear"), "Linear issue");
    else if (c === "editor" && cwd) openInEditor(cwd);
  }

  // Settings, and which companion mods are installed: the Worktree and
  // "Merged · clean up" buttons need issue-worktree, the PRs button pr-inbox.
  loadSettings(cx) {
    if (Date.now() - C.settingsAt < SETTINGS_MS - TICK_MS) return; // another instance just did
    C.settingsAt = Date.now();
    cx.spawn(async (cx) => {
      let changed = false;
      for (const name of Object.keys(C.installed)) {
        const here = (await readTextFile(`${appHome()}/mods/${name}/mod.json`).catch(() => null)) !== null;
        if (here !== C.installed[name]) { C.installed[name] = here; changed = true; }
      }
      if (changed) { C.settingsGen++; this.at = 0; this.tick(cx); cx.notify(); }
      let settings;
      try {
        settings = await readSettings();
        C.settingsBad = false;
      } catch (e) {
        if (!C.settingsBad) notify({ title: `${SETTINGS} is invalid`, body: String(e?.message ?? e), level: "error" });
        C.settingsBad = true;
        return;
      }
      const key = JSON.stringify(settings);
      if (key === C.settingsKey) return;
      C.settingsKey = key;
      const linear = linearOf(settings);
      C.linear = linear.workspaces;
      C.projectPrefixes = linear.prefixes;
      C.editor = editorOf(settings).name;
      // The other mods label their editor buttons from this (no polling there).
      if (shared("herdr-mods.editor") !== C.editor) setShared("herdr-mods.editor", C.editor);
      C.settingsGen++; // every instance rebuilds its links with the new settings
      this.at = 0;
      this.tick(cx);
    });
  }

  restore() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}");
      for (const name of ["repos", "prs", "issuePrs", "trees", "statuses", "projects"]) {
        // Project misses aren't restored: asked again at start, so a branch
        // whose project was renamed or newly matched shows up at once.
        for (const [k, v] of c[name] ?? []) if (v && typeof v.at === "number" && (name !== "projects" || v.value)) C[name].set(k, v);
      }
    } catch {}
  }

  save() {
    if (!C.dirty) return;
    C.dirty = false;
    const oldest = Date.now() - CACHE_DAYS * 86400_000;
    const keep = (m) => [...m].filter(([, v]) => v.at > oldest).sort((a, b) => b[1].at - a[1].at).slice(0, CACHE_MAX);
    for (const name of ["repos", "prs", "issuePrs", "trees", "statuses", "projects"]) {
      const kept = keep(C[name]);
      C[name].clear();
      for (const [k, v] of kept) C[name].set(k, v);
    }
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        repos: [...C.repos], prs: [...C.prs], issuePrs: [...C.issuePrs], trees: [...C.trees],
        statuses: [...C.statuses], projects: [...C.projects] }));
    } catch {}
  }

  // The Linear workspace for a repo's owner, from herdr-mods.json.
  slug(repo) {
    return C.linear[repo.owner] ?? C.linear["*"] ?? null;
  }

  block() {
    return props()?.block ?? "quick-links";
  }

  // A pane header (the layout's pane header mod is quick-links): one per pane,
  // its links for that pane's folder and branch. Otherwise the top-bar block.
  header() {
    return props()?.pane != null;
  }

  // Where the links show, from the layout option `links` (custom-herdr): pane
  // headers, or the top bar. Layouts without the option get both.
  shows() {
    const where = layoutOptions().links;
    return this.header() ? where !== "topbar" : where !== "headers";
  }

  context() {
    if (this.header()) {
      const p = panes().find((p) => p.pane === props().pane);
      if (!p?.cwd) return null;
      const machine = spaces().find((s) => s.tabs?.some((t) => t.id === p.tab))?.machine ?? null;
      return { cwd: p.cwd, branch: p.branch ?? null, machine };
    }
    const f = focused();
    if (!f) return undefined; // an overlay or nothing: keep what's shown
    if (!f.cwd) return null;
    const pane = f.pane ? panes().find((p) => p.pane === f.pane) : null;
    const machine = spaces().find((s) => s.id === f.space)?.machine ?? null;
    return { cwd: f.cwd, branch: pane?.branch ?? null, machine };
  }

  tick(cx) {
    // Window minimized, hidden or covered: no git or GitHub lookups until it's back.
    if (window()?.visible === false) return;
    // A pane header with its links in the top bar: no lookups at all.
    if (this.header() && !this.shows()) return this.apply([], cx);
    const ctx = this.context();
    if (ctx === undefined) return;
    const key = ctx ? `${ctx.machine ?? ""}|${ctx.cwd}|${ctx.branch ?? ""}` : "";
    const changed = shared(WT_CHANGED) ?? 0;
    if (changed !== this.wtSeen) { this.wtSeen = changed; C.wtCounts.clear(); this.at = 0; }
    if (C.settingsGen !== this.settingsSeen) { this.settingsSeen = C.settingsGen; this.at = 0; }
    // An agent in this folder finished a turn (it may have pushed or opened a
    // PR): what was looked up before then is stale.
    const mark = ctx && key === this.key ? this.agentChange(ctx) : null;
    if (mark && this.agentMark && mark > this.agentMark) { this.staleBefore = mark; this.at = 0; }
    this.agentMark = mark;
    const now = Date.now();
    if (ctx) { this.gitKey = this.repoKey(ctx); this.maybeGit(ctx, cx); }
    if (key === this.key && now - this.at < REFRESH_MS) return;
    this.key = key;
    this.at = now;
    const gen = ++this.gen;
    if (!ctx) return this.apply([], cx);
    // Whatever the caches know shows at once; lookups fill in after.
    this.apply(this.build(ctx, ctx.branch), cx);
    cx.spawn(async (cx) => {
      const repoKey = this.repoKey(ctx);
      if (!this.fresh(C.repos.get(repoKey), REPO_TTL)) await this.once(repoKey, () => this.lookupRepo(ctx, repoKey));
      const branch = ctx.branch ?? await output("git", ["branch", "--show-current"], ctx, 5000);
      if (gen !== this.gen) return;
      this.apply(this.build(ctx, branch), cx);
      // The Worktree button's badge: how many linked worktrees the repo has.
      if (!ctx.machine && C.repos.get(repoKey)?.value && !this.fresh(C.wtCounts.get(repoKey), WT_TTL)) {
        const out = await output("git", ["worktree", "list", "--porcelain"], ctx, 5000);
        if (gen !== this.gen) return;
        const n = out == null ? null : out.trim().split(/\n\n+/).slice(1).filter((b) => !/^(bare|prunable)/m.test(b)).length;
        C.wtCounts.set(repoKey, { value: n, at: Date.now() });
        this.apply(this.build(ctx, branch), cx);
      }
      const repo = C.repos.get(repoKey)?.value;
      if (!repo || !branch || BASE_BRANCHES.has(branch)) return;
      const linear = this.slug(repo) ? linearId(branch) : null;
      // No issue in the branch, but a project prefix (flight/<project slug>):
      // the Linear project whose URL ends in that slug.
      const project = this.slug(repo) ? projectSlug(branch, C.projectPrefixes) : null;
      if (project && this.wantProject(project)) {
        cx.spawn(async (cx) => {
          await this.once(`project|${project}`, () => this.lookupProject(project));
          if (gen === this.gen) this.apply(this.build(ctx, branch), cx);
        });
      }
      if (linear && this.wantStatus(linear)) {
        cx.spawn(async (cx) => {
          await this.once(`status|${linear}`, () => this.lookupStatus(linear));
          if (gen === this.gen) this.apply(this.build(ctx, branch), cx);
        });
      }
      const prKey = this.prKey(ctx, repo, branch);
      const known = C.prs.get(prKey);
      if (!this.fresh(known, prTtl(known?.value))) await this.once(prKey, () => this.lookupPr(ctx, repo, branch, prKey));
      if (gen !== this.gen) return;
      // No PR for this branch here: look for open PRs that name its Linear
      // issue anywhere in the org (a worktree WEB-140 whose fix is a PR in
      // another repo, on another branch).
      const issue = this.slug(repo) ? linearId(branch) : null;
      const issueKey = issue ? this.issueKey(ctx, repo, issue) : null;
      if (issueKey && !C.prs.get(prKey)?.value && !this.fresh(C.issuePrs.get(issueKey), ISSUE_TTL)) {
        this.apply(this.build(ctx, branch), cx);
        await this.once(issueKey, () => this.lookupIssuePrs(ctx, repo, issue, issueKey));
        if (gen !== this.gen) return;
      }
      // A merged PR on a worktree offers to clean it up: find out if it is one.
      if (C.prs.get(prKey)?.value?.state === "MERGED" && !ctx.machine && !C.trees.has(this.repoKey(ctx))) {
        const out = await output("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"], ctx, 5000);
        const [top, gitDir, common] = (out ?? "").split("\n");
        C.trees.set(this.repoKey(ctx), { top, linked: Boolean(top) && gitDir !== common, at: Date.now() });
        C.dirty = true;
        if (gen !== this.gen) return;
      }
      this.apply(this.build(ctx, branch), cx);
    });
  }

  // The ↑↓± counts for ctx's folder: one `git status`, at most every GIT_MS.
  // Shared by every instance; each redraws when what it shows changes.
  maybeGit(ctx, cx) {
    const k = this.repoKey(ctx);
    const seen = JSON.stringify(C.git.get(k)?.value ?? null);
    if (seen !== this.gitSeen) { this.gitSeen = seen; if (this.header() ? this.shows() : true) cx.notify(); }
    const hit = C.git.get(k);
    if (hit && Date.now() - hit.at < GIT_MS) return;
    cx.spawn(async (cx) => {
      await this.once(`git|${k}`, async () => {
        const out = await output("git", ["status", "--porcelain=v2", "--branch"], ctx, 5000);
        let value = null;
        if (out !== null) {
          const ab = out.match(/^# branch\.ab \+(\d+) -(\d+)$/m);
          value = { ahead: ab ? Number(ab[1]) : 0, behind: ab ? Number(ab[2]) : 0, upstream: Boolean(ab),
            dirty: out.split("\n").filter((l) => /^[12u?] /.test(l)).length };
        }
        C.git.set(k, { value, at: Date.now() });
      });
      const now = JSON.stringify(C.git.get(k)?.value ?? null);
      if (now !== this.gitSeen) { this.gitSeen = now; cx.notify(); }
    });
  }

  fresh(hit, ttl) {
    return hit && Date.now() - hit.at < ttl && hit.at >= this.staleBefore;
  }

  // When an agent working in this folder last stopped (done, idle, or needs you).
  agentChange(ctx) {
    const cwd = new Map(panes().map((p) => [p.pane, p.cwd]));
    let mark = 0;
    for (const a of agents()) if (a.status !== "working" && a.since && cwd.get(a.pane) === ctx.cwd) mark = Math.max(mark, a.since);
    return mark;
  }

  once(key, fn) {
    if (!C.inflight.has(key)) {
      C.inflight.set(key, fn().finally(() => C.inflight.delete(key)));
    }
    return C.inflight.get(key);
  }

  repoKey(ctx) {
    return `${ctx.machine ?? ""}|${ctx.cwd}`;
  }

  prKey(ctx, repo, branch) {
    return `${ctx.machine ?? ""}|${repo.owner}/${repo.repo}#${branch}`;
  }

  async lookupRepo(ctx, key) {
    const url = await output("git", ["remote", "get-url", "origin"], ctx, 5000);
    C.repos.set(key, { value: url ? parseGitHub(url) : null, at: Date.now() });
    C.dirty = true;
  }

  issueKey(ctx, repo, issue) {
    return `${ctx.machine ?? ""}|${repo.owner}#${issue}`;
  }

  // Open PRs in the owner's repos whose title or description names the issue
  // (GitHub's search is fuzzy, so the ID is checked again), newest first, two
  // at most, each with its checks.
  async lookupIssuePrs(ctx, repo, issue, key) {
    const out = await output("gh", ["search", "prs", issue, "--owner", repo.owner, "--state", "open", "--limit", "10",
      "--json", "repository,number,url,isDraft,title,body,updatedAt"], ctx, 15000);
    let found = [];
    try { found = out ? JSON.parse(out) : []; } catch { found = []; }
    const id = new RegExp(`(^|[^A-Za-z0-9])${issue.replace("-", "[-_ ]")}(?![0-9])`, "i");
    const prs = found.filter((p) => id.test(`${p.title}\n${p.body ?? ""}`))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 2);
    const value = await Promise.all(prs.map(async (p) => {
      const checks = await output("gh", ["pr", "view", String(p.number), "--repo", p.repository.nameWithOwner,
        "--json", "statusCheckRollup"], ctx, 15000);
      let rollup = [];
      try { rollup = JSON.parse(checks ?? "{}").statusCheckRollup ?? []; } catch {}
      return { number: p.number, url: p.url, state: "OPEN", isDraft: p.isDraft, title: p.title,
        repo: p.repository.nameWithOwner, statusCheckRollup: rollup };
    }));
    C.issuePrs.set(key, { value, at: Date.now() });
    C.dirty = true;
  }

  // Ask Linear for an issue's status? Not while known to have no key (checked
  // again after a while), and only when the last answer is old.
  wantStatus(issue) {
    if (Date.now() - C.noKeyAt < NO_KEY_TTL) return false;
    return !this.fresh(C.statuses.get(issue), STATUS_TTL);
  }

  // Projects not found are asked again after PROJECT_MISS_TTL.
  wantProject(slug) {
    if (Date.now() - C.noKeyAt < NO_KEY_TTL) return false;
    const hit = C.projects.get(slug);
    return !this.fresh(hit, hit && !hit.value ? PROJECT_MISS_TTL : STATUS_TTL);
  }

  async lookupProject(slug) {
    try {
      const found = await projectStatus([slug]);
      C.projects.set(slug, { value: found[slug] ?? null, at: Date.now() });
      C.dirty = true;
    } catch (e) {
      if (e instanceof NoLinearKey) C.noKeyAt = Date.now();
    }
  }

  async lookupStatus(issue) {
    try {
      const found = await issueStatus([issue]);
      C.statuses.set(issue, { value: found[issue] ?? null, at: Date.now() });
      C.dirty = true;
    } catch (e) {
      if (e instanceof NoLinearKey) C.noKeyAt = Date.now();
    }
  }

  async lookupPr(ctx, repo, branch, key) {
    const out = await output("gh", ["pr", "view", branch, "--repo", `${repo.owner}/${repo.repo}`,
      "--json", "number,url,state,isDraft,title,statusCheckRollup"], ctx, 15000);
    let value = null;
    try { value = out ? JSON.parse(out) : null; } catch { value = null; }
    C.prs.set(key, { value, at: Date.now() });
    C.dirty = true;
  }

  // The web links, then an editor button for the focused terminal's folder
  // (this computer only: a local editor can't open another machine's folder).
  // In a repo, a Worktree button toggles the worktrees panel (or opens the
  // issue-worktree dialog in layouts without one).
  build(ctx, branch) {
    const web = this.webLinks(ctx, branch);
    if (ctx.machine) return web;
    const worktree = web.length && C.installed["issue-worktree"] ? [{ id: "worktree", icon: "worktree", label: "Worktree", dialog: "issue-worktree", cwd: ctx.cwd, badge: C.wtCounts.get(this.repoKey(ctx))?.value ?? null, tip: "New worktree, or open an existing one" }] : [];
    return [...web, ...worktree, { id: "editor", icon: "editor", label: C.editor, path: ctx.cwd, tip: `Open ${ctx.cwd} in ${C.editor}` }];
  }

  // The layout's side-panel slot `id` (a panel-body child): { has, on }.
  slot(id) {
    const find = (n, k) => !n || typeof n !== "object" ? null : n.id === k ? n : (n.children ?? []).reduce((f, c) => f ?? find(c, k), null);
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    const has = Boolean(body?.children?.some((c) => c.id === id));
    return { has, on: has && Boolean(panel) && !panel.hidden && body.active === id };
  }

  // Show (or with toggle, hide again) the side panel on slot `id`.
  showSlot(id, toggle) {
    if (toggle && this.slot(id).on) { run("layout.hide", { id: "panel" }); return; }
    run("layout.select", { stack: "panel-body", child: id });
    run("layout.show", { id: "panel" });
  }

  activate(l) {
    // Worktrees: the layout's "worktrees" panel when it has one (cleanup
    // hands it the row to remove), else the dialog.
    if (l.dialog === "issue-worktree" && this.slot("worktrees").has) {
      if (l.remove) { setShared("issue-worktree.remove", l.remove); this.showSlot("worktrees", false); }
      else this.showSlot("worktrees", true);
    } else if (l.dialog) openOverlay({ mod: l.dialog, kind: "dialog", width: 460, props: { cwd: l.cwd, remove: l.remove } });
    else if (l.path) openInEditor(l.path);
    else openUrl(l.url);
  }

  // Links from what's cached now (stale entries included: a refresh replaces them).
  webLinks(ctx, branch) {
    const repo = C.repos.get(this.repoKey(ctx))?.value;
    if (!repo) return [];
    const links = [{ id: "repo", icon: "github", label: repo.repo,
      url: `https://github.com/${repo.owner}/${repo.repo}`, tip: `${repo.owner}/${repo.repo}` }];
    if (!branch) return links;

    const prLink = (pr, id, label, note = "") => {
      const state = pr.isDraft && pr.state === "OPEN" ? "draft" : pr.state.toLowerCase();
      const ci = pr.state === "OPEN" ? ciSummary(pr.statusCheckRollup) : null;
      const ciTip = ci ? ` · ${CI_WORD[ci.state]}${ci.failed ? `: ${ci.failed.join(", ")} (click opens the failing run)` : ""}` : "";
      return { id, icon: "pr", label, page: pr.url, url: ci?.state === "failing" && ci.url ? ci.url : pr.url,
        color: pr.isDraft ? "dim" : PR_COLOR[pr.state] ?? "muted", dot: ci ? CI_COLOR[ci.state] : null,
        tip: `${state}: ${pr.title}${ciTip}${note}` };
    };
    const slug = this.slug(repo);
    const issue = slug ? linearId(branch) : null;
    const pr = BASE_BRANCHES.has(branch) ? null : C.prs.get(this.prKey(ctx, repo, branch))?.value;
    if (!pr?.url && issue && !BASE_BRANCHES.has(branch)) {
      const here = `${repo.owner}/${repo.repo}`;
      for (const [i, p] of (C.issuePrs.get(this.issueKey(ctx, repo, issue))?.value ?? []).entries()) {
        const short = p.repo === here ? "" : p.repo.split("/")[1];
        links.push(prLink(p, `pr-issue-${i}`, `${short}#${p.number}`, ` · ${p.repo}, found by ${issue}`));
      }
    }
    if (pr?.url) {
      links.push(prLink(pr, "pr", `#${pr.number}`));
      const tree = pr.state === "MERGED" ? C.trees.get(this.repoKey(ctx)) : null;
      if (tree?.linked && C.installed["issue-worktree"]) {
        links.push({ id: "cleanup", icon: "worktree", label: "Merged · clean up", color: "ansi5", dialog: "issue-worktree",
          cwd: ctx.cwd, remove: tree.top, tip: "Remove this worktree, its local branch and its space" });
      }
    }

    const project = !issue && slug ? projectSlug(branch, C.projectPrefixes) : null;
    const p = project ? C.projects.get(project)?.value : null;
    if (p) {
      // A project branch (linear.projectBranchPrefixes): the project's name, the
      // logo in its status color.
      const d = describe(p);
      links.push({ id: "linear", icon: "linear", label: p.title, url: p.url, color: p.color ?? STATUS_COLOR[p.type] ?? "muted",
        note: d.note, noteColor: d.noteColor, tip: d.tip });
    }
    if (issue) {
      // With status: "WEB-140 · In Review", the logo in the status's color; an issue
      // moved to another team shows (and opens) its new ID.
      // Its tooltip: title, assignee, priority, due date, cycle, project; after
      // the label, "!!"/"!" for urgent/high and "overdue"/"due 6 Dec".
      const s = C.statuses.get(issue)?.value;
      const d = describe(s);
      links.push(s
        ? { id: "linear", icon: "linear", label: `${s.id} · ${s.state}`, url: s.url, color: s.color ?? STATUS_COLOR[s.type] ?? "muted",
            note: d.note, noteColor: d.noteColor, tip: `${d.tip}${s.id !== issue ? `\n(was ${issue})` : ""}` }
        : { id: "linear", icon: "linear", label: issue, url: `https://linear.app/${slug}/issue/${issue}`, tip: `Linear ${issue}` });
    }
    return links;
  }

  apply(links, cx) {
    if (JSON.stringify(links) === JSON.stringify(this.links)) return;
    this.links = links;
    cx.notify();
  }

  // Fit the block to its buttons; zero wide when there are none. The block is
  // never hidden: a mod only starts once its block shows, so a hidden block
  // (remembered across restarts) would never come back.
  fit(width) {
    const px = width > 0 ? Math.ceil(width) + 10 : 0;
    if (px === this.px) return;
    this.px = px;
    run("layout.resize", { id: this.block(), px });
  }

  render() {
    return this.header() ? this.renderHeader() : this.renderBar();
  }

  renderBar() {
    const t = theme();
    const stop = (_e, cx) => cx.stop_propagation();
    const wtOn = this.slot("worktrees").on;
    const sheetRow = props()?.sheet === true;
    const button = (l) => h_flex().id(`ql-${l.id}`).h(sheetRow ? 28 : 26).px(sheetRow ? 9 : 8).gap(sheetRow ? 6 : 5).flex_none().items_center().rounded(sheetRow ? 7 : 6)
      .text_size(sheetRow ? 12.5 : 12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .when(l.id === "worktree" && wtOn, (el) => el.bg(t.selected).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click(() => this.activate(l))
      .tooltip(l.tip)
      .child(svg(icon(l.icon)).size(14).text_color(!l.color ? t.muted : l.color.startsWith("#") ? l.color : t[l.color]))
      .child(div().max_w(160).truncate().child(l.label))
      .when(Boolean(l.note), (el) => el.child(div().flex_none().text_size(11).text_color(t[l.noteColor] ?? t.dim).child(l.note)))
      // The repo button carries the focused folder's ↑↓± counts (read at draw time).
      .when(l.id === "repo" && Boolean(gitCounts(C.git.get(this.gitKey)?.value).text), (el) => el.child(div().flex_none().text_size(11)
        .font_family("monospace").text_color(t.dim).child(gitCounts(C.git.get(this.gitKey)?.value).text)))
      .when(Boolean(l.dot), (el) => el.child(div().size(6).rounded(3).flex_none().bg(t[l.dot])))
      .when(l.badge > 0, (el) => el.child(div().px(5).rounded(8).text_size(10.5).bg(t.accent).text_color(t.background).child(String(l.badge))));
    // PRs: toggles the pr-inbox panel (the layout's panel-body child "prs"),
    // with how many PRs wait on your review once that panel has loaded.
    const find = (n, id) => !n || typeof n !== "object" ? null : n.id === id ? n : (n.children ?? []).reduce((f, c) => f ?? find(c, id), null);
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    // In a layout with a "prs" panel child it toggles that panel; otherwise,
    // with pr-inbox installed, it opens it as a dialog.
    const inLayout = Boolean(body?.children?.some((c) => c.id === "prs"));
    const hasPrs = inLayout || C.installed["pr-inbox"];
    const prsOn = inLayout && panel && !panel.hidden && body.active === "prs";
    // github.needs: the GitHub panel's Needs-you count (prinbox.review from older pr-inbox).
    const waiting = shared("github.needs") ?? shared("prinbox.review") ?? 0;
    const prsButton = h_flex().id("ql-prs").h(sheetRow ? 28 : 26).px(sheetRow ? 9 : 8).gap(sheetRow ? 6 : 5).flex_none().items_center().rounded(sheetRow ? 7 : 6).text_size(sheetRow ? 12.5 : 12)
      .bg(prsOn ? t.selected : t.chrome).text_color(prsOn ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click(() => {
        if (!inLayout) run("mod.open", { name: "pr-inbox" });
        else if (prsOn) run("layout.hide", { id: "panel" });
        else { run("layout.select", { stack: "panel-body", child: "prs" }); run("layout.show", { id: "panel" }); }
      })
      .tooltip(waiting ? `${waiting} PR${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} you (yours to act on, reviews asked)` : "GitHub: PRs, issues, Actions")
      .child(svg(icon("github")).size(14)).child("GitHub")
      .when(waiting > 0, (el) => el.child(div().px(5).rounded(8).text_size(10.5).bg(t.accent).text_color(t.background).child(String(waiting))));
    // Linear: toggles the linear-panel panel (slot "linear"), else opens it as
    // a dialog; the badge is its unread notifications (shared("linear.unread")).
    const linSlot = this.slot("linear");
    const hasLinear = linSlot.has || C.installed["linear-panel"];
    const unread = shared("linear.unread") ?? 0;
    const linearButton = h_flex().id("ql-linear-panel").h(sheetRow ? 28 : 26).px(sheetRow ? 9 : 8).gap(sheetRow ? 6 : 5).flex_none().items_center().rounded(sheetRow ? 7 : 6).text_size(sheetRow ? 12.5 : 12)
      .bg(linSlot.on ? t.selected : t.chrome).text_color(linSlot.on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click(() => (linSlot.has ? this.showSlot("linear", true) : run("mod.open", { name: "linear-panel" })))
      .tooltip(unread ? `${unread} unread Linear notification${unread === 1 ? "" : "s"}` : "Linear: your issues, the branch's project, notifications")
      .child(svg(icon("linear")).size(14)).child("Linear")
      .when(unread > 0, (el) => el.child(div().px(5).rounded(8).text_size(10.5).bg(t.accent).text_color(t.background).child(String(unread))));
    // PRs and Worktree together, then the focused branch's links, the editor last
    // (unless the layout puts those in the pane headers).
    const tools = this.links.filter((l) => l.id === "worktree");
    const web = this.shows() ? this.links.filter((l) => l.id !== "worktree") : [];
    // sheet: beside Herdr 0.1.19's sheet tabs, aligned with their Files and
    // Changes buttons (35px tab strip at the bottom of the row), no line under.
    const sheet = props()?.sheet === true;
    return h_flex().id("root").size_full().justify_end().pr(sheet ? 4 : 10).bg(t.chrome)
      .when(sheet, (el) => el.items_end())
      .when(!sheet, (el) => el.items_center().border_b(1).border_color(t.border))
      .child(h_flex().id("ql-content").flex_none().when(sheet, (el) => el.h(35)).when(!sheet, (el) => el.h_full()).gap(3).items_center()
        .on_size_change((size) => this.fit(size.width))
        .when(hasPrs, (el) => el.child(prsButton))
        .when(hasLinear, (el) => el.child(linearButton))
        .children(tools.map(button))
        .when(web.length > 0 && (hasPrs || tools.length > 0), (el) => el.child(div().w(1).h(16).mx(4).bg(t.border)))
        .children(web.map(button)));
  }

  // A pane header: Herdr's sheet-pane header (program icon, name, folder ·
  // branch, agent status, split/zoom/close on hover) plus this pane's links as
  // chips: repo, PR with its CI dot, "Merged · clean up", the Linear issue,
  // the editor. Chips drop as the pane narrows, the PR last.
  renderHeader() {
    const pane = props()?.pane;
    const all = panes();
    const p = all.find((p) => p.pane === pane);
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "terminal";
    const pic = programIcon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const w = this.width;
    const keep = (l) => w >= 620 ? true
      : w >= 460 ? l.id !== "repo" && l.id !== "editor"
      : w >= 340 ? l.id === "pr" || l.id.startsWith("pr-issue-") || l.id === "cleanup"
      : false;
    const chips = this.links.filter((l) => l.id !== "worktree").filter(keep);
    const counts = p.cwd ? gitCounts(C.git.get(`${spaces().find((s) => s.tabs?.some((x) => x.id === p.tab))?.machine ?? ""}|${p.cwd}`)?.value) : { text: "" };
    const iconOnly = (l) => l.id === "repo" || l.id === "editor";
    const chip = (l) => h_flex().id(`qh-${pane}-${l.id}`).h(22).px(iconOnly(l) ? 5 : 7).gap(5).flex_none().items_center().rounded(6)
      .text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.activate(l); })
      .tooltip(l.tip)
      .child(svg(icon(l.icon)).size(13).text_color(!l.color || background ? t.muted : l.color.startsWith("#") ? l.color : t[l.color]))
      .when(!iconOnly(l), (el) => el.child(div().max_w(170).truncate().child(l.label)))
      .when(!iconOnly(l) && Boolean(l.note), (el) => el.child(div().flex_none().text_size(10.5).text_color(background ? t.dim : base[l.noteColor] ?? t.dim).child(l.note)))
      .when(Boolean(l.dot), (el) => el.child(div().size(6).rounded(3).flex_none().bg(base[l.dot])));
    const button = (id, glyph, command, args) => div().id(id).p(3).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(`mods/pane/${glyph}.svg`).size(14));
    return h_flex().id(`pane-head-${pane}`).size_full().px(14).gap(8).items_center()
      .when(!background, (el) => el.bg(t.background))
      .text_size(12.5)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(p.zoomed, (el) => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover((s) => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${all.filter((o) => o.tab === p.tab).length} panes`)))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_shrink_1().min_w(0).truncate().text_color(t.dim).child(p.branch ? `${tilde(p.cwd)} · ${p.branch}` : tilde(p.cwd)))
        .when(Boolean(counts.text), (el) => el.child(div().id(`ph-git-${pane}`).flex_none().font_family("monospace").text_size(11.5)
          .text_color(t.dim).tooltip(counts.tip).child(counts.text))))
      .when(st === "working", (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(chips.length > 0, (el) => el.child(h_flex().flex_none().gap(2).items_center().children(chips.map(chip))))
      .when(this.hovered, (el) => el
        .child(button(`ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(button(`ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(button(`ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(button(`ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}

// From Herdr's sheet-pane (0.1.20): the program's icon, ~ for home, and text
// colors that read on a full-screen program's own background.
function programIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function tilde(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  const linear = (channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = (weight) => "#" + rgb.map((channel) =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}
