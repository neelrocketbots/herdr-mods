// The issue detail: it replaces the list in the panel until "←". A header
// (ID, project, creator, age, title), field chips that each open a picker
// and change the issue (issueUpdate), the worktree / space / ⋯ buttons, and
// two tabs: Summary (description, sub-issues, pull requests, links,
// relations) and Activity (history and comments, oldest first, with Reply and
// Send to agent, and a comment box: ⌘↩ or Comment sends).
import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, Textarea, TextView } from "gpui-base";
import { run } from "herdr";
import { STATUS_COLOR } from "./linear.js";
import { PRIORITIES } from "./linear-detail.js";
import { panelFrame, openUrl, panelSlot } from "./core.js";
import { dropdown, button, disabledButton, link, ring, avatar, heading, labelChip, PRIORITY_GLYPH, PR_LOOK, ago, dueNote,
  estimateScale, estimateText, openPr, prWhere } from "./ui.js";

// The layout has the GitHub panel (pr-inbox): PRs open there.
const panelHas = () => panelSlot("prs").has;
const day = (d) => new Date(`${d}T12:00:00`);
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plus = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
// The next given weekday (0 Sunday … 6 Saturday), after today.
const next = (wd) => plus(((wd - new Date().getDay() + 7) % 7) || 7);
const short = (d) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

// A field chip: glyph, label; outlined in accent while its picker is open.
function fieldChip(view, t, key, glyph, glyphColor, label, tip) {
  const open = view.menu === key;
  return h_flex().id(`${key}-b`).flex_none().h(26).px(9).gap(6).items_center().rounded(7).border_1()
    .border_color(open ? t.accent : t.border).when(open, (el) => el.bg(t.selected)).cursor_pointer()
    .text_size(12).text_color(t.foreground).whitespace_nowrap().hover((s) => s.bg(t.hover)).tooltip(tip)
    .child(typeof glyph === "string" ? div().flex_none().text_color(glyphColor).child(glyph) : glyph)
    .child(label);
}

