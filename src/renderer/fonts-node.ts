// Auto-register system fonts for @napi-rs/canvas, which ships with none. We ask
// fontconfig (fc-match) to resolve a sans-serif family and register its
// regular/bold/italic files under the "sans-serif" alias so Text works out of
// the box. Falls back to scanning common font directories.

/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import opentype from "opentype.js";
import { setDefaultFontSync, registerFontSync as registerVectorFontSync } from "../mobject/vectorized_text.ts";

function fcMatch(pattern: string) {
  try {
    const out = execFileSync("fc-match", ["-f", "%{file}", pattern], { encoding: "utf8" });
    return out.trim() || null;
  } catch {
    return null;
  }
}

function scanForFont() {
  const roots = [
    "/run/current-system/sw/share/fonts",
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    join(process.env.HOME || "", ".nix-profile/share/fonts"),
    join(process.env.HOME || "", ".local/share/fonts"),
    // macOS
    "/System/Library/Fonts/Supplemental",
    "/System/Library/Fonts",
    "/Library/Fonts",
    join(process.env.HOME || "", "Library/Fonts"),
    join(process.env.WINDIR || "C:\\Windows", "Fonts"),
  ];
  const wanted = [/DejaVuSans\.ttf$/i, /LiberationSans-Regular\.ttf$/i, /NotoSans-Regular\.ttf$/i, /Arial\.ttf$/i];
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6 || !existsSync(dir)) return;
    let entries;
    try { entries = readdirSync(dir); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e);
      let s;
      try { s = statSync(p); } catch { continue; }
      if (s.isDirectory()) walk(p, depth + 1);
      else if (wanted.some((re) => re.test(p))) found.push(p);
    }
  };
  for (const r of roots) walk(r, 0);
  return found[0] || null;
}

// Resolve a concrete TTF/OTF file path for a fontconfig pattern (for opentype.js
// glyph extraction). Returns null if fontconfig / no font is available.
export function resolveFontPath(pattern = "sans-serif") {
  const p = fcMatch(pattern);
  if (p && existsSync(p) && /\.(ttf|otf)$/i.test(p)) return p;
  return scanForFont();
}

// Load a system font as an opentype.js Font (for VText / MathTex glyph outlines)
// and register it as the library default. Node-only. Synchronous so it can
// be used as the lazy auto-loader `getDefaultFont()` calls on first use
// (issue #16) -- the whole resolve+read+parse pipeline was already
// synchronous under the hood; only the (no longer needed) dynamic imports
// of opentype.js/vectorized_text.ts made this function itself async before.
export function loadVectorFontSync(pattern = "sans-serif") {
  const path = resolveFontPath(pattern);
  if (!path) return null;
  const buf = readFileSync(path);
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const font = opentype.parse(bytes);
  // Stash the raw bytes the opentype.js parse consumed -- the optional
  // HarfBuzz shaping backend (text_shaping_hb.ts) needs them to build its
  // own hb.Face/Font from the same font file; opentype.js itself doesn't
  // retain them after parsing.
  (font as any)._rawFontBytes = bytes;
  setDefaultFontSync(font);
  return font;
}

// Async wrapper kept for existing call sites (render()'s delayRenderUntil
// gate, node-parallel.ts) and for callers who prefer an awaitable API.
export async function loadVectorFont(pattern = "sans-serif") {
  return loadVectorFontSync(pattern);
}

// --- registerFont, Node side (#137) -----------------------------------------
// The core registry (vectorized_text.ts) is vector-only. In Node one family
// name should mean the same font for vector text AND for text the canvas draws
// (RasterText, RasterDecimalNumber, Text's raster fallback), so a registration here
// also goes into a queue that is applied to `GlobalFonts` wherever the canvas
// module is set up (autoRegisterFonts: render(), frame seekers, parallel
// workers, the CLI). The canvas module is loaded lazily, hence the queue.

/** One queued canvas registration. Plain data, so it can cross into a worker. */
export interface RegisteredFontEntry { family: string; path?: string; bytes?: Uint8Array; /** Hash of the font bytes, for the partial-cache key. */ digest?: string }

const _registeredFonts: RegisteredFontEntry[] = [];
const _appliedTo = new WeakMap<object, Map<string, { entry: RegisteredFontEntry; key: any }>>();
// The canvas module's GlobalFonts once a backend has set it up. A family
// registered after that (e.g. inside construct()) is applied right away.
let _liveGlobalFonts: any = null;

function toArrayBuffer(b: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  return b instanceof ArrayBuffer ? b : (b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}

/**
 * Register a font under a family name for vector text and for the canvas.
 * `source` is a font file path, font bytes (`ArrayBuffer` / typed array) or an
 * already parsed opentype.js font. A parsed font that does not carry its bytes
 * cannot be given to the canvas: it is registered for vector text only.
 * Synchronous (a path is read with `readFileSync`). Node-only.
 */
export function registerFontSync(source: any, family: string): any {
  if (typeof family !== "string" || family.trim() === "") throw new TypeError("registerFontSync: family must be a non-empty string");
  const name = family.trim();
  let font: any;
  let entry: RegisteredFontEntry | null = null;
  if (typeof source === "string") {
    if (!existsSync(source)) throw new Error(`registerFont: font file not found: ${source}`);
    const buf = readFileSync(source);
    const bytes = toArrayBuffer(buf);
    font = opentype.parse(bytes);
    (font as any)._rawFontBytes = bytes;
    entry = { family: name, path: resolvePath(source) };
  } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    const bytes = toArrayBuffer(source);
    font = opentype.parse(bytes);
    (font as any)._rawFontBytes = bytes;
    entry = { family: name, bytes: new Uint8Array(bytes) };
  } else {
    font = source;
    const raw = font?._rawFontBytes;
    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) entry = { family: name, bytes: new Uint8Array(toArrayBuffer(raw)) };
  }
  registerVectorFontSync(font, name); // validates the parsed font
  if (entry) {
    // A later registration of the same family replaces the queued one.
    const key = name.toLowerCase();
    for (let i = _registeredFonts.length - 1; i >= 0; i--) if (_registeredFonts[i].family.toLowerCase() === key) _registeredFonts.splice(i, 1);
    entry.digest = createHash("sha256").update(new Uint8Array((font as any)._rawFontBytes)).digest("hex").slice(0, 16);
    _registeredFonts.push(entry);
    if (_liveGlobalFonts) applyRegisteredFonts(_liveGlobalFonts);
  }
  return font;
}

