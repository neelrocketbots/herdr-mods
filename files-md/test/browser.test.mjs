import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpenInBrowser, browserBundle, openInBrowser } from "../mods/files-md/browser.js";

test("pages, PDFs, images and video open in a browser; code and markdown don't", () => {
  for (const p of ["a/index.html", "b.HTM", "logo.svg", "doc.pdf", "x.png", "y.JPEG", "z.webp", "c.avif", "clip.mp4", "d.webm", "e.gif"])
    assert.equal(canOpenInBrowser(p), true, p);
  for (const p of ["README.md", "data.json", "main.js", "Makefile", ".htmlrc", "html", null, ""])
    assert.equal(canOpenInBrowser(p), false, String(p));
});

test("browserBundle picks the https handler from the LaunchServices plist", () => {
  const plist = JSON.stringify({ LSHandlers: [
    { LSHandlerContentType: "public.html", LSHandlerRoleAll: "com.apple.safari" },
    { LSHandlerURLScheme: "https", LSHandlerRoleAll: "com.google.chrome" },
  ] });
  assert.equal(browserBundle(plist), "com.google.chrome");
  assert.equal(browserBundle(JSON.stringify({ LSHandlers: [] })), "com.apple.Safari");
  assert.equal(browserBundle("not json"), "com.apple.Safari");
});

const runner = (codes) => {
  const calls = [];
  return { calls, exec: async (cmd, args) => { calls.push([cmd, ...args]); const c = codes[calls.length - 1] ?? 0; if (c === "throw") throw new Error("x"); return { code: c, stdout: calls.length === 1 && cmd === "plutil" ? JSON.stringify({ LSHandlers: [{ LSHandlerURLScheme: "https", LSHandlerRoleAll: "org.mozilla.firefox" }] }) : "" }; } };
};

test("macOS: opens with the default browser's bundle id", async () => {
  const r = runner([0, 0]), notes = [];
  await openInBrowser("/p/a.png", { exec: r.exec, notify: (n) => notes.push(n), platform: "macos", home: "/Users/me" });
  assert.deepEqual(r.calls[1], ["open", "-b", "org.mozilla.firefox", "/p/a.png"]);
  assert.equal(notes.length, 0);
});

test("macOS: falls back to the file's own app, then notifies", async () => {
  const r = runner([0, 1, 1]), notes = [];
  await openInBrowser("/p/a.png", { exec: r.exec, notify: (n) => notes.push(n), platform: "macos", home: "/Users/me" });
  assert.deepEqual(r.calls.slice(1), [["open", "-b", "org.mozilla.firefox", "/p/a.png"], ["open", "/p/a.png"]]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
});

test("linux uses xdg-open", async () => {
  const r = runner([0]);
  await openInBrowser("/p/a.html", { exec: r.exec, notify: () => {}, platform: "linux", home: "/home/me" });
  assert.deepEqual(r.calls, [["xdg-open", "/p/a.html"]]);
});

test("defaultBrowser reads the bundle id once per call, via plutil", async () => {
  const { defaultBrowser } = await import("../mods/files-md/browser.js");
  const r = runner([0]);
  assert.equal(await defaultBrowser({ exec: r.exec, home: "/Users/me" }), "org.mozilla.firefox");
  assert.equal(r.calls[0][0], "plutil");
  assert.equal(await defaultBrowser({ exec: async () => { throw new Error("x"); }, home: "/Users/me" }), "com.apple.Safari");
});
