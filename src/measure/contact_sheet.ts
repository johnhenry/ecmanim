// Contact sheets for inspection storyboards (#173): tile frames onto fixed-size
// PNG pages, each tile with a caption strip under it.
//
// The page size depends only on the options, never on how many frames there
// are, so every sheet costs a vision model the same: a short last page keeps
// its empty slots.
//
// `contactSheetLayout` and `storyboardCaption` are pure. `contactSheets` draws,
// and needs `@napi-rs/canvas` (Node; an optional dependency), which it imports
// only when called. This file is reached through `@johnhenry/ecmanim/node` only.

/** One frame to tile: straight (not premultiplied) RGBA, row-major, `width * height * 4` bytes. */
export interface ContactSheetFrame {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Text for the strip under the tile. */
  caption?: string;
  /** Outlines drawn over the picture, in the frame's own pixels (top-left origin). */
  boxes?: ReadonlyArray<ContactSheetBox>;
}

/** An outline on a frame, with an optional label on a filled tag at its top-left corner. */
export interface ContactSheetBox {
  x: number;
  y: number;
  width: number;
  height: number;
  label?: string;
}

export interface ContactSheetOptions {
  /** Tiles per row (default 3). */
  columns?: number;
  /** Rows per sheet (default 2). */
  rows?: number;
  /** Tile size in pixels (default 960 by 540). A frame of another shape is fitted inside and centred. */
  tileWidth?: number;
  tileHeight?: number;
  /** Height of the caption strip under each tile (default 40; 0 for none). */
  captionHeight?: number;
  /** Space between tiles and around the sheet (default 8). */
  gap?: number;
  /** Sheet and letterbox colour (default "#111111"). */
  background?: string;
  /** Caption text colour (default "#ffffff"). */
  captionColor?: string;
  /** Caption font size in pixels (default 24). */
  captionFontSize?: number;
  /** Caption font family (default: a system sans-serif font). */
  captionFontFamily?: string;
  /** Colour of the outlines and tags of a frame's `boxes` (default "#ff3b30"). */
  boxColor?: string;
  /** Also return each sheet's RGBA pixels as `data`. */
  raw?: boolean;
  /** An already-imported `@napi-rs/canvas` module (tests, custom builds). */
  canvasModule?: any;
}

/** Where one frame sits on its sheet, in sheet pixels (top-left origin). */
export interface ContactSheetTile {
  /** Index of the frame in the input list. */
  frame: number;
  /** The tile's picture area. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The caption strip under it (height 0 when captions are off). */
  caption: { x: number; y: number; width: number; height: number };
}

export interface ContactSheetPage {
  width: number;
  height: number;
  tiles: ContactSheetTile[];
}

export interface ContactSheet extends ContactSheetPage {
  /** The sheet as PNG bytes. */
  png: Uint8Array;
  /** The sheet's RGBA pixels (only with `raw: true`). */
  data?: Uint8ClampedArray;
}

const whole = (v: number | undefined, fallback: number, least: number, what: string): number => {
  const n = v ?? fallback;
  if (!Number.isInteger(n) || n < least) throw new RangeError(`contactSheets: ${what} must be a whole number of at least ${least} (got ${String(v)})`);
  return n;
};

/** The pages `contactSheets` would draw for `count` frames: page size and the place of every tile. Pure. */
export function contactSheetLayout(count: number, opts: ContactSheetOptions = {}): ContactSheetPage[] {
  if (!Number.isInteger(count) || count < 0) throw new RangeError(`contactSheets: the number of frames must be a whole number of at least 0 (got ${String(count)})`);
  const columns = whole(opts.columns, 3, 1, "columns");
  const rows = whole(opts.rows, 2, 1, "rows");
  const tileWidth = whole(opts.tileWidth, 960, 1, "tileWidth");
  const tileHeight = whole(opts.tileHeight, 540, 1, "tileHeight");
  const captionHeight = whole(opts.captionHeight, 40, 0, "captionHeight");
  const gap = whole(opts.gap, 8, 0, "gap");
  const perPage = columns * rows;
  const width = gap + columns * (tileWidth + gap);
  const height = gap + rows * (tileHeight + captionHeight + gap);
  const pages: ContactSheetPage[] = [];
  for (let i = 0; i < count; i++) {
    const slot = i % perPage;
    if (slot === 0) pages.push({ width, height, tiles: [] });
    const x = gap + (slot % columns) * (tileWidth + gap);
    const y = gap + Math.floor(slot / columns) * (tileHeight + captionHeight + gap);
    pages[pages.length - 1].tiles.push({
      frame: i, x, y, width: tileWidth, height: tileHeight,
      caption: { x, y: y + tileHeight, width: tileWidth, height: captionHeight },
    });
  }
  return pages;
}

