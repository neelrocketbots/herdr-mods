// Quick links: GitHub repo, PR and Linear issue for the focused terminal,
// as buttons on the right of the top bar, plus an editor button that opens the
// terminal's folder in your editor. Every link comes from context (the
// terminal's folder, git remote and branch).
// On a worktree whose PR is merged, "Merged · clean up" opens the worktree
// dialog on its Remove. The PR button carries a CI dot (click while failing opens the failing run).
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, HoverCard, Popover } from "gpui-base";
import { exec, focused, panes, spaces, agents, run, theme, checking, props, notify, openOverlay, layoutOptions, shared, setShared, readTextFile, appHome, nextCommand, home } from "herdr";
import { ciSummary, prInfo, parseGitHub, CI_COLOR, CI_WORD, PR_COLOR } from "./ci.js";
import { readSettings, editorOf, linearOf, openInEditor, revealInFinder, SETTINGS } from "./editor.js";
import { linearId, issueStatus, projectSlug, projectStatus, describe, NoLinearKey, STATUS_COLOR } from "./linear.js";
import { panelSlot, showPanel, focusedContext, openUrl, loadJSON, saveJSON, setSharedIfChanged, paused, inside, ago, chip as chipBase } from "./core.js";
import { packPr, checkFacts, prExtra, duration, previewOf, linksFor, hostOf } from "./extras.js";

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
const CACHED = ["repos", "prs", "issuePrs", "trees", "statuses", "projects", "previews"]; // the C maps kept
// Focus check: a string compare, no programs run. Work only happens on a
// change, or every REFRESH_MS to catch a new or merged PR.
const TICK_MS = 300;
const WT_TTL = 60_000; // worktree counts for the Worktree badge
const WT_CHANGED = "issue-worktree.changed"; // issue-worktree bumps it after create/rename/remove
const REFRESH_MS = 20_000;
const GIT_MS = 10_000; // ↑↓± counts: git status is local, so check often
const PREVIEW_TTL = 4 * 60_000; // a PR's preview deployment
const PR_OPEN = "pr-inbox.open";       // pr-inbox opens this PR's detail ({ repo, number, tab, pr, at })
const LINEAR_OPEN = "linear-panel.open"; // linear-panel opens this issue ({ id, at })
const icon = (name) => `mods/quick-links/${name}.svg`;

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
  previews: new Map(), // owner/repo#branch -> { value: { url, env } | null, at }
  links: {},           // herdr-mods.json "links": { "owner/repo": [{ label, url, pin? }] }
  rerun: new Set(),    // PR cache keys with a re-run on its way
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
      C.links = settings?.links && typeof settings.links === "object" && !Array.isArray(settings.links) ? settings.links : {};
      // The other mods label their editor buttons from this (no polling there).
      setSharedIfChanged("herdr-mods.editor", C.editor);
      C.settingsGen++; // every instance rebuilds its links with the new settings
      this.at = 0;
      this.tick(cx);
    });
  }

  restore() {
    try {
      const c = loadJSON(CACHE_KEY, {});
      for (const name of CACHED) {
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
    for (const name of CACHED) {
      const kept = keep(C[name]);
      C[name].clear();
      for (const [k, v] of kept) C[name].set(k, v);
    }
    saveJSON(CACHE_KEY, Object.fromEntries(CACHED.map((name) => [name, [...C[name]]])));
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
    return focusedContext(f);
  }

  tick(cx) {
    // Window minimized, hidden or covered: no git or GitHub lookups until it's back.
    if (paused(this)) return;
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
          await this.once(`project|${project}`, () => this.lookupLinear(C.projects, projectStatus, project));
          if (gen === this.gen) this.apply(this.build(ctx, branch), cx);
        });
      }
      if (linear && this.wantStatus(linear)) {
        cx.spawn(async (cx) => {
          await this.once(`status|${linear}`, () => this.lookupLinear(C.statuses, issueStatus, linear));
          if (gen === this.gen) this.apply(this.build(ctx, branch), cx);
        });
      }
      const prKey = this.prKey(ctx, repo, branch);
      const known = C.prs.get(prKey);
      if (!this.fresh(known, prTtl(known?.value))) await this.once(prKey, () => this.lookupPr(ctx, repo, branch, prKey));
      if (gen !== this.gen) return;
      // The PR's preview deployment (pane headers only), cached PREVIEW_TTL.
      const pr = C.prs.get(prKey)?.value;
      const previewKey = `${repo.owner}/${repo.repo}#${branch}`;
      if (this.header() && pr?.state === "OPEN" && !ctx.machine && !this.fresh(C.previews.get(previewKey), PREVIEW_TTL)) {
        cx.spawn(async (cx) => {
          await this.once(`preview|${previewKey}`, async () => {
            C.previews.set(previewKey, { value: await previewOf(`${repo.owner}/${repo.repo}`, branch, pr.head).catch(() => null), at: Date.now() });
            C.dirty = true;
          });
          if (gen === this.gen) this.apply(this.build(ctx, branch), cx);
        });
      }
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
    // One task per lookup: every copy ticks every 300 ms, and a slow git would
    // otherwise pile up waiting tasks until Herdr's 1024-task limit. The other
    // copies pick up the result through gitSeen above on their next tick.
    if (C.inflight.has(`git|${k}`)) return;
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

  // One Linear issue's or project's status into `map` (C.statuses, C.projects).
  async lookupLinear(map, ask, key) {
    try {
      const found = await ask([key]);
      map.set(key, { value: found[key] ?? null, at: Date.now() });
      C.dirty = true;
    } catch (e) {
      if (e instanceof NoLinearKey) C.noKeyAt = Date.now();
    }
  }

  async lookupPr(ctx, repo, branch, key) {
    const out = await output("gh", ["pr", "view", branch, "--repo", `${repo.owner}/${repo.repo}`,
      "--json", "number,url,state,isDraft,title,statusCheckRollup,baseRefName,headRefOid,reviewDecision,reviews,reviewRequests"], ctx, 15000);
    let value = null;
    try { value = out ? packPr(JSON.parse(out)) : null; } catch { value = null; }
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
    return [...web, ...worktree, { id: "finder", icon: "finder", label: "Finder", path: ctx.cwd, finder: true, tip: `Show ${ctx.cwd} in Finder` },
      { id: "editor", icon: "editor", label: C.editor, path: ctx.cwd, tip: `Open ${ctx.cwd} in ${C.editor}` }];
  }

  // The layout's side-panel slot `id` (a panel-body child): { has, on }.
  slot(id) {
    return panelSlot(id);
  }

  // Show (or with toggle, hide again) the side panel on slot `id`.
  showSlot(id, toggle) {
    if (toggle && this.slot(id).on) { run("layout.hide", { id: "panel" }); return; }
    showPanel(id);
  }

  activate(l) {
    // Worktrees: the layout's "worktrees" panel when it has one (cleanup
    // hands it the row to remove), else the dialog.
    if (l.dialog === "issue-worktree" && this.slot("worktrees").has) {
      if (l.remove) { setShared("issue-worktree.remove", l.remove); this.showSlot("worktrees", false); }
      else this.showSlot("worktrees", true);
    } else if (l.dialog) openOverlay({ mod: l.dialog, kind: "dialog", width: 460, props: { cwd: l.cwd, remove: l.remove } });
    else if (l.finder) revealInFinder(l.path);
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

    const prLink = (pr, id, label, note = "", prRepo, cache) => {
      const { word: state, ci, url } = prInfo(pr);
      const ciTip = ci ? ` · ${CI_WORD[ci.state]}${ci.failed ? `: ${ci.failed.join(", ")} (click opens the failing run)` : ""}` : "";
      return { id, icon: "pr", label, page: pr.url, url,
        color: pr.isDraft ? "dim" : PR_COLOR[pr.state] ?? "muted", dot: ci ? CI_COLOR[ci.state] : null,
        tip: `${state}: ${pr.title}${ciTip}${note}`,
        // Pane headers: the words after #n, the hover card's PR, where it lives.
        extra: prExtra(pr), pr, repo: prRepo, cache, failing: ci?.state === "failing" };
    };
    const slug = this.slug(repo);
    const issue = slug ? linearId(branch) : null;
    const pr = BASE_BRANCHES.has(branch) ? null : C.prs.get(this.prKey(ctx, repo, branch))?.value;
    if (!pr?.url && issue && !BASE_BRANCHES.has(branch)) {
      const here = `${repo.owner}/${repo.repo}`;
      for (const [i, p] of (C.issuePrs.get(this.issueKey(ctx, repo, issue))?.value ?? []).entries()) {
        const short = p.repo === here ? "" : p.repo.split("/")[1];
        links.push(prLink(p, `pr-issue-${i}`, `${short}#${p.number}`, ` · ${p.repo}, found by ${issue}`, p.repo, ["issuePrs", this.issueKey(ctx, repo, issue)]));
      }
    }
    if (pr?.url) {
      links.push(prLink(pr, "pr", `#${pr.number}`, "", `${repo.owner}/${repo.repo}`, ["prs", this.prKey(ctx, repo, branch)]));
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
            note: d.note, noteColor: d.noteColor, tip: `${d.tip}${s.id !== issue ? `\n(was ${issue})` : ""}`, issueId: s.id, issue: s }
        : { id: "linear", icon: "linear", label: issue, url: `https://linear.app/${slug}/issue/${issue}`, tip: `Linear ${issue}`, issueId: issue });
    }
    // Pane headers only: the open PR's preview deployment and your links
    // (herdr-mods.json "links"). Pinned links are chips; the rest, and the
    // preview, are also in the ⋯ menu.
    const here = `${repo.owner}/${repo.repo}`;
    const preview = pr?.state === "OPEN" ? C.previews.get(`${here}#${branch}`)?.value : null;
    if (preview?.url) links.push({ id: "preview", glyph: "◆", color: "ansi5", label: "Preview", url: preview.url, headerOnly: true,
      tip: `Preview deploy for #${pr.number}${preview.env ? ` (${preview.env})` : ""}\n${preview.url}` });
    for (const [i, l] of linksFor(C.links, here, branch).entries()) {
      links.push({ id: `mine-${i}`, glyph: "◇", label: l.label, url: l.url, pin: l.pin, headerOnly: true, tip: `${l.label}\n${l.url}` });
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

  // A PR chip in a pane header: its detail in the GitHub panel (pr-inbox
  // takes shared PR_OPEN), the Checks tab while CI fails. No panel slot
  // (dialog layouts): the browser, as before.
  openPr(l) {
    if (!this.slot("prs").has) return openUrl(l.url);
    const pr = l.pr;
    setShared(PR_OPEN, { repo: l.repo, number: pr.number, tab: l.failing ? "checks" : "summary", at: Date.now(),
      pr: { title: pr.title, url: pr.url, state: pr.state, draft: Boolean(pr.isDraft), base: pr.base ?? null } });
    showPanel("prs");
  }

  // The Linear chip: the issue in the Linear panel (linear-panel takes
  // shared LINEAR_OPEN); a project, or no panel slot: the browser.
  openLinear(l) {
    if (!l.issueId || !this.slot("linear").has) return openUrl(l.url);
    setShared(LINEAR_OPEN, { id: l.issueId, at: Date.now() });
    showPanel("linear");
  }

  // Re-run the failed jobs of each failing GitHub Actions run on the PR
  // (`gh run rerun <id> --failed`), then look the PR up again.
  rerun(l, cx) {
    const runs = checkFacts(l.pr.statusCheckRollup).runs;
    const [map, key] = l.cache ?? [];
    if (!runs.length || C.rerun.has(key)) return;
    C.rerun.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      const errors = [];
      for (const id of runs) {
        try {
          const r = await exec("gh", ["run", "rerun", id, "--failed", "-R", l.repo], { timeout: 30000 });
          if (r.code !== 0) errors.push(r.stderr.trim() || `gh run rerun ${id} failed`);
        } catch (e) { errors.push(String(e?.message ?? e)); }
      }
      C.rerun.delete(key);
      notify(errors.length ? { title: `Couldn't re-run #${l.pr.number}'s failed jobs`, body: errors[0], level: "error" }
        : { title: `Re-running #${l.pr.number}'s failed jobs`, body: `${runs.length} workflow run${runs.length === 1 ? "" : "s"}`, level: "info" });
      const hit = map && C[map].get(key);
      if (hit) hit.at = 0;
      this.at = 0;
      this.tick(cx);
      cx.notify();
    });
  }

  render() {
    return this.header() ? this.renderHeader() : this.renderBar();
  }

  // A pane header's chips, in order: repo, the running ones (dev server,
  // preview, pinned links), PR, clean up, Linear, Finder, editor, ⋯. Each
  // gets a mode for the pane's width: "full", "icon", "short" (the PR's #n
  // and CI dot), or is dropped. Icon-only comes first, the PR chip goes last.
  headerChips(p, machine) {
    const w = this.width;
    const level = w >= 760 ? 4 : w >= 620 ? 3 : w >= 460 ? 2 : w >= 340 ? 1 : 0;
    if (!level) return [];
    const t = theme();
    const links = this.links.filter((l) => l.id !== "worktree");
    const preview = links.find((l) => l.id === "preview");
    const mine = links.filter((l) => l.id.startsWith("mine-"));
    const rest = links.filter((l) => l.id !== "preview" && !l.id.startsWith("mine-"));
    const running = [];
    if (preview) running.push(preview);
    running.push(...mine.filter((l) => l.pin));
    const out = [...rest.filter((l) => l.id === "repo"), ...running, ...rest.filter((l) => l.id !== "repo")];
    // ⋯: the repo's links (preview and yours), then the settings file.
    const items = [];
    if (preview || mine.length) {
      items.push({ head: `${links.find((l) => l.id === "repo")?.label ?? "Repo"} links` });
      if (preview) items.push({ glyph: "◆", color: t.ansi5, label: "Preview deploy", sub: hostOf(preview.url), on: () => openUrl(preview.url) });
      for (const l of mine) items.push({ glyph: l.pin ? "◇" : "↗", color: t.muted, label: l.label, sub: hostOf(l.url), on: () => openUrl(l.url) });
    }
    if (items.length) {
      items.push("-", { glyph: "✎", color: t.muted, label: `Edit links in ${SETTINGS}`, on: () => openInEditor(`${appHome()}/${SETTINGS}`) });
      out.push({ id: "more", items });
    }
    const isPr = (l) => l.id === "pr" || l.id.startsWith("pr-issue-") || l.id === "cleanup";
    const fixedIcon = (l) => l.id === "repo" || l.id === "editor" || l.id === "finder" || l.id === "more";
    const squeezed = (l) => l.id === "linear" || l.id === "preview" || l.id.startsWith("mine-");
    const modeOf = (l) => level === 1 ? (isPr(l) ? "short" : null)
      : level === 2 ? (l.id === "repo" || l.id === "editor" || l.id === "finder" ? null : isPr(l) ? "full" : "icon")
      : fixedIcon(l) || (level === 3 && squeezed(l)) ? "icon" : "full";
    return out.map((l) => ({ ...l, mode: modeOf(l) })).filter((l) => l.mode).map((l) => {
      if (l.pr) return { ...l, card: this.prCard(t, p.pane, l), click: () => this.openPr(l) };
      if (l.id === "linear" && l.issueId) return { ...l, card: l.issue ? this.linearCard(t, p.pane, l) : null, click: () => this.openLinear(l) };
      return l;
    });
  }

  // Hover cards: the base theme (they float above any program's colors).
  card(t, id) {
    return v_flex().id(id).w(340).p(12).gap(9).rounded(10).bg(t.popover ?? t.raised).border_1().border_color(t.border).shadow_lg()
      .text_size(12).text_color(t.foreground).on_mouse_down("left", (_e, cx) => cx.stop_propagation());
  }

  cardButton(t, id, label, onClick, { solid = false, tip = null } = {}) {
    return div().id(id).flex_none().h(24).px(9).flex().items_center().rounded(6).text_size(11.5).cursor_pointer()
      .when(solid, (el) => el.bg(t.accent).text_color(t.background).font_medium().hover((s) => s.opacity(0.9)))
      .when(!solid, (el) => el.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(label);
  }

  pill(t, text, color) {
    return div().flex_none().h(18).px(6).flex().items_center().rounded(5).bg(color + "26").text_size(10.5).font_semibold().text_color(color).child(text);
  }

  // The PR chip's card: state, #n → base, title, failing checks (or "14
  // checks passed"), verdicts and reviews asked; Open in GitHub panel,
  // Re-run failed, ↗.
  prCard(t, pane, l) {
    const pr = l.pr, c = checkFacts(pr.statusCheckRollup), open = pr.state === "OPEN";
    const [word, color] = open ? (pr.isDraft ? ["Draft", t.dim] : ["Open", t.ansi2]) : pr.state === "MERGED" ? ["Merged", t.ansi5] : ["Closed", t.ansi1];
    const line = (glyph, gc, text, right) => h_flex().gap(7).items_center()
      .child(div().flex_none().w(12).text_color(gc).child(glyph))
      .child(div().flex_1().min_w(0).truncate().child(text))
      .when(Boolean(right), (el) => el.child(div().flex_none().text_size(11).font_family("monospace").text_color(t.dim).child(right)));
    const checks = [];
    if (open && c.total) {
      for (const f of c.failed.slice(0, 4)) checks.push(line("✕", t.ansi1, f.workflow && f.workflow !== f.name ? `${f.workflow} · ${f.name}` : f.name, duration(f.secs)));
      if (c.failed.length > 4) checks.push(line("", t.dim, `${c.failed.length - 4} more failing`));
      if (c.pending) checks.push(line("◌", t.ansi3, `${c.pending} running`));
      if (c.passed) checks.push(line("✓", t.ansi2, c.failed.length || c.pending ? `${c.passed} other check${c.passed === 1 ? "" : "s"} passed` : `${c.passed} check${c.passed === 1 ? "" : "s"} passed`));
    } else if (open) checks.push(line("○", t.dim, "No checks"));
    const reviews = [];
    for (const v of pr.verdicts ?? []) {
      if (v.state === "APPROVED") reviews.push(line("✓", t.ansi2, `${v.who} approved`, ago(v.at)));
      else if (v.state === "CHANGES_REQUESTED") reviews.push(line("✎", t.ansi1, `${v.who} requested changes`, ago(v.at)));
      else reviews.push(line("○", t.dim, `${v.who} commented`, ago(v.at)));
    }
    for (const who of pr.asked ?? []) reviews.push(line("○", t.dim, `${who} asked to review`));
    const busy = C.rerun.has(l.cache?.[1]);
    const rule = () => div().h(1).bg(t.border);
    return this.card(t, `qh-prc-${pane}-${l.id}`)
      .child(h_flex().gap(8).items_center().child(this.pill(t, word, color))
        .child(div().flex_1().min_w(0).truncate().font_family("monospace").text_size(11.5).text_color(t.muted)
          .child(`${l.label}${pr.base ? ` → ${pr.base}` : ""}`)))
      .child(div().text_size(13).font_medium().child(pr.title ?? ""))
      .when(checks.length > 0, (el) => el.child(rule()).child(v_flex().gap(5).children(checks)))
      .when(reviews.length > 0, (el) => el.child(rule()).child(v_flex().gap(5).children(reviews)))
      .child(h_flex().pt(2).gap(6).items_center()
        .when(this.slot("prs").has, (el) => el.child(this.cardButton(t, `qh-prc-open-${pane}-${l.id}`, "Open in GitHub panel", () => this.openPr(l), { solid: true })))
        .when(open && c.runs.length > 0, (el) => el.child(this.cardButton(t, `qh-prc-rerun-${pane}-${l.id}`, busy ? "Re-running…" : "Re-run failed",
          (cx) => this.rerun(l, cx), { tip: `gh run rerun --failed on ${c.runs.length} workflow run${c.runs.length === 1 ? "" : "s"}` })))
        .child(div().flex_1())
        .child(this.cardButton(t, `qh-prc-gh-${pane}-${l.id}`, "↗", () => openUrl(pr.url), { tip: "Open on GitHub" })));
  }

  // The Linear chip's card: status, priority, assignee, title; Open in Linear panel, ↗.
  linearCard(t, pane, l) {
    const s = l.issue;
    const color = s.color ?? t[STATUS_COLOR[s.type]] ?? t.muted;
    const meta = [s.priority > 0 ? s.priorityLabel : null, s.assignee ?? "Unassigned"].filter(Boolean).join(" · ");
    const more = [s.project, s.cycle ? `Cycle ${s.cycle.number}` : null, s.due ? `due ${s.due}` : null].filter(Boolean).join(" · ");
    return this.card(t, `qh-lc-${pane}`)
      .child(h_flex().gap(8).items_center().child(this.pill(t, s.state, color))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(meta))
        .child(div().flex_none().font_family("monospace").text_size(11.5).text_color(t.dim).child(s.id)))
      .child(div().text_size(13).font_medium().child(s.title ?? ""))
      .when(Boolean(more), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(more)))
      .child(h_flex().pt(2).gap(6).items_center()
        .when(this.slot("linear").has, (el) => el.child(this.cardButton(t, `qh-lc-open-${pane}`, "Open in Linear panel", () => this.openLinear(l), { solid: true })))
        .child(div().flex_1())
        .child(this.cardButton(t, `qh-lc-web-${pane}`, "↗", () => openUrl(s.url), { tip: "Open in Linear" })));
  }

  // ⋯: a menu of the repo's links (a Popover).
  moreMenu(t, base, pane, items) {
    const id = `qh-more-${pane}`;
    return Popover.new(id).anchor("top_right").open(this.menuOpen === true)
      .on_open_change((open, cx) => { this.menuOpen = open; cx.notify(); })
      .trigger(chipBase(t, `${id}-t`).px(6).when(this.menuOpen === true, (el) => el.bg(t.hover).text_color(t.foreground))
        .tooltip("Links").child("⋯"))
      .content(v_flex().w(290).p(6).gap(1).rounded(10).bg(base.popover ?? base.raised).border_1().border_color(base.border).shadow_lg()
        .text_size(12.5).text_color(base.foreground)
        .children(items.map((it, i) => it === "-" ? div().h(1).mx(6).my(4).bg(base.border)
          : it.head ? div().px(10).pt(6).pb(2).text_size(11).font_semibold().text_color(base.dim).child(it.head)
          : h_flex().id(`${id}-i${i}`).px(10).py(6).gap(8).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(base.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); this.menuOpen = false; it.on(); cx.notify(); })
            .child(div().flex_none().w(12).text_size(11).text_color(it.color).child(it.glyph))
            .child(div().flex_1().min_w(0).truncate().child(it.label))
            .when(Boolean(it.sub), (el) => el.child(div().flex_none().max_w(140).truncate().text_size(11.5).text_color(base.dim).child(it.sub))))));
  }

  renderBar() {
    const t = theme();
    const stop = (_e, cx) => cx.stop_propagation();
    const wtOn = this.slot("worktrees").on;
    const sheetRow = props()?.sheet === true;
    const base = (id) => h_flex().id(id).h(sheetRow ? 28 : 26).px(sheetRow ? 9 : 8).gap(sheetRow ? 6 : 5).flex_none().items_center().rounded(sheetRow ? 7 : 6)
      .text_size(sheetRow ? 12.5 : 12).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop);
    const badge = (n) => div().px(5).rounded(8).text_size(10.5).bg(t.accent).text_color(t.background).child(String(n));
    const button = (l) => base(`ql-${l.id}`).text_color(t.muted)
      .when(l.id === "worktree" && wtOn, (el) => el.bg(t.selected).text_color(t.foreground))
      .on_click(() => this.activate(l))
      .tooltip(l.tip)
      .child(svg(icon(l.icon)).size(14).text_color(!l.color ? t.muted : l.color.startsWith("#") ? l.color : t[l.color]))
      .child(div().max_w(160).truncate().child(l.label))
      .when(Boolean(l.note), (el) => el.child(div().flex_none().text_size(11).text_color(t[l.noteColor] ?? t.dim).child(l.note)))
      // The repo button carries the focused folder's ↑↓± counts (read at draw time).
      .when(l.id === "repo" && Boolean(gitCounts(C.git.get(this.gitKey)?.value).text), (el) => el.child(div().flex_none().text_size(11)
        .font_family("monospace").text_color(t.dim).child(gitCounts(C.git.get(this.gitKey)?.value).text)))
      .when(Boolean(l.dot), (el) => el.child(div().size(6).rounded(3).flex_none().bg(t[l.dot])))
      .when(l.badge > 0, (el) => el.child(badge(l.badge)));
    // GitHub and Linear: in a layout with their panel-body child ("prs",
    // "linear") they toggle that panel; otherwise, with the mod (pr-inbox,
    // linear-panel) installed, they open it as a dialog. null: neither.
    const panelButton = (id, slotId, mod, iconName, label, n, tip) => {
      const slot = this.slot(slotId);
      if (!slot.has && !C.installed[mod]) return null;
      return base(id).bg(slot.on ? t.selected : t.chrome).text_color(slot.on ? t.foreground : t.muted)
        .on_click(() => (slot.has ? this.showSlot(slotId, true) : run("mod.open", { name: mod })))
        .tooltip(tip)
        .child(svg(icon(iconName)).size(14)).child(label)
        .when(n > 0, (el) => el.child(badge(n)));
    };
    // github.needs: the GitHub panel's Needs-you count (prinbox.review from older pr-inbox).
    const waiting = shared("github.needs") ?? shared("prinbox.review") ?? 0;
    const prsButton = panelButton("ql-prs", "prs", "pr-inbox", "github", "GitHub", waiting,
      waiting ? `${waiting} PR${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} you (yours to act on, reviews asked)` : "GitHub: PRs, issues, Actions");
    // The Linear badge is its unread notifications (shared("linear.unread")).
    const unread = shared("linear.unread") ?? 0;
    const linearButton = panelButton("ql-linear-panel", "linear", "linear-panel", "linear", "Linear", unread,
      unread ? `${unread} unread Linear notification${unread === 1 ? "" : "s"}` : "Linear: your issues, the branch's project, notifications");
    // Worktree first (beside Herdr's Files and Changes), a rule, GitHub and
    // Linear, then the focused branch's links, the editor last (unless the
    // layout puts those in the pane headers).
    const rule = () => div().w(1).h(16).mx(4).flex_none().bg(t.border);
    const tools = this.links.filter((l) => l.id === "worktree");
    const web = this.shows() ? this.links.filter((l) => l.id !== "worktree" && !l.headerOnly) : [];
    // sheet: beside Herdr 0.1.19's sheet tabs, aligned with their Files and
    // Changes buttons (35px tab strip at the bottom of the row), no line under.
    const sheet = props()?.sheet === true;
    return h_flex().id("root").size_full().justify_end().pr(sheet ? 4 : 10).bg(t.chrome)
      .when(sheet, (el) => el.items_end())
      .when(!sheet, (el) => el.items_center().border_b(1).border_color(t.border))
      .child(h_flex().id("ql-content").flex_none().when(sheet, (el) => el.h(35)).when(!sheet, (el) => el.h_full()).gap(3).items_center()
        .on_size_change((size) => this.fit(size.width))
        .children(tools.map(button))
        .when(tools.length > 0 && Boolean(prsButton || linearButton), (el) => el.child(rule()))
        .when(Boolean(prsButton), (el) => el.child(prsButton))
        .when(Boolean(linearButton), (el) => el.child(linearButton))
        .when(web.length > 0 && (Boolean(prsButton || linearButton) || tools.length > 0), (el) => el.child(rule()))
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
    const machine = spaces().find((s) => s.tabs?.some((x) => x.id === p.tab))?.machine ?? null;
    const counts = p.cwd ? gitCounts(C.git.get(`${machine ?? ""}|${p.cwd}`)?.value) : { text: "" };
    const chips = this.headerChips(p, machine);
    const ink = (c) => !c || background ? t.muted : c.startsWith("#") ? c : t[c] ?? t.muted;
    const chip = (l) => {
      if (l.id === "more") return this.moreMenu(t, base, pane, l.items);
      const mode = l.mode, icons = mode === "icon";
      let el = chipBase(t, `qh-${pane}-${l.id}`).when(icons, (el) => el.px(5))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); l.click ? l.click(cx) : this.activate(l); })
        .when(!l.card, (el) => el.tooltip(l.tip))
        .child(l.glyph ? div().flex_none().text_size(l.glyph === "●" ? 9 : 11).text_color(ink(l.color)).child(l.glyph)
          : svg(icon(l.icon)).size(13).text_color(ink(l.color)))
        .when(!icons && Boolean(l.label), (el) => el.child(div().max_w(170).truncate().child(l.label)))
        .when(!icons && Boolean(l.note), (el) => el.child(div().flex_none().text_size(10.5).text_color(background ? t.dim : base[l.noteColor] ?? t.dim).child(l.note)))
        // PR: "✕ 1/14 · changes" in full, else the CI dot.
        .when(mode === "full" && Boolean(l.extra), (el) => el.child(div().flex_none().text_size(11).text_color(background ? t.dim : base[l.extra.color] ?? t.dim).child(l.extra.text)))
        .when(Boolean(l.dot) && !(mode === "full" && l.extra), (el) => el.child(div().size(6).rounded(3).flex_none().bg(base[l.dot])));
      if (l.card) el = HoverCard.new(`qh-card-${pane}-${l.id}`).anchor("top_right").open_delay(450).close_delay(250).trigger(el).content(l.card);
      return el;
    };
    const button = (id, glyph, command, args) => div().id(id).p(3).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); run(command, args); })
      .child(svg(`mods/pane/${glyph}.svg`).size(14));
    return h_flex().id(`pane-head-${pane}`).size_full().px(14).gap(8).items_center().overflow_hidden()
      .when(!background, (el) => el.bg(t.background))
      .text_size(12.5)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
      .child(div().min_w(0).truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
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