function fields(view, t, i, d) {
  const team = view.teamOf(i), est = team?.est;
  const me = view.mine?.viewerId;
  const ch = (input, patch, what) => (cx) => view.change(cx, i, input, patch, what);
  const loading = [{ title: "Loading…" }];
  const out = [];
  // Status
  const tint = i.color ?? t[STATUS_COLOR[i.type] ?? "muted"];
  out.push(dropdown(view, t, "ld-status", fieldChip(view, t, "ld-status", ring(tint, i.type === "completed", 10), null, `${i.state} ▾`, "Status"),
    view.statusItems(i, t), { width: 230 }));
  // Priority
  const [pg, pc] = PRIORITY_GLYPH[i.priority] ?? PRIORITY_GLYPH[0];
  out.push(dropdown(view, t, "ld-priority", fieldChip(view, t, "ld-priority", pg || "·", t[pc] ?? t.dim, i.priority ? i.priorityLabel : "No priority", "Priority"),
    [{ title: "Priority" }, ...PRIORITIES.map(([v, name]) => ({ label: name, on: i.priority === v, glyph: PRIORITY_GLYPH[v][0] || "·",
      color: t[PRIORITY_GLYPH[v][1]], pick: ch({ priority: v }, { priority: v, priorityLabel: name }, "Priority change") }))], { width: 190 }));
  // Assignee
  const members = d?.teamInfo?.members ?? [];
  const people = [...members.filter((m) => m.id === me), ...members.filter((m) => m.id !== me)];
  out.push(dropdown(view, t, "ld-assignee", fieldChip(view, t, "ld-assignee", i.assignee ? "●" : "○", i.assignee ? t.accent : t.dim, i.assignee ?? "Unassigned", "Assignee"),
    d ? [{ title: "Assignee" }, { label: "Unassigned", glyph: "○", on: !i.assignee, pick: ch({ assigneeId: null }, { assignee: null, assigneeId: null }, "Unassign") },
      ...people.map((m) => ({ label: m.id === me ? `${m.name} (you)` : m.name, on: m.id === i.assigneeId, glyph: "●", color: t.accent,
        pick: ch({ assigneeId: m.id }, { assignee: m.name, assigneeId: m.id }, "Assign") }))] : loading, { width: 220, max: 340 }));
  // Estimate (when the team uses them)
  const scale = estimateScale(est);
  if (scale.length || i.estimate != null) {
    out.push(dropdown(view, t, "ld-estimate", fieldChip(view, t, "ld-estimate", "◇", t.muted, i.estimate != null ? estimateText(est, i.estimate) : "Estimate", "Estimate"),
      [{ title: "Estimate" }, { label: "No estimate", on: i.estimate == null, pick: ch({ estimate: null }, { estimate: null }, "Estimate change") },
        ...scale.map((v) => ({ label: estimateText(est, v), on: i.estimate === v, pick: ch({ estimate: v }, { estimate: v }, "Estimate change") }))], { width: 170 }));
  }
  // Cycle (when the team has them)
  const cycles = d?.teamInfo?.cycles ?? [];
  if (cycles.length || i.cycle) {
    out.push(dropdown(view, t, "ld-cycle", fieldChip(view, t, "ld-cycle", "↻", t.muted, i.cycle ? `Cycle ${i.cycle.number}` : "No cycle", "Cycle"),
      d ? [{ title: "Cycle" }, { label: "No cycle", on: !i.cycle, pick: ch({ cycleId: null }, { cycle: null }, "Cycle change") },
        ...cycles.map((c) => ({ label: c.name ? `Cycle ${c.number} · ${c.name}` : `Cycle ${c.number}`, on: i.cycle?.id === c.id,
          note: c.active ? "current" : short(new Date(c.starts)), pick: ch({ cycleId: c.id }, { cycle: { id: c.id, number: c.number, name: c.name } }, "Cycle change") }))]
        : loading, { width: 230 }));
  }
  // Due date
  const due = i.due ? dueNote(i.due) : null;
  const dueLabel = i.due ? `Due ${day(i.due).toLocaleDateString("en-GB", (day(i.due) - Date.now()) / 86400_000 < 6 && day(i.due) > Date.now() - 86400_000
    ? { weekday: "short" } : { day: "numeric", month: "short" })}` : "Due date";
  const dates = [["Today", plus(0)], ["Tomorrow", plus(1)], ["Friday", next(5)], ["Next Monday", next(1)], ["In two weeks", plus(14)]];
  out.push(dropdown(view, t, "ld-due", fieldChip(view, t, "ld-due", "◷", t[due?.color === "ansi1" ? "ansi1" : "muted"], dueLabel, "Due date"),
    [{ title: "Due date" }, ...dates.map(([label, at]) => ({ label, note: short(at), on: i.due === ymd(at),
      pick: ch({ dueDate: ymd(at) }, { due: ymd(at) }, "Due date change") })),
      ...(i.due ? ["-", { label: "Remove the due date", glyph: "×", pick: ch({ dueDate: null }, { due: null }, "Due date change") }] : [])], { width: 230 }));
  return out;
}

