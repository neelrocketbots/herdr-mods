// The Linear panel's small building blocks beyond core.js: dropdown menus,
// buttons, chips and glyphs. Colors are theme names (theme()) or Linear's own
// state and label colors.
import { div } from "gpui-kit";
import { v_flex, h_flex, Popup } from "gpui-base";
import { setShared } from "herdr";
import { openUrl, panelSlot, ago as agoMo } from "./core.js";

export const ago = (at) => agoMo(at, false); // "75d", never months

// A dropdown: a click on `trigger` opens `items` in a popup under it (one menu
// open at a time: view.menu holds its key). A press outside closes it, as does
// picking an item. items: [{ label, glyph?, color?, note?, on?, tip?, pick(cx) }]
// or "-" (a rule) or { title } (a heading).
export function dropdown(view, t, key, trigger, items, { anchor = "top_left", width = 220, max = 320 } = {}) {
  const open = view.menu === key;
  const trig = trigger.on_click((_e, cx) => {
    cx.stop_propagation();
    // The press that closed it (outside the menu) was on this trigger: stay shut.
    if (view.menuShut?.key === key && Date.now() - view.menuShut.at < 400) return;
    view.menu = open ? null : key;
    cx.notify();
  });
  return Popup.new(`${key}-popup`, trig).anchor(anchor).when(open, (el) => el.content(menuBody(view, t, key, items, width, max)));
}

