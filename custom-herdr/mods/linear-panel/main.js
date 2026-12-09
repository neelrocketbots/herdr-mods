// Linear panel: a side panel (next to Files, Changes, PRs and Worktrees,
// opened by the top bar's Linear button), or a dialog in layouts without a
// "linear" panel slot. Three tabs, all from Linear's API with your personal
// key (see linear.js):
//
//   Mine     your open assigned issues by status (In progress, Todo, Triage;
//            Backlog folded), urgent first. Click: go to its worktree's space,
//            else open it in Linear. "worktree" makes (or opens) the worktree
//            for it in the focused terminal's repo, through issue-worktree.
//   Project  the Linear project the focused branch names (herdr-mods.json
//            linear.projectBranchPrefixes, e.g. flight/<slug>): status, progress,
//            lead, target, milestones, resource chips (links and Linear
//            documents), and its issues with assignee and linked PRs. Only when the branch names one.
//   Inbox    your latest Linear notifications, unread first marked. Click
//            opens the issue or project. The unread count goes to
//            shared("linear.unread") for the top bar's Linear button.
//
// Refreshes every 2 minutes while shown, the inbox every 5 while hidden (for
// the count), never while the window is hidden. Results are kept in
// localStorage, so the panel fills at once after a restart.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, theme, setShared, checking, props, nextCommand } from "herdr";
import { linearId, projectSlug, projectStatus, myIssues, projectDetail, notifications, describe, NoLinearKey, STATUS_COLOR, KEYCHAIN } from "./linear.js";
import { readSettings, linearOf } from "./editor.js";
import { panelSlot, showPanel, registerPanel, focusedContext, spaceAt, openUrl, ago as agoMo, loadJSON, saveJSON, setSharedIfChanged,
  paused, resumeDue, panelFrame, panelHeader, panelTitle, refreshControls, scrollList, foldHeader, row, chip, actionButton,
  makeFilters, filterFor, filterBox, matches, copyButton } from "./core.js";

const SHOWN_MS = 2 * 60_000;
const HIDDEN_MS = 5 * 60_000;   // inbox only, for the unread count
const OPENED_MS = 60_000;       // on opening, refresh data older than this
const TREES_MS = 30_000;        // the focused repo's worktrees
const CACHE_KEY = "linear-panel.cache.v1";
const UNREAD_KEY = "linear.unread";
const CREATE_KEY = "issue-worktree.create";
const GROUPS = [["started", "In progress"], ["unstarted", "Todo"], ["triage", "Triage"], ["backlog", "Backlog"], ["completed", "Done"]];
const FOLDED = new Set(["backlog", "completed"]);

const ago = (at) => agoMo(at, false); // "75d", never months
// "Notion", "Figma", "GitHub" for well-known link hosts, else the bare host.
const HOSTS = { "notion.so": "Notion", "notion.com": "Notion", "figma.com": "Figma", "github.com": "GitHub",
  "google.com": "Google", "slack.com": "Slack", "loom.com": "Loom" };
const host = (url) => {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    const k = Object.keys(HOSTS).find((d) => h === d || h.endsWith(`.${d}`));
    return k ? HOSTS[k] : h;
  } catch { return ""; }
};
// Urgent first, no priority last, then the most recently updated.
const byPriority = (a, b) => ((a.priority || 9) - (b.priority || 9)) || (Date.parse(b.updated ?? 0) - Date.parse(a.updated ?? 0));

