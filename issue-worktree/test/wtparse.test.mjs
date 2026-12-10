import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatus, parseNumstat, projectBranch, suggestions, slugWords } from "../mods/issue-worktree/wtparse.js";

test("parseStatus reads branch, upstream, ahead/behind and files", () => {
  const s = parseStatus("# branch.oid abc\n# branch.head x\n# branch.upstream origin/x\n# branch.ab +2 -5\n" +
    "1 .M N... 100644 100644 100644 aa bb src/a b.js\n2 R. N... 100644 100644 100644 aa bb R100 new.js\told.js\n" +
    "u UU N... 100644 100644 100644 100644 aa bb cc c.js\n? un.txt\n");
  assert.equal(s.head, "abc");
  assert.equal(s.upstream, "origin/x");
  assert.deepEqual([s.ahead, s.behind], [2, 5]);
  assert.deepEqual(s.files, [{ path: "src/a b.js", kind: "M" }, { path: "new.js", kind: "R" }, { path: "c.js", kind: "U" }, { path: "un.txt", kind: "?" }]);
});

test("parseStatus without an upstream", () => {
  const s = parseStatus("# branch.oid abc\n# branch.head x\n");
  assert.equal(s.upstream, null);
  assert.equal(s.ahead, null);
});

test("parseNumstat keys renames by the new path and zeroes binaries", () => {
  const m = parseNumstat("3\t1\tsrc/a.js\n-\t-\timg.png\n1\t1\tdir/{old.js => new.js}\n2\t0\ta.js => b.js\n");
  assert.deepEqual(m.get("src/a.js"), { added: 3, removed: 1 });
  assert.deepEqual(m.get("img.png"), { added: 0, removed: 0 });
  assert.deepEqual(m.get("dir/new.js"), { added: 1, removed: 1 });
  assert.deepEqual(m.get("b.js"), { added: 2, removed: 0 });
});

test("projectBranch finds the project's flight branch, ignoring filler words", () => {
  const branches = ["origin/master", "origin/flight/voice-routing-fallback-distribution", "origin/flight/other"];
  assert.equal(projectBranch("Voice routing: fallback & distribution", branches, ["flight/"]), "origin/flight/voice-routing-fallback-distribution");
  assert.equal(projectBranch("Mobile voice routing", branches, ["flight/"]), null);
  assert.equal(slugWords("Instagram & Facebook"), "instagram-facebook");
});

test("suggestions group issues, PRs and the typed branch", () => {
  const issues = [{ id: "WEB-207", title: "Routing card" }, { id: "WEB-1", title: "Other" }];
  const prs = [{ number: 20712, title: "feat: x", headRefName: "feature/routing" }, { number: 5, title: "y", headRefName: "z" }];
  const s = suggestions("routing", issues, prs);
  assert.deepEqual(s.issues.map((i) => i.issue.id), ["WEB-207"]);
  assert.deepEqual(s.prs.map((p) => p.pr.number), [20712]);
  assert.deepEqual(s.branch.map((b) => b.name), ["routing"]);
  assert.deepEqual(suggestions("#207", issues, prs).prs.map((p) => p.pr.number), [20712]);
  assert.deepEqual(suggestions("  ", issues, prs), { issues: [], prs: [], branch: [] });
});