function menuBody(view, t, key, items, width, max) {
  return v_flex().id(`${key}-menu`).w(width).max_h(max).overflow_y_scroll().mt(4).p(5).gap(1).rounded(10)
    .bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(12.5).text_color(t.foreground)
    .on_mouse_down_out((_e, cx) => { view.menu = null; view.menuShut = { key, at: Date.now() }; cx.notify(); })
    .children(items.map((it, i) => {
      if (it === "-") return div().h(1).mx(6).my(4).bg(t.border);
      if (it.title) return div().px(8).pt(4).pb(5).text_size(11.5).text_color(t.dim).child(it.title);
      return h_flex().id(`${key}-i${i}`).flex_none().h(28).px(8).gap(7).items_center().rounded(6).cursor_pointer()
        .when(Boolean(it.on), (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .when(Boolean(it.tip), (el) => el.tooltip(it.tip))
        .on_click((_e, cx) => { cx.stop_propagation(); view.menu = null; it.pick(cx); cx.notify(); })
        .child(div().w(16).flex_none().text_color(it.color ?? (it.on ? t.ansi2 : t.dim)).child(it.glyph ?? (it.on ? "✓" : "")))
        .child(div().flex_1().min_w(0).truncate().child(it.label))
        .when(Boolean(it.note), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(it.note)));
    }));
}

// A bordered button, 26px. solid: the primary look.
export const button = (t, id, label, solid = false) => h_flex().id(id).flex_none().h(26).px(10).gap(6).items_center().rounded(7)
  .cursor_pointer().text_size(12).whitespace_nowrap()
  .when(solid, (el) => el.bg(t.solid).text_color(t.solid_foreground).font_medium().hover((s) => s.opacity(0.88)))
  .when(!solid, (el) => el.border_1().border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
  .child(label);

// The same, greyed out with a tooltip saying why.
export const disabledButton = (t, id, label, why) => h_flex().id(id).flex_none().h(26).px(10).items_center().rounded(7)
  .border_1().border_color(t.border).text_size(12).text_color(t.dim).opacity(0.6).tooltip(why)
  .on_click((_e, cx) => cx.stop_propagation()).child(label);

// A text link: accent, no frame.
export const link = (t, id, label) => div().id(id).flex_none().cursor_pointer().text_size(12).text_color(t.accent)
  .hover((s) => s.text_color(t.foreground)).child(label);

// A status ring: a 2px circle in the state's color, filled when done.
export const ring = (color, done, size = 10) => div().flex_none().size(size).rounded(size / 2).border_2().border_color(color)
  .when(done, (el) => el.bg(color));

// A 22px round avatar with the person's initial.
const AVATAR = ["ansi3", "ansi4", "ansi2", "ansi5", "ansi6", "ansi1"];
export function avatar(t, name, size = 22) {
  const n = name ?? "?";
  const c = t[AVATAR[[...n].reduce((s, ch) => s + ch.charCodeAt(0), 0) % AVATAR.length]];
  return div().flex_none().size(size).rounded(size / 2).bg(c).flex().items_center().justify_center()
    .text_size(Math.max(11, size / 2)).font_bold().text_color(t.background).child(n.slice(0, 1).toUpperCase());
}

// Priority glyph and its theme color: urgent !!, high !, medium ≡, low –.
export const PRIORITY_GLYPH = { 1: ["!!", "ansi1"], 2: ["!", "ansi3"], 3: ["≡", "muted"], 4: ["–", "dim"], 0: ["", "dim"] };

// A label chip in the label's color, its background the same at 13%.
export const labelChip = (t, l) => div().flex_none().max_w(160).truncate().px(8).py(1).rounded_full().text_size(11)
  .bg(l.color ? `${l.color}22` : t.raised).text_color(l.color ?? t.muted).child(l.name);

// A section heading in the detail view.
export const heading = (t, text) => div().text_size(11.5).font_semibold().text_color(t.dim).child(text);

// "overdue", "due today", "due Fri" (within the week) or "due 6 Dec", with
// its theme color. Nothing for a done issue.
export function dueNote(due, open = true) {
  if (!due || !open) return null;
  const at = new Date(`${due}T23:59:59`), days = (at - Date.now()) / 86400_000;
  if (days < 0) return { text: "overdue", color: "ansi1" };
  if (days < 1) return { text: "due today", color: "ansi3" };
  if (days < 6) return { text: `due ${at.toLocaleDateString("en-GB", { weekday: "short" })}`, color: days < 3 ? "ansi3" : "muted" };
  return { text: `due ${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, color: "dim" };
}

// A team's estimate scale (Linear's: exponential, Fibonacci, linear or
// T-shirt, with 0 and the extended values when the team allows them), and how
// a value reads: "3 pts" ("3" short), or the T-shirt size.
const TSHIRT = { 0: "None", 1: "XS", 2: "S", 3: "M", 5: "L", 8: "XL", 13: "XXL", 21: "XXXL" };
export function estimateScale(est) {
  if (!est || est.type === "notUsed") return [];
  const base = { exponential: [1, 2, 4, 8, 16], fibonacci: [1, 2, 3, 5, 8], linear: [1, 2, 3, 4, 5], tShirt: [1, 2, 3, 5, 8] }[est.type] ?? [];
  const more = { exponential: [32, 64], fibonacci: [13, 21], linear: [6, 7, 8, 9, 10], tShirt: [13, 21] }[est.type] ?? [];
  return [...(est.zero ? [0] : []), ...base, ...(est.extended ? more : [])];
}
export const estimateText = (est, v, short = false) => v == null ? "" : est?.type === "tShirt" ? (TSHIRT[v] ?? String(v))
  : short ? String(v) : `${v} pt${v === 1 ? "" : "s"}`;

// A linked PR: #number in its state's color, with a mark (✓ approved, ✕
// changes requested, ◌ draft, "merged"). Linear keeps reviews, not CI, so the
// mark is the review state. Click opens it on GitHub.
// Open a PR: in the GitHub panel (pr-inbox's hand-off, shared("pr-inbox.open"))
// when the layout has its "prs" slot, else on GitHub.
export function openPr(p) {
  if (panelSlot("prs").has) setShared("pr-inbox.open", { repo: p.repo, number: p.number, at: Date.now() });
  else openUrl(p.url);
}
export const prWhere = () => (panelSlot("prs").has ? "in the GitHub panel" : "on GitHub");

export const PR_LOOK = { merged: ["merged", "ansi5", "Merged"], closed: ["closed", "dim", "Closed"], draft: ["◌", "dim", "Draft"],
  changes: ["✕", "ansi1", "Changes requested"], approved: ["✓", "ansi2", "Approved"], open: ["", "ansi2", "Open"] };
export function prBadge(t, id, p) {
  const [mark, color, word] = PR_LOOK[p.state] ?? PR_LOOK.open;
  return div().id(id).flex_none().text_color(t[color] ?? t.ansi2).hover((s) => s.text_color(t.foreground))
    .tooltip(`${p.repo}#${p.number} · ${word}${p.title ? `\n${p.title}` : ""}\nClick: open ${prWhere()}`)
    .on_click((_e, cx) => { cx.stop_propagation(); openPr(p); })
    .child(mark ? `#${p.number} ${mark}` : `#${p.number}`);
}
