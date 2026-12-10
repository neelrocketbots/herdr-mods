// Pure parsers and matching for the worktree panel (no Herdr imports, so
// node --test can load them: issue-worktree/test/wtparse.test.mjs).

// `git status --porcelain=v2 --branch` -> { head, upstream, ahead, behind,
// files: [{ path, kind }] }. kind: one letter, A M D R C U (conflict) or ?
// (untracked); the staged change wins over the unstaged one.
export function parseStatus(text) {
  const out = { head: null, upstream: null, ahead: null, behind: null, files: [] };
  for (const line of text.split("\n")) {
    if (!line) continue;
    if (line.startsWith("# branch.oid ")) out.head = line.slice(13);
    else if (line.startsWith("# branch.upstream ")) out.upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const m = line.match(/\+(\d+) -(\d+)/);
      if (m) { out.ahead = Number(m[1]); out.behind = Number(m[2]); }
    } else if (line[0] === "?") out.files.push({ path: line.slice(2), kind: "?" });
    else if (line[0] === "1" || line[0] === "2" || line[0] === "u") {
      const xy = line.slice(2, 4), parts = line.split(" ");
      // 1: 8 fields before the path; 2: 9 (score), then "path\torig"; u: 10.
      const skip = line[0] === "1" ? 8 : line[0] === "2" ? 9 : 10;
      const path = parts.slice(skip).join(" ").split("\t")[0];
      const kind = line[0] === "u" ? "U" : xy[0] !== "." ? xy[0] : xy[1];
      out.files.push({ path, kind: kind === "T" ? "M" : kind });
    }
  }
  return out;
}

// `git diff --numstat` -> Map(path -> { added, removed }); binary files 0/0.
// A rename's "a => b" (or "dir/{a => b}") is keyed by the new path.
export function parseNumstat(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    let path = m[3];
    if (path.includes(" => ")) path = path.replace(/\{[^{}]* => ([^{}]*)\}/, "$1").replace(/^.* => /, "").replace(/\/\//g, "/");
    out.set(path, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
  }
  return out;
}

// Every word of the query is in one of the fields, any case.
export function matches(query, ...fields) {
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fields.flat().filter((f) => f != null && f !== "").join("\n").toLowerCase();
  return words.every((w) => text.includes(w));
}

// A Linear project name as its slug words: "Voice routing: fallback & distribution"
// -> "voice-routing-fallback-distribution" (filler words dropped, as
// linear.js compares project slugs).
const FILLER = new Set(["and", "the", "a", "an", "of", "for", "to", "in", "on", "with"]);
export const slugWords = (s) => (s ?? "").toLowerCase().replace(/&/g, " and ").split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w)).join("-");

// The remote branch named after a Linear project (`origin/flight/<slug>`), from
// `branches` (origin/... names) and the branch prefixes (["flight/"]); null if none.
export function projectBranch(project, branches, prefixes, remote = "origin") {
  const want = slugWords(project);
  if (!want) return null;
  for (const p of prefixes) {
    const hit = branches.find((b) => b.startsWith(`${remote}/${p}`) && slugWords(b.slice(remote.length + 1 + p.length)) === want);
    if (hit) return hit;
  }
  return null;
}

// The suggestion groups for what's typed: Linear issues (by ID or title), open
// PRs (by number, title or branch), then the text as a new branch. Each item:
// { kind: "issue" | "pr" | "branch", key, ... }. At most `max` per group.
export function suggestions(text, issues, prs, max = 5) {
  const q = text.trim();
  const num = q.replace(/^#/, "");
  const out = { issues: [], prs: [], branch: q ? [{ kind: "branch", key: `b:${q}`, name: q }] : [] };
  if (!q) return out;
  out.issues = (issues ?? []).filter((i) => matches(q, i.id, i.title)).slice(0, max).map((i) => ({ kind: "issue", key: `i:${i.id}`, issue: i }));
  out.prs = (prs ?? []).filter((p) => (/^\d+$/.test(num) && String(p.number).startsWith(num)) || matches(q, p.title, p.headRefName))
    .slice(0, max).map((p) => ({ kind: "pr", key: `p:${p.number}`, pr: p }));
  return out;
}
