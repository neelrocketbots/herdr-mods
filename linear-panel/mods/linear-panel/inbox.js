// The Inbox tab: Unread, All and Snoozed, with Mark all read. A click opens a
// notification in place: its comment thread, a reply box, Open issue (the
// detail here), Mark read, Snooze ▾ and Send to agent. Every change keeps
// shared("linear.unread") right (view.publish).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, TextView } from "gpui-base";
import { openUrl, matches, row } from "./core.js";
import { dropdown, button, disabledButton, link, avatar, ago } from "./ui.js";

const TABS = [["unread", "Unread"], ["all", "All"], ["snoozed", "Snoozed"]];
const clock = (d) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// Snooze choices: in an hour, tomorrow 9:00, next Monday 9:00.
function snoozeTimes() {
  const hour = new Date(Date.now() + 3600_000);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  const monday = new Date(); monday.setDate(monday.getDate() + (((1 - monday.getDay() + 7) % 7) || 7)); monday.setHours(9, 0, 0, 0);
  return [["In an hour", hour, clock(hour)], ["Tomorrow", tomorrow, "9:00"],
    ["Next week", monday, monday.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })]];
}

function noteRow(view, t, n) {
  const open = view.openNote === n.id;
  const snoozed = n.snoozed && Date.parse(n.snoozed) > Date.now();
  return row(t, `ln-${n.id}`).gap(3).px(8).py(9)
    .when(open, (el) => el.bg(t.raised).border_1().border_color(t.border).hover((s) => s.bg(t.raised)))
    .on_click((_e, cx) => {
      view.openNote = open ? null : n.id; view.menu = null;
      if (!open) { view.noteReply.set_value(""); if (n.commentId) view.loadThread(cx, n.commentId); }
      cx.notify();
    })
    .tooltip(open ? "Click: close" : "Click: open the thread here")
    .child(h_flex().gap(8).items_center().text_size(12.5).overflow_hidden()
      .child(div().size(6).rounded(3).flex_none().bg(n.read ? t.background : t.accent))
      .child(div().flex_none().font_semibold().text_color(n.read ? t.muted : t.foreground).child(n.actor))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(n.what))
      .child(div().flex_none().text_size(11.5).text_color(t.dim)
        .child(snoozed ? `until ${new Date(n.snoozed).toLocaleDateString("en-GB", { weekday: "short" })} ${clock(new Date(n.snoozed))}` : ago(n.at))))
    .when(Boolean(n.subject), (el) => el.child(h_flex().gap(7).pl(14).items_center().text_size(12).overflow_hidden()
      .when(Boolean(n.issueId), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(n.issueId)))
      .child(div().flex_1().min_w(0).truncate().text_color(n.read ? t.dim : t.foreground).child(n.issueId ? n.title : n.subject))))
    .when(Boolean(n.comment) && !open, (el) => el.child(div().pl(14).truncate().text_size(12).text_color(t.dim).child(n.comment)))
    .when(open, (el) => el.child(expanded(view, t, n)));
}