/**
 * Async form of {@link registerFontSync}; additionally accepts an `http(s):`
 * URL, which is fetched. Resolves to the parsed font.
 */
export async function registerFont(source: any, family: string): Promise<any> {
  if (typeof source === "string" && /^https?:\/\//i.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`registerFont: could not fetch ${source} (HTTP ${res.status})`);
    return registerFontSync(await res.arrayBuffer(), family);
  }
  return registerFontSync(source, family);
}

/** The queued canvas registrations (copies), e.g. to hand to a worker thread. */
export function registeredFontEntries(): RegisteredFontEntry[] {
  return _registeredFonts.map((e) => ({ ...e }));
}

/**
 * Partial-cache salt for the registered families: raster text is cached by
 * family NAME, so the same name with another font file must not reuse a cached
 * segment. Empty when nothing is registered, so existing caches still hit.
 */
export function registeredFontsCacheSalt(): string {
  if (_registeredFonts.length === 0) return "";
  const parts = _registeredFonts.map((e) => `${e.family.toLowerCase()}=${e.digest}`).sort();
  return `-f${createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 8)}`;
}

/** The font files registered for the families in `font`, for the cache key of a text; "" when there are none. */
export function registeredFontDigests(font: string): string {
  if (_registeredFonts.length === 0) return "";
  const names = font.toLowerCase();
  return _registeredFonts.filter((e) => names.includes(e.family.toLowerCase())).map((e) => `:${e.digest}`).join("");
}

/** The files of the `fonts` option of a render, for the partial-cache key; "" without any. */
export function fontOptionCacheSalt(fonts?: Array<{ path: string; name: string }>): string {
  if (!fonts?.length) return "";
  const hash = createHash("sha256");
  for (const f of fonts) hash.update(`${f.name}:`).update(existsSync(f.path) ? readFileSync(f.path) : "none");
  return `-o${hash.digest("hex").slice(0, 8)}`;
}

/** Re-create registrations made in another thread (see {@link registeredFontEntries}). */
export function restoreRegisteredFonts(entries: RegisteredFontEntry[] | undefined): void {
  for (const e of entries ?? []) {
    try { registerFontSync(e.path ?? e.bytes, e.family); } catch { /* a font that cannot be read is skipped */ }
  }
}

/**
 * Register every queued family with a canvas `GlobalFonts` (each entry once per
 * `GlobalFonts` object). Returns how many were registered by this call.
 */
export function applyRegisteredFonts(GlobalFonts: any): number {
  if (!GlobalFonts || _registeredFonts.length === 0) return 0;
  let done = _appliedTo.get(GlobalFonts);
  if (!done) _appliedTo.set(GlobalFonts, (done = new Map()));
  let n = 0;
  for (const e of _registeredFonts) {
    const name = e.family.toLowerCase();
    const old = done.get(name);
    if (old?.entry === e) continue;
    done.set(name, { entry: e, key: null });
    try {
      // The canvas keeps the first font of a family, so a replaced one is removed.
      if (old?.key) GlobalFonts.remove?.(old.key);
      const key = e.path ? GlobalFonts.registerFromPath(e.path, e.family) : GlobalFonts.register(Buffer.from(e.bytes!), e.family);
      done.set(name, { entry: e, key });
      n++;
    } catch { /* ignore individual failures, as autoRegisterFonts does */ }
  }
  return n;
}

let registered = false;

export function autoRegisterFonts(GlobalFonts: any, opts: { alias?: string; force?: boolean } = {}) {
  // System fonts first (its "already has families" shortcut must not see the
  // user's registrations), then the families queued by registerFont().
  const ok = autoRegisterSystemFonts(GlobalFonts, opts);
  if (GlobalFonts) _liveGlobalFonts = GlobalFonts;
  applyRegisteredFonts(GlobalFonts);
  return ok;
}

function autoRegisterSystemFonts(GlobalFonts: any, { alias = "sans-serif", force = false }: { alias?: string; force?: boolean } = {}) {
  if (!GlobalFonts) return false;
  if (registered && !force) return true;
  if (GlobalFonts.families && GlobalFonts.families.length > 0 && !force) {
    registered = true;
    return true;
  }

  const candidates = [
    fcMatch("sans-serif"),
    fcMatch("sans-serif:bold"),
    fcMatch("sans-serif:italic"),
    fcMatch("sans-serif:bold:italic"),
    fcMatch("monospace"),
    fcMatch("serif"),
  ].filter(Boolean);

  const scanned = scanForFont();
  if (scanned) candidates.push(scanned);

  let ok = false;
  const seen = new Set();
  for (const path of candidates) {
    if (!path || seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    try {
      // Register under both the alias and its own family name.
      GlobalFonts.registerFromPath(path, alias);
      ok = true;
    } catch { /* ignore individual failures */ }
  }
  registered = ok;
  return ok;
}
