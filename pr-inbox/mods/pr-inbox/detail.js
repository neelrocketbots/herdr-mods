// The GitHub panel's PR detail (pr-inbox): header with actions, then Summary,
// Files, Checks and Timeline tabs; plus the shared bits the list uses too
// (menus, buttons, CI and review badges, the confirm sheet). Functions of the
// view (`v`, main.js's GitHubPanel) and the theme (`t`); they never notify
// while rendering, only from clicks and tasks.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Scrollbar, Popover, Input, TextView } from "gpui-base";
import { settings, run } from "herdr";
import { openUrl, ago, foldHeader, panelSlot, showPanel } from "./core.js";
import { plain, parsePatch, methodLabel, agentOnBranch, merge, ready, closePr, rerunFailed, resolveThread, sendToAgent } from "./gh.js";

export const mono = () => settings()?.font_family ?? "JetBrains Mono";
export const short = (repo) => repo.split("/")[1] ?? repo;
const tint = (c, a = "22") => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c + a : c);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// A PR's state: open, draft, merged or closed; its icon and color.
export function prState(p) {
  const s = (p.state ?? "open").toLowerCase();
  return s === "open" && p.draft ? "draft" : s;
}
export const STATE_ICON = { open: "pr", draft: "pr-draft", merged: "pr-merged", closed: "pr-closed" };
export const stateColor = (t, s) => ({ open: t.ansi2, draft: t.dim, merged: t.ansi5, closed: t.ansi1 }[s] ?? t.dim);

// The CI badge: ✓ 14, ✕ 1/14, ◌ 6/14 (done of total); null without checks.
export function ciBadge(t, c) {
  if (!c?.total) return null;
  if (c.failed) return { text: `✕ ${c.failed}/${c.total}`, color: t.ansi1, tip: `${plural(c.failed, "check")} failing of ${c.total}` };
  if (c.pending) return { text: `◌ ${c.total - c.pending}/${c.total}`, color: t.ansi3, tip: `${c.total - c.pending} of ${c.total} checks done` };
  return { text: `✓ ${c.total}`, color: t.ansi2, tip: `${plural(c.total, "check")} passed` };
}

// A button: bordered, or primary (green), solid (the theme's primary) or danger.
export function button(t, id, label, onClick, { kind = "plain", disabled = false, tip = null, small = false } = {}) {
  const bg = { primary: t.ansi2, solid: t.solid, danger: t.ansi1 }[kind];
  const fg = { primary: t.background, solid: t.solid_foreground, danger: t.background }[kind];
  return h_flex().id(id).flex_none().items_center().gap(4).px(small ? 9 : 12).h(small ? 24 : 28).rounded(7).text_size(small ? 12 : 12.5)
    .when(Boolean(bg), (el) => el.bg(bg).text_color(fg).font_semibold())
    .when(!bg, (el) => el.border_1().border_color(t.border).text_color(t.foreground))
    .when(disabled, (el) => el.opacity(0.5))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => (bg ? s.opacity(0.9) : s.bg(t.hover))))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .when(Boolean(onClick), (el) => el.on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) onClick(cx); }))
    .child(label);
}

// A text link-button (accent).
export const textButton = (t, id, label, onClick, { disabled = false, tip = null, color = null } = {}) =>
  div().id(id).flex_none().text_size(12).text_color(disabled ? t.dim : color ?? t.accent)
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) onClick(cx); }).child(label);

// A dropdown: a controlled Popover; v.menu holds the open one's id.
export function menu(v, t, id, trigger, items, { anchor = "top_left", width = 250 } = {}) {
  return Popover.new(id).anchor(anchor).open(v.menu === id)
    .on_open_change((open, cx) => { v.menu = open ? id : v.menu === id ? null : v.menu; cx.notify(); })
    .trigger(trigger)
    .content(v_flex().w(width).p(6).gap(1).rounded(10).bg(t.popover ?? t.raised).border_1().border_color(t.border).shadow_lg()
      .text_size(12.5).text_color(t.foreground)
      .children(items.filter(Boolean).map((it, i) => it === "-" ? div().h(1).mx(6).my(4).bg(t.border)
        : v_flex().id(`${id}-i${i}`).px(10).py(it.sub ? 7 : 6).gap(2).rounded(7)
          .when(Boolean(it.on) && !it.disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
          .when(Boolean(it.disabled), (el) => el.opacity(0.5))
          .when(Boolean(it.tip), (el) => el.tooltip(it.tip))
          .on_click((_e, cx) => { cx.stop_propagation(); if (it.disabled || !it.on) return; v.menu = null; it.on(cx); cx.notify(); })
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).truncate().text_color(it.danger ? t.ansi1 : t.foreground).when(Boolean(it.strong), (el) => el.font_semibold()).child(it.label))
            .when(Boolean(it.check), (el) => el.child(div().flex_none().text_size(12).text_color(t.accent).child("✓"))))
          .when(Boolean(it.sub), (el) => el.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).when(Boolean(it.monoSub), (x) => x.font_family(mono())).child(it.sub))))));
}