/** The name of a frame: `#3`, or `camera #0` at the end of a moveCamera(). */
export const storyboardName = (frame: { index: number; move?: boolean }): string => `${frame.move ? "camera " : ""}#${frame.index}`;

/** A storyboard caption: `#3 t=1.50 scenes/intro.ts:42` (the location is left out when it is not known), with `3D` after the time for a 3D camera, and `camera #0` for the end of the first moveCamera(). */
export function storyboardCaption(frame: { index: number; move?: boolean; time: number; source?: string | null; threeD?: boolean }): string {
  return `${storyboardName(frame)} t=${frame.time.toFixed(2)}${frame.threeD ? " 3D" : ""}${frame.source ? ` ${frame.source}` : ""}`;
}

/** Import `@napi-rs/canvas`, or fail saying what is missing and how to get it. */
export async function loadContactSheetCanvas(importer: () => Promise<any> = () => import("@napi-rs/canvas")): Promise<any> {
  try {
    const mod = await importer();
    if (typeof mod?.createCanvas !== "function") throw new Error("the module has no createCanvas()");
    return mod;
  } catch (e: any) {
    throw new Error(
      "contactSheets: drawing a contact sheet needs @napi-rs/canvas, which is not installed or could not be loaded. Install it with:\n" +
      "  npm install @napi-rs/canvas\n" +
      "Original error: " + (e?.message ?? String(e)),
    );
  }
}

/** The name the default caption font is registered under. */
const CAPTION_FAMILY = "ecmanim-caption";

/** Shorten `text` from the left (keeping the end, where the line number is) until it fits `maxWidth`. */
function fitCaption(ctx: any, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  // Keep the `#idx t=` head and the tail of the location: "#3 t=1.50 ...intro.ts:42", "before #3 t=1.50 ...intro.ts:42".
  const time = /^(?:before |after )?(?:camera )?#-?\d+ t=\S+ (?:3D )?/.exec(text);
  const cut = time ? time[0].length - 1 : text.indexOf(" ", text.indexOf(" ") + 1);
  const head = cut > 0 ? text.slice(0, cut + 1) : "";
  let tail = cut > 0 ? text.slice(cut + 1) : text;
  while (tail.length > 1 && ctx.measureText(`${head}...${tail}`).width > maxWidth) tail = tail.slice(1);
  return `${head}...${tail}`;
}

