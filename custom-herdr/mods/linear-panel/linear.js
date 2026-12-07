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

const FIELDS = "identifier title url priority priorityLabel dueDate state { name type color } assignee { displayName } cycle { number endsAt } project { name }";
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c : null);
const pack = (n) => ({ id: n.identifier, title: n.title, url: n.url, state: n.state.name, type: n.state.type,
  color: hex(n.state.color), priority: n.priority ?? 0, priorityLabel: n.priorityLabel ?? null, due: n.dueDate ?? null,
  assignee: n.assignee?.displayName ?? null, cycle: n.cycle ? { number: n.cycle.number, ends: n.cycle.endsAt } : null,
  project: n.project?.name ?? null });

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
// `prefixes` (herdr-mods.json `linear.projectBranchPrefixes`, e.g. ["flight/"]) and
// naming no issue, the rest of it (`flight/voice-routing-fallback-and-distribution`
// -> `voice-routing-fallback-and-distribution`). Project URLs end in
// `/project/<that slug>-<hash>`, so only a match of the slug counts (filler
// words like "and" aside, see sameSlug): projects with similar names
// (`mobile-voice-routing-…`) don't.
export function projectSlug(branch, prefixes) {
  const list = typeof prefixes === "string" ? [prefixes] : Array.isArray(prefixes) ? prefixes : [];
  const prefix = list.find((p) => typeof p === "string" && p && branch?.startsWith(p));
  if (!prefix || linearId(branch)) return null;
  const slug = branch.slice(prefix.length).toLowerCase();
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null;
}

const PROJECT_FIELDS = "name url slugId progress targetDate lead { displayName } status { name type color }";
const packProject = (n) => ({ id: "Project", title: n.name, url: n.url, slugId: n.slugId, state: n.status?.name ?? "",
  type: n.status?.type ?? "", color: hex(n.status?.color), progress: n.progress ?? null, target: n.targetDate ?? null,
  lead: n.lead?.displayName ?? null });

// Whether a project URL (`…/project/<slug>-<hash>`) has the branch's slug,
// ignoring filler words: Linear spells "&" as "and" in slugs, so
// `instagram-facebook-private-replies` matches the project
// `instagram-and-facebook-private-replies-e39039b4273a`. Every other word
// must match in order, so `pmp-project-instagramfacebook-…` doesn't.
const FILLER = new Set(["and", "the", "a", "an", "of", "for", "to", "in", "on", "with"]);
const words = (slug) => slug.split("-").filter((w) => w && !FILLER.has(w)).join("-");
function sameSlug(url, slug) {
  const m = (url ?? "").match(/\/project\/([a-z0-9-]+)-[0-9a-f]{8,}\/?$/);
  return Boolean(m) && (m[1] === slug || words(m[1]) === words(slug));
}

// Slugs -> { [slug]: { id: "Project", title, url, state, type, color } | null }
// (the same shape as an issue's status). One request, one aliased
// searchProjects per slug, searching the slug's words.
export async function projectStatus(slugs) {
  const want = [...new Set(slugs)];
  if (!want.length) return {};
  const fields = want.map((slug, i) =>
    `p${i}: searchProjects(term: ${JSON.stringify(slug.replace(/-/g, " "))}, first: 10) { nodes { ${PROJECT_FIELDS} } }`).join("\n");
  const { data, errors } = await graphql(`query { ${fields} }`);
  if (!data) throw new Error(errors[0]?.message ?? "Linear request failed");
  const out = {};
  want.forEach((slug, i) => {
    const n = (data[`p${i}`]?.nodes ?? []).find((n) => sameSlug(n.url, slug));
    out[slug] = n ? packProject(n) : null;
  });
  return out;
}

// Theme color for a status without a usable Linear color, by its type
// (issue states, then project states).
export const STATUS_COLOR = { triage: "ansi1", backlog: "dim", unstarted: "muted", started: "ansi3", completed: "ansi5", canceled: "dim",
  planned: "muted", paused: "dim" };

