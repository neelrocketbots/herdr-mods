// Shared by files-md and changes-editor (each keeps a copy: mods can't import
// across folders; keep them identical). No "herdr" import, so tests can load it:
// the mod passes exec, notify, platform and home in.

const EXTS = new Set(["html", "htm", "xhtml", "svg", "pdf", "png", "jpg", "jpeg", "gif", "webp", "avif", "mp4", "webm"]);

// True for files a browser shows well: pages, PDFs, images and video.
export function canOpenInBrowser(path) {
  const name = String(path ?? "").split(/[\\/]/).pop(), dot = name.lastIndexOf(".");
  return dot > 0 && EXTS.has(name.slice(dot + 1).toLowerCase());
}

// The default browser's bundle id from the LaunchServices plist (as JSON);
// Safari when none is set.
export function browserBundle(json) {
  try {
    const h = JSON.parse(json).LSHandlers?.find((x) => x.LSHandlerURLScheme === "https" && x.LSHandlerRoleAll);
    if (h) return h.LSHandlerRoleAll;
  } catch {}
  return "com.apple.Safari";
}

// macOS: the default browser's bundle id, read fresh each call.
export async function defaultBrowser({ exec, home }) {
  let plist = "";
  try { plist = (await exec("plutil", ["-convert", "json", "-o", "-", `${home}/Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist`])).stdout ?? ""; } catch {}
  return browserBundle(plist);
}

// Open a local file in the default browser (macOS), else with its own app.
// A notification says when nothing worked.
export async function openInBrowser(path, { exec, notify, platform, home }) {
  const run = async (cmd, args) => { try { return (await exec(cmd, args)).code === 0; } catch { return false; } };
  if (platform === "macos") {
    if (await run("open", ["-b", await defaultBrowser({ exec, home }), path]) || await run("open", [path])) return;
  } else if (platform === "windows") {
    if (await run("cmd", ["/c", "start", "", path])) return;
  } else if (await run("xdg-open", [path])) return;
  notify({ title: "Couldn't open in browser", body: path, level: "error" });
}
