import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appIcon } from "../mods/files-md/app-icon.js";

const fake = (stdout, code = 0) => {
  const calls = [];
  return { calls, exec: async (cmd, args) => { calls.push([cmd, ...args]); return { code, stdout }; } };
};

test("reads the app's name and an app-relative icon path", async () => {
  const f = fake("Chrome\n/home/x/.config/herdr-app/data/files-md/icons/abc.png\n");
  const r = await appIcon({ id: "com.google.chrome" }, { exec: f.exec, appHome: "/home/x/.config/herdr-app", mod: "files-md" });
  assert.deepEqual(r, { name: "Chrome", icon: "data/files-md/icons/abc.png" });
  assert.equal(f.calls[0][0], "sh");
  assert.deepEqual(f.calls[0].slice(4, 7), ["id", "com.google.chrome", "/home/x/.config/herdr-app/data/files-md/icons"]);
});

test("a name without an icon gives icon null; a failed lookup gives null", async () => {
  assert.deepEqual(await appIcon({ app: "NoIcon" }, { exec: fake("NoIcon\n").exec, appHome: "/h", mod: "m" }), { name: "NoIcon", icon: null });
  assert.equal(await appIcon({ app: "Missing" }, { exec: fake("", 1).exec, appHome: "/h", mod: "m" }), null);
  assert.equal(await appIcon({ app: "Throws" }, { exec: async () => { throw new Error("x"); }, appHome: "/h", mod: "m" }), null);
  assert.equal(await appIcon({}, { exec: fake("x\n").exec, appHome: "/h", mod: "m" }), null);
});

test("each app is looked up once", async () => {
  const f = fake("Once\n");
  await appIcon({ app: "Once" }, { exec: f.exec, appHome: "/h", mod: "m" });
  await appIcon({ app: "Once" }, { exec: f.exec, appHome: "/h", mod: "m" });
  assert.equal(f.calls.length, 1);
});

test("macOS: converts a real app's icon into the cache", { skip: process.platform !== "darwin" }, async () => {
  const home = mkdtempSync(join(tmpdir(), "app-icon-"));
  const exec = (cmd, args) => new Promise((res) => execFile(cmd, args, (e, stdout) => res({ code: e ? e.code ?? 1 : 0, stdout })));
  const r = await appIcon({ app: "Calculator" }, { exec, appHome: home, mod: "files-md" });
  assert.equal(r.name, "Calculator");
  assert.match(r.icon, /^data\/files-md\/icons\/[0-9a-f]{12}\.png$/);
  assert.ok(existsSync(join(home, r.icon)));
  const size = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", join(home, r.icon)]);
  assert.match(size.stdout, /pixelWidth: 64[\s\S]*pixelHeight: 64/);
});
