// GitHub panel (mod pr-inbox): a side panel (the layout's "prs" slot, opened by
// the top bar's GitHub button), or a dialog (`mod.open:pr-inbox`, cmd-alt-p) in
// layouts without that slot. Read only: everything comes from `gh api graphql`
// with gh's own login, and buttons only open GitHub pages.
//
//   PRs      Needs you: your PRs that need you (CI failing, changes requested,
//            unresolved threads, ready to merge) and review requests; the
//            rest of yours folded. Review: requests with size, re-review
//            (pushed after your review) and the team asked. Mine: all yours.
//   Issues   open issues assigned to you, mentioning you, or opened by you,
//            with labels and the PRs that close them.
//   Actions  Runs: GitHub Actions runs on your open PRs, failing first (with
//            the failed checks), running (jobs done / total), passed folded.
//            Alerts: open Dependabot alerts in the repos of your PRs, by
//            severity (loaded when that tab opens).
//
// Click a PR: go to your space for its branch, else open it; ↗ always opens
// GitHub. Refreshes every 3 minutes while shown (and on opening when over a
// minute old), every 10 while hidden, for the top bar's count; never while
// the window is hidden. Results are kept in localStorage.
// Publishes the Needs-you count as shared("github.needs") for the top bar.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { exec, run, theme, spaces, shared, setShared, checking, layout, props, window, nextCommand } from "herdr";

const PR_FIELDS = `number title url isDraft updatedAt headRefName reviewDecision mergeable additions deletions
  repository { nameWithOwner } author { login }`;
const ISSUE_FIELDS = `number title url updatedAt repository { nameWithOwner } author { login }
  labels(first: 5) { nodes { name color } } closedByPullRequestsReferences(first: 3) { nodes { number url } }`;
const QUERY = `query {
  viewer { login }
  mine: search(query: "is:pr is:open archived:false author:@me", type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS}
    reviewThreads(first: 50) { nodes { isResolved } }
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } }
  review: search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS}
    reviewRequests(first: 10) { nodes { requestedReviewer { ... on Team { name } ... on User { login } } } }
    reviews(last: 30) { nodes { author { login } submittedAt } }
    commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } } } } }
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
const CACHE_KEY = "pr-inbox.cache.v2";
const VIEW_KEY = "pr-inbox.view";
const NEEDS_KEY = "github.needs";
const STALE_DAYS = 30;
const BOTS = new Set(["github-actions", "dependabot", "renovate", "crowdin", "snyk-bot"]);
const isBot = (login) => !login || login.endsWith("[bot]") || BOTS.has(login);
const stale = (x) => Date.now() - Date.parse(x.updated) > STALE_DAYS * 86400_000;
const CI = { SUCCESS: ["ansi2", "CI passing"], FAILURE: ["ansi1", "CI failing"], ERROR: ["ansi1", "CI error"],
  PENDING: ["ansi3", "CI running"], EXPECTED: ["ansi3", "CI waiting"] };
const SEVERITY = [["CRITICAL", "Critical", "ansi1"], ["HIGH", "High", "ansi1"], ["MODERATE", "Moderate", "ansi3"], ["LOW", "Low", "dim"]];
const SUBS = { prs: [["needs", "Needs you"], ["review", "Review"], ["mine", "Mine"]],
  issues: [["assigned", "Assigned"], ["mentioned", "Mentioned"], ["created", "Created"]],
  actions: [["runs", "Runs"], ["alerts", "Alerts"]] };
const FAILED = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"]);

const ago = (iso) => {
  const d = (Date.now() - Date.parse(iso)) / 1000;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h` : d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
};
const short = (repo) => repo.split("/")[1];