// The reviewers' verdict for a list row: [text, color, tip] or null.
export function reviewBadge(t, p, me) {
  if (p.decision === "APPROVED") return ["✓ approved", t.ansi2, "Approved"];
  if (p.decision === "CHANGES_REQUESTED") return ["✎ changes", t.ansi1, "Changes requested"];
  if (p.author !== me && prState(p) === "open") return ["○ review", t.dim, "Your review is requested"];
  if (p.decision === "REVIEW_REQUIRED" && prState(p) === "open") return ["○ review", t.dim, "Review required"];
  return null;
}

// A PR's facts for the merge sheet, from a list row or the detail.
const checksLine = (c) => !c?.total ? "No checks" : c.failed ? `${c.failed} of ${plural(c.total, "check")} failing`
  : c.pending ? `${c.total - c.pending} of ${plural(c.total, "check")} done` : `${plural(c.total, "check")} passed`;

// The confirm sheet over the panel's bottom: merge (method pills, auto-merge)
// or close. v.sheet: { kind, pr, method, auto }.
export function sheet(v, t) {
  const s = v.sheet;
  if (!s) return null;
  const p = s.pr, cfg = v.repoCfg[p.repo];
  const pill = (id, label, on, onClick, disabled, tip) => div().id(id).flex_none().px(10).py(4).rounded(999).text_size(12).border_1()
    .border_color(on ? t.input ?? t.border : t.border).when(on, (el) => el.bg(t.selected).text_color(t.foreground)).when(!on, (el) => el.text_color(t.muted))
    .when(disabled, (el) => el.opacity(0.5)).when(!disabled, (el) => el.cursor_pointer().hover((x) => x.text_color(t.foreground)))
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) { onClick(); cx.notify(); } }).child(label);
  let title, text, pills = [], confirm;
  if (s.kind === "merge") {
    const method = s.method ?? cfg?.def;
    const label = method ? methodLabel(method) : "Merge";
    title = `${s.auto ? `${label} when green` : label} #${p.number}?`;
    const approved = p.approvedBy?.length ? `approved by ${p.approvedBy.join(", ")}` : p.decision === "APPROVED" ? "approved"
      : p.decision === "CHANGES_REQUESTED" ? "changes requested" : p.decision === "REVIEW_REQUIRED" ? "review still required" : null;
    text = [`Into ${p.base ?? "its base"}.`, `${checksLine(p.checks)}${approved ? `, ${approved}` : ""}.`,
      !cfg ? "" : cfg.deletes ? "The repo deletes the branch after merging." : "The branch stays after merging: the repo doesn't delete branches on merge."].filter(Boolean).join(" ");
    if (!cfg) pills.push(div().text_size(12).text_color(t.dim).child("Loading the repo's merge settings…"));
    else {
      if (!cfg.methods.length) pills.push(div().text_size(12).text_color(t.ansi1).child("This repo allows no merge method you can use"));
      for (const [id, l] of cfg.methods) pills.push(pill(`sheet-m-${id}`, { squash: "Squash", merge: "Merge commit", rebase: "Rebase" }[id] ?? l, method === id, () => { s.method = id; }));
      pills.push(pill("sheet-auto", "Auto-merge when green", Boolean(s.auto), () => { s.auto = !s.auto; }, !cfg.auto,
        cfg.auto ? "Merge once the required checks pass" : "Auto-merge is off in this repo's settings"));
    }
    confirm = button(t, "sheet-go", v.busy ? v.busy : s.auto ? `${label} when green` : label,
      (cx) => v.act(cx, "Merging…", () => merge(p, method, s.auto), { sheet: true }), { kind: "primary", disabled: Boolean(v.busy) || !cfg || !method });
  } else {
    title = `Close #${p.number} without merging?`;
    text = "The branch stays. You can reopen it on GitHub.";
    confirm = button(t, "sheet-go", v.busy ? v.busy : "Close PR", (cx) => v.act(cx, "Closing…", () => closePr(p), { sheet: true }),
      { kind: "danger", disabled: Boolean(v.busy) });
  }
  return [
    div().id("sheet-dim").absolute().inset_0().bg(tint(t.background, "99"))
      .on_click((_e, cx) => { if (!v.busy) { v.sheet = null; v.actionError = null; cx.notify(); } }),
    v_flex().id("sheet").absolute().left(12).right(12).bottom(12).p(14).gap(10).rounded(12).bg(t.popover ?? t.raised)
      .border_1().border_color(t.border).shadow_lg().on_click((_e, cx) => cx.stop_propagation())
      .child(div().font_semibold().child(title))
      .child(div().text_size(12.5).text_color(t.muted).child(text))
      .when(pills.length > 0, (el) => el.child(h_flex().flex_wrap().gap(6).children(pills)))
      .when(Boolean(v.actionError), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(v.actionError)))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "sheet-cancel", "Cancel", (cx) => { v.sheet = null; v.actionError = null; cx.notify(); }, { disabled: Boolean(v.busy) }))
        .child(confirm)),
  ];
}

