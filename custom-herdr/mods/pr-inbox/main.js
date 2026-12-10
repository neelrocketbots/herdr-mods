// GitHub panel (mod pr-inbox): a side panel (the layout's "prs" slot, opened by
// the top bar's GitHub button), or a dialog (`mod.open:pr-inbox`, cmd-alt-p) in
// layouts without that slot. Lists come from `gh api graphql` with gh's own
// login; a PR's detail and the actions (merge, ready, draft, close, re-run,
// viewed, reply, resolve, check out) go through gh and git (gh.js).
//
//   PRs      Needs you: your PRs that need you (CI failing, changes requested,
//            unresolved threads, ready to merge) and review requests; the
//            rest of yours folded. Review: requests with size, re-review
//            (pushed after your review) and the team asked. Mine: all yours.
//            Done: yours merged or closed in the last 14 days (loaded when
//            that tab opens). A sort menu beside the filter: Default,
//            Recently updated, Blocked on me, Largest.
//   Issues   open issues assigned to you, mentioning you, or opened by you,
//            with labels and the PRs that close them.
//   Actions  Runs: GitHub Actions runs on your open PRs, failing first (with
//            the failed checks), running (jobs done / total), passed folded.
//            Alerts: open Dependabot alerts in the repos of your PRs, by
//            severity (loaded when that tab opens).
//
// PR rows: state icon (conflict dot), review and CI badges, labels, size;
// hovered, quick Merge (your ready PRs), Check out and Copy link. Click a PR:
// its detail (detail.js) replaces the list; ← PRs goes back. Refreshes every
// 3 minutes while shown (and on opening when over a minute old), every 10
// while hidden, for the top bar's count; never while the window is hidden.
// Results are kept in localStorage.
// Publishes the Needs-you count as shared("github.needs") for the top bar.

import { View, div, svg } from "gpui-kit";
import { h_flex, InputState } from "gpui-base";
import { exec, run, theme, spaces, checking, props, nextCommand, shared } from "herdr";
import { panelSlot, showPanel, registerPanel, openUrl, ago, loadJSON, saveJSON, setSharedIfChanged, paused, resumeDue,
  panelFrame, panelHeader, panelTitle, refreshControls, scrollList, foldHeader, row, makeFilters, filterFor, filterBox, matches, copyButton } from "./core.js";
import { ROLLUP, ciCounts, graphql, DETAIL_QUERY, packDetail, patches, repoSettings, methodLabel, checkout, markViewed, replyThread } from "./gh.js";
import { detailBody, sheet, menu, button, ciBadge, reviewBadge, prState, STATE_ICON, stateColor, mono, short } from "./detail.js";

const PR_FIELDS = `number title url state isDraft updatedAt headRefName baseRefName isCrossRepository reviewDecision mergeable additions deletions
  repository { nameWithOwner } author { login } labels(first: 4) { nodes { name color } }`;
const ISSUE_FIELDS = `number title url updatedAt repository { nameWithOwner } author { login }
  labels(first: 5) { nodes { name color } } closedByPullRequestsReferences(first: 3) { nodes { number url } }`;
const QUERY = `query {
  viewer { login }
  mine: search(query: "is:pr is:open archived:false author:@me", type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS}
    reviewThreads(first: 50) { nodes { isResolved } }
    commits(last: 1) { nodes { commit { ${ROLLUP} } } } } } }
  review: search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS}
    reviewRequests(first: 10) { nodes { requestedReviewer { ... on Team { name } ... on User { login } } } }
    reviews(last: 30) { nodes { author { login } submittedAt } }
    commits(last: 1) { nodes { commit { committedDate ${ROLLUP} } } } } } }
  assigned: search(query: "is:issue is:open archived:false assignee:@me", type: ISSUE, first: 30) { nodes { ... on Issue { ${ISSUE_FIELDS} } } }
  mentioned: search(query: "is:issue is:open archived:false mentions:@me -assignee:@me", type: ISSUE, first: 30) { nodes { ... on Issue { ${ISSUE_FIELDS} } } }
  created: search(query: "is:issue is:open archived:false author:@me", type: ISSUE, first: 30) { nodes { ... on Issue { ${ISSUE_FIELDS} } } }
}`;
// Actions runs on your open PRs: GitHub Actions' check suites only (app 15368).
// Its own request: with the one above, GitHub answers 502 (too costly).
const RUNS_QUERY = `query { mine: search(query: "is:pr is:open archived:false author:@me", type: ISSUE, first: 30) { nodes { ... on PullRequest {
  number repository { nameWithOwner } commits(last: 1) { nodes { commit {
    checkSuites(first: 15, filterBy: { appId: 15368 }) { nodes { status conclusion updatedAt workflowRun { url createdAt workflow { name } }
      checkRuns(first: 20) { totalCount nodes { name status conclusion } } } } } } } } } } }`;
// Done: your PRs merged or closed in the last DONE_DAYS; its own small request.
const DONE_DAYS = 14;
const doneQuery = (since) => `query { done: search(query: "is:pr is:closed archived:false author:@me closed:>=${since} sort:updated-desc", type: ISSUE, first: 50) {
  nodes { ... on PullRequest { ${PR_FIELDS} closedAt mergedAt commits(last: 1) { nodes { commit { ${ROLLUP} } } } } } } }`;
