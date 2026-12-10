// Linear panel: a side panel (next to Files, Changes, PRs and Worktrees,
// opened by the top bar's Linear button), or a dialog in layouts without a
// "linear" panel slot. Three tabs, all from Linear's API with your personal
// key (see linear.js and linear-detail.js):
//
//   Mine     your issues: Open (assigned, not done), Created (by you, open)
//            and Recently done (completed in the last 14 days). Grouped by
//            status, project, cycle or priority and sorted by priority, due
//            date, update or estimate (both remembered). Your team's active
//            cycle on top. A hovered row offers Status ▾, Worktree and Copy
//            branch. A click opens the issue's detail.
//   Project  the Linear project the focused branch names (herdr-mods.json
//            linear.projectBranchPrefixes, e.g. flight/<slug>): status, progress,
//            lead, target, milestones, resource chips (links and Linear
//            documents), and its issues with assignee and linked PRs. Only when the branch names one.
//   Inbox    your notifications: Unread, All, Snoozed, and Mark all read. A
//            click opens one in place: the comment thread, a reply box, Open
//            issue, Mark read, Snooze and Send to agent. The unread count goes
//            to shared("linear.unread") for the top bar's Linear button.
//
// The issue detail (detail.js) replaces the list until "←": its fields, each
// a picker that changes it, the worktree and space buttons, a Summary
// (description, sub-issues, PRs, relations) and an Activity tab (history and
// comments, Reply, Send to agent, and a comment box).
//
// Refreshes every 2 minutes while shown, the inbox every 5 while hidden (for
// the count), never while the window is hidden. Results are kept in
// localStorage, so the panel fills at once after a restart.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, TextareaState } from "gpui-base";
import { exec, run, hc, theme, shared, setShared, checking, props, nextCommand, agents, panes, spaces, notify } from "herdr";
import { linearId, projectSlug, projectStatus, projectDetail, describe, NoLinearKey, STATUS_COLOR, KEYCHAIN } from "./linear.js";
import { mineLists, issueDetail, commentThread, inbox, updateIssue, createComment, markRead, snooze, WriteDenied, REPLACE_KEY } from "./linear-detail.js";
import { readSettings, linearOf } from "./editor.js";
import { panelSlot, showPanel, registerPanel, focusedContext, spaceAt, openUrl, ago as agoMo, loadJSON, saveJSON, setSharedIfChanged,
  paused, resumeDue, panelFrame, panelHeader, panelTitle, refreshControls, scrollList, foldHeader, row, chip, actionButton,
  makeFilters, filterFor, filterBox, matches, copyButton } from "./core.js";
import { dropdown, button, ring, labelChip, PRIORITY_GLYPH, ago, dueNote, estimateText, prBadge } from "./ui.js";
import { renderDetail } from "./detail.js";
import { inboxView } from "./inbox.js";