// A colored circle with initials.
function avatar(t, name, size = 22) {
  const colors = [t.accent, t.ansi3, t.ansi5, t.ansi2, t.ansi6, t.ansi4];
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initials = name.replace(/ team$/, "").split(/[-_ .]/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
  return div().size(size).flex_none().rounded(size / 2).flex().items_center().justify_center().bg(colors[h % colors.length])
    .text_size(11).font_semibold().text_color(t.background).child(initials);
}

const section = (t, title, right = null) => h_flex().items_center().gap(8)
  .child(div().flex_1().text_size(11.5).font_semibold().text_color(t.dim).child(title))
  .when(Boolean(right), (el) => el.child(right));

// The detail's whole body (below the panel header): header, tabs, content.
export function detailBody(v, t) {
  const dv = v.detail, entry = v.details[dv.key], d = entry?.d;
  const p = d ? { ...dv.pr, ...d } : dv.pr;
  const state = prState(p), space = v.spaceFor(p), open = state === "open" || state === "draft";
  const cfg = v.repoCfg[p.repo];
  const sheetPr = { repo: p.repo, number: p.number, base: p.base, decision: p.decision,
    checks: d ? { total: d.checks.length, failed: d.checks.filter((c) => c.state === "failed").length, pending: d.checks.filter((c) => c.state === "pending").length } : p.checks,
    approvedBy: d ? d.reviews.filter((r) => r.state === "APPROVED").map((r) => r.who) : [] };
  const openSheet = (cx, extra) => v.openSheet(cx, { kind: "merge", pr: sheetPr, ...extra });

  // Buttons: Merge ▾ (or Ready for review), Check out ▾, ⋯.
  const buttons = [];
  if (state === "open") {
    const label = cfg?.def ? methodLabel(cfg.def) : "Merge";
    buttons.push(h_flex().flex_none().h(28).rounded(7).overflow_hidden().bg(t.ansi2).text_color(t.background).font_semibold().text_size(12.5)
      .child(div().id("prd-merge").h_full().px(12).flex().items_center().cursor_pointer().hover((s) => s.opacity(0.9))
        .on_click((_e, cx) => openSheet(cx, { method: cfg?.def ?? null })).child(label))
      .child(menu(v, t, "prd-merge-menu", div().id("prd-merge-more").h_full().px(9).flex().items_center().border_l(1)
        .border_color(tint(t.background, "55")).cursor_pointer().hover((s) => s.opacity(0.9)).child("▾"),
      cfg ? [...cfg.methods.map(([id, l]) => ({ label: l, check: id === cfg.def, on: (cx) => openSheet(cx, { method: id }) })),
        "-", { label: "Auto-merge when green", sub: cfg.auto ? "Merges once the required checks pass" : "Off in this repo's settings",
          disabled: !cfg.auto, on: (cx) => openSheet(cx, { method: cfg.def, auto: true }) }]
        : [{ label: "Loading the repo's merge settings…" }])));
  } else if (state === "draft") {
    buttons.push(button(t, "prd-ready", "Ready for review", (cx) => v.act(cx, "Marking ready…", () => ready(p, false)), { kind: "solid", disabled: Boolean(v.busy) }));
  }
  const seg = p.cross ? `pr-${p.number}` : (p.branch ?? "").split("/").filter(Boolean).pop();
  if (open) buttons.push(menu(v, t, "prd-checkout", button(t, "prd-checkout-btn", "Check out ▾", null).when(v.menu === "prd-checkout", (el) => el.border_color(t.accent)),
    [{ label: "In a new worktree", strong: true, sub: `.worktrees/${seg} · opens a space`, monoSub: true, on: (cx) => v.checkout(cx, p) },
      "-", { label: "Copy branch name", sub: p.branch, monoSub: true, on: (cx) => v.copy(cx, "prd-branch", p.branch) }], { width: 280 }));
  buttons.push(menu(v, t, "prd-more", button(t, "prd-more-btn", "⋯", null, { tip: "More actions" }), [
    { label: "Copy link", on: (cx) => v.copy(cx, "prd-link", p.url) },
    { label: "Copy branch name", on: (cx) => v.copy(cx, "prd-branch", p.branch) },
    ...(state === "open" ? ["-", { label: "Convert to draft", on: (cx) => v.act(cx, "Converting to draft…", () => ready(p, true)) }] : []),
    ...(open ? [{ label: "Close PR…", danger: true, on: (cx) => v.openSheet(cx, { kind: "close", pr: sheetPr }) }] : []),
    "-", { label: "Open on GitHub", on: () => openUrl(p.url) },
    { label: space ? `Go to its space (${space.name})` : "Go to its space", disabled: !space, tip: space ? null : "No space is on this branch",
      on: () => run("space.select", { id: space.id }) },
  ], { width: 230 }));

  const failed = d ? d.checks.filter((c) => c.state === "failed").length : 0;
  const tabs = [["summary", "Summary", null], ["files", "Files", d ? String(d.filesTotal) : null],
    ["checks", "Checks", d ? (failed ? `${failed} failed` : String(d.checks.length)) : null, failed ? t.ansi1 : null],
    ["timeline", "Timeline", d ? String(d.events.length) : null]];
  const tab = dv.tab;

  let content;
  if (!d) content = [div().text_size(12).text_color(entry?.error ? t.ansi1 : t.dim).child(entry?.error ?? `Loading #${p.number}…`)];
  else content = { summary: summary, files: files, checks: checks, timeline: timelineTab }[tab](v, t, d, p);
  if (d && entry?.error) content = [div().text_size(12).text_color(t.ansi1).child(entry.error), ...content];

  return [
    v_flex().flex_none().px(16).pt(2).pb(12).gap(8)
      .child(h_flex().gap(8).items_center().text_size(12).overflow_hidden()
        .child(div().flex_none().px(8).py(1).rounded(999).font_semibold().bg(tint(stateColor(t, state))).text_color(stateColor(t, state))
          .child(state[0].toUpperCase() + state.slice(1)))
        .child(div().flex_none().font_family(mono()).text_color(t.muted).child(`#${p.number}`))
        .child(div().min_w(0).truncate().text_color(t.dim).child([short(p.repo), p.author, ago(p.created ?? p.updated)].filter(Boolean).join(" · "))))
      .child(div().text_size(16).font_semibold().child(p.title))
      .when(Boolean(p.branch), (el) => el.child(h_flex().gap(6).items_center().overflow_hidden().font_family(mono()).text_size(11.5).text_color(t.muted)
        .child(div().min_w(0).truncate().child(p.branch)).when(Boolean(p.base), (el) => el.child(div().flex_none().text_color(t.dim).child("→"))
          .child(div().min_w(0).truncate().child(p.base)))))
      .child(h_flex().gap(6).mt(4).children(buttons))
      .when(Boolean(v.busy) && !v.sheet, (el) => el.child(div().text_size(12).text_color(t.dim).child(v.busy)))
      .when(Boolean(v.actionError) && !v.sheet, (el) => el.child(div().text_size(12).text_color(t.ansi1).child(v.actionError)))
      .when(Boolean(v.notice) && !v.busy, (el) => el.child(div().text_size(12).text_color(t.ansi2).child(v.notice))),
    h_flex().flex_none().gap(18).px(16).border_b(1).border_color(t.border).text_size(12.5).children(tabs.map(([id, label, n, color]) =>
      h_flex().id(`prd-tab-${id}`).gap(5).py(8).border_b(2).border_color(tab === id ? t.foreground : "#00000000").cursor_pointer()
        .text_color(tab === id ? t.foreground : t.dim).when(tab === id, (el) => el.font_semibold()).hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => v.setTab(cx, id))
        .child(label).when(n != null, (el) => el.child(div().font_normal().text_color(color ?? (tab === id ? t.muted : t.dim)).child(n))))),
    div().flex_1().min_h(0).relative()
      .child(v_flex().id(`prd-scroll-${tab}`).absolute().inset_0().overflow_y_scroll().px(tab === "files" ? 8 : 16).py(12)
        .gap(tab === "summary" ? 18 : tab === "files" ? 1 : 0).children(content))
      .child(Scrollbar.vertical(`prd-scroll-${tab}`).absolute().inset_0()),
  ];
}

