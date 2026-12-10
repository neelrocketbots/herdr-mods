// Shared core of the herdr-mods mods (quick-links, issue-worktree, pr-inbox,
// linear-panel, usage-limits): layout and panel lookups, context, cached state,
// links, times, and the side panels' building blocks. Each mod keeps an
// identical copy (mods can't import across folders; scripts/check.sh checks).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, InputState, Input } from "gpui-base";
import { exec, run, layout, shared, setShared, window, focused, panes, spaces } from "herdr";

const find = (n, id) => !n || typeof n !== "object" ? null : n.id === id ? n : (n.children ?? []).reduce((f, c) => f ?? find(c, id), null);

// The side panel's slot `id` (a panel-body child): has (the layout holds it),
// shown (the panel is shown on it), on (both).
export function panelSlot(id) {
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  const has = Boolean(body?.children?.some((c) => c.id === id));
  const shown = Boolean(panel && !panel.hidden && body?.active === id);
  return { has, shown, on: has && shown };
}

export function showPanel(id) {
  run("layout.select", { stack: "panel-body", child: id });
  run("layout.show", { id: "panel" });
}

// Let the tab bar keep this panel per space like Files and Changes.
export function registerPanel(id) {
  const panels = shared("workspace.panels") ?? ["files", "changes"];
  if (!panels.includes(id)) setShared("workspace.panels", [...panels, id]);
}

// The focused terminal's folder, branch and machine; null without a folder.
export function focusedContext(f = focused()) {
  if (!f?.cwd) return null;
  const pane = f.pane ? panes().find((p) => p.pane === f.pane) : null;
  return { cwd: f.cwd, branch: pane?.branch ?? null, machine: spaces().find((s) => s.id === f.space)?.machine ?? null };
}

export const inside = (p, dir) => p === dir || p.startsWith(dir + "/");

// The local space showing `path`: a terminal inside it, else its folder. Given
// worktrees ([{ path }]), the deepest wins, so the main checkout's space doesn't claim them.
export function spaceAt(path, worktrees = []) {
  const paneList = panes();
  return spaces().find((s) => {
    if (s.machine) return false;
    const tabs = new Set((s.tabs ?? []).map((c) => c.id));
    const at = paneList.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
    if (!at || !inside(at, path)) return false;
    return !worktrees.some((c) => c.path !== path && c.path.length > path.length && inside(at, c.path));
  });
}

// localStorage (survives restarts and mod reloads), as JSON; `fallback` when
// missing or unreadable. Keys carry their own version (pr-inbox.cache.v2).
export function loadJSON(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback; } catch { return fallback; }
}
export function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

// Only on change: setShared re-renders every mod.
export function setSharedIfChanged(key, value) {
  if (shared(key) !== value) setShared(key, value);
}

// Window minimized, hidden or covered: true, and view.paused remembers it, so
// render can catch up once it's back (resumeDue).
export function paused(view) {
  view.paused = window()?.visible === false;
  return view.paused;
}
export const resumeDue = (view) => view.paused && window()?.visible;

// Open a URL in the default browser, on this computer even for a remote space.
export function openUrl(url) {
  if (!url) return;
  const platform = window()?.platform;
  const [cmd, args] = platform === "macos" ? ["open", [url]] : platform === "windows" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  exec(cmd, args).catch(() => {});
}

// "5m", "3h", "12d", "2mo" since a time (epoch ms or ISO); without months "75d".
export function ago(at, months = true) {
  const d = (Date.now() - (typeof at === "number" ? at : Date.parse(at))) / 1000;
  return d < 3600 ? `${Math.max(1, Math.round(d / 60))}m` : d < 86400 ? `${Math.round(d / 3600)}h`
    : !months || d < 86400 * 60 ? `${Math.round(d / 86400)}d` : `${Math.round(d / 86400 / 30)}mo`;
}

// A side panel's frame. bare: embedded in a layout's sheet (Herdr 0.1.19+), no
// frame of its own.
export function panelFrame(id, t, bare) {
  return v_flex().id(id).size_full().min_h(0).overflow_hidden()
    .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
    .text_color(t.foreground).text_size(13);
}

// Its header row: 42px (32px bare), a rule under it unless rule is false.
export function panelHeader(t, bare, rule = true) {
  return h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
    .when(bare, (el) => el.text_size(12.5))
    .when(!bare && rule, (el) => el.border_b(1).border_color(t.border));
}

// The header's title: medium when bare, else semibold.
export const panelTitle = (bare, text) => (bare ? div().font_medium() : div().font_semibold()).child(text);