const alertsQuery = (repos) => `query { ${repos.map((r, i) => {
  const [owner, name] = r.split("/");
  return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { nameWithOwner
    vulnerabilityAlerts(first: 50, states: OPEN) { totalCount nodes { number createdAt
      securityVulnerability { severity package { name ecosystem } firstPatchedVersion { identifier } advisory { summary } }
      dependabotUpdate { pullRequest { number url } } } } }`;
}).join("\n")} }`;

const SHOWN_MS = 3 * 60_000;
const HIDDEN_MS = 10 * 60_000;
const OPENED_MS = 60_000;
const ALERTS_MS = 15 * 60_000;
const DONE_MS = 10 * 60_000;
const DETAIL_MS = 60_000;
const CACHE_KEY = "pr-inbox.cache.v3";
const VIEW_KEY = "pr-inbox.view";
const ROOTS_KEY = "pr-inbox.clones";
const NEEDS_KEY = "github.needs";
const STALE_DAYS = 30;
const BOTS = new Set(["github-actions", "dependabot", "renovate", "crowdin", "snyk-bot"]);
const isBot = (login) => !login || login.endsWith("[bot]") || BOTS.has(login);
const stale = (x) => Date.now() - Date.parse(x.updated) > STALE_DAYS * 86400_000;
const CI = { SUCCESS: ["ansi2", "CI passing"], FAILURE: ["ansi1", "CI failing"], ERROR: ["ansi1", "CI error"],
  PENDING: ["ansi3", "CI running"], EXPECTED: ["ansi3", "CI waiting"] };
const SEVERITY = [["CRITICAL", "Critical", "ansi1"], ["HIGH", "High", "ansi1"], ["MODERATE", "Moderate", "ansi3"], ["LOW", "Low", "dim"]];
const SUBS = { prs: [["needs", "Needs you"], ["review", "Review"], ["mine", "Mine"], ["done", "Done"]],
  issues: [["assigned", "Assigned"], ["mentioned", "Mentioned"], ["created", "Created"]],
  actions: [["runs", "Runs"], ["alerts", "Alerts"]] };
const SORTS = [["default", "Default"], ["updated", "Recently updated"], ["blocked", "Blocked on me"], ["largest", "Largest"]];
// Each sub-tab's filter placeholder.
const PLACEHOLDER = { needs: "Filter PRs that need you", review: "Filter PRs waiting on your review", mine: "Filter your PRs by title, repo or branch",
  done: "Filter your merged and closed PRs",
  assigned: "Filter issues assigned to you", mentioned: "Filter issues that mention you", created: "Filter issues you opened",
  runs: "Filter runs by workflow, branch or repo", alerts: "Filter alerts by package, summary or repo" };
const FAILED = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"]);
const OPEN_KEY = "pr-inbox.open"; // quick-links: open this PR's detail (takeHandOff)
const DETAIL_TABS = new Set(["summary", "files", "checks", "timeline"]);

// GitHub's answers -> plain rows.
function packPr(n, me) {
  const commit = n.commits?.nodes?.[0]?.commit;
  const pr = { repo: n.repository.nameWithOwner, number: n.number, title: n.title, url: n.url, draft: n.isDraft, state: n.state ?? "OPEN",
    updated: n.updatedAt, branch: n.headRefName, base: n.baseRefName ?? null, cross: Boolean(n.isCrossRepository),
    decision: n.reviewDecision, mergeable: n.mergeable, add: n.additions ?? 0, del: n.deletions ?? 0, author: n.author?.login ?? null,
    ci: commit?.statusCheckRollup?.state ?? null, checks: ciCounts(commit?.statusCheckRollup),
    labels: (n.labels?.nodes ?? []).map((l) => ({ name: l.name, color: `#${l.color}` })) };
  if (n.closedAt) { pr.closed = n.closedAt; pr.merged = n.mergedAt ?? null; }
  if (n.reviewThreads) pr.threads = n.reviewThreads.nodes.filter((t) => !t.isResolved).length;
  if (n.reviewRequests) {
    const asked = n.reviewRequests.nodes.map((r) => r.requestedReviewer).filter(Boolean);
    pr.team = asked.some((r) => r.login === me) ? null : asked.find((r) => r.name)?.name ?? null;
    const mine = (n.reviews?.nodes ?? []).filter((r) => r.author?.login === me).map((r) => Date.parse(r.submittedAt));
    pr.rereview = mine.length > 0 && Boolean(commit?.committedDate) && Date.parse(commit.committedDate) > Math.max(...mine);
  }
  // GitHub Actions runs (check suites with a workflow run), the latest per workflow.
  if (commit?.checkSuites) {
    const byName = new Map();
    for (const s of commit.checkSuites.nodes) {
      if (!s.workflowRun) continue;
      const name = s.workflowRun.workflow?.name ?? "workflow";
      const runs = s.checkRuns?.nodes ?? [];
      const r = { repo: pr.repo, pr: pr.number, branch: pr.branch, name, url: s.workflowRun.url,
        status: s.status, conclusion: s.conclusion, updated: s.updatedAt ?? s.workflowRun.createdAt,
        failed: runs.filter((c) => FAILED.has(c.conclusion)).map((c) => c.name),
        done: runs.filter((c) => c.status === "COMPLETED").length, total: s.checkRuns?.totalCount ?? runs.length };
      const old = byName.get(name);
      if (!old || Date.parse(r.updated) > Date.parse(old.updated)) byName.set(name, r);
    }
    pr.runs = [...byName.values()];
  }
  return pr;
}
const packIssue = (n) => ({ repo: n.repository.nameWithOwner, number: n.number, title: n.title, url: n.url, updated: n.updatedAt,
  author: n.author?.login ?? null, labels: (n.labels?.nodes ?? []).map((l) => ({ name: l.name, color: `#${l.color}` })),
  prs: (n.closedByPullRequestsReferences?.nodes ?? []).map((p) => ({ number: p.number, url: p.url })) });
const runState = (r) => (r.status !== "COMPLETED" ? "running" : FAILED.has(r.conclusion) ? "failing" : r.conclusion === "SUCCESS" ? "passed" : "other");

// What on your own PR needs you: [word, theme color] or null.
function needsYou(pr) {
  if (pr.draft) return null;
  if (pr.ci === "FAILURE" || pr.ci === "ERROR") {
    const failed = (pr.runs ?? []).flatMap((r) => r.failed);
    return [`CI failing${failed.length ? ` · ${failed.slice(0, 2).join(", ")}` : ""}`, "ansi1"];
  }
  if (pr.decision === "CHANGES_REQUESTED") return [`changes requested${pr.threads ? ` · ${pr.threads} thread${pr.threads === 1 ? "" : "s"}` : ""}`, "ansi3"];
  if (pr.threads) return [`${pr.threads} unresolved thread${pr.threads === 1 ? "" : "s"}`, "ansi3"];
  if (pr.decision === "APPROVED" && pr.mergeable === "MERGEABLE" && pr.ci !== "PENDING") return ["approved · ready to merge", "ansi2"];
  if (pr.mergeable === "CONFLICTING") return ["conflicts", "ansi1"];
  return null;
}

// Your open PR, approved, mergeable, CI green (or none): quick merge.
const readyToMerge = (p, me) => p.author === me && prState(p) === "open" && p.decision === "APPROVED" && p.mergeable === "MERGEABLE"
  && (!p.checks || (!p.checks.failed && !p.checks.pending));

// "Blocked on me": how much a PR waits on you (higher first).
function blockedRank(p, me) {
  if (p.author !== me) return prState(p) === "open" ? (p.rereview ? 4 : 3) : 0;
  if (prState(p) !== "open") return 0;
  if (p.ci === "FAILURE" || p.ci === "ERROR") return 5;
  if (p.decision === "CHANGES_REQUESTED") return 4;
  if (p.threads || p.mergeable === "CONFLICTING") return 3;
  return readyToMerge(p, me) ? 2 : 0;
}

