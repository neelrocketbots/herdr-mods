// Shared by files-md and changes-editor (each keeps a copy: mods can't import
// across folders; keep them identical). No "herdr" import, so tests can load it:
// the mod passes exec, appHome and its own name in.
//
// macOS only: finds an installed app (by bundle id, or by app name), reads its
// name, and turns its .icns into a 64px PNG under data/<mod>/icons in the app
// folder (image() only loads files there): PLATE (JavaScript for Automation,
// stock macOS) drops a light plate and crops to the logo; plain sips if it
// fails. The PNG is keyed by the app's path, the icon's mtime and STYLE, so an
// app update or a new look gets a fresh one.

const STYLE = "2";

// Run as osascript -l JavaScript -e PLATE <src.png> <dst.png> <size>.
const PLATE = String.raw`ObjC.import("AppKit");
// plate.js <src.png> <dst.png> <size>: drops the icon's plate (the rounded
// square behind the logo) and crops to the logo, as a <size> square PNG.
function run(argv) {
  const [src, dst, size] = [argv[0], argv[1], Number(argv[2] || 64)];
  const rgba = (w, h) => $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  const draw = (into, fn) => { $.NSGraphicsContext.saveGraphicsState; $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(into)); fn(); $.NSGraphicsContext.restoreGraphicsState; };
  const srcRep = $.NSBitmapImageRep.imageRepWithData($.NSData.dataWithContentsOfFile(src));
  if (!srcRep || srcRep.isNil()) return "unreadable";
  const W = srcRep.pixelsWide, H = srcRep.pixelsHigh, rep = rgba(W, H);
  draw(rep, () => srcRep.drawInRect($.NSMakeRect(0, 0, W, H)));
  const P = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = rep.colorAtXY(x, y), i = (y * W + x) * 4; P[i] = c.redComponent; P[i + 1] = c.greenComponent; P[i + 2] = c.blueComponent; P[i + 3] = c.alphaComponent; }
  const d = (i, j) => Math.abs(P[i] - P[j]) + Math.abs(P[i + 1] - P[j + 1]) + Math.abs(P[i + 2] - P[j + 2]);
  let plate = -1;
  for (let y = 0; y < H / 3 && plate < 0; y++) { const i = (y * W + (W >> 1)) * 4; if (P[i + 3] > 0.9) plate = i; }
  // Only a light plate goes (it glares on a dark panel); a dark one stays.
  const lum = (i) => 0.2126 * P[i] + 0.7152 * P[i + 1] + 0.0722 * P[i + 2];
  if (plate >= 0 && lum(plate) < 0.75) plate = -2;
  const gone = new Uint8Array(W * H), stack = [];
  for (let x = 0; x < W; x++) stack.push([x, 0, -1], [x, H - 1, -1]);
  for (let y = 0; y < H; y++) stack.push([0, y, -1], [W - 1, y, -1]);
  while (stack.length) {
    const [x, y, from] = stack.pop();
    if (x < 0 || y < 0 || x >= W || y >= H || gone[y * W + x]) continue;
    const i = (y * W + x) * 4;
    const ok = P[i + 3] < 0.5 || (plate >= 0 && (d(i, plate) < 0.25 || (from >= 0 && P[from + 3] >= 0.5 && d(i, from) < 0.09)));
    if (!ok) continue;
    gone[y * W + x] = 1;
    stack.push([x + 1, y, i], [x - 1, y, i], [x, y + 1, i], [x, y - 1, i]);
  }
  // The plate's soft edge: pale grey pixels touching what went.
  for (let pass = 0; plate >= 0 && pass < 2; pass++) {
    const edge = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const k = y * W + x, i = k * 4;
      if (gone[k] || !(gone[k - 1] || gone[k + 1] || gone[k - W] || gone[k + W])) continue;
      const sat = Math.max(P[i], P[i + 1], P[i + 2]) - Math.min(P[i], P[i + 1], P[i + 2]);
      if (sat < 0.12 && lum(i) > 0.35) edge.push(k);
    }
    for (const k of edge) gone[k] = 1;
  }
  // Nothing left of a logo (a plain icon): keep the icon as it is.
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!gone[y * W + x] && P[(y * W + x) * 4 + 3] > 0.5) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  // A dark plate stays, so zoom in on the logo drawn on it.
  if (plate === -2) {
    let lx = W, ly = H, hx = -1, hy = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (P[i + 3] > 0.9 && lum(i) > 0.45) { lx = Math.min(lx, x); hx = Math.max(hx, x); ly = Math.min(ly, y); hy = Math.max(hy, y); } }
    const pad = Math.round(W * 0.04);
    if (hx >= 0 && (hx - lx) * (hy - ly) > W * H * 0.04) { minX = lx - pad; minY = ly - pad; maxX = hx + pad; maxY = hy + pad; }
  }
  const keep = maxX >= 0 && (maxX - minX) * (maxY - minY) > W * H * 0.05;
  if (keep) {
    const clear = $.NSColor.colorWithDeviceRedGreenBlueAlpha(0, 0, 0, 0);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (gone[y * W + x]) rep.setColorAtXY(clear, x, y);
  } else { minX = 0; minY = 0; maxX = W - 1; maxY = H - 1; }
  const side = Math.max(maxX - minX, maxY - minY) + 1, cx = (minX + maxX + 1) / 2, cy = (minY + maxY + 1) / 2;
  const out = rgba(size, size), img = $.NSImage.alloc.initWithSize($.NSMakeSize(W, H));
  img.addRepresentation(rep);
  // NSImage's origin is bottom-left.
  draw(out, () => img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, size, size), $.NSMakeRect(cx - side / 2, H - cy - side / 2, side, side), $.NSCompositingOperationCopy, 1));
  out.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({})).writeToFileAtomically(dst, true);
  return plate >= 0 && keep ? "cut" : "cropped";
}
`;