/** Outlines in pixels of the tile, kept inside it: a box past the edge is cut at the edge, one wholly outside lies along it. */
function drawBoxes(
  ctx: any, boxes: ReadonlyArray<ContactSheetBox>, area: { x: number; y: number; width: number; height: number },
  scale: number, color: string, font: { size: number; family: string },
): void {
  const line = 3, inset = line / 2;
  const cx = (v: number) => Math.min(area.x + area.width - inset, Math.max(area.x + inset, v));
  const cy = (v: number) => Math.min(area.y + area.height - inset, Math.max(area.y + inset, v));
  const drawn = boxes.map((b) => {
    // A few pixels of room, so the outline of a thin line is still a box.
    const x0 = cx(area.x + b.x * scale - 4), x1 = cx(area.x + (b.x + b.width) * scale + 4);
    const y0 = cy(area.y + b.y * scale - 4), y1 = cy(area.y + (b.y + b.height) * scale + 4);
    return { x0, y0, x1, y1, label: b.label };
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = line;
  for (const b of drawn) ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  // Tags last, so no outline crosses a number, and each beside the tags already there.
  ctx.font = `bold ${font.size}px ${font.family}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const tags: Array<{ x: number; y: number; w: number; h: number }> = [];
  for (const b of drawn) {
    if (!b.label) continue;
    const h = font.size + 6, w = Math.max(h, Math.ceil(ctx.measureText(b.label).width) + 10);
    const right = area.x + area.width - w, bottom = area.y + area.height - h;
    const x0 = Math.max(area.x, Math.min(right, b.x0 - inset));
    let x = x0, y = Math.max(area.y, Math.min(bottom, b.y0 - inset - h));
    const clash = () => tags.find((t) => x < t.x + t.w && t.x < x + w && y < t.y + t.h && t.y < y + h);
    for (let hit = clash(), tries = 0; hit && tries < 200; hit = clash(), tries++) {
      x = hit.x + hit.w + 1;
      if (x > right) { x = x0; y = y + h + 1; if (y > bottom) y = area.y; }
    }
    x = Math.max(area.x, Math.min(right, x));
    tags.push({ x, y, w, h });
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(b.label, x + w / 2, y + h / 2);
  }
}

/**
 * Tile frames onto contact sheets: `columns` by `rows` per sheet (3 by 2 by
 * default), each frame scaled to fit a `tileWidth` by `tileHeight` tile (960
 * by 540) with its caption underneath. Returns one sheet per `columns * rows`
 * frames, in order; no frames, no sheets. Node only: needs `@napi-rs/canvas`.
 */
export async function contactSheets(frames: ReadonlyArray<ContactSheetFrame>, opts: ContactSheetOptions = {}): Promise<ContactSheet[]> {
  const pages = contactSheetLayout(frames.length, opts);
  frames.forEach((f, i) => {
    if (!Number.isInteger(f.width) || !Number.isInteger(f.height) || f.width < 1 || f.height < 1) {
      throw new RangeError(`contactSheets: frame ${i} needs a whole width and height of at least 1 (got ${f.width} by ${f.height})`);
    }
    if (f.data.length !== f.width * f.height * 4) {
      throw new RangeError(`contactSheets: frame ${i} has ${f.data.length} bytes; ${f.width} by ${f.height} RGBA is ${f.width * f.height * 4}`);
    }
  });
  if (pages.length === 0) return [];
  const canvasModule = opts.canvasModule ?? await loadContactSheetCanvas();
  const { createCanvas } = canvasModule;
  let captionFamily = opts.captionFontFamily ?? "sans-serif";
  if (!opts.captionFontFamily && frames.some((f) => f.caption || f.boxes?.some((b) => b.label))) {
    // The generic "sans-serif" does not resolve everywhere (on some Linux setups text then draws as
    // nothing), so the default caption font is a system font file registered under a name of its own.
    // That leaves every family other code draws with as it was. Without any font file the generic stays.
    try {
      const { resolveFontPath } = await import("../renderer/fonts-node.ts");
      const path = resolveFontPath("sans-serif");
      if (path && canvasModule.GlobalFonts?.registerFromPath(path, CAPTION_FAMILY)) captionFamily = `"${CAPTION_FAMILY}", sans-serif`;
    } catch { /* no font layer here: draw what the canvas can */ }
  }
  const background = opts.background ?? "#111111";
  const fontSize = opts.captionFontSize ?? 24;
  const out: ContactSheet[] = [];
  for (const page of pages) {
    const canvas = createCanvas(page.width, page.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, page.width, page.height);
    for (const tile of page.tiles) {
      const f = frames[tile.frame];
      // The frame at its own size, then scaled into the tile.
      const src = createCanvas(f.width, f.height);
      const sctx = src.getContext("2d");
      const image = sctx.createImageData(f.width, f.height);
      image.data.set(f.data as any);
      sctx.putImageData(image, 0, 0);
      const scale = Math.min(tile.width / f.width, tile.height / f.height);
      const w = Math.max(1, Math.round(f.width * scale)), h = Math.max(1, Math.round(f.height * scale));
      const at = { x: tile.x + Math.round((tile.width - w) / 2), y: tile.y + Math.round((tile.height - h) / 2), width: w, height: h };
      ctx.drawImage(src, at.x, at.y, w, h);
      if (f.boxes?.length) drawBoxes(ctx, f.boxes, at, scale, opts.boxColor ?? "#ff3b30", { size: Math.min(20, Math.max(8, Math.round(tile.height / 27))), family: captionFamily });
      if (f.caption && tile.caption.height > 0) {
        ctx.fillStyle = opts.captionColor ?? "#ffffff";
        ctx.font = `${fontSize}px ${captionFamily}`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        const pad = Math.min(8, Math.floor(tile.caption.width / 20));
        ctx.fillText(fitCaption(ctx, f.caption, tile.caption.width - 2 * pad), tile.caption.x + pad, tile.caption.y + tile.caption.height / 2);
      }
    }
    out.push({
      ...page,
      png: canvas.toBuffer("image/png"),
      ...(opts.raw ? { data: ctx.getImageData(0, 0, page.width, page.height).data } : {}),
    });
  }
  return out;
}