// The rows of the Summary tab.
function summary(view, t, i, d) {
  const out = [];
  if (!d) return [div().text_size(12).text_color(t.dim).child(view.loading.has(`detail:${i.id}`) ? "Loading the issue…" : "")];
  if (d.labels?.length) out.push(h_flex().flex_wrap().gap(5).children(d.labels.map((l) => labelChip(t, l))));
  // Description: clipped until Show all.
  const text = d.description.trim();
  if (text) {
    const long = text.length > 420 || text.split("\n").length > 8;
    out.push(v_flex().gap(6)
      .child(heading(t, "Description"))
      .child(div().when(long && !view.descOpen, (el) => el.max_h(150).overflow_hidden())
        .child(TextView.markdown(`ld-desc-${i.id}`, text).selectable(true).text_size(12.5).text_color(t.foreground)))
      .when(long, (el) => el.child(link(t, "ld-desc-more", view.descOpen ? "Show less" : "Show all")
        .on_click((_e, cx) => { view.descOpen = !view.descOpen; cx.notify(); }))));
  }
  // Sub-issues
  if (d.children.length) {
    const done = d.children.filter((c) => c.type === "completed").length;
    out.push(v_flex().gap(4)
      .child(h_flex().items_center().child(div().flex_1().child(heading(t, "Sub-issues")))
        .child(div().text_size(12).text_color(t.muted).child(`${done} of ${d.children.length} done`)))
      .children(d.children.map((c) => h_flex().id(`ld-sub-${c.id}`).gap(9).py(3).px(4).items_center().rounded(6).cursor_pointer().overflow_hidden()
        .hover((s) => s.bg(t.hover)).tooltip(`${c.id} · ${c.state}\nClick: open it here`)
        .on_click((_e, cx) => view.openIssue(cx, c.id))
        .child(ring(c.color ?? t[STATUS_COLOR[c.type] ?? "muted"], c.type === "completed", 12))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(c.id))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(c.type === "completed" ? t.dim : t.foreground).child(c.title))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(c.assignee ?? "—")))));
  }
  // Pull requests. Linear has their state and reviews; CI isn't in Linear.
  if (d.prs.length) {
    out.push(v_flex().gap(8).child(heading(t, "Pull requests"))
      .children(d.prs.map((p) => {
        const [, color, word] = PR_LOOK[p.state] ?? PR_LOOK.open;
        return v_flex().id(`ld-pr-${p.number}`).gap(5).p(10).rounded(9).border_1().border_color(t.border).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip(`${p.repo}#${p.number}\nClick: open ${prWhere()}`).on_click(() => openPr(p))
          .child(h_flex().gap(8).items_center().overflow_hidden()
            .child(div().flex_none().px(7).rounded(9).bg(t.raised).text_size(11).font_semibold().text_color(t[color] ?? t.muted).child(word))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(p.title || `#${p.number}`)))
          .child(h_flex().gap(8).items_center().overflow_hidden().text_size(11.5).text_color(t.dim)
            .child(div().flex_none().text_color(t.muted).child(`#${p.number}`))
            .child(div().min_w(0).truncate().child(p.repoName))
            .when(Boolean(p.changesBy), (el) => el.child(div().flex_none().text_color(t.ansi1).child(`✎ ${p.changesBy} requested changes`)))
            .when(p.conflicts, (el) => el.child(div().flex_none().text_color(t.ansi3).child("conflicts")))
            .child(div().flex_1())
            .child(link(t, `ld-pr-open-${p.number}`, panelHas() ? "Open in GitHub panel" : "Open on GitHub")
              .tooltip(p.url).on_click((_e, cx) => { cx.stop_propagation(); openPr(p); })));
      })));
  }
  // Other links
  if (d.links.length) {
    out.push(v_flex().gap(4).child(heading(t, "Links"))
      .children(d.links.map((l, n) => h_flex().id(`ld-link-${n}`).gap(8).px(4).py(2).items_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip(l.url).on_click(() => openUrl(l.url))
        .child(div().flex_none().text_color(t.dim).child("↗"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(l.title)))));
  }
  // Relations: blocked by, blocks, related, duplicates.
  if (d.relations.length) {
    const order = ["Blocked by", "Blocks", "Duplicate of", "Duplicated by", "Related", "Similar"];
    const rels = [...d.relations].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    out.push(v_flex().gap(4).child(heading(t, "Related"))
      .children(rels.map((r) => h_flex().id(`ld-rel-${r.kind}-${r.id}`).gap(8).px(4).py(2).items_center().rounded(6).cursor_pointer().overflow_hidden()
        .hover((s) => s.bg(t.hover)).tooltip(`${r.kind} ${r.id}\nClick: open it here`).on_click((_e, cx) => view.openIssue(cx, r.id))
        .child(div().w(84).flex_none().truncate().text_size(11.5)
          .text_color(r.kind === "Blocked by" ? t.ansi3 : r.kind === "Blocks" ? t.ansi1 : t.dim).child(r.kind))
        .child(ring(r.color ?? t[STATUS_COLOR[r.type] ?? "muted"], r.type === "completed", 10))
        .child(div().flex_none().text_size(11.5).text_color(t.muted).child(r.id))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(r.type === "completed" ? t.dim : t.foreground).child(r.title)))));
  }
  if (!out.length) out.push(div().text_size(12).text_color(t.dim).child("No description, sub-issues, pull requests or relations."));
  return out;
}

// Send to agent: the agent on a branch with the issue's ID, or a greyed
// button saying there's none.
function agentButton(view, t, id, issue, text) {
  const agent = view.agentFor(issue.id);
  if (!agent) return div().id(id).flex_none().text_size(12).text_color(t.dim).opacity(0.7)
    .tooltip(`No agent is running on a branch with ${issue.id}`).child("Send to agent");
  return link(t, id, "Send to agent").tooltip(`Paste it into ${agent.program?.name ?? "the agent"} (${agent.address}) in ${agent.space_name} and press Enter`)
    .on_click((_e, cx) => { cx.stop_propagation(); view.sendToAgent(cx, agent, text); });
}

const agentText = (issue, c) => `${c.who} commented on ${issue.id} (${issue.title}):\n\n${c.body}\n\n${issue.url}`;

// The rows of the Activity tab: history events and comment threads, oldest first.
function activity(view, t, i, d) {
  if (!d) return [div().text_size(12).text_color(t.dim).child("Loading the activity…")];
  const replies = (id) => d.comments.filter((c) => c.parent === id);
  const items = [...d.events, ...d.comments.filter((c) => !c.parent)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return items.map((e, n) => {
    if (e.kind === "event") {
      return h_flex().id(`la-e-${n}`).gap(10).items_center().text_size(12).overflow_hidden().tooltip(`${e.who} ${e.text}\n${new Date(e.at).toLocaleString("en-GB")}`)
        .child(div().w(22).flex_none().text_center().text_color(t[e.color] ?? e.color ?? t.dim).child(e.glyph))
        .child(div().flex_none().text_color(t.muted).child(e.who))
        .child(div().min_w(0).truncate().text_color(t.dim).child(e.text))
        .child(div().flex_none().text_color(t.dim).child(`· ${ago(e.at)}`));
    }
    const thread = [e, ...replies(e.id)];
    return h_flex().id(`la-c-${e.id}`).gap(10).items_start()
      .child(avatar(t, e.who, 22))
      .child(v_flex().flex_1().min_w(0).rounded(9).border_1().border_color(view.replyTo?.id === e.id ? t.accent : t.border).px(11).py(9).gap(8)
        .children(thread.map((c, k) => v_flex().gap(3)
          .when(k > 0, (el) => el.pt(8).border_t(1).border_color(t.border))
          .child(h_flex().gap(6).items_center().text_size(12)
            .when(k > 0, (el) => el.child(avatar(t, c.who, 16)))
            .child(div().flex_none().font_semibold().child(c.who))
            .child(div().flex_none().text_color(t.dim).child(`· ${ago(c.at)}`)))
          .child(TextView.markdown(`la-body-${c.id}`, c.body).selectable(true).text_size(12.5).text_color(t.foreground))
          .child(h_flex().gap(12).pt(2)
            .child(link(t, `la-reply-${c.id}`, "Reply").on_click((_e, cx) => {
              view.replyTo = { id: e.id, who: c.who }; view.composer.focus(); cx.notify();
            }))
            .child(agentButton(view, t, `la-agent-${c.id}`, i, agentText(i, c)))))));
  });
}

// The comment box under the Activity tab.
function composer(view, t, d) {
  const busy = view.busyWrite === "Comment";
  const send = (cx) => view.sendComment(cx);
  return v_flex().flex_none().border_t(1).border_color(t.border).px(12).py(10).gap(8)
    .when(Boolean(view.replyTo), (el) => el.child(h_flex().gap(6).items_center().text_size(12).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(`Replying to ${view.replyTo.who}’s thread`))
      .child(div().id("ld-reply-x").flex_none().px(5).rounded(5).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Comment on the issue instead").on_click((_e, cx) => { view.replyTo = null; cx.notify(); }).child("×"))))
    .child(div().id("ld-compose").min_h(54).px(10).py(8).rounded(9).border_1().border_color(view.composing ? t.accent : t.border)
      .cursor_text().on_key_down((e, cx) => { if (e.keystroke === "cmd-enter") { cx.stop_propagation(); send(cx); } })
      .child(Textarea.new(view.composer).w_full().text_size(12.5).text_color(t.foreground)))
    .child(h_flex().gap(8).items_center().text_size(11.5)
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child("Markdown · ⌘↩ to send"))
      .child(busy ? disabledButton(t, "ld-send", "Sending…", "Sending the comment")
        : button(t, "ld-send", view.replyTo ? "Reply" : "Comment", true).tooltip(d ? "Send (⌘↩)" : "Loading the issue…")
          .on_click((_e, cx) => send(cx))));
}

export function renderDetail(view, t, bare) {
  const id = view.stack.at(-1);
  const d = view.details[id]?.data ?? null;
  const i = d ?? view.findIssue(id) ?? { id, title: "", state: "", type: "", priority: 0, labels: [], prs: [] };
  const busy = view.loading.has(`detail:${id}`) || Boolean(view.busyWrite);
  const backTo = view.stack.length > 1 ? view.stack.at(-2) : { mine: "Mine", inbox: "Inbox", project: "Project" }[view.from] ?? "Back";
  const space = view.spaceOf(i.id), path = view.trees.byId.get(i.id);
  const iconButton = (key, label, tip, fn) => div().id(key).flex_none().px(6).py(1).rounded(5).cursor_pointer().text_color(t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => fn(cx)).child(label);
  const meta = [i.project, (d?.creator ?? i.creator) && `created by ${d?.creator ?? i.creator}`, i.created && ago(i.created)].filter(Boolean).join(" · ");
  const tab = view.detailTab;
  const count = d ? d.comments.length + d.events.length : null;
  const tabButton = (k, label) => div().id(`ld-tab-${k}`).flex_none().py(8).cursor_pointer().text_size(12.5)
    .border_b_2().border_color(tab === k ? t.foreground : t.background)
    .text_color(tab === k ? t.foreground : t.dim).when(tab === k, (el) => el.font_semibold())
    .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { view.detailTab = k; view.menu = null; cx.notify(); }).child(label);
  const rows = tab === "summary" ? summary(view, t, i, d) : activity(view, t, i, d);
  const banner = view.writeBanner(t);
  return panelFrame("linear-panel", t, bare)
    // Top bar: back, then Copy branch and Open in Linear.
    .child(h_flex().h(bare ? 32 : 40).flex_none().px(14).gap(10).items_center().text_size(12.5)
      .child(div().id("ld-back").flex_none().cursor_pointer().text_color(t.muted).hover((s) => s.text_color(t.foreground))
        .tooltip("Back to the list").on_click((_e, cx) => view.back(cx)).child(`← ${backTo}`))
      .child(div().flex_1())
      .when(busy, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(view.busyWrite ? "saving…" : "refreshing…")))
      .when(Boolean(i.branch), (el) => el.child(div().id("ld-branch").flex_none().cursor_pointer().text_size(12).text_color(t.muted)
        .hover((s) => s.text_color(t.foreground)).tooltip(i.branch)
        .on_click((_e, cx) => view.copy(cx, "ld-branch", i.branch)).child(view.copied === "ld-branch" ? "Copied ✓" : "Copy branch")))
      .child(iconButton("ld-refresh", "↻", "Refresh", (cx) => view.loadDetail(cx, id, true)))
      .when(Boolean(i.url), (el) => el.child(iconButton("ld-linear", "↗", "Open in Linear", () => openUrl(i.url)))))
    // Header: ID and meta, title, fields, buttons.
    .child(v_flex().flex_none().px(16).pt(2).pb(12).gap(8)
      .child(h_flex().gap(8).items_center().text_size(12).overflow_hidden()
        .child(div().flex_none().text_color(t.muted).child(i.id))
        .child(div().min_w(0).truncate().text_color(t.dim).child(meta)))
      .child(div().text_size(16).font_semibold().line_height(1.35).whitespace_normal().child(i.title || (busy ? "Loading…" : "")))
      .child(h_flex().flex_wrap().gap(6).pt(2).children(i.uuid ? fields(view, t, i, d) : []))
      .child(h_flex().gap(6).pt(4).items_center()
        .when(view.canTree(), (el) => el.child(button(t, "ld-worktree", path ? "Open worktree" : "New worktree", true)
          .tooltip(path ? `Open ${path} in the Worktrees panel` : `Make .worktrees/${i.id} from origin/master`)
          .on_click(() => view.worktree(i))))
        .when(Boolean(space), (el) => el.child(button(t, "ld-space", "Go to space").tooltip(`Go to ${space.name}`)
          .on_click(() => run("space.select", { id: space.id }))))
        .child(dropdown(view, t, "ld-more", button(t, "ld-more-b", "⋯").tooltip("More"), [
          ...(i.branch ? [{ label: "Copy branch", note: "", tip: i.branch, pick: (cx) => view.copy(cx, "ld-branch", i.branch) }] : []),
          { label: "Copy link", tip: i.url, pick: (cx) => view.copy(cx, "ld-link", i.url) },
          { label: "Copy ID", pick: (cx) => view.copy(cx, "ld-id", i.id) },
          "-",
          { label: "Open in Linear", glyph: "↗", pick: () => openUrl(i.url) },
        ], { width: 190 }))))
    // Tabs
    .child(h_flex().flex_none().px(16).gap(18).border_b(1).border_color(t.border)
      .child(tabButton("summary", "Summary"))
      .child(tabButton("activity", count == null ? "Activity" : `Activity ${count}`)))
    .when(Boolean(view.error), (el) => el.child(div().px(16).py(6).text_size(12).text_color(t.ansi1).child(view.error)))
    .when(Boolean(banner), (el) => el.child(banner))
    .child(div().flex_1().min_h(0).relative()
      .child(v_flex().id(`ld-scroll-${tab}`).absolute().inset_0().overflow_y_scroll().px(16).py(12).gap(tab === "summary" ? 16 : 12).children(rows))
      .child(Scrollbar.vertical(`ld-scroll-${tab}`).absolute().inset_0()))
    .when(tab === "activity", (el) => el.child(composer(view, t, d)));
}