const SHOWN_MS = 2 * 60_000;
const HIDDEN_MS = 5 * 60_000;   // inbox only, for the unread count
const OPENED_MS = 60_000;       // on opening, refresh data older than this
const DETAIL_MS = 60_000;       // an issue's detail is kept this long
const TREES_MS = 30_000;        // the focused repo's worktrees
const CACHE_KEY = "linear-panel.cache.v2";
const VIEW_KEY = "linear-panel.view.v1";
const UNREAD_KEY = "linear.unread";
const CREATE_KEY = "issue-worktree.create";
const OPEN_KEY = "linear-panel.open";      // { id, tab?, at }: another mod asks to open an issue here
const GROUPS = [["started", "In progress"], ["unstarted", "Todo"], ["triage", "Triage"], ["backlog", "Backlog"], ["completed", "Done"]];
const FOLDED = new Set(["backlog", "completed"]);
const TYPE_ORDER = { started: 0, unstarted: 1, triage: 2, backlog: 3, completed: 4, canceled: 5, duplicate: 6 };
const GROUP_BY = [["status", "Status"], ["project", "Project"], ["cycle", "Cycle"], ["priority", "Priority"]];
const SORT_BY = [["priority", "Priority"], ["due", "Due date"], ["updated", "Recently updated"], ["estimate", "Estimate"]];
const MINE_TABS = [["open", "Open"], ["created", "Created"], ["done", "Recently done"]];
const PRIORITY_ORDER = [1, 2, 3, 4, 0];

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
const SORTS = {
  priority: byPriority,
  due: (a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || byPriority(a, b),
  updated: (a, b) => Date.parse(b.updated ?? 0) - Date.parse(a.updated ?? 0),
  estimate: (a, b) => (b.estimate ?? -1) - (a.estimate ?? -1) || byPriority(a, b),
};

export default class LinearPanel extends View {
  init(_props, cx) {
    this.tab = "mine";
    this.mine = null;      // { at, viewerId, open, created, done, teams }
    this.inbox = null;     // { at, list }
    this.projects = {};    // slug -> { at, data } (data null: no such project)
    this.details = {};     // issue ID -> { at, data }: the detail view's, in memory only
    this.threads = {};     // comment id -> { at, rootId, list }: the inbox's open thread
    this.loading = new Set();
    this.error = null;
    this.noKey = false;
    this.writeDenied = false; // a write failed: the key may only read
    this.writeError = null;
    this.busyWrite = null;
    this.expanded = new Set();
    this.menu = null;      // the open dropdown's key (ui.js)
    this.stack = [];       // the issue IDs the detail went through; the last is shown
    this.from = "mine";    // the tab the detail was opened from
    this.detailTab = "summary";
    this.descOpen = false;
    this.replyTo = null;   // { id (the thread's top comment), who }
    this.openNote = null;  // the inbox notification shown open
    this.openAt = shared(OPEN_KEY)?.at ?? null; // the last open request handled: older ones are ignored
    const v = loadJSON(VIEW_KEY, {});
    this.groupBy = GROUP_BY.some(([k]) => k === v.group) ? v.group : "status";
    this.sortBy = SORT_BY.some(([k]) => k === v.sort) ? v.sort : "priority";
    this.mineTab = MINE_TABS.some(([k]) => k === v.mineTab) ? v.mineTab : "open";
    this.inboxTab = ["unread", "all", "snoozed"].includes(v.inboxTab) ? v.inboxTab : "unread";
    makeFilters(this, { mine: "Filter your issues by ID, title or description",
      project: "Filter the project's issues by ID, title, description or person",
      inbox: "Filter notifications by person, issue or comment" });
    // Text boxes are made here: Herdr makes inputs only in init.
    this.composer = TextareaState.new({ placeholder: "Leave a comment… (Markdown)", rows: 3 });
    this.composer.set_auto_grow(3, 10);
    this.composer.on("focus", (_e, cx) => { this.composing = true; cx.notify(); });
    this.composer.on("blur", (_e, cx) => { this.composing = false; cx.notify(); });
    this.composer.on("submit", (e, cx) => { if (e.secondary) this.sendComment(cx); });
    this.noteReply = InputState.new({ placeholder: "Reply…" });
    this.noteReply.on("submit", (_e, cx) => this.replyToNote(cx));
    this.noteReply.on("focus", (_e, cx) => { this.replying = true; cx.notify(); });
    this.noteReply.on("blur", (_e, cx) => { this.replying = false; cx.notify(); });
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
        this.stack = [];
        if (!this.visible()) showPanel("linear");
        this.tick(cx);
        cx.notify();
      }
    });
  }

  save() {
    saveJSON(CACHE_KEY, { mine: this.mine, inbox: this.inbox, projects: this.projects });
  }

  saveView() {
    saveJSON(VIEW_KEY, { group: this.groupBy, sort: this.sortBy, mineTab: this.mineTab, inboxTab: this.inboxTab });
  }

  // Unread and not snoozed: the top bar's count.
  unread() {
    const now = Date.now();
    return (this.inbox?.list ?? []).filter((n) => !n.read && !(n.snoozed && Date.parse(n.snoozed) > now));
  }

  publish() {
    setSharedIfChanged(UNREAD_KEY, this.unread().length);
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
      const id = this.stack.at(-1);
      if (id) this.loadDetail(cx, id);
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
        if (what === "inbox") { this.inbox = { at: Date.now(), list: await inbox() }; this.publish(); }
        else if (what === "mine") this.mine = { at: Date.now(), ...(await mineLists()) };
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

  // One issue's detail, fetched on its own and kept a minute (force: now).
  loadDetail(cx, id, force = false) {
    const key = `detail:${id}`, have = this.details[id];
    if (this.loading.has(key) || (!force && have && Date.now() - have.at < DETAIL_MS)) return;
    this.loading.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.details[id] = { at: Date.now(), data: await issueDetail(id) };
        this.error = null;
      } catch (e) {
        if (e instanceof NoLinearKey) this.noKey = true;
        else this.error = `${id}: ${e?.message ?? e}`;
      } finally {
        this.loading.delete(key);
        cx.notify();
      }
    });
  }

  // The thread of an inbox notification's comment.
  loadThread(cx, commentId, force = false) {
    const key = `thread:${commentId}`, have = this.threads[commentId];
    if (!commentId || this.loading.has(key) || (!force && have && Date.now() - have.at < DETAIL_MS)) return;
    this.loading.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      try { this.threads[commentId] = { at: Date.now(), ...(await commentThread(commentId)) }; }
      catch (e) { this.threads[commentId] = { at: Date.now(), rootId: null, list: [], error: String(e?.message ?? e) }; }
      finally { this.loading.delete(key); cx.notify(); }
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

  canTree() {
    return !this.context()?.machine && this.trees.repo;
  }

  // Hand the issue to issue-worktree in its panel: open the worktree there is,
  // else create .worktrees/<ID> from origin/master.
  worktree(issue) {
    const path = this.trees.byId.get(issue.id);
    setShared(CREATE_KEY, path ? { path } : { name: issue.id });
    showPanel("worktrees");
    this.trees.at = 0;
  }

  // The local space showing the issue's worktree, if any.
  spaceOf(id) {
    const path = this.trees.byId.get(id);
    return path ? spaceAt(path) : null;
  }

  // An issue as the lists have it (before its detail loads).
  findIssue(id) {
    for (const k of ["open", "created", "done"]) { const i = this.mine?.[k]?.find((x) => x.id === id); if (i) return i; }
    for (const p of Object.values(this.projects)) { const i = p?.data?.issues?.find((x) => x.id === id); if (i) return i; }
    return null;
  }

  teamOf(issue) {
    return this.details[issue.id]?.data?.teamInfo ?? this.mine?.teams?.find((t) => t.id === issue.teamId || t.key === issue.team) ?? null;
  }

  openIssue(cx, id, from = this.tab) {
    if (!this.stack.length) this.from = from;
    if (this.stack.at(-1) !== id) this.stack.push(id);
    this.detailTab = "summary"; this.descOpen = false; this.replyTo = null; this.menu = null;
    this.loadDetail(cx, id);
    this.trees.at = 0; this.loadTrees(cx);
    cx.notify();
  }

  // Another mod set shared("linear-panel.open") = { id, tab?, at }: open that
  // issue's detail (its own request, by identifier) on the asked tab, and show
  // the panel if it's hidden.
  openRequested(cx, req) {
    const id = String(req.id).trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]*-\d+$/.test(id)) return;
    this.stack = [];
    this.openIssue(cx, id, this.tab);
    if (req.tab === "summary" || req.tab === "activity") this.detailTab = req.tab;
    if (!this.visible()) showPanel("linear");
    cx.notify();
  }

  back(cx) {
    this.stack.pop();
    this.replyTo = null; this.menu = null; this.descOpen = false; this.detailTab = "summary";
    cx.notify();
  }

  // Copy text and flash "Copied" on the control `key` for a moment.
  copy(cx, key, text) {
    cx.write_to_clipboard(text);
    this.copied = key;
    cx.timer.after(1500, (cx) => { if (this.copied === key) { this.copied = null; cx.notify(); } });
    cx.notify();
  }

  // A change to Linear: `fn` makes it; `after` runs once it's made, `undo`
  // when it fails. A key that may only read shows how to replace it.
  write(cx, what, fn, after, undo) {
    this.busyWrite = what; this.writeError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await fn();
        this.writeDenied = false;
        after?.(cx);
      } catch (e) {
        undo?.();
        if (e instanceof WriteDenied) this.writeDenied = true;
        else if (e instanceof NoLinearKey) this.noKey = true;
        else this.writeError = `${what} failed: ${e?.message ?? e}`;
      } finally {
        this.busyWrite = null;
        cx.notify();
      }
    });
  }

  // Apply `patch` to every copy of the issue (lists and detail).
  patchIssue(id, patch) {
    for (const k of ["open", "created", "done"]) for (const i of this.mine?.[k] ?? []) if (i.id === id) Object.assign(i, patch);
    const d = this.details[id]?.data;
    if (d) Object.assign(d, patch);
  }

  // Change an issue's field: shown at once, then saved (issueUpdate), then
  // the lists and detail are fetched again.
  change(cx, issue, input, patch, what) {
    const prev = Object.fromEntries(Object.keys(patch).map((k) => [k, issue[k]]));
    this.patchIssue(issue.id, patch);
    this.write(cx, what, () => updateIssue(issue.uuid, input), (cx) => {
      this.loadDetail(cx, issue.id, true);
      this.load(cx, "mine");
    }, () => this.patchIssue(issue.id, prev));
  }

  // The status picker's items for an issue.
  statusItems(issue, t) {
    const states = this.teamOf(issue)?.states ?? [];
    if (!states.length) return [{ title: "Loading the team's statuses…" }];
    return [{ title: "Change status" }, ...states.map((s) => ({ label: s.name, on: s.id === issue.stateId || (!issue.stateId && s.name === issue.state),
      glyph: "●", color: s.color ?? t[STATUS_COLOR[s.type] ?? "muted"],
      pick: (cx) => this.change(cx, issue, { stateId: s.id }, { state: s.name, stateId: s.id, type: s.type, color: s.color }, "Status change") }))];
  }

  sendComment(cx) {
    const d = this.details[this.stack.at(-1)]?.data, body = this.composer.value().trim();
    if (!d || !body || this.busyWrite) return;
    const parent = this.replyTo?.id ?? null;
    this.write(cx, "Comment", () => createComment(d.uuid, body, parent), (cx) => {
      this.composer.set_value(""); this.replyTo = null;
      this.loadDetail(cx, d.id, true);
    });
  }

  replyToNote(cx) {
    const n = this.inbox?.list.find((x) => x.id === this.openNote), body = this.noteReply.value().trim();
    if (!n?.issueUuid || !body || this.busyWrite) return;
    const thread = n.commentId ? this.threads[n.commentId] : null;
    this.write(cx, "Reply", () => createComment(n.issueUuid, body, thread?.rootId ?? null), (cx) => {
      this.noteReply.set_value("");
      if (n.commentId) this.loadThread(cx, n.commentId, true);
      if (this.details[n.issueId]) this.loadDetail(cx, n.issueId, true);
    });
  }

  markNotesRead(cx, list) {
    const todo = list.filter((n) => !n.read), ids = todo.map((n) => n.id);
    if (!ids.length) return;
    for (const n of todo) n.read = true;
    this.publish();
    this.write(cx, "Mark read", () => markRead(ids), () => this.save(), () => { for (const n of todo) n.read = false; this.publish(); });
  }

  snoozeNote(cx, n, until) {
    const prev = n.snoozed;
    n.snoozed = until.toISOString();
    if (this.openNote === n.id) this.openNote = null;
    this.publish();
    this.write(cx, "Snooze", () => snooze(n.id, n.snoozed), () => this.save(), () => { n.snoozed = prev; this.publish(); });
  }

  // The agent working on an issue: one in a terminal whose branch names it.
  // Idle or done ones first (they can take a message now).
  agentFor(issueId) {
    if (!issueId) return null;
    const ps = panes(), sp = spaces();
    const found = agents().filter((a) => {
      const b = ps.find((p) => p.pane === a.pane)?.branch ?? sp.find((s) => s.id === a.space)?.branch;
      return b && (linearId(b) === issueId || b.toUpperCase().includes(issueId));
    });
    return found.find((a) => a.status === "idle" || a.status === "done") ?? found[0] ?? null;
  }

  // Paste text into the agent's terminal and press Enter (hc send).
  sendToAgent(cx, agent, text) {
    cx.spawn(async (cx) => {
      const r = await hc(["send", agent.address, text]).catch((e) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }));
      if (r.code === 0) notify({ title: `Sent to ${agent.program?.name ?? "the agent"}`, body: `${agent.space_name} · ${agent.tab_name}`, level: "success", timeout: 3000 });
      else this.writeError = `Couldn't send to ${agent.address}: ${(r.stderr || r.stdout || "").trim() || "hc send failed"}`;
      cx.notify();
    });
  }

  // ---- Mine ----

  // The Mine rows, grouped and sorted as chosen. Filtering: matches only,
  // every group open.
  mineGroups(list, t) {
    const q = this.query, by = this.groupBy;
    const items = list.filter((i) => matches(q, i.id, i.title, i.desc, i.state, i.project, i.labels.map((l) => l.name),
      i.prs.map((p) => `#${p.number}`)));
    const groups = new Map();
    for (const i of items) {
      let key, label, order, color = null, fold = false;
      if (by === "status") {
        key = i.state; label = i.state; order = (TYPE_ORDER[i.type] ?? 9) * 1e6 + (i.position ?? 0);
        color = i.color ?? t[STATUS_COLOR[i.type] ?? "muted"]; fold = this.mineTab !== "done" && (i.type === "backlog" || i.type === "canceled" || i.type === "duplicate");
      } else if (by === "project") {
        key = i.project ?? ""; label = i.project ?? "No project"; order = i.project ? 0 : 1;
      } else if (by === "cycle") {
        key = i.cycle ? `c${i.cycle.number}` : ""; label = i.cycle ? (i.cycle.name ? `Cycle ${i.cycle.number} · ${i.cycle.name}` : `Cycle ${i.cycle.number}`) : "No cycle";
        order = i.cycle ? i.cycle.number : 1e9;
      } else {
        key = `p${i.priority}`; label = i.priorityLabel || "No priority"; order = PRIORITY_ORDER.indexOf(i.priority);
      }
      if (!groups.has(key)) groups.set(key, { key, label, order, color, fold, items: [] });
      groups.get(key).items.push(i);
    }
    const sorted = [...groups.values()].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
    const out = [];
    for (const g of sorted) {
      g.items.sort(SORTS[this.sortBy] ?? byPriority);
      const k = `mine:${this.mineTab}:${by}:${g.key}`, open = q ? true : g.fold ? this.expanded.has(k) : !this.expanded.has(k);
      const [pg, pc] = PRIORITY_GLYPH[g.items[0].priority] ?? PRIORITY_GLYPH[0];
      out.push(h_flex().id(`mg-${k}`).flex_none().px(8).pt(10).pb(4).gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.expanded.has(k) ? this.expanded.delete(k) : this.expanded.add(k); cx.notify(); })
        .child(div().w(10).flex_none().child(open ? "▾" : "▸"))
        .when(by === "status", (el) => el.child(ring(g.color, g.items[0]?.type === "completed", 9)))
        .when(by === "priority", (el) => el.child(div().flex_none().font_bold().text_color(t[pc] ?? t.dim).child(pg || "·")))
        .child(div().min_w(0).truncate().child(g.label))
        .child(div().flex_none().child(String(g.items.length))));
      if (open) out.push(...g.items.map((i) => this.mineRow(i, t)));
    }
    return out;
  }

  mineRow(i, t) {
    const [pg, pc] = PRIORITY_GLYPH[i.priority] ?? PRIORITY_GLYPH[0];
    const due = dueNote(i.due, i.type !== "completed" && i.type !== "canceled");
    const est = this.teamOf(i)?.est;
    const statusKey = `st-${i.id}`;
    const showActions = this.hoverId === i.id || this.menu === statusKey;
    const path = this.trees.byId.get(i.id);
    const done = this.mineTab === "done" && i.completed;
    // The hover actions sit over the right end of line three, on the hover
    // background, fading in: the row never changes size. Hidden, they're
    // drawn without handlers so they take no clicks.
    const mini = (id, label) => h_flex().id(id).flex_none().h(22).px(8).items_center().rounded(6).border_1().border_color(t.border)
      .bg(t.background).text_size(11.5).text_color(t.foreground).whitespace_nowrap().cursor_pointer().hover((s) => s.bg(t.raised)).child(label);
    const plain = (label) => h_flex().flex_none().h(22).px(8).items_center().rounded(6).border_1().border_color(t.border)
      .text_size(11.5).whitespace_nowrap().child(label);
    const labels = [`${i.state} ▾`, ...(this.canTree() ? [path ? "Open worktree" : "Worktree"] : []),
      ...(i.branch ? [this.copied === `br-${i.id}` ? "Copied ✓" : "Copy branch"] : [])];
    const actions = !showActions ? labels.map(plain) : [
      dropdown(this, t, statusKey, mini(`${statusKey}-b`, labels[0]), this.statusItems(i, t), { anchor: "top_right" }),
      ...(this.canTree() ? [mini(`li-wt-${i.id}`, labels[1]).tooltip(path ? `Open ${path}` : `Make .worktrees/${i.id} from origin/master`)
        .on_click((_e, cx) => { cx.stop_propagation(); this.worktree(i); })] : []),
      ...(i.branch ? [mini(`li-br-${i.id}`, labels.at(-1)).tooltip(i.branch)
        .on_click((_e, cx) => { cx.stop_propagation(); this.copy(cx, `br-${i.id}`, i.branch); })] : []),
    ];
    return v_flex().id(`li-${i.id}`).relative().flex_none().px(8).py(8).gap(3).rounded(8).cursor_pointer()
      .bg(showActions ? t.hover : t.background)
      .on_hover((on, cx) => { const was = this.hoverId; this.hoverId = on ? i.id : was === i.id ? null : was; if (this.hoverId !== was) cx.notify(); })
      .on_click((_e, cx) => this.openIssue(cx, i.id, "mine"))
      .tooltip(`${i.id} · ${i.state}: ${i.title}\nClick: open the issue here`)
      .child(h_flex().gap(8).items_center().overflow_hidden()
        .child(div().w(16).flex_none().text_size(12).font_bold().text_color(t[pc] ?? t.dim).child(pg))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(i.title))
        .when(Boolean(due), (el) => el.child(div().flex_none().text_size(11.5).text_color(t[due.color] ?? t.dim).child(due.text)))
        .when(i.estimate != null, (el) => el.child(div().flex_none().px(6).rounded(5).border_1().border_color(t.border).text_size(11)
          .text_color(t.muted).child(estimateText(est, i.estimate, true)))))
      .child(h_flex().gap(7).pl(24).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
        .child(div().flex_none().text_color(t.muted).child(i.id))
        .when(Boolean(i.project), (el) => el.child(div().min_w(0).flex_shrink(1).truncate().child(i.project)))
        .when(Boolean(i.subs), (el) => el.child(div().flex_none().child(`◫ ${i.subs.done}/${i.subs.total}`)))
        .child(div().flex_1())
        .child(div().flex_none().child(ago(done ? i.completed : i.created))))
      // Line three: labels as round pills and the linked PRs; the hover
      // actions sit over its right end.
      .child(h_flex().gap(6).pl(24).h(22).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
        .children(i.prs.slice(0, 2).map((p) => prBadge(t, `li-pr-${i.id}-${p.number}`, p)))
        .children(i.labels.slice(0, 3).map((l) => labelChip(t, l))))
      // t.hover is see-through: an opaque background under it hides the meta.
      .child(div().id(`li-act-${i.id}`).absolute().right(8).bottom(4).h(24).bg(t.background)
        .opacity(showActions ? 1 : 0).transition("opacity", 120)
        .child(h_flex().h_full().pl(10).gap(5).items_center().bg(t.hover).text_color(t.dim).children(actions)));
  }

  // Your teams' active cycles (the ones your open issues are in first): name,
  // days left, points (or issues, without estimates) done of the total.
  cycleBars(t) {
    const teams = (this.mine?.teams ?? []).filter((x) => x.cycle);
    if (!teams.length) return [];
    const mine = new Set((this.mine?.open ?? []).filter((i) => i.cycle).map((i) => i.teamId));
    const pick = [...teams.filter((x) => mine.has(x.id)), ...teams.filter((x) => !mine.has(x.id))].slice(0, 2);
    return pick.map((team) => {
      const c = team.cycle, pts = team.est?.type !== "notUsed" && c.scope > 0;
      const done = pts ? c.done : c.issuesDone, total = pts ? c.scope : c.issues;
      const pct = total ? Math.round((done / total) * 100) : 0;
      const days = Math.max(0, Math.ceil((Date.parse(c.ends) - Date.now()) / 86400_000));
      const ends = new Date(c.ends).toLocaleDateString("en-GB", { weekday: "short" });
      return h_flex().id(`lc-${team.id}`).flex_none().mx(4).mt(4).mb(2).px(10).py(8).gap(8).items_center().rounded(8).bg(t.raised).text_size(12)
        .tooltip(`${team.name} · Cycle ${c.number}${c.name ? ` (${c.name})` : ""}\n${Math.round(done)} of ${Math.round(total)} ${pts ? "points" : "issues"} done`)
        .child(div().flex_none().font_semibold().child(`Cycle ${c.number}`))
        .child(div().min_w(0).truncate().text_color(t.dim).child(`${team.key} · ends ${ends} · ${days} day${days === 1 ? "" : "s"}`))
        .child(div().flex_1().min_w(24).h(4).rounded(2).bg(t.input).overflow_hidden().child(div().h_full().w(`${pct}%`).bg(t.accent)))
        .child(div().flex_none().text_color(t.muted).child(`${Math.round(done)} / ${Math.round(total)} ${pts ? "pts" : "issues"}`));
    });
  }

  // ---- Project ----

  issueRow(i, t, { project = true, assignee = false } = {}) {
    const d = describe(i);
    const path = this.trees.byId.get(i.id), space = path ? spaceAt(path) : null;
    const tint = i.color ?? t[STATUS_COLOR[i.type] ?? "muted"];
    const action = (id, label, tip, fn) => actionButton(t, id, label, () => fn()).tooltip(tip);
    return row(t, `li-${i.id}`)
      .on_hover((on, cx) => { const was = this.hoverId; this.hoverId = on ? i.id : was === i.id ? null : was; if (this.hoverId !== was) cx.notify(); })
      .on_click((_e, cx) => this.openIssue(cx, i.id, "project"))
      .tooltip(`${d.tip}\nClick: open the issue here`)
      .child(h_flex().gap(6).items_center()
        .when(Boolean(d.note), (el) => el.child(div().flex_none().text_size(11).text_color(t[d.noteColor] ?? t.dim).child(d.note)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(i.title))
        .when(this.canTree(), (el) => el.child(action(`li-wt-${i.id}`, space ? "space" : path ? "open" : "worktree",
          space ? "Go to its worktree's space" : path ? `Open ${path}` : `Make .worktrees/${i.id} from origin/master`,
          () => (space ? run("space.select", { id: space.id }) : this.worktree(i)))))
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

  // ---- Shared pieces ----

  // A failed write: the key can only read (how to replace it), or the error.
  writeBanner(t) {
    if (this.writeDenied) {
      return v_flex().id("lp-denied").flex_none().mx(10).my(6).px(10).py(8).gap(6).rounded(8).border_1().border_color(t.ansi1)
        .text_size(12).text_color(t.foreground)
        .child(h_flex().gap(8).items_start()
          .child(div().flex_1().min_w(0).whitespace_normal().child("Linear refused the change: your API key can only read. Make a personal key with Write access in Linear (Settings › Account › Security & access), then save it over the old one with this command, which asks for it:"))
          .child(div().id("lp-denied-x").flex_none().px(5).rounded(5).cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Dismiss").on_click((_e, cx) => { this.writeDenied = false; cx.notify(); }).child("×")))
        .child(h_flex().gap(6).items_center().px(8).py(5).rounded(6).bg(t.raised)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(REPLACE_KEY))
          .child(copyButton(t, this, "lp-denied-copy", REPLACE_KEY, "linear-panel")));
    }
    if (this.writeError) {
      return h_flex().id("lp-werr").flex_none().mx(10).my(4).gap(8).items_start().text_size(12).text_color(t.ansi1)
        .child(div().flex_1().min_w(0).whitespace_normal().child(this.writeError))
        .child(div().id("lp-werr-x").flex_none().px(5).rounded(5).cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Dismiss").on_click((_e, cx) => { this.writeError = null; cx.notify(); }).child("×"));
    }
    return null;
  }

  // Small tabs under the main ones: [key, label, count].
  subTabs(t, id, tabs, current, pick) {
    return tabs.map(([k, label, n]) => h_flex().id(`${id}-${k}`).flex_none().h(26).px(9).gap(5).items_center().rounded(6).cursor_pointer()
      .bg(current === k ? t.selected : t.background).text_color(current === k ? t.foreground : t.muted)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { pick(k); this.saveView(); cx.notify(); })
      .child(label).when(n != null, (el) => el.child(div().text_size(11).text_color(t.dim).child(String(n)))));
  }

  // Group and Sort menus beside the Mine filter.
  viewMenus(t) {
    const menuButton = (id, label) => h_flex().id(id).flex_none().h(32).px(10).items_center().rounded(8).bg(t.raised)
      .border_1().border_color(t.border).cursor_pointer().text_size(12).whitespace_nowrap().hover((s) => s.bg(t.hover)).child(label);
    const groupName = GROUP_BY.find(([k]) => k === this.groupBy)[1], sortName = SORT_BY.find(([k]) => k === this.sortBy)[1];
    return [
      dropdown(this, t, "lm-group", menuButton("lm-group-b", `Group: ${groupName} ▾`).tooltip("Group by"),
        [{ title: "Group by" }, ...GROUP_BY.map(([k, label]) => ({ label, on: this.groupBy === k, pick: () => { this.groupBy = k; this.saveView(); } }))],
        { anchor: "top_right", width: 190 }),
      dropdown(this, t, "lm-sort", menuButton("lm-sort-b", `${sortName} ▾`).tooltip("Sort by"),
        [{ title: "Sort" }, ...SORT_BY.map(([k, label]) => ({ label, on: this.sortBy === k, pick: () => { this.sortBy = k; this.saveView(); } }))],
        { anchor: "top_right", width: 190 }),
    ];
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
    const req = shared(OPEN_KEY);
    if (req?.id && req.at !== this.openAt && !checking()) {
      this.openAt = req.at;
      cx.spawn(async (cx) => this.openRequested(cx, req)); // not now: render must not notify
    }
    const t = theme();
    const bare = props()?.bare === true;
    if (this.stack.length && !this.noKey) return renderDetail(this, t, bare);
    const slug = this.slug(), proj = slug ? this.projects[slug] : null;
    const tab = this.tab === "project" && !slug ? "mine" : this.tab;
    const unread = this.unread().length;
    const open = (this.mine?.open ?? []).filter((i) => i.type !== "backlog").length;
    const tabButton = (id, label, n) => h_flex().id(`lt-${id}`).h(26).px(9).gap(5).items_center().rounded(6).cursor_pointer().text_size(12)
      .bg(tab === id ? t.selected : t.background).text_color(tab === id ? t.foreground : t.muted)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.tab = id; this.menu = null; this.tick(cx); cx.notify(); })
      .child(label).when(n !== null && n !== undefined, (el) => el.child(div().text_size(11)
        .text_color(id === "inbox" && n ? t.accent : t.dim).child(String(n))));
    const filter = filterFor(this, tab);
    let rows = [], empty = "", above = [];
    if (tab === "mine") {
      const counts = Object.fromEntries(MINE_TABS.map(([k]) => [k, this.mine?.[k] ? this.mine[k].length : null]));
      above = [h_flex().flex_none().px(10).pt(6).gap(4).text_size(12)
        .children(this.subTabs(t, "lms", MINE_TABS.map(([k, l]) => [k, l, counts[k]]), this.mineTab, (k) => { this.mineTab = k; }))];
      rows = this.mine?.open ? [...(this.mineTab === "open" && !this.query ? this.cycleBars(t) : []), ...this.mineGroups(this.mine[this.mineTab] ?? [], t)] : [];
      empty = this.mine?.open ? { open: "No open issues assigned to you", created: "No open issues you created",
        done: "Nothing of yours completed in the last 14 days" }[this.mineTab] : this.loading.has("mine") ? "Loading your issues…" : "";
    } else if (tab === "project") {
      const p = proj?.data;
      // Filtering: the matching issues only, without the project card and chips.
      rows = p ? [...(this.query ? [] : [this.projectHead(p, t), ...this.resources(p, t)]),
        ...this.groups(p.issues, t, `project:${slug}`, { project: false, assignee: true })] : [];
      empty = proj && !p ? `No Linear project whose URL ends in ${slug}` : "Loading the project…";
    } else {
      const v = inboxView(this, t);
      above = v.above; rows = v.rows; empty = v.empty;
    }
    if (this.query && !rows.length && (tab !== "project" || proj?.data)) empty = `Nothing matches “${this.query.trim()}”`;
    const at = tab === "mine" ? this.mine?.at : tab === "inbox" ? this.inbox?.at : proj?.at;
    const busy = this.loading.size > 0 || Boolean(this.busyWrite);
    const box = filterBox(t, `lp-filter-${tab}`, filter, this, "mods/linear-panel/search.svg");
    const banner = this.writeBanner(t);
    return panelFrame("linear-panel", t, bare)
      .child(panelHeader(t, bare)
        .child(panelTitle(bare, "Linear"))
        .children(refreshControls(t, "lp-refresh", busy, at, (_e, cx) => {
          this.load(cx, tab === "project" ? "project" : tab, tab === "project" ? slug : undefined);
          if (tab === "mine") { this.trees.at = 0; this.loadTrees(cx); }
        }, ago)))
      .child(h_flex().flex_none().px(10).py(8).gap(4).border_b(1).border_color(t.border)
        .child(tabButton("mine", "Mine", this.mine?.open ? open : null))
        .when(Boolean(slug), (el) => el.child(tabButton("project", "Project", proj?.data ? `${Math.round((proj.data.progress ?? 0) * 100)}%` : null)))
        .child(tabButton("inbox", "Inbox", this.inbox ? unread : null)))
      .when(!this.noKey, (el) => el.children(above))
      .when(!this.noKey && tab === "mine", (el) => el.child(h_flex().flex_none().items_center().pr(10).gap(6)
        .child(box.flex_1().min_w(0).mr(0)).children(this.viewMenus(t))))
      .when(!this.noKey && tab !== "mine", (el) => el.child(box))
      .when(this.noKey, (el) => el.child(div().px(14).py(10).text_size(12).text_color(t.muted)
        .child(`No Linear API key. Make a personal key in Linear (Settings › Account › Security & access), then run: security add-generic-password -a "$USER" -s ${KEYCHAIN} -w`)))
      .when(Boolean(this.error) && !this.noKey, (el) => el.child(div().px(14).py(8).text_size(12).text_color(t.ansi1).child(this.error)))
      .when(Boolean(banner), (el) => el.child(banner))
      .child(scrollList(t, "lp-list", rows, this.noKey ? null : empty));
  }
}