export default class LinearPanel extends View {
  init(_props, cx) {
    this.tab = "mine";
    this.mine = null;      // { at, list }
    this.inbox = null;     // { at, list }
    this.projects = {};    // slug -> { at, data } (data null: no such project)
    this.loading = new Set();
    this.error = null;
    this.noKey = false;
    this.expanded = new Set();
    makeFilters(this, { mine: "Filter my issues by ID, title or description",
      project: "Filter the project's issues by ID, title, description or person",
      inbox: "Filter notifications by person, issue or comment" });
    this.trees = { cwd: null, at: 0, repo: false, byId: new Map() }; // focused repo: issue ID -> worktree path
    this.prefixes = [];
    this.shown = false;
    if (checking()) return;
    registerPanel("linear");
    const c = loadJSON(CACHE_KEY);
    if (c) { this.mine = c.mine ?? null; this.inbox = c.inbox ?? null; this.projects = c.projects ?? {}; }
    this.publish();
    this.tick(cx);
    cx.timer.every(30_000, (cx) => this.tick(cx));
    // linear-panel.mine / .project / .inbox (palette): show that tab.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (!["mine", "project", "inbox"].includes(c)) continue;
        this.tab = c;
        if (!this.visible()) showPanel("linear");
        this.tick(cx);
        cx.notify();
      }
    });
  }

  save() {
    saveJSON(CACHE_KEY, { mine: this.mine, inbox: this.inbox, projects: this.projects });
  }

  publish() {
    const n = this.inbox?.list.filter((x) => !x.read).length ?? 0;
    setSharedIfChanged(UNREAD_KEY, n);
  }

  visible() {
    return Boolean(props()?.overlay) || panelSlot("linear").shown;
  }

  // The focused terminal's folder, branch and machine.
  context() {
    return focusedContext();
  }

  slug() {
    const ctx = this.context();
    return ctx?.branch ? projectSlug(ctx.branch, this.prefixes) : null;
  }

  tick(cx) {
    if (paused(this)) return;
    cx.spawn(async (cx) => {
      this.prefixes = await readSettings().then((s) => linearOf(s).prefixes, () => this.prefixes);
      const shown = this.visible(), now = Date.now();
      const old = (d, ms) => !d || now - d.at > ms;
      if (old(this.inbox, shown ? SHOWN_MS : HIDDEN_MS)) this.load(cx, "inbox");
      if (!shown) return;
      if (old(this.mine, SHOWN_MS)) this.load(cx, "mine");
      const slug = this.slug();
      const pr = this.projects[slug];  // cached before resources existed: reload
      if (slug && (old(pr, SHOWN_MS) || (pr.data && !pr.data.docs))) this.load(cx, "project", slug);
      this.loadTrees(cx);
    });
  }

  load(cx, what, slug) {
    const key = slug ? `${what}:${slug}` : what;
    if (this.loading.has(key)) return;
    this.loading.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (what === "inbox") { this.inbox = { at: Date.now(), list: await notifications() }; this.publish(); }
        else if (what === "mine") this.mine = { at: Date.now(), list: await myIssues() };
        else {
          const found = (await projectStatus([slug]))[slug];
          this.projects[slug] = { at: Date.now(), data: found ? await projectDetail(found.slugId) : null };
        }
        this.error = null; this.noKey = false;
        this.save();
      } catch (e) {
        if (e instanceof NoLinearKey) this.noKey = true;
        else this.error = String(e?.message ?? e);
      } finally {
        this.loading.delete(key);
        cx.notify();
      }
    });
  }

  // Which issues have a worktree in the focused repo: issue ID (from each
  // worktree's branch) -> its folder. Local repos only.
  loadTrees(cx) {
    const ctx = this.context();
    if (!ctx || ctx.machine) return;
    if (this.trees.cwd === ctx.cwd && Date.now() - this.trees.at < TREES_MS) return;
    this.trees.cwd = ctx.cwd; this.trees.at = Date.now();
    cx.spawn(async (cx) => {
      const r = await exec("git", ["worktree", "list", "--porcelain"], { cwd: ctx.cwd, timeout: 5000 }).catch(() => null);
      const byId = new Map();
      for (const block of (r?.code === 0 ? r.stdout : "").split(/\n\n+/)) {
        const path = block.match(/^worktree (.+)$/m)?.[1], branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
        const id = branch ? linearId(branch) : null;
        if (path && id && !byId.has(id)) byId.set(id, path);
      }
      this.trees.byId = byId;
      this.trees.repo = r?.code === 0;
      cx.notify();
    });
  }


  // Hand the issue to issue-worktree in its panel: open the worktree there is,
  // else create .worktrees/<ID> from origin/master.
  worktree(issue) {
    const path = this.trees.byId.get(issue.id);
    setShared(CREATE_KEY, path ? { path } : { name: issue.id });
    showPanel("worktrees");
    this.trees.at = 0;
  }

  issueRow(i, t, { project = true, assignee = false } = {}) {
    const d = describe(i);
    const path = this.trees.byId.get(i.id), space = path ? spaceAt(path) : null;
    const tint = i.color ?? t[STATUS_COLOR[i.type] ?? "muted"];
    const action = (id, label, tip, fn) => actionButton(t, id, label, () => fn()).tooltip(tip);
    const canTree = !this.context()?.machine && this.trees.repo;
    return row(t, `li-${i.id}`)
      .on_hover((on, cx) => { const was = this.hoverId; this.hoverId = on ? i.id : was === i.id ? null : was; if (this.hoverId !== was) cx.notify(); })
      .on_click(() => (space ? run("space.select", { id: space.id }) : openUrl(i.url)))
      .tooltip(`${d.tip}${space ? "\nClick: go to its worktree's space" : "\nClick: open in Linear"}`)
      .child(h_flex().gap(6).items_center()
        .when(Boolean(d.note), (el) => el.child(div().flex_none().text_size(11).text_color(t[d.noteColor] ?? t.dim).child(d.note)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(i.title))
        .when(canTree, (el) => el.child(action(`li-wt-${i.id}`, space ? "space" : path ? "open" : "worktree",
          path ? `Open ${path}` : `Make .worktrees/${i.id} from origin/master`, () => this.worktree(i))))
        .child(action(`li-ln-${i.id}`, "↗", "Open in Linear", () => openUrl(i.url))))
      .child(h_flex().gap(6).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
        .child(div().flex_none().child(i.id))
        .child(copyButton(t, this, `li-cp-${i.id}`, i.id, "linear-panel", this.hoverId === i.id))
        .child(h_flex().flex_none().gap(4).items_center().child(div().size(6).rounded(3).bg(tint)).child(i.state))
        .when(assignee, (el) => el.child(div().min_w(0).truncate().max_w(110).child(i.assignee ?? "unassigned")))
        .when(project && Boolean(i.project), (el) => el.child(div().min_w(0).truncate().child(i.project)))
        .children((i.prs ?? []).slice(0, 2).map((p) => div().id(`li-pr-${i.id}-${p.number}`).flex_none().text_color(t.ansi2)
          .hover((s) => s.text_color(t.foreground)).tooltip(`${p.repo}#${p.number}`)
          .on_click((_e, cx) => { cx.stop_propagation(); openUrl(p.url); }).child(`#${p.number}`)))
        .child(div().flex_1()));
  }

  // Issues grouped by status type, with Backlog and Done folded. Filtering:
  // only matching issues, every group open.
  groups(list, t, scope, opts) {
    const out = [], q = this.query;
    for (const [type, label] of GROUPS) {
      const items = list.filter((i) => i.type === type && matches(q, i.id, i.title, i.desc, i.state, i.assignee, i.project,
        (i.prs ?? []).map((p) => `#${p.number}`))).sort(byPriority);
      if (!items.length) continue;
      const k = `${scope}:${type}`, open = q ? true : FOLDED.has(type) ? this.expanded.has(k) : !this.expanded.has(k);
      out.push(foldHeader(t, `lg-${k}`, open, `${label}  ${items.length}`, this.expanded, k).pt(8).pb(3));
      if (open) out.push(...items.map((i) => this.issueRow(i, t, opts)));
    }
    return out;
  }

  projectHead(p, t) {
    const pct = Math.round((p.progress ?? 0) * 100);
    const tint = p.color ?? t[STATUS_COLOR[p.type] ?? "muted"];
    return v_flex().id("lp-head").flex_none().mx(6).mb(4).px(10).py(9).gap(6).rounded(8).bg(t.raised).cursor_pointer()
      .hover((s) => s.opacity(0.92)).tooltip("Open the project in Linear").on_click(() => openUrl(p.url))
      .child(h_flex().gap(6).items_center()
        .child(svg("mods/linear-panel/linear.svg").size(13).flex_none().text_color(tint))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(p.title))
        .child(div().flex_none().text_size(11.5).text_color(tint).child(p.state)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().h(4).rounded(2).bg(t.input).child(div().h_full().rounded(2).w(`${pct}%`).bg(tint)))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(`${pct}%`)))
      .child(h_flex().gap(10).text_size(11.5).text_color(t.dim)
        .when(Boolean(p.lead), (el) => el.child(div().child(`Lead ${p.lead}`)))
        .when(Boolean(p.target), (el) => el.child(div().child(`Target ${describe({ ...p, progress: null }).note}`))))
      .children(p.milestones.map((m, i) => h_flex().id(`lp-ms-${i}`).gap(8).items_center().text_size(11.5).text_color(t.muted)
        .child(div().flex_1().min_w(0).truncate().child(m.name))
        .child(div().w(60).flex_none().h(3).rounded(2).bg(t.input).child(div().h_full().rounded(2).w(`${Math.round(m.progress ?? 0)}%`).bg(t.accent)))
        .child(div().w(30).flex_none().text_right().text_color(t.dim).child(`${Math.round(m.progress ?? 0)}%`))));
  }

  // The project's resources as chips under the project card: its links
  // (Notion, Figma, …, with the host after the name) then its Linear
  // documents, newest edit first, wrapping onto more lines. Click opens one.
  resources(p, t) {
    const items = [...(p.links ?? []).map((l) => ({ ...l, note: host(l.url), tip: l.url })),
      ...(p.docs ?? []).map((d) => ({ ...d, note: "",
        tip: [`Linear document: ${d.title}`, d.by && `By ${d.by}`, `Edited ${ago(d.updated)} ago`].filter(Boolean).join("\n") }))];
    if (!items.length) return [];
    return [h_flex().id("lp-res").flex_none().flex_wrap().px(8).pt(2).pb(6).gap(4)
      .children(items.map((r) => chip(t, `lr-${r.id}`).bg(t.raised).cursor_pointer()
        .tooltip(`${r.tip}\nClick: open`).on_click(() => openUrl(r.url))
        .child(div().max_w(170).truncate().child(r.title))
        .when(Boolean(r.note), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(r.note)))))];
  }

  inboxRow(n, t) {
    return row(t, `ln-${n.id}`).gap(2).on_click(() => openUrl(n.url))
      .child(h_flex().gap(6).items_center().text_size(12)
        .child(div().size(6).rounded(3).flex_none().bg(n.read ? t.background : t.accent))
        .child(div().flex_none().text_color(n.read ? t.muted : t.foreground).font_medium().child(n.actor))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(n.what))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(n.at))))
      .when(Boolean(n.subject), (el) => el.child(div().pl(12).truncate().text_size(12).text_color(n.read ? t.dim : t.foreground).child(n.subject)))
      .when(Boolean(n.comment), (el) => el.child(div().pl(12).truncate().text_size(11.5).text_color(t.dim).child(n.comment)));
  }

  render(cx) {
    if (resumeDue(this)) this.tick(cx);
    const shown = this.visible();
    if (shown && !this.shown && !checking()) {
      const stale = (d) => !d || Date.now() - d.at > OPENED_MS;
      if (stale(this.mine) || stale(this.inbox)) this.tick(cx);
      this.trees.at = 0;
      this.loadTrees(cx);
    }
    this.shown = shown;
    const t = theme();
    const slug = this.slug(), proj = slug ? this.projects[slug] : null;
    const tab = this.tab === "project" && !slug ? "mine" : this.tab;
    const unread = this.inbox?.list.filter((x) => !x.read).length ?? 0;
    const open = (this.mine?.list ?? []).filter((i) => i.type !== "backlog").length;
    const tabButton = (id, label, n) => h_flex().id(`lt-${id}`).h(26).px(9).gap(5).items_center().rounded(6).cursor_pointer().text_size(12)
      .bg(tab === id ? t.selected : t.background).text_color(tab === id ? t.foreground : t.muted)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.tab = id; this.tick(cx); cx.notify(); })
      .child(label).when(n !== null && n !== undefined, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(n))));
    const filter = filterFor(this, tab);
    let rows = [], empty = "";
    if (tab === "mine") {
      rows = this.mine ? this.groups(this.mine.list, t, "mine", { project: true }) : [];
      empty = this.mine ? "No open issues assigned to you" : this.loading.has("mine") ? "Loading your issues…" : "";
    } else if (tab === "project") {
      const p = proj?.data;
      // Filtering: the matching issues only, without the project card and chips.
      rows = p ? [...(this.query ? [] : [this.projectHead(p, t), ...this.resources(p, t)]),
        ...this.groups(p.issues, t, `project:${slug}`, { project: false, assignee: true })] : [];
      empty = proj && !p ? `No Linear project whose URL ends in ${slug}` : "Loading the project…";
    } else {
      const list = (this.inbox?.list ?? []).filter((n) => matches(this.query, n.actor, n.what, n.subject, n.comment));
      rows = [...list.filter((n) => !n.read), ...list.filter((n) => n.read)].map((n) => this.inboxRow(n, t));
      empty = this.inbox ? "No notifications" : this.loading.has("inbox") ? "Loading notifications…" : "";
    }
    if (this.query && !rows.length && (tab !== "project" || proj?.data)) empty = `Nothing matches “${this.query.trim()}”`;
    const at = tab === "mine" ? this.mine?.at : tab === "inbox" ? this.inbox?.at : proj?.at;
    const busy = this.loading.size > 0;
    const bare = props()?.bare === true;
    return panelFrame("linear-panel", t, bare)
      .child(panelHeader(t, bare)
        .child(panelTitle(bare, "Linear"))
        .children(refreshControls(t, "lp-refresh", busy, at, (_e, cx) => {
          this.load(cx, tab === "project" ? "project" : tab, tab === "project" ? slug : undefined);
          if (tab === "mine") { this.trees.at = 0; this.loadTrees(cx); }
        }, ago)))
      .child(h_flex().flex_none().px(10).py(8).gap(4).border_b(1).border_color(t.border)
        .child(tabButton("mine", "Mine", this.mine ? open : null))
        .when(Boolean(slug), (el) => el.child(tabButton("project", "Project", proj?.data ? `${Math.round((proj.data.progress ?? 0) * 100)}%` : null)))
        .child(tabButton("inbox", "Inbox", this.inbox ? unread : null)))
      .when(!this.noKey, (el) => el.child(filterBox(t, `lp-filter-${tab}`, filter, this, "mods/linear-panel/search.svg")))
      .when(this.noKey, (el) => el.child(div().px(14).py(10).text_size(12).text_color(t.muted)
        .child(`No Linear API key. Make a personal key in Linear (Settings › Account › Security & access), then run: security add-generic-password -a "$USER" -s ${KEYCHAIN} -w`)))
      .when(Boolean(this.error) && !this.noKey, (el) => el.child(div().px(14).py(8).text_size(12).text_color(t.ansi1).child(this.error)))
      .child(scrollList(t, "lp-list", rows, this.noKey ? null : empty));
  }
}