function summary(v, t, d, p) {
  const out = [];
  // Reviewers: verdicts (stale ones say so), then pending requests.
  const asked = new Set(d.requested);
  const rows = d.reviews.map((r) => {
    const [text, color] = { APPROVED: ["✓ Approved", t.ansi2], CHANGES_REQUESTED: ["✎ Changes", t.ansi1], COMMENTED: ["“ Commented", t.muted], DISMISSED: ["– Dismissed", t.dim] }[r.state] ?? [r.state, t.dim];
    const again = asked.has(r.who);
    return [r.who, `${text}${r.stale ? ", before the latest commits" : ""}${again ? " · asked again" : ""}`, r.stale ? t.muted : color];
  });
  for (const who of d.requested) if (!d.reviews.some((r) => r.who === who)) rows.push([who, "○ Requested", t.dim]);
  out.push(v_flex().gap(8).child(section(t, "Reviewers"))
    .children(rows.length ? rows.map(([name, verdict, color]) => h_flex().gap(9).items_center().overflow_hidden()
      .child(avatar(t, name)).child(div().flex_none().max_w(150).min_w(0).truncate().child(name))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(color).child(verdict)))
      : [div().text_size(12).text_color(t.dim).child("No reviews or requests yet")]));

  // Checks: a bar of every check, then whether it can merge.
  const n = d.checks.length, by = (s) => d.checks.filter((c) => c.state === s).length;
  const failed = by("failed"), pending = by("pending"), passed = by("passed");
  const word = !n ? ["No checks", t.dim] : failed ? [`${failed} of ${n} failed`, t.ansi1] : pending ? [`${n - pending} of ${n} done`, t.ansi3]
    : [`${passed} of ${n} passed${by("skipped") ? `, ${by("skipped")} skipped` : ""}`, t.ansi2];
  const color = (s) => ({ failed: t.ansi1, pending: t.ansi3, passed: t.ansi2 }[s] ?? t.border);
  const merge = mergeLine(t, d);
  out.push(v_flex().gap(8)
    .child(section(t, "Checks", div().id("prd-sum-checks").text_size(12).text_color(word[1]).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .tooltip("See every check").on_click((_e, cx) => v.setTab(cx, "checks")).child(word[0])))
    .when(n > 0, (el) => el.child(h_flex().gap(2).h(6).rounded(3).overflow_hidden()
      .children(d.checks.slice(0, 80).map((c) => div().flex_1().h_full().bg(color(c.state))))))
    .child(div().text_size(12).text_color(merge[1]).child(merge[0])));

  // Description: its start, or all of it.
  const text = plain(d.body);
  out.push(v_flex().gap(6).child(section(t, "Description"))
    .child(!text ? div().text_size(12).text_color(t.dim).child("No description")
      : v.showAll ? TextView.markdown(`prd-body-${p.number}`, d.body).text_size(12.5).text_color(t.foreground)
        : div().text_size(12.5).text_color(t.muted).child(text.length > 320 ? `${text.slice(0, 320).trimEnd()}…` : text))
    .when(text.length > 320 || (v.showAll && text), (el) => el.child(textButton(t, "prd-showall", v.showAll ? "Show less" : "Show all",
      (cx) => { v.showAll = !v.showAll; cx.notify(); }))));

  // Linked: issues it closes, and the space on its branch.
  const space = v.spaceFor(p);
  if (d.issues.length || space) {
    out.push(v_flex().gap(6).child(section(t, "Linked"))
      .children(d.issues.map((i) => h_flex().id(`prd-issue-${i.number}`).gap(8).items_center().overflow_hidden().cursor_pointer()
        .hover((s) => s.opacity(0.8)).tooltip(`${i.repo}#${i.number}`).on_click(() => openUrl(i.url))
        .child(div().flex_none().font_family(mono()).text_size(12).text_color(t.accent).child(`#${i.number}`))
        .child(div().flex_1().min_w(0).truncate().child(i.title))
        .child(div().flex_none().text_size(12).text_color(i.state === "CLOSED" ? t.ansi5 : t.muted).child(i.state === "CLOSED" ? "closed" : "open"))))
      .when(Boolean(space), (el) => el.child(h_flex().id("prd-space").gap(8).items_center().overflow_hidden().cursor_pointer()
        .hover((s) => s.opacity(0.8)).on_click(() => run("space.select", { id: space.id }))
        .child(div().flex_none().text_size(12).text_color(t.ansi2).child("●"))
        .child(div().flex_1().min_w(0).truncate().child(`Space ${space.name}`))
        .child(div().flex_none().text_size(12).text_color(t.muted).child("go to it")))));
  }

  // Latest comments: conversation and review threads together, newest three.
  const all = [...d.comments.map((c) => ({ ...c, where: "comment" })),
    ...d.threads.flatMap((th) => th.comments.map((c, i) => ({ ...c, where: i ? "reply" : `${th.path.split("/").pop()}:${th.line ?? "?"}` })))]
    .filter((c) => plain(c.body)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const unresolved = d.threads.filter((th) => !th.resolved).length;
  out.push(v_flex().gap(10)
    .child(section(t, "Latest comments", div().text_size(12).text_color(t.dim).child(`${d.commentsTotal + d.threads.length}${unresolved ? ` · ${unresolved} unresolved` : ""}`)))
    .children(all.length ? all.slice(-3).map((c, i) => h_flex().id(`prd-c-${i}`).items_start().gap(9).cursor_pointer().on_click(() => openUrl(c.url))
      .child(avatar(t, c.who, 20))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(4).text_size(12).overflow_hidden().child(div().flex_none().font_semibold().child(c.who))
          .child(div().min_w(0).truncate().text_color(t.dim).child(`${c.where} · ${ago(c.at)}`)))
        .child(div().text_size(12.5).text_color(t.muted).child(clip(plain(c.body), 280)))))
      : [div().text_size(12).text_color(t.dim).child("No comments yet")]));
  return out;
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

// Whether it can merge, in words, and a color.
function mergeLine(t, d) {
  if (d.state === "merged") return ["Merged", t.ansi5];
  if (d.state === "closed") return ["Closed without merging", t.ansi1];
  if (d.autoMerge) return [`Auto-merge on (${d.autoMerge}): merges when the checks pass`, t.ansi2];
  if (d.mergeable === "CONFLICTING" || d.mergeState === "DIRTY") return ["Conflicts with the base branch", t.ansi1];
  return ({ CLEAN: ["Mergeable · branch up to date · no conflicts", t.muted], BEHIND: ["Mergeable · the branch is behind its base", t.ansi3],
    BLOCKED: ["Blocked: required reviews or checks aren't met", t.ansi3], UNSTABLE: ["Mergeable · some checks aren't passing", t.ansi3],
    HAS_HOOKS: ["Mergeable · the repo runs merge hooks", t.muted], DRAFT: ["A draft: mark it ready to merge", t.dim],
    UNKNOWN: ["GitHub is still working out if it can merge", t.dim] })[d.mergeState] ?? ["", t.dim];
}

const duration = (c) => {
  if (!c.started) return "";
  if (!c.done) return c.state === "pending" ? `running ${ago(c.started)}` : "";
  const s = Math.max(0, Math.round((Date.parse(c.done) - Date.parse(c.started)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
};

function checks(v, t, d, p) {
  const n = d.checks.length;
  if (!n) return [div().text_size(12).text_color(t.dim).child("No checks on the latest commit")];
  const by = (s) => d.checks.filter((c) => c.state === s);
  const failed = by("failed"), canRerun = failed.some((c) => c.runId);
  const glyph = { failed: ["✕", t.ansi1], pending: ["◌", t.ansi3], passed: ["✓", t.ansi2], skipped: ["–", t.dim], other: ["·", t.dim] };
  const row = (c, i) => h_flex().id(`prd-check-${i}`).gap(8).px(6).py(5).rounded(6).items_center().text_size(12).overflow_hidden()
    .when(Boolean(c.url), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openUrl(c.url)))
    .tooltip(c.note ?? (c.url ? "Open on GitHub" : c.name))
    .child(div().w(14).flex_none().text_color(glyph[c.state][1]).child(glyph[c.state][0]))
    .child(div().flex_1().min_w(0).truncate().child(c.workflow && c.workflow !== c.name ? `${c.workflow} · ${c.name}` : c.name))
    .child(div().flex_none().font_family(mono()).text_size(11).text_color(t.dim).child(duration(c)));
  const main = d.checks.filter((c) => c.state !== "skipped"), skipped = by("skipped");
  const open = v.expanded.has("prd:skipped");
  return [
    h_flex().px(6).pb(8).gap(8).items_center()
      .child(div().flex_1().text_size(12).font_semibold().child(`Checks · ${by("passed").length} of ${n} passed${failed.length ? `, ${failed.length} failed` : ""}`))
      .when(failed.length > 0, (el) => el.child(textButton(t, "prd-rerun", "Re-run failed", (cx) => v.act(cx, "Re-running…", () => rerunFailed(p, d.checks)),
        { disabled: !canRerun || Boolean(v.busy), tip: canRerun ? "gh run rerun --failed, per workflow run" : "Only GitHub Actions runs can be re-run from here" }))),
    ...main.map(row),
    ...(skipped.length ? [foldHeader(t, "prd-skipped", open, `Skipped (${skipped.length})`, v.expanded, "prd:skipped").px(6).py(6),
      ...(open ? skipped.map((c, i) => row(c, main.length + i)) : [])] : []),
  ];
}

function timelineTab(v, t, d) {
  if (!d.events.length) return [div().text_size(12).text_color(t.dim).child("Nothing yet")];
  return d.events.map((e, i) => h_flex().items_stretch().gap(12)
    .child(v_flex().w(20).flex_none().items_center()
      .child(div().size(20).flex_none().rounded(10).flex().items_center().justify_center().bg(tint(t[e.tone] ?? t.dim))
        .text_color(t[e.tone] ?? t.dim).text_size(11).font_bold().child(e.glyph))
      .when(i < d.events.length - 1, (el) => el.child(div().flex_1().w(1).min_h(12).bg(t.border))))
    .child(v_flex().flex_1().min_w(0).pb(14).gap(4)
      .child(h_flex().flex_wrap().gap(4).text_size(12.5)
        .child(div().font_semibold().child(e.who)).child(div().text_color(t.muted).child(e.what)).child(div().text_color(t.dim).child(`· ${ago(e.at)}`)))
      .when(Boolean(e.detail), (el) => el.child(div().min_w(0).truncate().when(Boolean(e.code), (x) => x.font_family(mono())).text_size(12).text_color(t.muted).child(e.detail)))));
}

const KIND_COLOR = (t, k) => ({ A: t.ansi2, D: t.ansi1, R: t.ansi4 }[k] ?? t.ansi3);
const MAX_LINES = 400;

function files(v, t, d, p) {
  const entry = v.details[v.detail.key];
  const viewed = d.files.filter((f) => f.viewed).length;
  const space = v.spaceFor(p);
  const threadsBy = new Map();
  for (const th of d.threads) threadsBy.set(th.path, [...(threadsBy.get(th.path) ?? []), th]);
  const out = [h_flex().px(8).pb(6).gap(8).items_center().text_size(12)
    .child(h_flex().flex_none().gap(4).font_family(mono()).child(div().text_color(t.ansi2).child(`+${d.add}`)).child(div().text_color(t.ansi1).child(`−${d.del}`)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`· ${viewed} of ${d.files.length} viewed`))
    .when(Boolean(space), (el) => el.child(button(t, "prd-changes", "Open in Changes", (cx) => {
      run("space.select", { id: space.id });
      if (panelSlot("changes").has) showPanel("changes");
      else { v.actionError = "This layout has no Changes panel"; cx.notify(); }
    }, { small: true, tip: `Go to ${space.name} and show its uncommitted changes` })))];
  if (d.filesTotal > d.files.length) out.push(div().px(8).pb(4).text_size(11.5).text_color(t.dim).child(`Showing ${d.files.length} of ${d.filesTotal} files`));
  for (const [i, f] of d.files.entries()) {
    const open = v.openFiles.has(f.path), threads = threadsBy.get(f.path) ?? [];
    const live = threads.filter((th) => !th.resolved).length;
    const slash = f.path.lastIndexOf("/");
    out.push(h_flex().id(`prd-f-${i}`).h(30).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer().overflow_hidden()
      .when(open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { open ? v.openFiles.delete(f.path) : v.openFiles.add(f.path); if (!open) v.loadPatches(cx, v.detail.key); cx.notify(); })
      .tooltip(f.path)
      .child(div().w(12).flex_none().text_color(t.dim).child(open ? "▾" : "▸"))
      .child(div().w(14).flex_none().text_size(12).text_color(KIND_COLOR(t, f.kind)).child(f.kind))
      .child(h_flex().flex_1().min_w(0).font_family(mono()).text_size(12)
        .when(slash >= 0, (el) => el.child(div().min_w(0).flex_shrink(1).truncate().text_color(t.dim).child(f.path.slice(0, slash + 1))))
        .child(div().flex_none().max_w(240).truncate().child(f.path.slice(slash + 1))))
      .when(threads.length > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(live ? t.ansi3 : t.dim)
        .child(plural(threads.length, "comment"))))
      .child(h_flex().flex_none().gap(4).font_family(mono()).text_size(11.5)
        .child(div().text_color(t.ansi2).child(`+${f.add}`)).child(div().text_color(t.ansi1).child(`−${f.del}`)))
      .child(div().id(`prd-fv-${i}`).w(16).flex_none().text_size(12).text_color(f.viewed ? t.ansi2 : t.dim).cursor_pointer()
        .hover((s) => s.text_color(t.foreground)).tooltip(f.viewed ? "Viewed: click to unmark" : "Mark as viewed")
        .on_click((_e, cx) => { cx.stop_propagation(); v.toggleViewed(cx, d, f); }).child(f.viewed ? "✓" : "○")));
    if (open) out.push(fileDiff(v, t, d, p, f, threads, entry, i));
  }
  return out;
}

function fileDiff(v, t, d, p, f, threads, entry, i) {
  const box = v_flex().ml(22).mr(4).mt(2).mb(8).rounded(8).border_1().border_color(t.border).overflow_hidden();
  if (entry?.patchError) return box.child(div().p(10).text_size(12).text_color(t.ansi1).child(entry.patchError));
  if (!entry?.patches) return box.child(div().p(10).text_size(12).text_color(t.dim).child("Loading the diff…"));
  const patch = entry.patches[f.path];
  const rows = patch ? parsePatch(patch) : [];
  const placed = new Set(), lines = [];
  const at = (r) => threads.filter((th) => th.anchored && !placed.has(th.id)
    && (th.side === "LEFT" ? r.kind === "-" && r.o === th.line : r.kind !== "-" && r.n === th.line));
  for (const [j, r] of rows.slice(0, MAX_LINES).entries()) {
    if (r.kind === "@") { lines.push(div().w_full().h(20).flex_none().flex().items_center().px(10).bg(t.raised).text_color(t.dim).font_family(mono()).text_size(11.5).truncate().child(r.text)); continue; }
    const color = r.kind === "+" ? t.ansi2 : r.kind === "-" ? t.ansi1 : t.muted;
    lines.push(h_flex().font_family(mono()).text_size(11.5).when(r.kind !== " ", (el) => el.bg(tint(color, "18")))
      .child(div().w(34).flex_none().pr(8).text_right().text_color(t.dim).child(String(r.kind === "-" ? r.o : r.n)))
      .child(div().w(12).flex_none().text_color(color).child(r.kind === " " ? "" : r.kind === "-" ? "−" : "+"))
      .child(div().flex_1().min_w(0).truncate().text_color(r.kind === " " ? t.foreground : color).child(r.text || " ")));
    for (const th of at(r)) { placed.add(th.id); lines.push(thread(v, t, d, p, th)); }
  }
  if (!patch) lines.push(div().p(10).text_size(12).text_color(t.dim).child("No diff to show here (binary, renamed only, or too large)"));
  if (rows.length > MAX_LINES) lines.push(div().id(`prd-more-${i}`).px(10).py(5).text_size(12).text_color(t.accent).cursor_pointer()
    .on_click(() => openUrl(`${p.url}/files`)).child(`${rows.length - MAX_LINES} more lines on GitHub`));
  for (const th of threads) if (!placed.has(th.id)) lines.push(thread(v, t, d, p, th));
  return box.children(lines);
}

// A review thread: its comments, then Reply, Resolve and Send to agent.
function thread(v, t, d, p, th) {
  const [first, ...replies] = th.comments;
  if (!first) return div();
  const agent = agentOnBranch(p.branch);
  const replying = v.reply?.id === th.id;
  const where = `${th.path}:${th.line ?? "?"}`;
  const note = [th.outdated ? "outdated" : null, th.resolved ? "resolved" : null].filter(Boolean).join(" · ");
  const comment = (c, k) => v_flex().gap(2)
    .child(h_flex().gap(4).overflow_hidden().child(div().flex_none().font_semibold().child(c.who))
      .child(div().min_w(0).truncate().text_color(t.dim).child(k ? `· ${ago(c.at)}` : `· line ${th.line ?? "?"} · ${ago(c.at)}${note ? ` · ${note}` : ""}`)))
    .child(div().text_color(t.muted).child(clip(plain(c.body), 600)));
  const text = `Review comment on ${where} (${p.url}):\n${th.comments.map((c) => `${c.who}: ${plain(c.body)}`).join("\n")}`;
  return v_flex().id(`prd-th-${th.id}`).mx(8).my(6).p(10).gap(8).rounded(8).bg(t.popover ?? t.raised).border_1().border_color(t.border)
    .text_size(12.5).when(th.resolved, (el) => el.opacity(0.7))
    .child(comment(first, 0))
    .children(replies.map((c, k) => div().pl(10).border_l(2).border_color(t.border).child(comment(c, k + 1))))
    .when(replying, (el) => el.child(h_flex().gap(6).items_center()
      .child(div().id(`prd-reply-box`).flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(7).border_1().border_color(t.accent)
        .cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Input.new(v.reply.input).h_full().text_size(12.5).text_color(t.foreground)))
      .child(button(t, "prd-reply-send", v.reply.sending ? "Sending…" : "Send", (cx) => v.sendReply(cx), { small: true, kind: "solid", disabled: Boolean(v.reply.sending) }))
      .child(button(t, "prd-reply-cancel", "Cancel", (cx) => v.cancelReply(cx), { small: true }))))
    .child(h_flex().gap(12)
      .when(!replying && th.canReply, (el) => el.child(textButton(t, `prd-th-r-${th.id}`, "Reply", (cx) => v.startReply(cx, th))))
      .when(!th.resolved && th.canResolve, (el) => el.child(textButton(t, `prd-th-x-${th.id}`, "Resolve",
        (cx) => v.act(cx, "Resolving…", async () => { await resolveThread(th.id); return "Resolved the thread"; }, { refresh: false }), { disabled: Boolean(v.busy) })))
      .child(textButton(t, `prd-th-a-${th.id}`, "Send to agent", (cx) => v.act(cx, "Sending…", () => sendToAgent(agent, text), { refresh: false, detail: false }),
        { disabled: !agent || Boolean(v.busy), tip: agent ? `Send ${where} and the comments to ${agent.program?.name ?? "the agent"} in ${agent.space_name}` : `No agent is running on ${p.branch}` }))
      .child(div().flex_1())
      .child(textButton(t, `prd-th-gh-${th.id}`, "↗", () => openUrl(first.url), { tip: "Open on GitHub", color: t.dim })));
}