const ICON_SH = `
v=$(printf %s "$2" | tr -d "'\\\\\\\\")
app=""
if [ "$1" = id ]; then
  app=$(mdfind "kMDItemCFBundleIdentifier == '$v'c" 2>/dev/null | grep '[.]app$' | head -1)
else
  for d in /Applications "$HOME/Applications" /System/Applications /Applications/Utilities /System/Applications/Utilities; do
    [ -d "$d/$v.app" ] && app="$d/$v.app" && break
  done
  [ -n "$app" ] || app=$(mdfind "kMDItemContentType == 'com.apple.application-bundle' && kMDItemFSName == '$v.app'c" 2>/dev/null | head -1)
fi
[ -n "$app" ] || exit 1
info="$app/Contents/Info.plist"
name=$(plutil -extract CFBundleName raw -o - "$info" 2>/dev/null) || name=$(plutil -extract CFBundleDisplayName raw -o - "$info" 2>/dev/null) || name=$(basename "$app" .app)
icon=$(plutil -extract CFBundleIconFile raw -o - "$info" 2>/dev/null) || icon=AppIcon
case "$icon" in *.icns) ;; *) icon="$icon.icns" ;; esac
res="$app/Contents/Resources/$icon"
printf '%s\\n' "$name"
[ -f "$res" ] || exit 0
key=$(printf '%s %s %s' "$app" "$(stat -f %m "$res" 2>/dev/null)" "$5" | shasum | cut -c1-12)
out="$3/$key.png"
if [ ! -s "$out" ]; then
  mkdir -p "$3" && sips -s format png -Z 128 "$res" --out "$out.src.png" >/dev/null 2>&1 &&
    { osascript -l JavaScript -e "$4" "$out.src.png" "$out.tmp.png" 64 >/dev/null 2>&1 ||
      sips -Z 64 "$out.src.png" --out "$out.tmp.png" >/dev/null 2>&1; } &&
    mv "$out.tmp.png" "$out"
  rm -f "$out.src.png" "$out.tmp.png"
fi
[ -s "$out" ] && printf '%s\\n' "$out"
exit 0
`;

const found = new Map();

// { name, icon: app-relative PNG path | null } for { id } or { app }; null when
// the app can't be found. Each app is looked up once per session.
export function appIcon({ id, app }, { exec, appHome, mod }) {
  if (!id && !app) return Promise.resolve(null);
  const key = id ? `id:${id}` : `app:${app}`;
  if (!found.has(key)) found.set(key, (async () => {
    const dir = `${appHome}/data/${mod}/icons`;
    try {
      const r = await exec("sh", ["-c", ICON_SH, "sh", id ? "id" : "app", id ?? app, dir, PLATE, STYLE], { timeout: 30_000 });
      if (r.code !== 0) return null;
      const [name, path] = String(r.stdout ?? "").split("\n").map((s) => s.trim());
      if (!name) return null;
      return { name, icon: path?.startsWith(`${appHome}/`) ? path.slice(appHome.length + 1) : null };
    } catch { return null; }
  })());
  return found.get(key);
}
