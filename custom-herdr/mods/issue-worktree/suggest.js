// What the create box suggests from: your open assigned Linear issues
// (linear.js myIssues; no key: none) and the repo's open PRs (gh pr list),
// each fetched once and kept in module scope for a few minutes, so typing
// filters locally and never waits on a request.
import { exec } from "herdr";
import { myIssues } from "./linear.js";

const TTL = 3 * 60_000;
const ISSUES = { at: 0, list: null, task: null };
const PRS = new Map(); // root -> { at, list, task }

// The issues known now (null before the first answer).
export const issuesNow = () => ISSUES.list;
// Refresh them when stale; resolves once there's an answer (or a failure: []).
export function loadIssues() {
  if (Date.now() - ISSUES.at > TTL && !ISSUES.task) {
    ISSUES.task = myIssues().then((list) => { ISSUES.list = list; }, () => { ISSUES.list ??= []; })
      .finally(() => { ISSUES.at = Date.now(); ISSUES.task = null; });
  }
  return ISSUES.task ?? Promise.resolve();
}

const prEntry = (root) => { if (!PRS.has(root)) PRS.set(root, { at: 0, list: null, task: null }); return PRS.get(root); };
export const prsNow = (root) => prEntry(root).list;
export function loadPrs(root) {
  const c = prEntry(root);
  if (Date.now() - c.at > TTL && !c.task) {
    c.task = exec("gh", ["pr", "list", "--state", "open", "--limit", "200",
      "--json", "number,title,headRefName,baseRefName,isDraft,isCrossRepository"], { cwd: root, timeout: 30_000 })
      .then((r) => { c.list = r.code === 0 ? JSON.parse(r.stdout) : (c.list ?? []); }, () => { c.list ??= []; })
      .finally(() => { c.at = Date.now(); c.task = null; });
  }
  return c.task ?? Promise.resolve();
}

// Linear priority as a glyph and a theme color: urgent "!!", high "!", medium "·".
export function priorityGlyph(p) {
  return p === 1 ? ["!!", "ansi1"] : p === 2 ? ["!", "ansi3"] : p === 3 ? ["·", "muted"] : ["", "dim"];
}
