// Shared: identical copies in quick-links and issue-worktree (mods can't
// import across folders).
// Linear issue IDs in branch names, and their status from Linear's API; a
// branch with no issue ID may name a Linear project instead.
//
// Status needs a Linear personal API key (Linear: Settings → Account →
// Security & access → Personal API keys; read access is enough), in the macOS
// Keychain as service KEYCHAIN:
//   security add-generic-password -a "$USER" -s herdr-mods-linear -w
// (prompts for it), or in $LINEAR_API_KEY. A shell reads it on each request
// and hands it to curl on stdin, so the key never passes through the mod, a
// file, or a command line. No key: no status, nothing else changes.
import { exec } from "herdr";

export const KEYCHAIN = "herdr-mods-linear";

// A Linear issue ID anywhere in the branch: <TEAM>-<number> between
// separators, any team key. One written in UPPERCASE wins (people type IDs
// that way: `merge/main-into-WEB-204-x`), else the first one.
// Version-like words (`node-18`, `vue-3`, `step-2`) are not team keys.
// `hotfix/web-1138-title`, `sam/api-396-x` -> WEB-1138, API-396.
const NOT_TEAMS = new Set(["v", "ver", "version", "node", "react", "vue", "angular", "next", "nuxt", "vite", "webpack",
  "es", "ts", "js", "py", "python", "java", "php", "ruby", "go", "ios", "android", "macos", "win", "utf", "iso", "rfc",
  "sha", "md5", "http", "tls", "ssl", "pnpm", "npm", "yarn", "step", "phase", "part", "day", "week", "sprint", "round", "try", "attempt"]);

export function linearId(branch) {
  const found = [];
  for (const m of branch.matchAll(/(?<=^|[\/_.-])([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,6})(?=$|[\/_.-])/g)) {
    if (!NOT_TEAMS.has(m[1].toLowerCase())) found.push({ team: m[1], n: m[2] });
  }
  const pick = found.find((f) => f.team === f.team.toUpperCase() && /[A-Z]/.test(f.team)) ?? found[0];
  return pick ? `${pick.team.toUpperCase()}-${pick.n}` : null;
}

// sh -c REQUEST sh <GraphQL body>. Exit 3: no key.
const REQUEST = `k="\${LINEAR_API_KEY:-$(security find-generic-password -s ${KEYCHAIN} -w 2>/dev/null)}"
[ -n "$k" ] || exit 3
printf 'Authorization: %s\\n' "$k" | curl -sS --max-time 15 -H @- -H 'Content-Type: application/json' --data-binary "$1" https://api.linear.app/graphql`;

// Thrown when there's no key, or Linear refuses it.
export class NoLinearKey extends Error {}

async function graphql(query) {
  const r = await exec("sh", ["-c", REQUEST, "sh", JSON.stringify({ query })], { timeout: 20_000 });
  if (r.code === 3) throw new NoLinearKey("No Linear API key");
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Linear request failed");
  const body = JSON.parse(r.stdout);
  if (body.errors?.some((e) => e.extensions?.code === "AUTHENTICATION_ERROR")) throw new NoLinearKey("Linear refused the API key");
  return { data: body.data ?? null, errors: body.errors ?? [] };
}

const FIELDS = "identifier title url state { name type color }";
const pack = (n) => ({ id: n.identifier, title: n.title, url: n.url, state: n.state.name, type: n.state.type,
  color: /^#[0-9a-f]{6}$/i.test(n.state.color ?? "") ? n.state.color : null });

// IDs -> { [asked ID]: { id (current; differs once moved to another team),
// title, url, state, type, color } | null (not found) }. One request, one
// aliased issue(id:) per ID (an issue moved to another team answers to its
// old ID too). One missing ID makes Linear drop the whole answer, so those
// named in the errors are marked not found and the rest asked again.
export async function issueStatus(ids) {
  let want = [...new Set(ids)];
  const out = {};
  for (let round = 0; want.length && round < 3; round++) {
    const fields = want.map((id, i) => `i${i}: issue(id: ${JSON.stringify(id)}) { ${FIELDS} }`).join("\n");
    const { data, errors } = await graphql(`query { ${fields} }`);
    if (data) {
      want.forEach((id, i) => { out[id] = data[`i${i}`] ? pack(data[`i${i}`]) : null; });
      return out;
    }
    const missing = new Set(errors.map((e) => e.path?.[0]).filter((a) => /^i\d+$/.test(a ?? "")).map((a) => want[Number(a.slice(1))]));
    if (!missing.size) throw new Error(errors[0]?.message ?? "Linear request failed");
    for (const id of missing) out[id] = null;
    want = want.filter((id) => !missing.has(id));
  }
  return out;
}

// A Linear project named by the branch: for a branch starting with one of
// `prefixes` (herdr-mods.json `linearProjectPrefixes`, e.g. ["flight/"]) and
// naming no issue, the rest of it (`flight/voice-routing-fallback-and-distribution`
// -> `voice-routing-fallback-and-distribution`). Project URLs end in
// `/project/<that slug>-<hash>`, so only an exact match counts: projects with
// similar names (`mobile-voice-routing-…`) don't.
export function projectSlug(branch, prefixes) {
  const list = typeof prefixes === "string" ? [prefixes] : Array.isArray(prefixes) ? prefixes : [];
  const prefix = list.find((p) => typeof p === "string" && p && branch?.startsWith(p));
  if (!prefix || linearId(branch)) return null;
  const slug = branch.slice(prefix.length).toLowerCase();
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

// Slugs -> { [slug]: { id: "Project", title, url, state, type, color } | null }
// (the same shape as an issue's status). One request, one aliased
// searchProjects per slug, searching the slug's words.
export async function projectStatus(slugs) {
  const want = [...new Set(slugs)];
  if (!want.length) return {};
  const fields = want.map((slug, i) =>
    `p${i}: searchProjects(term: ${JSON.stringify(slug.replace(/-/g, " "))}, first: 10) { nodes { name url status { name type color } } }`).join("\n");
  const { data, errors } = await graphql(`query { ${fields} }`);
  if (!data) throw new Error(errors[0]?.message ?? "Linear request failed");
  const out = {};
  want.forEach((slug, i) => {
    const end = new RegExp(`/project/${slug}-[0-9a-f]{8,}/?$`);
    const n = (data[`p${i}`]?.nodes ?? []).find((n) => end.test(n.url ?? ""));
    out[slug] = n ? { id: "Project", title: n.name, url: n.url, state: n.status?.name ?? "", type: n.status?.type ?? "",
      color: /^#[0-9a-f]{6}$/i.test(n.status?.color ?? "") ? n.status.color : null } : null;
  });
  return out;
}

// Theme color for a status without a usable Linear color, by its type
// (issue states, then project states).
export const STATUS_COLOR = { triage: "ansi1", backlog: "dim", unstarted: "muted", started: "ansi3", completed: "ansi5", canceled: "dim",
  planned: "muted", paused: "dim" };