// An open notification: the thread, a reply box and its actions.
function expanded(view, t, n) {
  const thread = n.commentId ? view.threads[n.commentId] : null;
  const loading = n.commentId && view.loading.has(`thread:${n.commentId}`);
  const agent = view.agentFor(n.issueId);
  const body = thread?.list.find((c) => c.id === n.commentId)?.body ?? n.comment ?? "";
  const text = `${n.actor} ${n.what} on ${n.issueId ?? ""} (${n.title}):\n\n${body}\n\n${n.url ?? ""}`.trim();
  const stop = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
  const replyTo = thread?.list[0]?.who;
  return stop(v_flex().id(`ln-open-${n.id}`).pl(14).pt(8).gap(10).cursor_default()
    .on_click((_e, cx) => cx.stop_propagation()))
    .when(Boolean(loading) && !thread, (el) => el.child(div().text_size(12).text_color(t.dim).child("Loading the thread…")))
    .when(Boolean(thread?.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(thread.error)))
    .children((thread?.list ?? []).map((c) => h_flex().gap(9).items_start()
      .child(avatar(t, c.who, 20))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).text_size(12).child(div().font_semibold().child(c.who)).child(div().text_color(t.dim).child(`· ${ago(c.at)}`)))
        .child(TextView.markdown(`ln-c-${c.id}`, c.body).selectable(true).text_size(12.5).text_color(t.foreground)))))
    // Reply (or comment on the issue when there's no thread).
    .when(Boolean(n.issueUuid), (el) => el.child(h_flex().gap(6).items_center()
      .child(h_flex().flex_1().min_w(0).h(32).px(10).items_center().rounded(9).border_1()
        .border_color(view.replying ? t.accent : t.border).cursor_text()
        .child(div().flex_1().min_w(0).h_full().child(Input.new(view.noteReply).h_full().text_size(12.5).text_color(t.foreground))))
      .child(view.busyWrite === "Reply" ? disabledButton(t, `ln-send-${n.id}`, "Sending…", "Sending the reply")
        : button(t, `ln-send-${n.id}`, replyTo ? `Reply to ${replyTo}` : "Comment").tooltip("Send (↩)").on_click((_e, cx) => view.replyToNote(cx)))))
    .child(h_flex().gap(6).items_center().flex_wrap()
      .child(n.issueId
        ? button(t, `ln-issue-${n.id}`, "Open issue").tooltip(`Open ${n.issueId} here`).on_click((_e, cx) => view.openIssue(cx, n.issueId, "inbox"))
        : button(t, `ln-linear-${n.id}`, "Open in Linear").on_click(() => openUrl(n.url)))
      .when(!n.read, (el) => el.child(button(t, `ln-read-${n.id}`, "Mark read").on_click((_e, cx) => view.markNotesRead(cx, [n]))))
      .child(dropdown(view, t, `ln-snooze-${n.id}`, button(t, `ln-snooze-${n.id}-b`, "Snooze ▾"),
        [{ title: "Snooze until" }, ...snoozeTimes().map(([label, at, note]) => ({ label, note, pick: (cx) => view.snoozeNote(cx, n, at) }))], { width: 210 }))
      .child(div().flex_1())
      .when(Boolean(n.issueId), (el) => el.child(agent
        ? button(t, `ln-agent-${n.id}`, "Send to agent").tooltip(`Paste it into ${agent.program?.name ?? "the agent"} (${agent.address}) in ${agent.space_name} and press Enter`)
          .on_click((_e, cx) => view.sendToAgent(cx, agent, text))
        : disabledButton(t, `ln-agent-${n.id}`, "Send to agent", `No agent is running on a branch with ${n.issueId}`))));
}

// { above: the sub-tabs row, rows, empty }.
export function inboxView(view, t) {
  const now = Date.now();
  const all = (view.inbox?.list ?? []).filter((n) => matches(view.query, n.actor, n.what, n.subject, n.comment));
  const isSnoozed = (n) => n.snoozed && Date.parse(n.snoozed) > now;
  const lists = {
    unread: all.filter((n) => !n.read && !isSnoozed(n)),
    all: [...all.filter((n) => !n.read && !isSnoozed(n)), ...all.filter((n) => n.read && !isSnoozed(n))],
    snoozed: all.filter(isSnoozed).sort((a, b) => Date.parse(a.snoozed) - Date.parse(b.snoozed)),
  };
  const unread = view.unread();
  const above = [h_flex().flex_none().px(10).pt(6).gap(4).items_center().text_size(12)
    .children(view.subTabs(t, "lis", TABS.map(([k, l]) => [k, l, view.inbox ? lists[k].length : null]), view.inboxTab, (k) => { view.inboxTab = k; view.openNote = null; }))
    .child(div().flex_1())
    .when(unread.length > 0, (el) => el.child(link(t, "li-readall", "Mark all read").px(6)
      .tooltip(`Mark ${unread.length} notification${unread.length === 1 ? "" : "s"} read`)
      .on_click((_e, cx) => view.markNotesRead(cx, unread))))];
  const rows = lists[view.inboxTab].map((n) => noteRow(view, t, n));
  const empty = !view.inbox ? (view.loading.has("inbox") ? "Loading notifications…" : "")
    : { unread: "Nothing unread", all: "No notifications", snoozed: "Nothing snoozed" }[view.inboxTab];
  return { above, rows, empty };
}
