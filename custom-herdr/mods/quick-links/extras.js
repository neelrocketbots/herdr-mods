// Pane-header extras (quick-links only): the facts behind the PR chip and its
// hover card, a PR's preview deployment, and your own links from
// herdr-mods.json.
import { exec } from "herdr";

const FAILED = new Set(["FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "ERROR", "STARTUP_FAILURE"]); // as ci.js
const RUNNING = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"]);

// `gh pr view --json` -> what quick-links keeps: the rollup trimmed to what
// counting needs, the latest verdict per reviewer, the reviews still asked.
export function packPr(raw) {
  if (!raw) return null;
  const rollup = (raw.statusCheckRollup ?? []).map((c) => ({ __typename: c.__typename, name: c.name, context: c.context,
    workflowName: c.workflowName, status: c.status, conclusion: c.conclusion, state: c.state,
    detailsUrl: c.detailsUrl, targetUrl: c.targetUrl, startedAt: c.startedAt, completedAt: c.completedAt }));
  const asked = (raw.reviewRequests ?? []).map((r) => r.login ?? r.name ?? r.slug).filter(Boolean);
  // A reviewer's latest approve / request changes wins over their comments.
  const by = new Map();
  for (const r of raw.reviews ?? []) {
    const who = r.author?.login;
    if (!who || r.state === "PENDING" || r.state === "DISMISSED") continue;
    const prev = by.get(who), strong = r.state !== "COMMENTED";
    if (!prev || strong || prev.state === "COMMENTED") by.set(who, { who, state: r.state, at: r.submittedAt });
  }
  const verdicts = [...by.values()].filter((v) => !asked.includes(v.who))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 4);
  return { number: raw.number, url: raw.url, state: raw.state, isDraft: raw.isDraft, title: raw.title,
    base: raw.baseRefName ?? null, head: raw.headRefOid ?? null, decision: raw.reviewDecision || null,
    statusCheckRollup: rollup, verdicts, asked: asked.slice(0, 4) };
}

// The checks, the latest run of each name (reruns repeat a name): counts, the
// failing ones (name, workflow, how long, its link) and the Actions run IDs
// to re-run.
export function checkFacts(rollup) {
  const latest = new Map();
  for (const c of rollup ?? []) {
    const name = c.name ?? c.context ?? "";
    const at = Date.parse(c.completedAt || c.startedAt || "") || 0;
    const prev = latest.get(name);
    if (!prev || at >= prev.at) latest.set(name, { ...c, at });
  }
  const checks = [...latest.values()];
  const state = (c) => FAILED.has(c.conclusion ?? c.state) ? "failed"
    : (c.__typename === "CheckRun" ? c.status !== "COMPLETED" : RUNNING.has(c.state)) ? "pending" : "passed";
  const failed = checks.filter((c) => state(c) === "failed").map((c) => {
    const secs = c.startedAt && c.completedAt ? Math.max(0, (Date.parse(c.completedAt) - Date.parse(c.startedAt)) / 1000) : null;
    const url = c.detailsUrl ?? c.targetUrl ?? null;
    return { name: c.name ?? c.context, workflow: c.workflowName ?? null, secs, url, run: url?.match(/\/actions\/runs\/(\d+)/)?.[1] ?? null };
  });
  const pending = checks.filter((c) => state(c) === "pending").length;
  return { total: checks.length, failed, pending, passed: checks.length - failed.length - pending,
    runs: [...new Set(failed.map((f) => f.run).filter(Boolean))] };
}

// The PR chip's words after "#n" and their color: "✕ 1/14 · changes",
// "✓ 14 · approved", "◌ 6/14", "merged".
export function prExtra(pr) {
  if (pr.state === "MERGED") return { text: "merged", color: "ansi5" };
  if (pr.state === "CLOSED") return { text: "closed", color: "ansi1" };
  const c = checkFacts(pr.statusCheckRollup);
  const parts = [];
  let color = null;
  if (c.total) {
    if (c.failed.length) { parts.push(`✕ ${c.failed.length}/${c.total}`); color = "ansi1"; }
    else if (c.pending) { parts.push(`◌ ${c.total - c.pending}/${c.total}`); color = "ansi3"; }
    else { parts.push(`✓ ${c.total}`); color = "ansi2"; }
  }
  if (pr.decision === "CHANGES_REQUESTED") { parts.push("changes"); color ??= "ansi1"; }
  else if (pr.decision === "APPROVED") { parts.push("approved"); color ??= "ansi2"; }
  return parts.length ? { text: parts.join(" · "), color } : null;
}

// "2m 14s", "48s".
export const duration = (secs) => secs == null ? "" : secs < 60 ? `${Math.round(secs)}s` : `${Math.floor(secs / 60)}m ${Math.round(secs % 60)}s`;

// A PR's latest successful deployment: { url, env } or null. Deployments are
// looked up by the head commit (Vercel and most CI deploy a SHA), else by the
// branch; the newest whose latest status is success with an environment_url.
export async function previewOf(repo, branch, sha) {
  const api = async (path) => {
    try {
      const r = await exec("gh", ["api", path], { timeout: 15000 });
      return r.code === 0 ? JSON.parse(r.stdout) : null;
    } catch { return null; }
  };
  const base = `repos/${repo}/deployments?per_page=5`;
  let deps = sha ? await api(`${base}&sha=${sha}`) : null;
  if (!deps?.length) deps = await api(`${base}&ref=${encodeURIComponent(branch)}`);
  for (const d of (deps ?? []).slice(0, 3)) {
    const statuses = await api(`repos/${repo}/deployments/${d.id}/statuses?per_page=1`);
    const s = statuses?.[0];
    if (s?.state === "success" && s.environment_url) return { url: s.environment_url, env: d.environment ?? null };
  }
  return null;
}

// herdr-mods.json "links": { "owner/repo": [{ label, url, pin? }] } -> this
// repo's, `{branch}` filled in (URL-encoded). Bad entries are skipped.
export function linksFor(all, repo, branch) {
  const list = all?.[repo];
  if (!Array.isArray(list)) return [];
  return list.filter((l) => l && typeof l.label === "string" && typeof l.url === "string" && l.label && l.url)
    .filter((l) => branch || !l.url.includes("{branch}"))
    .map((l) => ({ label: l.label, url: l.url.replaceAll("{branch}", encodeURIComponent(branch ?? "")), pin: l.pin === true }));
}

// "localhost:5173" -> host shown in the menu; any URL -> its host.
export const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };
