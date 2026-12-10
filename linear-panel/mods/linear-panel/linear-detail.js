// The Linear panel's own requests, beyond linear.js (shared, identical across
// mods, so not edited here): the Mine lists with everything a row shows, your
// teams' workflow states and active cycles, one issue's detail with its
// comments and history, a comment thread, your notifications with their
// snooze, and the writes (issueUpdate, commentCreate, notificationUpdate).
//
// Same key and the same way of sending it as linear.js: a shell reads the key
// (LINEAR_API_KEY, else the Keychain item KEYCHAIN) on each request and hands
// it to curl on stdin, so it never passes through the mod, a file or a command
// line. The request body (query and variables) is curl's argument; user text
// (comments) goes in variables, never spliced into the query.
import { exec } from "herdr";
import { NoLinearKey, KEYCHAIN } from "./linear.js";

const REQUEST = `k="\${LINEAR_API_KEY:-$(security find-generic-password -s ${KEYCHAIN} -w 2>/dev/null)}"
[ -n "$k" ] || exit 3
printf 'Authorization: %s\\n' "$k" | curl -sS --max-time 15 -H @- -H 'Content-Type: application/json' --data-binary "$1" https://api.linear.app/graphql`;

// Thrown by a write the key isn't allowed to make (a read-only key).
export class WriteDenied extends Error {}

// The command that replaces the key in the Keychain (prompts for it).
export const REPLACE_KEY = `security add-generic-password -U -a "$USER" -s ${KEYCHAIN} -w`;

const deniedText = (e) => `${e.extensions?.code ?? ""} ${e.extensions?.type ?? ""} ${e.extensions?.userPresentableMessage ?? ""} ${e.message ?? ""}`;
const DENIED = /forbidden|scope|permission|not (allowed|authori[sz]ed|permitted)|read[- ]?only|insufficient/i;

async function gql(query, variables = {}, write = false) {
  const r = await exec("sh", ["-c", REQUEST, "sh", JSON.stringify({ query, variables })], { timeout: 20_000 });
  if (r.code === 3) throw new NoLinearKey("No Linear API key");
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Linear request failed");
  let body;
  try { body = JSON.parse(r.stdout); } catch { throw new Error("Linear sent an answer the panel can't read"); }
  const errors = body.errors ?? [];
  if (write && errors.some((e) => DENIED.test(deniedText(e)))) throw new WriteDenied(errors[0]?.message ?? "Linear refused the change");
  if (errors.some((e) => e.extensions?.code === "AUTHENTICATION_ERROR")) throw new NoLinearKey("Linear refused the API key");
  return { data: body.data ?? null, errors };
}

const fail = (errors) => new Error(errors[0]?.extensions?.userPresentableMessage ?? errors[0]?.message ?? "Linear request failed");
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c ?? "") ? c : null);
const last = (a) => (Array.isArray(a) && a.length ? a[a.length - 1] : null);
const who = (n) => n?.user?.displayName ?? n?.actor?.displayName ?? n?.botActor?.name ?? n?.externalUser?.name ?? "Linear";

export const PRIORITIES = [[1, "Urgent"], [2, "High"], [3, "Medium"], [4, "Low"], [0, "No priority"]];
const PRIORITY_NAME = Object.fromEntries(PRIORITIES);

// A linked GitHub pull request from an attachment, with what Linear's GitHub
// integration knows (metadata): draft, open, merged or closed, and reviews.
// Linear keeps no CI result, so there is none here.
function prOf(a) {
  const m = a.url?.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  if (!m) return null;
  const md = a.metadata ?? {};
  const people = (md.reviews ?? []).filter((r) => !r.isBot);
  const latest = new Map();
  for (const r of people.sort((x, y) => Date.parse(x.submittedAt ?? 0) - Date.parse(y.submittedAt ?? 0))) latest.set(r.reviewerLogin ?? r.reviewerId, r);
  const states = [...latest.values()].map((r) => String(r.state ?? "").toLowerCase());
  const changes = [...latest.values()].find((r) => /change/.test(String(r.state).toLowerCase()));
  const status = String(md.status ?? "").toLowerCase();
  const state = md.mergedAt || status === "merged" ? "merged" : md.closedAt || status === "closed" ? "closed"
    : md.draft || status === "draft" ? "draft" : changes ? "changes" : states.includes("approved") || status === "approved" ? "approved" : "open";
  return { repo: m[1], repoName: md.repoName ?? m[1].split("/")[1], number: Number(m[2]), url: `https://github.com/${m[1]}/pull/${m[2]}`,
    title: md.title ?? a.title ?? "", state, branch: md.branch ?? null, target: md.targetBranch ?? null,
    changesBy: changes?.reviewerLogin ?? null, conflicts: Boolean(md.hasConflicts) };
}

const ISSUE = `id identifier title url priority priorityLabel dueDate estimate branchName createdAt updatedAt completedAt description
  state { id name type color position } assignee { id displayName } creator { displayName } cycle { id number name }
  project { name } team { id key } labels(first: 8) { nodes { name color } } children(first: 50) { nodes { state { type } } }
  attachments(first: 8) { nodes { url title metadata } }`;

export function packIssue(n) {
  const kids = n.children?.nodes ?? [];
  return { uuid: n.id, id: n.identifier, title: n.title, url: n.url, state: n.state?.name ?? "", stateId: n.state?.id ?? null,
    type: n.state?.type ?? "", color: hex(n.state?.color), position: n.state?.position ?? 0,
    priority: n.priority ?? 0, priorityLabel: n.priorityLabel ?? null, due: n.dueDate ?? null, estimate: n.estimate ?? null,
    branch: n.branchName ?? null, created: n.createdAt, updated: n.updatedAt, completed: n.completedAt ?? null,
    assignee: n.assignee?.displayName ?? null, assigneeId: n.assignee?.id ?? null, creator: n.creator?.displayName ?? null,
    cycle: n.cycle ? { id: n.cycle.id, number: n.cycle.number, name: n.cycle.name ?? null } : null,
    project: n.project?.name ?? null, team: n.team?.key ?? null, teamId: n.team?.id ?? null,
    labels: (n.labels?.nodes ?? []).map((l) => ({ name: l.name, color: hex(l.color) })),
    subs: kids.length ? { done: kids.filter((k) => k.state?.type === "completed").length, total: kids.length } : null,
    prs: (n.attachments?.nodes ?? []).map(prOf).filter(Boolean),
    desc: (n.description ?? "").slice(0, 2000) };
}

const TEAM = `id key name issueEstimationType issueEstimationAllowZero issueEstimationExtended
  states { nodes { id name type color position } }`;
const TYPE_ORDER = { triage: 0, backlog: 1, unstarted: 2, started: 3, completed: 4, canceled: 5, duplicate: 6 };
const packStates = (nodes) => (nodes ?? []).map((s) => ({ id: s.id, name: s.name, type: s.type, color: hex(s.color), position: s.position ?? 0 }))
  .sort((a, b) => (TYPE_ORDER[a.type] ?? 9) - (TYPE_ORDER[b.type] ?? 9) || a.position - b.position);
const packTeam = (t) => ({ id: t.id, key: t.key, name: t.name,
  est: { type: t.issueEstimationType ?? "notUsed", zero: Boolean(t.issueEstimationAllowZero), extended: Boolean(t.issueEstimationExtended) },
  states: packStates(t.states?.nodes) });

// The Mine tab: your open assigned issues, the open ones you created, those
// assigned to you completed in the last 14 days, and your teams (workflow
// states, estimate scale, active cycle). One request.
export async function mineLists() {
  const open = `filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }`;
  const { data, errors } = await gql(`query { viewer { id
    open: assignedIssues(first: 100, orderBy: updatedAt, ${open}) { nodes { ${ISSUE} } }
    created: createdIssues(first: 50, orderBy: updatedAt, ${open}) { nodes { ${ISSUE} } }
    done: assignedIssues(first: 50, orderBy: updatedAt, filter: { completedAt: { gt: "-P14D" } }) { nodes { ${ISSUE} } }
    teams { nodes { ${TEAM} activeCycle { id number name startsAt endsAt scopeHistory completedScopeHistory issueCountHistory completedIssueCountHistory } } } } }`);
  if (!data?.viewer) throw fail(errors);
  const v = data.viewer;
  return { viewerId: v.id, open: v.open.nodes.map(packIssue), created: v.created.nodes.map(packIssue), done: v.done.nodes.map(packIssue),
    teams: v.teams.nodes.map((t) => {
      const c = t.activeCycle;
      return { ...packTeam(t), cycle: c ? { id: c.id, number: c.number, name: c.name ?? null, starts: c.startsAt, ends: c.endsAt,
        scope: last(c.scopeHistory) ?? 0, done: last(c.completedScopeHistory) ?? 0,
        issues: last(c.issueCountHistory) ?? 0, issuesDone: last(c.completedIssueCountHistory) ?? 0 } : null };
    }) };
}

// History entries as activity lines: { at, who, text, glyph, color (hex or a
// theme key) }, one per change (an entry can hold several).
function historyEvents(h) {
  const by = h.actor?.displayName ?? h.botActor?.name ?? "Linear", out = [];
  const add = (glyph, color, text) => out.push({ kind: "event", at: h.createdAt, who: by, glyph, color, text });
  if (h.toState) add("◐", hex(h.toState.color) ?? "muted", `moved it to ${h.toState.name}`);
  if (h.toAssignee) add("●", "accent", `assigned it to ${h.toAssignee.displayName}`);
  else if (h.fromAssignee) add("○", "dim", `unassigned ${h.fromAssignee.displayName}`);
  if (h.toPriority != null && h.toPriority !== h.fromPriority) add("!", "ansi3", `set priority to ${PRIORITY_NAME[h.toPriority] ?? h.toPriority}`);
  if (h.toEstimate != null && h.toEstimate !== h.fromEstimate) add("◇", "muted", `set the estimate to ${h.toEstimate}`);
  else if (h.fromEstimate != null && h.toEstimate == null) add("◇", "dim", "removed the estimate");
  if (h.toDueDate) add("◷", "muted", `set the due date to ${h.toDueDate}`);
  else if (h.fromDueDate) add("◷", "dim", "removed the due date");
  if (h.toCycle) add("↻", "muted", `added it to Cycle ${h.toCycle.number}`);
  else if (h.fromCycle) add("↻", "dim", `removed it from Cycle ${h.fromCycle.number}`);
  if (h.toProject) add("▣", "muted", `moved it to ${h.toProject.name}`);
  else if (h.fromProject) add("▣", "dim", `removed it from ${h.fromProject.name}`);
  if (h.addedLabels?.length) add("#", "muted", `added ${h.addedLabels.map((l) => l.name).join(", ")}`);
  if (h.removedLabels?.length) add("#", "dim", `removed ${h.removedLabels.map((l) => l.name).join(", ")}`);
  if (h.attachment) add("⑂", "ansi2", `linked ${h.attachment.title || h.attachment.url}`);
  if (h.relationChanges?.length) add("⇄", "muted", `changed relations: ${h.relationChanges.map((r) => r.identifier).join(", ")}`);
  if (h.toTitle && h.fromTitle) add("✎", "muted", `renamed it to “${h.toTitle}”`);
  if (h.updatedDescription) add("✎", "dim", "edited the description");
  if (h.autoClosed) add("✓", "dim", "closed it automatically");
  return out;
}

const COMMENT = "id body createdAt parent { id } user { displayName } botActor { name } externalUser { name }";
const packComment = (c) => ({ kind: "comment", id: c.id, body: c.body ?? "", at: c.createdAt, who: who(c), parent: c.parent?.id ?? null });

const RELATION_NAMES = { blocks: ["Blocks", "Blocked by"], duplicate: ["Duplicate of", "Duplicated by"], related: ["Related", "Related"], similar: ["Similar", "Similar"] };

// One issue, for the detail view: everything a row has, plus the full
// description, the team (states, members, cycles, estimate scale), sub-issues,
// relations, links, comments and history.
export async function issueDetail(id) {
  const { data, errors } = await gql(`query($id: String!) { issue(id: $id) { ${ISSUE}
    team { ${TEAM} cycles(first: 8, filter: { isPast: { eq: false } }) { nodes { id number name startsAt endsAt isActive } }
      members(first: 150) { nodes { id displayName active } } }
    children(first: 50) { nodes { identifier title url state { name type color } assignee { displayName } } }
    relations(first: 30) { nodes { type relatedIssue { identifier title url state { type color } } } }
    inverseRelations(first: 30) { nodes { type issue { identifier title url state { type color } } } }
    comments(first: 150) { nodes { ${COMMENT} } }
    history(first: 100) { nodes { createdAt updatedDescription actor { displayName } botActor { name }
      fromState { name } toState { name color type } fromAssignee { displayName } toAssignee { displayName }
      fromPriority toPriority fromEstimate toEstimate fromDueDate toDueDate fromCycle { number } toCycle { number }
      fromProject { name } toProject { name } addedLabels { name } removedLabels { name } attachment { title url }
      relationChanges { identifier type } fromTitle toTitle autoClosed } } } }`, { id });
  if (!data?.issue) throw fail(errors);
  const n = data.issue, base = packIssue({ ...n, children: { nodes: n.children.nodes } });
  const rel = (kind, i, inverse) => ({ kind: (RELATION_NAMES[kind] ?? [kind, kind])[inverse ? 1 : 0], id: i.identifier, title: i.title, url: i.url,
    type: i.state?.type ?? "", color: hex(i.state?.color) });
  const comments = n.comments.nodes.map(packComment).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const events = [{ kind: "event", at: n.createdAt, who: n.creator?.displayName ?? "Linear", glyph: "+", color: "muted", text: "created the issue" },
    ...n.history.nodes.flatMap(historyEvents)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { ...base, at: Date.now(), description: n.description ?? "",
    teamInfo: { ...packTeam(n.team), members: (n.team.members?.nodes ?? []).filter((m) => m.active !== false)
      .map((m) => ({ id: m.id, name: m.displayName })).sort((a, b) => a.name.localeCompare(b.name)),
      cycles: (n.team.cycles?.nodes ?? []).map((c) => ({ id: c.id, number: c.number, name: c.name ?? null, starts: c.startsAt, ends: c.endsAt, active: c.isActive }))
        .sort((a, b) => a.number - b.number) },
    children: n.children.nodes.map((c) => ({ id: c.identifier, title: c.title, url: c.url, state: c.state?.name ?? "", type: c.state?.type ?? "",
      color: hex(c.state?.color), assignee: c.assignee?.displayName ?? null })),
    relations: [...n.relations.nodes.filter((r) => r.relatedIssue).map((r) => rel(r.type, r.relatedIssue, false)),
      ...n.inverseRelations.nodes.filter((r) => r.issue && r.type !== "related").map((r) => rel(r.type, r.issue, true))],
    links: (n.attachments?.nodes ?? []).filter((a) => !prOf(a)).map((a) => ({ title: a.title || a.url, url: a.url })),
    comments, events };
}

// The thread a comment is in: its top comment, then the replies, oldest first.
export async function commentThread(commentId) {
  const { data, errors } = await gql(`query($id: String!) { comment(id: $id) { ${COMMENT} children(first: 50) { nodes { ${COMMENT} } }
    parent { ${COMMENT} children(first: 50) { nodes { ${COMMENT} } } } } }`, { id: commentId });
  if (!data?.comment) throw fail(errors);
  const root = data.comment.parent ?? data.comment;
  return { rootId: root.id, list: [packComment(root), ...root.children.nodes.map(packComment).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))] };
}

const NOTE_WORDS = { issueCommentMention: "mentioned you", issueMention: "mentioned you", issueNewComment: "commented",
  issueAssignedToYou: "assigned you", issueStatusChanged: "changed status", issueCreated: "created",
  issueCommentReaction: "reacted", issueDue: "due soon", projectUpdateCreated: "posted a project update",
  projectUpdateMentionPrompt: "update due", pullRequestReviewRequested: "requested your review", issueReactionCreated: "reacted",
  issueUnassignedFromYou: "unassigned you", issueSubscribed: "subscribed you", issueBlocking: "is blocking" };

// Your latest notifications, with what the inbox acts on: ids for writes, the
// issue (its ID and Linear id) and the comment, and the snooze.
export async function inbox() {
  const { data, errors } = await gql(`query { notifications(first: 60) { nodes { id type readAt snoozedUntilAt createdAt
    actor { displayName } botActor { name }
    ... on IssueNotification { issue { id identifier title url } comment { id body } }
    ... on ProjectNotification { project { name url } } } } }`);
  if (!data) throw fail(errors);
  return data.notifications.nodes.map((n) => ({ id: n.id, type: n.type, read: Boolean(n.readAt), at: n.createdAt,
    snoozed: n.snoozedUntilAt ?? null, actor: n.actor?.displayName ?? n.botActor?.name ?? "Linear",
    what: NOTE_WORDS[n.type] ?? n.type.replace(/([A-Z])/g, " $1").toLowerCase(),
    issueId: n.issue?.identifier ?? null, issueUuid: n.issue?.id ?? null, title: n.issue?.title ?? n.project?.name ?? "",
    subject: n.issue ? `${n.issue.identifier} ${n.issue.title}` : n.project?.name ?? "",
    url: n.issue?.url ?? n.project?.url ?? null, commentId: n.comment?.id ?? null,
    comment: n.comment?.body?.replace(/\s+/g, " ").slice(0, 160) ?? null }));
}

// Writes. Each throws WriteDenied when the key may only read.
async function write(query, variables, field) {
  const { data, errors } = await gql(query, variables, true);
  const fields = Array.isArray(field) ? field : [field];
  if (!data || fields.some((f) => !data[f]?.success)) throw fail(errors);
  return data;
}

// input: any of { stateId, priority, assigneeId, estimate, cycleId, dueDate } (null clears).
export const updateIssue = (uuid, input) =>
  write(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }`, { id: uuid, input }, "issueUpdate");

export const createComment = (issueUuid, body, parentId = null) =>
  write(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`,
    { input: { issueId: issueUuid, body, ...(parentId ? { parentId } : {}) } }, "commentCreate");

// Mark notifications read (now), in one request.
export function markRead(ids) {
  if (!ids.length) return Promise.resolve(null);
  const at = new Date().toISOString();
  const fields = ids.map((_, i) => `n${i}: notificationUpdate(id: $id${i}, input: { readAt: $at }) { success }`).join("\n");
  const vars = Object.fromEntries(ids.map((id, i) => [`id${i}`, id]));
  return write(`mutation($at: DateTime!, ${ids.map((_, i) => `$id${i}: String!`).join(", ")}) { ${fields} }`, { ...vars, at }, ids.map((_, i) => `n${i}`));
}

export const snooze = (id, until) =>
  write(`mutation($id: String!, $at: DateTime) { notificationUpdate(id: $id, input: { snoozedUntilAt: $at }) { success } }`, { id, at: until }, "notificationUpdate");