// The header's right end: "updated 3m ago" (`ago` formats) or "refreshing…", and ↻.
export function refreshControls(t, id, busy, at, onClick, fmt = ago) {
  return [div().flex_1(),
    div().text_size(11).text_color(t.dim).child(busy ? "refreshing…" : at ? `updated ${fmt(at)} ago` : ""),
    div().id(id).px(6).py(1).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Refresh").on_click(onClick).child("↻")];
}

// The rows, filling the rest of the panel and scrolling; `empty` (unless null)
// when there are none.
export function scrollList(t, id, rows, empty) {
  return div().flex_1().min_h(0).relative()
    .child(v_flex().id(id).absolute().inset_0().overflow_y_scroll().p(6).gap(1)
      .children(rows)
      .when(!rows.length && empty != null, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(empty))))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

// A group's ▾/▸ header; a click flips `key` in the `toggled` set. The caller
// sets its padding.
export function foldHeader(t, id, open, text, toggled, key) {
  return h_flex().id(id).flex_none().px(10).gap(6).cursor_pointer().text_size(11.5).text_color(t.dim)
    .hover((s) => s.text_color(t.foreground))
    .on_click((_e, cx) => { toggled.has(key) ? toggled.delete(key) : toggled.add(key); cx.notify(); })
    .child(open ? "▾" : "▸").child(text);
}

// A list row: clickable, highlighted on hover.
export const row = (t, id) => v_flex().id(id).flex_none().px(10).py(7).gap(3).rounded(7).cursor_pointer().hover((s) => s.bg(t.hover));

// A 22px chip: muted text, hover highlight.
export const chip = (t, id) => h_flex().id(id).flex_none().h(22).px(7).gap(5).items_center().rounded(6)
  .text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground));

// A small text button inside a row: its click doesn't reach the row.
export const actionButton = (t, id, child, onClick, hover = t.foreground) => div().id(id).flex_none().px(5).py(1).rounded(5)
  .text_size(11).text_color(t.dim).hover((s) => s.bg(t.raised).text_color(hover))
  .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(child);

// A copy icon for an ID: click copies `text` and shows a check for a moment.
// It keeps its space when hidden (shown = false) and fades in and out, so the
// row doesn't shift as it appears on hover; hidden, it neither lights up nor
// copies. dir: the mod's folder, which has copy.svg and check.svg.
export function copyButton(t, view, id, text, dir, shown = true) {
  const done = view.copied === id, on = shown || done;
  return div().id(id).flex_none().p(2).rounded(4).text_color(done ? t.ansi2 : t.dim)
    .opacity(on ? 1 : 0).transition("opacity", 120)
    .when(on, (el) => el.hover((s) => s.bg(t.raised).text_color(t.foreground)).tooltip(`Copy ${text}`))
    .on_click((_e, cx) => {
      if (!on) return;
      cx.stop_propagation(); cx.write_to_clipboard(text); view.copied = id; cx.notify();
      cx.timer.after(1500, (cx) => { if (view.copied === id) { view.copied = null; cx.notify(); } });
    })
    .child(svg(`mods/${dir}/${done ? "check" : "copy"}.svg`).size(11));
}

// List filters: one per tab, each with its own placeholder and text.
// makeFilters(view, { key: placeholder }) in init (Herdr makes inputs only
// there); filterFor(view, key) in render picks the tab's and sets view.query
// to its text. Typing re-renders (view.typing while focused).
// matches(query, ...fields): every word of the query is in one of the fields,
// any case.
export function makeFilters(view, placeholders) {
  view.filters = {};
  for (const [key, placeholder] of Object.entries(placeholders)) {
    const f = view.filters[key] = { query: "", input: InputState.new({ placeholder }) };
    f.input.on("change", (_e, cx) => { f.query = f.input.value(); cx.notify(); });
    f.input.on("focus", (_e, cx) => { view.typing = true; cx.notify(); });
    f.input.on("blur", (_e, cx) => { view.typing = false; cx.notify(); });
  }
}
export function filterFor(view, key) {
  const f = view.filters[key];
  view.query = f.query;
  return f;
}
export function matches(query, ...fields) {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fields.flat().filter((f) => f != null && f !== "").join("\n").toLowerCase();
  return words.every((w) => text.includes(w));
}

// The filter box: a 32px input after a 14px magnifier (`icon`, the mod's
// search.svg), accent border while typing, × to clear.
export function filterBox(t, id, f, view, icon) {
  return h_flex().id(id).flex_none().mx(10).my(6).h(32).pl(10).pr(5).gap(7).items_center().rounded(8).border_1()
    .border_color(view.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(svg(icon).size(14).flex_none().text_color(view.query ? t.foreground : t.dim))
    .child(div().flex_1().min_w(0).h_full().child(Input.new(f.input).h_full().text_size(12.5).text_color(t.foreground)))
    .when(Boolean(view.query), (el) => el.child(div().id(`${id}-clear`).flex_none().px(6).py(1).rounded(5).cursor_pointer()
      .text_size(13).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Clear the filter")
      .on_click((_e, cx) => { f.input.set_value(""); f.query = ""; view.query = ""; cx.notify(); }).child("×")));
}