// GitHub's answers -> plain rows.
function packPr(n, me) {
  const commit = n.commits?.nodes?.[0]?.commit;
  const pr = { repo: n.repository.nameWithOwner, number: n.number, title: n.title, url: n.url, draft: n.isDraft,
    updated: n.updatedAt, branch: n.headRefName, decision: n.reviewDecision, mergeable: n.mergeable,
    add: n.additions ?? 0, del: n.deletions ?? 0, author: n.author?.login ?? null, ci: commit?.statusCheckRollup?.state ?? null };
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

export default class GitHubPanel extends View {
  init(_props, cx) {
    this.data = null;    // { me, mine, review, assigned, mentioned, created }
    this.alerts = null;  // { at, repos: [{ repo, total, alerts }] }
    this.error = null;
    this.loading = false;
    this.alertsLoading = false;
    this.at = 0;
    this.view = { parent: "prs", sub: { prs: "needs", issues: "assigned", actions: "runs" } };
    this.expanded = new Set();
    this.shown = false;
    if (checking()) return;
    const panels = shared("workspace.panels") ?? ["files", "changes"];
    if (!panels.includes("prs")) setShared("workspace.panels", [...panels, "prs"]);
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
      if (c?.data) { this.data = c.data; this.at = c.at; this.alerts = c.alerts ?? null; }
      const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
      if (v?.parent && SUBS[v.parent]) this.view = { parent: v.parent, sub: { ...this.view.sub, ...v.sub } };
    } catch {}
    this.maybeRefresh(cx);
    cx.timer.every(30_000, (cx) => this.maybeRefresh(cx));
    // pr-inbox.<tab> (palette): prs, issues, actions, or a sub-tab such as alerts.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const parent = SUBS[c] ? c : Object.keys(SUBS).find((p) => SUBS[p].some(([id]) => id === c));
        if (!parent) continue;
        this.setView(cx, parent, SUBS[c] ? undefined : c);
        if (!this.visible() && !props()?.overlay) { run("layout.select", { stack: "panel-body", child: "prs" }); run("layout.show", { id: "panel" }); }
      }
    });
  }

  visible() {
    if (props()?.overlay) return true;
    const find = (n, id) => !n || typeof n !== "object" ? null : n.id === id ? n : (n.children ?? []).reduce((f, c) => f ?? find(c, id), null);
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    return Boolean(panel && !panel.hidden && body?.active === "prs");
  }

  maybeRefresh(cx) {
    if (window()?.visible === false) { this.paused = true; return; }
    this.paused = false;
    if (Date.now() - this.at > (this.visible() ? SHOWN_MS : HIDDEN_MS)) this.refresh(cx);
    if (this.visible() && this.view.parent === "actions" && this.view.sub.actions === "alerts") this.maybeAlerts(cx);
  }

  save() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: this.at, data: this.data, alerts: this.alerts })); } catch {}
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
        if (shared(NEEDS_KEY) !== n) setShared(NEEDS_KEY, n); // only on change: setShared re-renders every mod
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loading = false;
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
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(this.view)); } catch {}
    if (parent === "actions" && this.view.sub.actions === "alerts") this.maybeAlerts(cx);
    cx.notify();
  }

  spaceFor(pr) {
    return spaces().find((s) => !s.machine && s.branch === pr.branch) ?? null;
  }

  openUrl(url) {
    if (url) exec("open", [url]).catch(() => {});
  }

  // A row: an icon, the title, things on the right; a dim line under it.
  item(t, id, { icon, iconColor, title, right = [], meta = [], onClick, tip }) {
    return v_flex().id(id).flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(onClick).when(Boolean(tip), (el) => el.tooltip(tip))
      .child(h_flex().gap(7).items_center()
        .child(svg(`mods/pr-inbox/${icon}.svg`).size(14).flex_none().text_color(iconColor))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
        .children(right))
      .child(h_flex().pl(21).gap(7).items_center().text_size(11.5).text_color(t.dim).children(meta));
  }

  link(t, id, label, url, tip) {
    return div().id(id).flex_none().px(4).rounded(4).text_size(11).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); this.openUrl(url); }).child(label);
  }

  prRow(pr, t, { review = false, reason = null } = {}) {
    const ci = CI[pr.ci];
    const space = this.spaceFor(pr);
    const words = [];
    if (reason) words.push(reason);
    else {
      if (pr.draft) words.push(["draft", "dim"]);
      if (pr.decision === "APPROVED") words.push(["approved", "ansi2"]);
      if (pr.decision === "CHANGES_REQUESTED") words.push(["changes requested", "ansi1"]);
      if (pr.mergeable === "CONFLICTING") words.push(["conflicts", "ansi1"]);
    }
    if (review && pr.rereview) words.push(["re-review", "ansi3"]);
    const id = `${pr.repo}-${pr.number}`;
    return this.item(t, `pr-${id}`, {
      icon: "pr", iconColor: pr.draft ? t.dim : t.ansi2, title: pr.title,
      right: [...(ci ? [div().size(7).rounded(4).flex_none().bg(t[ci[0]])] : []), this.link(t, `pr-gh-${id}`, "↗", pr.url, "Open on GitHub")],
      meta: [div().flex_none().child(`${short(pr.repo)}#${pr.number}`),
        ...(review ? [div().flex_none().truncate().max_w(110).child(pr.author ?? "")] : []),
        ...(review ? [div().flex_none().child(`+${pr.add} −${pr.del}`)] : []),
        ...(review && pr.team ? [div().flex_none().truncate().max_w(100).child(`team: ${pr.team}`)] : []),
        ...words.map(([w, c]) => div().flex_none().text_color(t[c] ?? c).child(w)),
        ...(space ? [div().flex_none().text_color(t.accent).child("space")] : []),
        div().flex_1(), div().flex_none().child(ago(pr.updated))],
      onClick: () => (space ? run("space.select", { id: space.id }) : this.openUrl(pr.url)),
      tip: `${pr.repo}#${pr.number} · ${pr.branch}${ci ? ` · ${ci[1]}` : ""}${space ? " · click: go to its space" : " · click: open on GitHub"}`,
    });
  }

  issueRow(i, t, by) {
    const id = `${i.repo}-${i.number}`;
    return this.item(t, `is-${id}`, {
      icon: "issue", iconColor: t.ansi2, title: i.title,
      right: [this.link(t, `is-gh-${id}`, "↗", i.url, "Open on GitHub")],
      meta: [div().flex_none().child(`${short(i.repo)}#${i.number}`),
        ...(by && i.author ? [div().flex_none().child(`by ${i.author}`)] : []),
        ...i.labels.slice(0, 3).map((l) => div().flex_none().px(5).rounded(4).text_size(10.5).bg(l.color + "22").text_color(l.color).child(l.name)),
        ...i.prs.slice(0, 2).map((p) => this.link(t, `is-pr-${id}-${p.number}`, `#${p.number}`, p.url, "The PR that closes it").text_color(t.ansi2)),
        div().flex_1(), div().flex_none().child(ago(i.updated))],
      onClick: () => this.openUrl(i.url), tip: `${i.repo}#${i.number}`,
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
      onClick: () => this.openUrl(r.url), tip: `${r.repo} · ${r.branch} · #${r.pr}`,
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
      onClick: () => this.openUrl(a.url), tip: a.summary,
    });
  }

  heading(t, label, n) {
    return h_flex().flex_none().px(10).pt(8).pb(3).gap(6).text_size(11.5).text_color(t.dim).child(label).when(n != null, (el) => el.child(String(n)));
  }

  fold(t, key, label, rows) {
    if (!rows.length) return [];
    const open = this.expanded.has(key);
    return [h_flex().id(`fold-${key}`).flex_none().px(10).py(6).gap(6).rounded(7).cursor_pointer().text_size(11.5).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { open ? this.expanded.delete(key) : this.expanded.add(key); cx.notify(); })
      .child(open ? "▾" : "▸").child(`${label} (${rows.length})`), ...(open ? rows : [])];
  }

  body(t) {
    const d = this.data, { parent } = this.view, sub = this.view.sub[parent];
    if (!d) return { rows: [], empty: this.loading ? "Loading from GitHub…" : "" };
    if (parent === "prs") {
      if (sub === "needs") {
        const { own, asked, rest } = this.needs();
        const rows = [...(own.length ? [this.heading(t, "Your PRs"), ...own.map((p) => this.prRow(p, t, { reason: needsYou(p) }))] : []),
          ...(asked.length ? [this.heading(t, "Review requested"), ...asked.map((p) => this.prRow(p, t, { review: true }))] : []),
          ...this.fold(t, "needs:rest", "Waiting on others", rest.map((p) => this.prRow(p, t)))];
        return { rows, empty: "Nothing needs you" };
      }
      const review = sub === "review", list = review ? d.review : d.mine;
      const main = [], bots = [], old = [];
      for (const p of list) (review && isBot(p.author) ? bots : stale(p) ? old : main).push(p);
      return { rows: [...main.map((p) => this.prRow(p, t, { review })), ...this.fold(t, `${sub}:bots`, "Bots", bots.map((p) => this.prRow(p, t, { review }))),
        ...this.fold(t, `${sub}:old`, `No activity for ${STALE_DAYS}+ days`, old.map((p) => this.prRow(p, t, { review })))],
        empty: review ? "Nothing waiting on your review" : "No open pull requests" };
    }
    if (parent === "issues") {
      const list = d[sub] ?? [];
      return { rows: list.map((i) => this.issueRow(i, t, sub !== "created")), empty: { assigned: "No open issues assigned to you", mentioned: "No open issues mentioning you", created: "No open issues you opened" }[sub] };
    }
    if (sub === "runs") {
      // Runs on PRs idle for STALE_DAYS fold away and don't count.
      const recent = (old) => d.mine.filter((p) => stale(p) === old).flatMap((p) => p.runs ?? []).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
      const runs = recent(false), older = recent(true);
      const by = (s) => runs.filter((r) => runState(r) === s);
      const failing = by("failing"), running = by("running"), passed = [...by("passed"), ...by("other")];
      return { rows: [...(failing.length ? [this.heading(t, "Failing", failing.length), ...failing.map((r) => this.runRow(r, t))] : []),
        ...(running.length ? [this.heading(t, "Running", running.length), ...running.map((r) => this.runRow(r, t))] : []),
        ...this.fold(t, "runs:passed", "Passed", passed.map((r) => this.runRow(r, t))),
        ...this.fold(t, "runs:older", `PRs idle for ${STALE_DAYS}+ days`, older.map((r) => this.runRow(r, t)))], empty: "No GitHub Actions runs on your open PRs" };
    }
    if (!this.alerts) return { rows: [], empty: this.alertsLoading ? "Loading Dependabot alerts…" : "" };
    const all = this.alerts.repos.flatMap((r) => r.alerts.map((a) => ({ a, repo: r.repo })));
    const rows = [];
    for (const [sev, label, color] of SEVERITY) {
      const list = all.filter((x) => x.a.severity === sev);
      if (!list.length) continue;
      const shown = list.map(({ a, repo }) => this.alertRow(a, repo, t, t[color]));
      if (sev === "LOW") rows.push(...this.fold(t, "alerts:low", label, shown));
      else rows.push(this.heading(t, label, list.length), ...shown);
    }
    const more = this.alerts.repos.filter((r) => r.total > r.alerts.length);
    return { rows: [...rows, ...more.map((r) => div().px(10).py(6).text_size(11.5).text_color(t.dim).child(`${short(r.repo)}: ${r.total - r.alerts.length} more on GitHub`))],
      empty: `No open Dependabot alerts in ${this.alerts.repos.map((r) => short(r.repo)).join(", ") || "your PRs' repos"}` };
  }

  render(cx) {
    if (this.paused && window()?.visible) this.maybeRefresh(cx);
    const shown = this.visible();
    if (shown && !this.shown && !checking() && Date.now() - this.at > OPENED_MS) this.refresh(cx);
    this.shown = shown;
    const t = theme();
    const d = this.data, { parent } = this.view, sub = this.view.sub[parent];
    const { own, asked } = this.needs();
    const failing = d ? d.mine.filter((p) => !stale(p)).flatMap((p) => p.runs ?? []).filter((r) => runState(r) === "failing").length : null;
    const counts = { prs: d ? own.length + asked.length : null, issues: d ? d.assigned.length : null, actions: failing };
    const subCount = { needs: counts.prs, review: d?.review.filter((p) => !isBot(p.author) && !stale(p)).length, mine: d?.mine.length,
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
      .child(label).when(subCount[id] != null, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(String(subCount[id]))));
    const { rows, empty } = this.body(t);
    const busy = this.loading || this.alertsLoading;
    // bare: embedded in a layout's sheet (Herdr 0.1.19+): no frame or rules, a 32px header.
    const bare = props()?.bare === true;
    return v_flex().id("pr-inbox").size_full().min_h(0).overflow_hidden()
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .text_color(t.foreground).text_size(13)
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, (el) => el.text_size(12.5))
        .child((bare ? div().font_medium() : div().font_semibold()).child("GitHub"))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(busy ? "refreshing…" : this.at ? `updated ${ago(new Date(this.at).toISOString())} ago` : ""))
        .child(div().id("pr-refresh").px(6).py(1).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Refresh").on_click((_e, cx) => { this.refresh(cx); if (parent === "actions" && sub === "alerts") this.maybeAlerts(cx, true); }).child("↻")))
      .child(h_flex().h(30).flex_none().px(14).gap(16).items_center()
        .child(parentTab("prs", "PRs")).child(parentTab("issues", "Issues")).child(parentTab("actions", "Actions")))
      .child(h_flex().flex_none().px(10).pt(4).pb(6).gap(4).children(SUBS[parent].map(subTab)))
      .when(Boolean(this.error), (el) => el.child(div().px(14).py(6).text_size(12).text_color(t.ansi1).child(this.error)))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("pr-list").absolute().inset_0().overflow_y_scroll().p(6).gap(1)
          .children(rows)
          .when(!rows.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(empty ?? ""))))
        .child(Scrollbar.vertical("pr-list").absolute().inset_0()));
  }
}