// "6 Dec" for a YYYY-MM-DD or ISO date.
const day = (d) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// What a chip adds after its label, and its tooltip lines, for an issue or
// project status: { note, noteColor (a theme key), tip }. Issues: urgent "!!"
// or high "!" priority, then "overdue" or "due 6 Dec" within 3 days. Projects:
// progress, "42%", and the target date.
export function describe(s) {
  if (!s) return { note: "", noteColor: "dim", tip: "" };
  if (s.id === "Project") {
    const pct = s.progress != null ? `${Math.round(s.progress * 100)}%` : "";
    return { note: [pct, s.target ? day(s.target) : ""].filter(Boolean).join(" · "), noteColor: "dim",
      tip: [`Linear project · ${s.state}: ${s.title}`, s.lead && `Lead: ${s.lead}`, pct && `Progress: ${pct}`,
        s.target && `Target: ${day(s.target)}`].filter(Boolean).join("\n") };
  }
  const notes = [];
  let noteColor = "dim";
  if (s.priority === 1) { notes.push("!!"); noteColor = "ansi1"; }
  else if (s.priority === 2) { notes.push("!"); noteColor = "ansi3"; }
  const open = s.type !== "completed" && s.type !== "canceled";
  if (s.due && open) {
    const days = (Date.parse(`${s.due}T23:59:59`) - Date.now()) / 86400_000;
    if (days < 0) { notes.push("overdue"); noteColor = "ansi1"; }
    else if (days <= 3) { notes.push(`due ${day(s.due)}`); if (noteColor === "dim") noteColor = "ansi3"; }
  }
  return { note: notes.join(" "), noteColor, tip: [`${s.id} · ${s.state}: ${s.title}`,
    s.assignee ? `Assignee: ${s.assignee}` : "Unassigned", s.priorityLabel && s.priority ? `Priority: ${s.priorityLabel}` : null,
    s.due ? `Due: ${day(s.due)}` : null, s.cycle ? `Cycle ${s.cycle.number}, ends ${day(s.cycle.ends)}` : null,
    s.project ? `Project: ${s.project}` : null].filter(Boolean).join("\n") };
}

// The Linear panel's data, each one request:
// your open assigned issues; a project (by slugId) with milestones, its
// links and documents, and its issues (assignee, linked GitHub PRs); your notifications.
// An issue's description, for the panel's filter: its first 2,000 characters.
const desc = (n) => (n.description ?? "").slice(0, 2000);

export async function myIssues() {
  const { data, errors } = await graphql(`query { viewer { assignedIssues(first: 100, orderBy: updatedAt,
    filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${FIELDS} description updatedAt team { key } } } } }`);
  if (!data) throw new Error(errors[0]?.message ?? "Linear request failed");
  return data.viewer.assignedIssues.nodes.map((n) => ({ ...pack(n), desc: desc(n), updated: n.updatedAt, team: n.team?.key ?? null }));
}

const prsOf = (n) => (n.attachments?.nodes ?? []).map((a) => a.url?.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/))
  .filter(Boolean).map((m) => ({ repo: m[1], number: Number(m[2]), url: m[0].startsWith("http") ? m[0] : `https://${m[0]}` }));

export async function projectDetail(slugId) {
  const { data, errors } = await graphql(`query { project(id: ${JSON.stringify(slugId)}) { ${PROJECT_FIELDS}
    projectMilestones { nodes { name targetDate progress } }
    documents(first: 50) { nodes { id title url updatedAt creator { displayName } } }
    externalLinks(first: 30) { nodes { id label url sortOrder } }
    issues(first: 150, orderBy: updatedAt) { nodes { ${FIELDS} description attachments(first: 5) { nodes { url } } } } } }`);
  if (!data?.project) throw new Error(errors[0]?.message ?? "Linear project not found");
  const p = data.project;
  return { ...packProject(p),
    milestones: (p.projectMilestones?.nodes ?? []).map((m) => ({ name: m.name, target: m.targetDate, progress: m.progress })),
    // Resources: the project's links (Linear's order), then its documents,
    // newest edit first.
    links: (p.externalLinks?.nodes ?? []).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((l) => ({ id: l.id, title: l.label || l.url, url: l.url })),
    docs: (p.documents?.nodes ?? []).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .map((d) => ({ id: d.id, title: d.title, url: d.url, updated: d.updatedAt, by: d.creator?.displayName ?? null })),
    issues: p.issues.nodes.map((n) => ({ ...pack(n), desc: desc(n), prs: prsOf(n) })) };
}

const NOTE_WORDS = { issueCommentMention: "mentioned you", issueMention: "mentioned you", issueNewComment: "commented",
  issueAssignedToYou: "assigned you", issueStatusChanged: "changed status", issueCreated: "created",
  issueCommentReaction: "reacted", issueDue: "due soon", projectUpdateCreated: "posted a project update",
  projectUpdateMentionPrompt: "update due", pullRequestReviewRequested: "requested your review" };

// Your latest notifications (read ones too: `read` says which).
export async function notifications() {
  const { data, errors } = await graphql(`query { notifications(first: 40) { nodes { id type readAt createdAt
    actor { displayName } ... on IssueNotification { issue { identifier title url } comment { body } }
    ... on ProjectNotification { project { name url } } } } }`);
  if (!data) throw new Error(errors[0]?.message ?? "Linear request failed");
  return data.notifications.nodes.map((n) => ({ id: n.id, type: n.type, read: Boolean(n.readAt), at: n.createdAt,
    actor: n.actor?.displayName ?? "Linear", what: NOTE_WORDS[n.type] ?? n.type.replace(/([A-Z])/g, " $1").toLowerCase(),
    subject: n.issue ? `${n.issue.identifier} ${n.issue.title}` : n.project?.name ?? "",
    url: n.issue?.url ?? n.project?.url ?? null, comment: n.comment?.body?.replace(/\s+/g, " ").slice(0, 160) ?? null }));
}