export default class GitHubPanel extends View {
  init(_props, cx) {
    this.data = null;    // { me, mine, review, assigned, mentioned, created }
    this.alerts = null;  // { at, repos: [{ repo, total, alerts }] }
    this.done = null;    // { at, list }
    this.error = null;
    this.loading = false;
    this.alertsLoading = false;
    this.doneLoading = false;
    this.at = 0;
    this.view = { parent: "prs", sub: { prs: "needs", issues: "assigned", actions: "runs" }, sort: "default" };
    this.expanded = new Set();
    // The detail: { key, repo, number, tab, pr (the list row) } or null; details[key]: { at, d, error, patches, patchError }.
    this.detail = null;
    this.details = {};
    this.tasks = {};
    this.repoCfg = {};   // repo -> merge settings (gh.js packRepo)
    this.clones = {};    // repo -> { root, gitDir }
    this.menu = null;    // the open dropdown's id
    this.sheet = null;   // the confirm sheet: { kind: "merge" | "close", pr, method, auto }
    this.busy = null;    // an action's progress, or null
    this.actionError = null;
    this.notice = null;
    this.openFiles = new Set();
    this.showAll = false;
    this.reply = null;   // { id, input, sending }
    makeFilters(this, PLACEHOLDER);
    this.shown = false;
    // quick-links' hand-off (shared OPEN_KEY): only requests from now on, or
    // one made just before this copy started (it showed the panel for it).
    const req = shared(OPEN_KEY);
    this.openSeen = req?.at && Date.now() - req.at < 5000 ? 0 : req?.at ?? 0;
    if (checking()) return;
    registerPanel("prs");
    const c = loadJSON(CACHE_KEY);
    if (c?.data) { this.data = c.data; this.at = c.at; this.alerts = c.alerts ?? null; this.done = c.done ?? null; }
    this.clones = loadJSON(ROOTS_KEY, {});
    const v = loadJSON(VIEW_KEY);
    if (v?.parent && SUBS[v.parent]) this.view = { parent: v.parent, sub: { ...this.view.sub, ...v.sub }, sort: v.sort ?? "default" };
    if (!SUBS[this.view.parent].some(([id]) => id === this.view.sub[this.view.parent])) this.view.sub[this.view.parent] = SUBS[this.view.parent][0][0];
    this.maybeRefresh(cx);
    cx.timer.every(30_000, (cx) => this.maybeRefresh(cx));
    // pr-inbox.<tab> (palette): prs, issues, actions, or a sub-tab such as alerts.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const parent = SUBS[c] ? c : Object.keys(SUBS).find((p) => SUBS[p].some(([id]) => id === c));
        if (!parent) continue;
        this.setView(cx, parent, SUBS[c] ? undefined : c);
        if (!this.visible() && !props()?.overlay) showPanel("prs");
      }
    });
  }

  visible() {
    return Boolean(props()?.overlay) || panelSlot("prs").shown;
  }

  maybeRefresh(cx) {
    if (paused(this)) return;
    if (Date.now() - this.at > (this.visible() ? SHOWN_MS : HIDDEN_MS)) this.refresh(cx);
    if (this.visible() && this.view.parent === "actions" && this.view.sub.actions === "alerts") this.maybeAlerts(cx);
    if (this.visible() && this.view.parent === "prs" && this.view.sub.prs === "done") this.maybeDone(cx);
  }

  save() {
    saveJSON(CACHE_KEY, { at: this.at, data: this.data, alerts: this.alerts, done: this.done });
  }

  needs() {
    if (!this.data) return { own: [], asked: [], rest: [] };
    const own = this.data.mine.filter((p) => needsYou(p));
    const asked = this.data.review.filter((p) => !isBot(p.author) && !stale(p));
    return { own, asked, rest: this.data.mine.filter((p) => !needsYou(p)) };
  }

  refresh(cx) {
    // A reload (saving the mod) stops its tasks but keeps `loading`: go on when the task is gone.
    if (this.loading && this.loadTask && !this.loadTask.is_done()) return;
    this.loading = true;
    // Called from render too: redraw from the task, never here (notify isn't allowed in render).
    this.loadTask = cx.spawn(async (cx) => {
      cx.notify();
      try {
        const r = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`], { timeout: 60_000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "gh api failed (is gh signed in?)");
        const d = JSON.parse(r.stdout).data;
        const me = d.viewer.login;
        const newest = (list) => list.filter((n) => n?.number).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
        const mine = newest(d.mine.nodes).map((n) => packPr(n, me));
        // Runs: kept from last time if their request fails.
        const runs = await exec("gh", ["api", "graphql", "-f", `query=${RUNS_QUERY}`], { timeout: 60_000 }).catch(() => null);
        const byPr = new Map();
        try {
          for (const n of JSON.parse(runs?.code === 0 ? runs.stdout : "null")?.data?.mine?.nodes ?? []) {
            if (n?.number) byPr.set(`${n.repository.nameWithOwner}#${n.number}`, packPr({ ...n, title: "", url: "", repository: n.repository }, me).runs ?? []);
          }
        } catch {}
        const before = new Map((this.data?.mine ?? []).map((p) => [`${p.repo}#${p.number}`, p.runs]));
        for (const p of mine) p.runs = (byPr.get(`${p.repo}#${p.number}`) ?? before.get(`${p.repo}#${p.number}`) ?? []).map((r) => ({ ...r, branch: p.branch }));
        this.data = { me, mine, review: newest(d.review.nodes).map((n) => packPr(n, me)),
          assigned: newest(d.assigned.nodes).map(packIssue), mentioned: newest(d.mentioned.nodes).map(packIssue), created: newest(d.created.nodes).map(packIssue) };
        this.error = null;
        this.at = Date.now();
        this.save();
        const { own, asked } = this.needs();
        const n = own.length + asked.length;
        setSharedIfChanged(NEEDS_KEY, n);
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
    if (this.done && this.view.parent === "prs" && this.view.sub.prs === "done") this.maybeDone(cx, true);
  }

  // Your PRs merged or closed in the last DONE_DAYS.
  maybeDone(cx, force) {
    if ((this.doneLoading && this.doneTask && !this.doneTask.is_done()) || (!force && this.done && Date.now() - this.done.at < DONE_MS)) return;
    this.doneLoading = true;
    this.doneTask = cx.spawn(async (cx) => {
      cx.notify();
      try {
        const since = new Date(Date.now() - DONE_DAYS * 86400_000).toISOString().slice(0, 10);
        const d = await graphql(doneQuery(since));
        const me = this.data?.me ?? null;
        this.done = { at: Date.now(), list: d.done.nodes.filter((n) => n?.number).map((n) => packPr(n, me))
          .sort((a, b) => Date.parse(b.closed) - Date.parse(a.closed)) };
        this.save();
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.doneLoading = false;
        cx.notify();
      }
    });
  }

  // Dependabot alerts for the repos of your open PRs (at most 10 repos).
  maybeAlerts(cx, force) {
    if ((this.alertsLoading && this.alertsTask && !this.alertsTask.is_done()) || !this.data || (!force && this.alerts && Date.now() - this.alerts.at < ALERTS_MS)) return;
    const repos = [...new Set(this.data.mine.map((p) => p.repo))].slice(0, 10);
    if (!repos.length) { this.alerts = { at: Date.now(), repos: [] }; return; }
    this.alertsLoading = true;
    this.alertsTask = cx.spawn(async (cx) => {
      cx.notify();
      try {
        const r = await exec("gh", ["api", "graphql", "-f", `query=${alertsQuery(repos)}`], { timeout: 60_000 });
        // Repos you can't see alerts for come back null with an error; keep the rest.
        const body = JSON.parse(r.stdout || "{}");
        const out = [];
        repos.forEach((_, i) => {
          const repo = body.data?.[`r${i}`];
          if (!repo?.vulnerabilityAlerts) return;
          out.push({ repo: repo.nameWithOwner, total: repo.vulnerabilityAlerts.totalCount,
            alerts: repo.vulnerabilityAlerts.nodes.map((a) => ({ number: a.number, created: a.createdAt,
              severity: a.securityVulnerability.severity, pkg: a.securityVulnerability.package.name,
              ecosystem: a.securityVulnerability.package.ecosystem.toLowerCase(), fixed: a.securityVulnerability.firstPatchedVersion?.identifier ?? null,
              summary: a.securityVulnerability.advisory.summary, pr: a.dependabotUpdate?.pullRequest ?? null,
              url: `https://github.com/${repo.nameWithOwner}/security/dependabot/${a.number}` })) });
        });
        if (!out.length && r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "No access to Dependabot alerts");
        this.alerts = { at: Date.now(), repos: out };
        this.save();
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.alertsLoading = false;
        cx.notify();
      }
    });
  }

  setView(cx, parent, sub) {
    this.view.parent = parent;
    if (sub) this.view.sub[parent] = sub;
    this.closeDetail();
    saveJSON(VIEW_KEY, this.view);
    if (parent === "actions" && this.view.sub.actions === "alerts") this.maybeAlerts(cx);
    if (parent === "prs" && this.view.sub.prs === "done") this.maybeDone(cx);
    cx.notify();
  }

  spaceFor(pr) {
    return spaces().find((s) => !s.machine && s.branch === pr.branch) ?? null;
  }

  // quick-links' hand-off: shared(OPEN_KEY) = { repo, number, tab?, pr?, at }.
  // A new `at` opens that PR's detail (the list's row, else the minimal PR
  // quick-links sent). From render, so the open happens in a task.
  takeHandOff(cx) {
    const req = shared(OPEN_KEY);
    if (!req?.at || req.at === this.openSeen || !req.repo || !req.number) return;
    this.openSeen = req.at;
    const d = this.data, same = (p) => p.repo === req.repo && p.number === req.number;
    const pr = [...(d?.mine ?? []), ...(d?.review ?? []), ...(this.done?.list ?? [])].find(same)
      ?? { repo: req.repo, number: req.number, url: `https://github.com/${req.repo}/pull/${req.number}`, title: "", state: "OPEN", draft: false, labels: [], ...req.pr };
    cx.spawn(async (cx) => this.openDetail(cx, pr, DETAIL_TABS.has(req.tab) ? req.tab : "summary"));
  }

  // ---- The detail ----

  openDetail(cx, pr, tab = "summary") {
    const key = `${pr.repo}#${pr.number}`;
    this.closeDetail();
    this.detail = { key, repo: pr.repo, number: pr.number, tab, pr };
    this.loadDetail(cx, key);
    cx.notify();
  }

  closeDetail() {
    this.detail = null; this.menu = null; this.sheet = null; this.actionError = null; this.notice = null;
    this.openFiles = new Set(); this.showAll = false;
    if (this.reply) { this.reply.input.release(); this.reply = null; }
  }

  setTab(cx, tab) {
    if (!this.detail || !DETAIL_TABS.has(tab)) return;
    this.detail.tab = tab;
    cx.notify();
  }

  // One PR's detail, its own request; cached DETAIL_MS. Safe from render (notifies from the task).
  loadDetail(cx, key, force = false) {
    const e = this.details[key];
    if (!force && e && Date.now() - e.at < DETAIL_MS) return;
    if (this.tasks[key] && !this.tasks[key].is_done()) return;
    const [repo, n] = [key.slice(0, key.lastIndexOf("#")), Number(key.slice(key.lastIndexOf("#") + 1))];
    this.tasks[key] = cx.spawn(async (cx) => {
      cx.notify();
      try {
        const [owner, name] = repo.split("/");
        const data = await graphql(DETAIL_QUERY, { owner, name, n });
        if (!data.repository?.pullRequest) throw new Error(`Couldn't read ${repo}#${n}`);
        const d = { ...packDetail(data.repository), repo };
        const old = this.details[key];
        this.repoCfg[repo] = d.settings;
        // Patches stay while the head commit does.
        this.details[key] = { at: Date.now(), d, error: null, patches: old?.d?.head === d.head ? old.patches : null, patchError: null };
        // Keep the cache small: the 12 newest.
        const keys = Object.keys(this.details).sort((a, b) => this.details[b].at - this.details[a].at);
        for (const k of keys.slice(12)) if (k !== this.detail?.key) delete this.details[k];
        if (this.detail?.key === key && this.openFiles.size) this.loadPatches(cx, key);
      } catch (err) {
        this.details[key] = { ...(this.details[key] ?? { d: null, patches: null }), at: Date.now() - DETAIL_MS + 10_000, error: String(err?.message ?? err) }; // retry in 10s
      } finally {
        cx.notify();
      }
    });
  }

  // The files' patches (REST), on the first file opened.
  loadPatches(cx, key) {
    const e = this.details[key];
    if (!e?.d || e.patches || this.tasks[`${key}:patches`] && !this.tasks[`${key}:patches`].is_done()) return;
    this.tasks[`${key}:patches`] = cx.spawn(async (cx) => {
      try { e.patches = await patches(e.d.repo, e.d.number); e.patchError = null; } catch (err) { e.patchError = `Couldn't load the diff: ${err?.message ?? err}`; }
      cx.notify();
    });
  }

  loadRepoCfg(cx, repo) {
    if (this.repoCfg[repo] || (this.tasks[`cfg:${repo}`] && !this.tasks[`cfg:${repo}`].is_done())) return;
    this.tasks[`cfg:${repo}`] = cx.spawn(async (cx) => {
      try { this.repoCfg[repo] = await repoSettings(repo); } catch (e) { this.actionError = `Couldn't read ${repo}'s merge settings: ${e?.message ?? e}`; }
      cx.notify();
    });
  }

  openSheet(cx, s) {
    this.sheet = { method: null, auto: false, ...s };
    this.actionError = null; this.menu = null;
    this.loadRepoCfg(cx, s.pr.repo);
    if (!this.sheet.method && this.repoCfg[s.pr.repo]) this.sheet.method = this.repoCfg[s.pr.repo].def;
    cx.notify();
  }

  // Run a write: progress in this.busy, its message or error inline after; then
  // the list (refresh) and the open detail (detail) reload.
  act(cx, label, fn, { refresh = true, detail = true } = {}) {
    if (this.busy) return;
    this.busy = label; this.actionError = null; this.notice = null;
    const key = this.detail?.key;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const msg = await fn((text) => { this.busy = text; cx.notify(); }, cx);
        this.sheet = null;
        this.notice = msg || null;
        if (msg) cx.timer.after(6000, (cx) => { if (this.notice === msg) { this.notice = null; cx.notify(); } });
      } catch (e) {
        this.actionError = String(e?.message ?? e);
      } finally {
        this.busy = null;
        cx.notify();
        if (refresh) { if (this.done) this.done.at = 0; this.refresh(cx); }
        if (detail && key) this.loadDetail(cx, key, true);
      }
    });
  }

  // Check out in a worktree (gh.js checkout), then go to or open its space.
  checkout(cx, p) {
    this.menu = null;
    this.act(cx, "Checking out…", async (step) => {
      const r = await checkout({ repo: p.repo, number: p.number, branch: p.branch, cross: p.cross }, this.clones, step);
      saveJSON(ROOTS_KEY, this.clones);
      if (r.space) run("space.select", { id: r.space });
      else run("space.new", { folder: r.path });
      return r.existed ? `Opened its worktree ${r.path}` : `Made ${r.path}`;
    }, { refresh: false, detail: false });
  }

  toggleViewed(cx, d, f) {
    const was = f.viewed;
    f.viewed = !was;
    cx.notify();
    cx.spawn(async (cx) => {
      try { await markViewed(d.id, f.path, !was); } catch (e) { f.viewed = was; this.actionError = String(e?.message ?? e); }
      cx.notify();
    });
  }

  startReply(cx, th) {
    if (this.reply) this.reply.input.release();
    const input = InputState.new({ placeholder: "Reply…" });
    input.on("submit", (_e, cx) => this.sendReply(cx));
    this.reply = { id: th.id, input, sending: false };
    input.focus();
    cx.notify();
  }

  cancelReply(cx) {
    if (!this.reply) return;
    this.reply.input.release();
    this.reply = null;
    cx.notify();
  }

  sendReply(cx) {
    const r = this.reply;
    const body = r?.input.value().trim();
    if (!r || r.sending || !body) return;
    r.sending = true;
    this.act(cx, "Replying…", async () => {
      try { await replyThread(r.id, body); } finally { r.sending = false; }
      if (this.reply === r) { r.input.release(); this.reply = null; }
      return "Replied";
    }, { refresh: false });
  }

  // Copy text; the item's id shows "Copied" for a moment.
  copy(cx, id, text) {
    if (!text) return;
    cx.write_to_clipboard(text);
    this.copied = id; this.menu = null;
    this.notice = `Copied ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`;
    const n = this.notice;
    cx.notify();
    cx.timer.after(1500, (cx) => { if (this.copied === id) this.copied = null; if (this.notice === n) this.notice = null; cx.notify(); });
  }

  // ---- The list ----

  // A row: an icon, the title, things on the right; a dim line under it.
  // copy: the ID to copy (#123); its icon follows meta[0] and shows on hover.
  item(t, id, { icon, iconColor, title, right = [], meta = [], onClick, tip, copy }) {
    if (copy) meta = [meta[0], copyButton(t, this, `${id}-cp`, copy, "pr-inbox", this.hoverId === id), ...meta.slice(1)];
    return row(t, id)
      .on_hover((on, cx) => this.hover(cx, id, on))
      .on_click(onClick).when(Boolean(tip), (el) => el.tooltip(tip))
      .child(h_flex().gap(7).items_center()
        .child(svg(`mods/pr-inbox/${icon}.svg`).size(14).flex_none().text_color(iconColor))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
        .children(right))
      .child(h_flex().pl(21).gap(7).items_center().overflow_hidden().text_size(11.5).text_color(t.dim).children(meta));
  }

  hover(cx, id, on) {
    const was = this.hoverId;
    this.hoverId = on ? id : was === id ? null : was;
    if (this.hoverId !== was) cx.notify();
  }

  link(t, id, label, url, tip) {
    return div().id(id).flex_none().px(4).rounded(4).text_size(11).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); openUrl(url); }).child(label);
  }

  prRow(pr, t, { review = false, reason = null } = {}) {
    const me = this.data?.me;
    const id = `${pr.repo}-${pr.number}`, rid = `pr-${id}`, hovered = this.hoverId === rid;
    const state = prState(pr), space = this.spaceFor(pr);
    const conflict = state === "open" && pr.mergeable === "CONFLICTING";
    const rv = reviewBadge(t, pr, me), ci = ciBadge(t, pr.checks);
    const words = [];
    if (reason) words.push(reason);
    if (review && pr.rereview) words.push(["re-review", "ansi3"]);
    const cfg = this.repoCfg[pr.repo];
    const ready = readyToMerge(pr, me);
    const mergeLabel = cfg?.def ? methodLabel(cfg.def).replace(" and ", " & ") : "Merge…";
    // Hover actions act only while this row is hovered (they're drawn at opacity 0 otherwise).
    const only = (fn) => (cx) => { if (this.hoverId === rid) fn(cx); };
    return row(t, rid).relative().px(8).py(8).rounded(8)
      .on_hover((on, cx) => this.hover(cx, rid, on))
      .on_click((_e, cx) => this.openDetail(cx, pr))
      .tooltip(`${pr.repo}#${pr.number} · ${pr.branch}${conflict ? " · conflicts with its base" : ""}`)
      .child(h_flex().gap(8).items_center().overflow_hidden()
        .child(div().relative().size(15).flex_none()
          .child(svg(`mods/pr-inbox/${STATE_ICON[state]}.svg`).size(15).text_color(stateColor(t, state)))
          .when(conflict, (el) => el.child(div().absolute().right(-3).bottom(-3).size(8).rounded(4).bg(t.ansi3).border_1().border_color(t.background))))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(pr.title))
        .when(Boolean(rv), (el) => el.child(div().flex_none().text_size(12).text_color(rv[1]).child(rv[0])))
        .when(Boolean(ci), (el) => el.child(div().id(`${rid}-ci`).flex_none().px(6).py(1).rounded(5).font_family(mono()).text_size(11)
          .bg(ci.color + "22").text_color(ci.color).cursor_pointer().hover((s) => s.opacity(0.8)).tooltip(`${ci.tip} · click: see the checks`)
          .on_click((_e, cx) => { cx.stop_propagation(); this.openDetail(cx, pr, "checks"); }).child(ci.text))))
      .child(h_flex().pl(23).gap(7).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
        .child(div().flex_none().font_family(mono()).text_color(t.muted).child(`#${pr.number}`))
        .child(copyButton(t, this, `${rid}-cp`, `#${pr.number}`, "pr-inbox", hovered))
        .child(div().flex_none().child(short(pr.repo)))
        .when(review && Boolean(pr.author), (el) => el.child(div().flex_none().max_w(90).truncate().child(pr.author)))
        .when(review && Boolean(pr.team), (el) => el.child(div().min_w(0).truncate().max_w(100).child(`team: ${pr.team}`)))
        .children(words.map(([w, c]) => div().flex_none().text_color(t[c] ?? c).child(w)))
        .child(div().flex_1())
        .child(h_flex().flex_none().gap(4).font_family(mono()).text_size(11).child(div().text_color(t.ansi2).child(`+${pr.add}`)).child(div().text_color(t.ansi1).child(`−${pr.del}`)))
        .when(Boolean(space), (el) => el.child(div().flex_none().text_color(t.accent).child("space")))
        .child(div().flex_none().child(ago(pr.closed ?? pr.updated))))
      // Labels: their own line of round pills under line two, leaving room on
      // the right for the hover actions, which sit on this line (line two when
      // there are no labels).
      .when((pr.labels ?? []).length > 0, (el) => el.child(h_flex().pl(23).pt(2).gap(5).flex_wrap()
        .children(pr.labels.slice(0, 4).map((l) => div().flex_none().max_w(160).truncate().px(8).py(1).rounded_full().text_size(11)
          .bg(l.color + "22").text_color(l.color).child(l.name)))))
      // Hover actions: over line two's right end, on the hover background, so
      // the row never changes size. Always drawn; they fade in (opacity), and
      // clicks only count while the row is hovered.
      // t.hover is see-through: the strip is the panel's background with the
      // hover tint on top, so nothing under it shows through.
      .child(div().id(`${rid}-acts`).absolute().right(6).bottom(6).rounded(6).bg(t.background)
        .opacity(hovered ? 1 : 0).transition("opacity", 120)
        .child(h_flex().h(22).pl(10).gap(5).items_center().rounded(6).bg(t.hover)
        .when(ready, (el) => el.child(button(t, `${rid}-merge`, mergeLabel,
          only((cx) => this.openSheet(cx, { kind: "merge", pr: { repo: pr.repo, number: pr.number, base: pr.base, decision: pr.decision, checks: pr.checks } })),
          { kind: "primary", small: true, tip: hovered ? "Asks first: method, auto-merge" : null }).h(22).text_size(11.5)))
        .when(state === "open" || state === "draft", (el) => el.child(button(t, `${rid}-co`, "Check out", only((cx) => this.checkout(cx, pr)),
          { small: true, disabled: Boolean(this.busy), tip: hovered ? "In a worktree, in its own space" : null }).h(22).text_size(11.5).bg(t.background)))
        .child(button(t, `${rid}-link`, this.copied === `${rid}-link` ? "Copied" : "Copy link", only((cx) => this.copy(cx, `${rid}-link`, pr.url)),
          { small: true }).h(22).text_size(11.5).bg(t.background))
        .child(div().id(`${rid}-gh`).flex_none().px(4).text_size(12).text_color(t.muted).hover((x) => x.text_color(t.foreground))
          .when(hovered, (el) => el.tooltip("Open on GitHub"))
          .on_click((_e, cx) => { cx.stop_propagation(); if (this.hoverId === rid) openUrl(pr.url); }).child("↗"))));
  }

  issueRow(i, t, by) {
    const id = `${i.repo}-${i.number}`;
    return this.item(t, `is-${id}`, {
      icon: "issue", iconColor: t.ansi2, title: i.title, copy: `#${i.number}`,
      right: [this.link(t, `is-gh-${id}`, "↗", i.url, "Open on GitHub")],
      meta: [div().flex_none().child(`${short(i.repo)}#${i.number}`),
        ...(by && i.author ? [div().flex_none().child(`by ${i.author}`)] : []),
        ...i.labels.slice(0, 3).map((l) => div().flex_none().px(5).rounded(4).text_size(11).bg(l.color + "22").text_color(l.color).child(l.name)),
        ...i.prs.slice(0, 2).map((p) => this.link(t, `is-pr-${id}-${p.number}`, `#${p.number}`, p.url, "The PR that closes it").text_color(t.ansi2)),
        div().flex_1(), div().flex_none().child(ago(i.updated))],
      onClick: () => openUrl(i.url), tip: `${i.repo}#${i.number}`,
    });
  }

  runRow(r, t) {
    const state = runState(r);
    const id = `${r.repo}-${r.pr}-${r.name}`;
    const icon = state === "failing" ? "x-circle" : state === "running" ? "run" : "check-circle";
    const color = state === "failing" ? t.ansi1 : state === "running" ? t.ansi3 : state === "passed" ? t.ansi2 : t.dim;
    const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
    return this.item(t, `run-${id}`, {
      icon, iconColor: color, title: r.name,
      right: [this.link(t, `run-log-${id}`, "log", r.url, "Open the run on GitHub")],
      meta: [div().flex_none().child(`${short(r.repo)} · #${r.pr}`), div().min_w(0).truncate().child(r.branch),
        ...(state === "failing" && r.failed.length ? [div().flex_none().text_color(t.ansi1).child(r.failed.slice(0, 2).join(", "))] : []),
        ...(state === "running" ? [div().w(56).flex_none().h(3).rounded(2).bg(t.input).child(div().h_full().rounded(2).w(`${pct}%`).bg(t.ansi3)),
          div().flex_none().child(`${r.done} of ${r.total}`)] : []),
        div().flex_1(), div().flex_none().child(ago(r.updated))],
      onClick: () => openUrl(r.url), tip: `${r.repo} · ${r.branch} · #${r.pr}`,
    });
  }

  alertRow(a, repo, t, color) {
    const id = `${repo}-${a.number}`;
    return this.item(t, `al-${id}`, {
      icon: "shield", iconColor: color, title: `${a.pkg}: ${a.summary}`,
      right: [this.link(t, `al-gh-${id}`, "↗", a.url, "Open the alert on GitHub")],
      meta: [div().flex_none().child(`${short(repo)} · ${a.ecosystem}`), ...(a.fixed ? [div().flex_none().child(`fixed in ${a.fixed}`)] : []),
        ...(a.pr ? [this.link(t, `al-pr-${id}`, `Dependabot PR #${a.pr.number}`, a.pr.url, "Dependabot's PR").text_color(t.ansi2)] : [div().flex_none().child("no PR yet")]),
        div().flex_1(), div().flex_none().child(ago(a.created))],
      onClick: () => openUrl(a.url), tip: a.summary,
    });
  }

  heading(t, label, n) {
    return h_flex().flex_none().px(10).pt(8).pb(3).gap(6).text_size(11.5).text_color(t.dim).child(label).when(n != null, (el) => el.child(String(n)));
  }

  // Folded groups open while filtering.
  fold(t, key, label, rows) {
    if (!rows.length) return [];
    const open = Boolean(this.query) || this.expanded.has(key);
    return [foldHeader(t, `fold-${key}`, open, `${label} (${rows.length})`, this.expanded, key).py(6).rounded(7), ...(open ? rows : [])];
  }

  // The chosen sort, within a group.
  sorted(list) {
    const s = this.view.sort, me = this.data?.me, at = (p) => Date.parse(p.closed ?? p.updated);
    if (s === "updated") return [...list].sort((a, b) => at(b) - at(a));
    if (s === "largest") return [...list].sort((a, b) => b.add + b.del - (a.add + a.del));
    if (s === "blocked") return [...list].sort((a, b) => blockedRank(b, me) - blockedRank(a, me) || at(b) - at(a));
    return list;
  }

  body(t) {
    const out = this.list(t);
    if (this.query && !out.rows.length && (this.data || this.alerts)) out.empty = `Nothing matches “${this.query.trim()}”`;
    return out;
  }

  list(t) {
    const d = this.data, { parent } = this.view, sub = this.view.sub[parent];
    if (!d) return { rows: [], empty: this.loading ? "Loading from GitHub…" : "" };
    // The filter: every word somewhere in the item.
    const q = this.query;
    const pr = (p) => matches(q, p.title, `#${p.number}`, p.repo, p.branch, p.author, p.team, (p.labels ?? []).map((l) => l.name));
    const S = (list) => this.sorted(list);
    if (parent === "prs") {
      if (sub === "needs") {
        const n = this.needs(), own = S(n.own.filter(pr)), asked = S(n.asked.filter(pr)), rest = S(n.rest.filter(pr));
        const rows = [...(own.length ? [this.heading(t, "Your PRs"), ...own.map((p) => this.prRow(p, t, { reason: needsYou(p) }))] : []),
          ...(asked.length ? [this.heading(t, "Review requested"), ...asked.map((p) => this.prRow(p, t, { review: true }))] : []),
          ...this.fold(t, "needs:rest", "Waiting on others", rest.map((p) => this.prRow(p, t)))];
        return { rows, empty: "Nothing needs you" };
      }
      if (sub === "done") {
        if (!this.done) return { rows: [], empty: this.doneLoading ? "Loading your merged and closed PRs…" : "" };
        const list = this.done.list.filter(pr);
        const merged = S(list.filter((p) => p.merged)), closed = S(list.filter((p) => !p.merged));
        return { rows: [...(merged.length ? [this.heading(t, "Merged", merged.length), ...merged.map((p) => this.prRow(p, t))] : []),
          ...this.fold(t, "done:closed", "Closed without merging", closed.map((p) => this.prRow(p, t)))],
        empty: `None of your PRs merged or closed in the last ${DONE_DAYS} days` };
      }
      const review = sub === "review", list = S((review ? d.review : d.mine).filter(pr));
      const main = [], bots = [], old = [];
      for (const p of list) (review && isBot(p.author) ? bots : stale(p) ? old : main).push(p);
      return { rows: [...main.map((p) => this.prRow(p, t, { review })), ...this.fold(t, `${sub}:bots`, "Bots", bots.map((p) => this.prRow(p, t, { review }))),
        ...this.fold(t, `${sub}:old`, `No activity for ${STALE_DAYS}+ days`, old.map((p) => this.prRow(p, t, { review })))],
        empty: review ? "Nothing waiting on your review" : "No open pull requests" };
    }
    if (parent === "issues") {
      const list = (d[sub] ?? []).filter((i) => matches(q, i.title, `#${i.number}`, i.repo, i.author, i.labels.map((l) => l.name)));
      return { rows: list.map((i) => this.issueRow(i, t, sub !== "created")), empty: { assigned: "No open issues assigned to you", mentioned: "No open issues mentioning you", created: "No open issues you opened" }[sub] };
    }
    if (sub === "runs") {
      // Runs on PRs idle for STALE_DAYS fold away and don't count.
      const recent = (old) => d.mine.filter((p) => stale(p) === old).flatMap((p) => p.runs ?? [])
        .filter((r) => matches(q, r.name, r.branch, r.repo, `#${r.pr}`)).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
      const runs = recent(false), older = recent(true);
      const by = (s) => runs.filter((r) => runState(r) === s);
      const failing = by("failing"), running = by("running"), passed = [...by("passed"), ...by("other")];
      return { rows: [...(failing.length ? [this.heading(t, "Failing", failing.length), ...failing.map((r) => this.runRow(r, t))] : []),
        ...(running.length ? [this.heading(t, "Running", running.length), ...running.map((r) => this.runRow(r, t))] : []),
        ...this.fold(t, "runs:passed", "Passed", passed.map((r) => this.runRow(r, t))),
        ...this.fold(t, "runs:older", `PRs idle for ${STALE_DAYS}+ days`, older.map((r) => this.runRow(r, t)))], empty: "No GitHub Actions runs on your open PRs" };
    }
    if (!this.alerts) return { rows: [], empty: this.alertsLoading ? "Loading Dependabot alerts…" : "" };
    const all = this.alerts.repos.flatMap((r) => r.alerts.map((a) => ({ a, repo: r.repo })))
      .filter(({ a, repo }) => matches(q, a.pkg, a.summary, repo, a.ecosystem));
    const rows = [];
    for (const [sev, label, color] of SEVERITY) {
      const list = all.filter((x) => x.a.severity === sev);
      if (!list.length) continue;
      const shown = list.map(({ a, repo }) => this.alertRow(a, repo, t, t[color]));
      if (sev === "LOW") rows.push(...this.fold(t, "alerts:low", label, shown));
      else rows.push(this.heading(t, label, list.length), ...shown);
    }
    const more = q ? [] : this.alerts.repos.filter((r) => r.total > r.alerts.length);
    return { rows: [...rows, ...more.map((r) => div().px(10).py(6).text_size(11.5).text_color(t.dim).child(`${short(r.repo)}: ${r.total - r.alerts.length} more on GitHub`))],
      empty: `No open Dependabot alerts in ${this.alerts.repos.map((r) => short(r.repo)).join(", ") || "your PRs' repos"}` };
  }

  // The sort menu beside the filter (PR tabs).
  sortMenu(t) {
    const cur = SORTS.find(([id]) => id === this.view.sort) ?? SORTS[0];
    return menu(this, t, "pr-sort", h_flex().id("pr-sort-btn").flex_none().h(32).px(10).gap(6).items_center().rounded(8).border_1()
      .border_color(this.menu === "pr-sort" ? t.accent : t.border).text_size(12).text_color(cur[0] === "default" ? t.muted : t.foreground)
      .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Sort")
      .child(svg("mods/pr-inbox/sort.svg").size(12).flex_none()).child(cur[0] === "default" ? "Sort" : cur[1]),
    SORTS.map(([id, label]) => ({ label, check: id === cur[0], on: () => { this.view.sort = id; saveJSON(VIEW_KEY, this.view); } })),
    { anchor: "top_right", width: 190 });
  }

  render(cx) {
    if (resumeDue(this)) this.maybeRefresh(cx);
    if (!checking()) this.takeHandOff(cx);
    const shown = this.visible();
    if (shown && !this.shown && !checking() && Date.now() - this.at > OPENED_MS) this.refresh(cx);
    this.shown = shown;
    const t = theme();
    // bare: embedded in a layout's sheet (Herdr 0.1.19+): no frame or rules, a 32px header.
    const bare = props()?.bare === true;
    const frame = panelFrame("pr-inbox", t, bare).relative();
    if (this.detail) {
      if (shown && !checking()) this.loadDetail(cx, this.detail.key);
      const back = div().id("prd-back").flex_none().px(4).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.text_color(t.foreground))
        .tooltip("Back to the list").on_click((_e, cx) => { this.closeDetail(); cx.notify(); }).child("← PRs");
      const busy = Boolean(this.tasks[this.detail.key] && !this.tasks[this.detail.key].is_done());
      const url = this.details[this.detail.key]?.d?.url ?? this.detail.pr.url;
      return frame
        .child(panelHeader(t, bare, false).gap(10).child(back).child(div().flex_1())
          .when(busy, (el) => el.child(div().text_size(11).text_color(t.dim).child("refreshing…")))
          .child(div().id("prd-copy").flex_none().text_size(12).text_color(this.copied === "prd-head-link" ? t.ansi2 : t.muted).cursor_pointer()
            .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.copy(cx, "prd-head-link", url))
            .child(this.copied === "prd-head-link" ? "Copied" : "Copy link"))
          .child(this.link(t, "prd-gh", "↗", url, "Open on GitHub").text_size(13).text_color(t.muted))
          .child(div().id("prd-refresh").px(6).py(1).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Refresh").on_click((_e, cx) => this.loadDetail(cx, this.detail.key, true)).child("↻")))
        .children(detailBody(this, t))
        .children(sheet(this, t) ?? []);
    }
    const d = this.data, { parent } = this.view, sub = this.view.sub[parent];
    const { own, asked } = this.needs();
    const failing = d ? d.mine.filter((p) => !stale(p)).flatMap((p) => p.runs ?? []).filter((r) => runState(r) === "failing").length : null;
    const counts = { prs: d ? own.length + asked.length : null, issues: d ? d.assigned.length : null, actions: failing };
    const subCount = { needs: counts.prs, review: d?.review.filter((p) => !isBot(p.author) && !stale(p)).length, mine: d?.mine.length,
      done: this.done?.list.length,
      assigned: d?.assigned.length, mentioned: d?.mentioned.length, created: d?.created.length,
      runs: d ? d.mine.flatMap((p) => p.runs ?? []).length : null,
      alerts: this.alerts ? this.alerts.repos.reduce((n, r) => n + r.total, 0) : null };
    const parentTab = (id, label) => h_flex().id(`gp-${id}`).h_full().gap(6).items_center().cursor_pointer().text_size(13)
      .text_color(parent === id ? t.foreground : t.dim).when(parent === id, (el) => el.font_medium())
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.setView(cx, id))
      .child(label).when(counts[id] != null, (el) => el.child(div().text_size(11)
        .text_color(id === "actions" && counts[id] > 0 ? t.ansi1 : t.dim).child(String(counts[id]))));
    const subTab = ([id, label]) => h_flex().id(`gs-${id}`).h(24).px(8).gap(5).items_center().rounded(6).cursor_pointer().text_size(11.5)
      .when(sub === id, (el) => el.bg(t.selected)).text_color(sub === id ? t.foreground : t.muted)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => this.setView(cx, parent, id))
      .child(label).when(subCount[id] != null, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(subCount[id]))));
    const filter = filterFor(this, sub);
    const { rows, empty } = this.body(t);
    const busy = this.loading || this.alertsLoading || this.doneLoading;
    const box = filterBox(t, `pr-filter-${sub}`, filter, this, "mods/pr-inbox/search.svg");
    // No rule under the header: the tabs follow.
    return frame
      .child(panelHeader(t, bare, false)
        .child(panelTitle(bare, "GitHub"))
        .children(refreshControls(t, "pr-refresh", busy, this.at,
          (_e, cx) => { this.refresh(cx); if (parent === "actions" && sub === "alerts") this.maybeAlerts(cx, true); if (parent === "prs" && sub === "done") this.maybeDone(cx, true); })))
      .child(h_flex().h(30).flex_none().px(14).gap(16).items_center()
        .child(parentTab("prs", "PRs")).child(parentTab("issues", "Issues")).child(parentTab("actions", "Actions")))
      .child(h_flex().flex_none().px(10).pt(4).pb(2).gap(4).overflow_hidden().children(SUBS[parent].map(subTab)))
      .child(parent === "prs" ? h_flex().flex_none().pr(10).items_center().child(box.flex_1().min_w(0).mr(6)).child(this.sortMenu(t)) : box)
      .when(Boolean(this.error), (el) => el.child(div().px(14).py(6).text_size(12).text_color(t.ansi1).child(this.error)))
      .when(Boolean(this.busy), (el) => el.child(div().px(14).py(4).text_size(12).text_color(t.dim).child(this.busy)))
      .when(Boolean(this.actionError) && !this.sheet, (el) => el.child(div().id("pr-act-err").px(14).py(4).text_size(12).text_color(t.ansi1).cursor_pointer()
        .tooltip("Click to dismiss").on_click((_e, cx) => { this.actionError = null; cx.notify(); }).child(this.actionError)))
      .when(Boolean(this.notice) && !this.busy, (el) => el.child(div().px(14).py(4).text_size(12).text_color(t.ansi2).child(this.notice)))
      .child(scrollList(t, "pr-list", rows, empty ?? ""))
      .children(sheet(this, t) ?? []);
  }
}
