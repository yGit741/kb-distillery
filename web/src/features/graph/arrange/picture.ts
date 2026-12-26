import { withAlpha } from "../canvasTheme";

/**
 * A picture of the graph as it looks now, to keep or to send: what the canvas shows, on its ground, with the colour
 * legend and one line of caption. The on-screen legend, the search line and the buttons are the app, not the
 * picture; the legend is drawn again here because the picture has to explain its own colours.
 */
export interface PictureKey {
  label: string;
  color: string;
  count: number;
}

export interface PictureInput {
  /** what to draw, bottom first: the graph, then anything drawn over it; each is stretched to the first one's size */
  layers: readonly CanvasImageSource[];
  /** the first layer's size in device pixels, and how many of them make a CSS pixel */
  width: number;
  height: number;
  ratio: number;
  ground: string;
  text: string;
  muted: string;
  font: string;
  /** the colours' names, in the legend's order; empty leaves the legend out */
  key: readonly PictureKey[];
  /** where the graph has left room for the legend (the on-screen legend's corner, CSS px from the picture's left
   *  and top): the legend is drawn there, made smaller if it must to stay inside that room. Null gives it a strip
   *  of its own beside the graph */
  keyAt?: { left: number; top: number } | null;
  caption: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The file's name: what it shows and the day it was taken. */
export const pictureName = (arrange: string, now: Date = new Date()): string =>
  `graph-${arrange}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.png`;

/**
 * The legend's rows: the groups by size, the catch-alls (`last`) after them, cut to `max` rows with the rest folded
 * into one closing row.
 */
export function pictureKey(groups: ReadonlyMap<string, { color: string; count: number }>, last: readonly string[] = [], max = 16, rest = "more"): PictureKey[] {
  const tail = (g: string) => last.indexOf(g);
  const rows = [...groups]
    .map(([label, g]) => ({ label, color: g.color, count: g.count }))
    .sort((a, b) => tail(a.label) - tail(b.label) || b.count - a.count || a.label.localeCompare(b.label));
  if (rows.length <= max) return rows;
  const kept = rows.slice(0, max - 1);
  const folded = rows.slice(max - 1);
  return [...kept, { label: `${folded.length} ${rest}`, color: "", count: folded.reduce((k, r) => k + r.count, 0) }];
}

/** The picture, or null where a canvas cannot be made (no 2D context). */
export function composePicture(input: PictureInput, make: () => HTMLCanvasElement = () => document.createElement("canvas")): HTMLCanvasElement | null {
  const { width, height, ratio } = input;
  if (!input.layers.length || !width || !height) return null;
  const out = make();
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  const px = (n: number) => n * ratio;
  const SMALL = `500 ${px(11.5)}px ${input.font}`;
  // the legend's size first: a strip of its own widens the picture, and room left by the graph may be narrower
  // than the legend at full size, which then shrinks to fit (never below three quarters)
  const natural = (fit: number) => {
    const u = (n: number) => px(n) * fit;
    const name = `500 ${u(12.5)}px ${input.font}`;
    const count = `500 ${u(11.5)}px ${input.font}`;
    ctx.font = name;
    const names = Math.max(...input.key.map((k) => ctx.measureText(k.label).width));
    ctx.font = count;
    const counts = Math.max(...input.key.map((k) => ctx.measureText(String(k.count)).width));
    return { u, name, count, w: Math.ceil(u(14) + names + u(18) + counts + u(12) + u(10) + u(14)) };
  };
  const at = input.key.length ? input.keyAt ?? null : null;
  let key = input.key.length ? natural(1) : null;
  if (key && at) {
    const room = width - px(at.left) - px(8);
    if (key.w > room) key = natural(Math.max(0.75, room / key.w));
  }
  const strip = key && !at ? key.w + px(28) : 0;
  out.width = width + strip;
  out.height = height;
  ctx.fillStyle = input.ground;
  ctx.fillRect(0, 0, out.width, height);
  for (const layer of input.layers) ctx.drawImage(layer, 0, 0, width, height);
  ctx.textBaseline = "middle";
  if (key) {
    const { u, w } = key;
    const row = u(21);
    const dot = u(5);
    const h = input.key.length * row + u(16);
    const x = at ? Math.max(px(at.left), out.width - w - px(8)) : out.width - w - px(14);
    const y = Math.max(px(14), Math.min(height - h - px(14), at ? px(at.top) : (height - h) / 2));
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, u(12));
    ctx.fillStyle = withAlpha(input.ground, 0.94);
    ctx.fill();
    ctx.lineWidth = px(1);
    ctx.strokeStyle = withAlpha(input.muted, 0.28);
    ctx.stroke();
    input.key.forEach((k, i) => {
      const cy = y + u(8) + row * (i + 0.5);
      ctx.textAlign = "left";
      ctx.font = key.name;
      ctx.fillStyle = k.color ? input.text : input.muted;
      ctx.fillText(k.label, x + u(14), cy);
      ctx.textAlign = "right";
      ctx.font = key.count;
      ctx.fillStyle = input.muted;
      ctx.fillText(String(k.count), x + w - u(14) - 2 * dot - u(12), cy);
      if (k.color) {
        ctx.beginPath();
        ctx.arc(x + w - u(14) - dot, cy, dot, 0, 2 * Math.PI);
        ctx.fillStyle = k.color;
        ctx.fill();
      }
    });
  }
  if (input.caption) {
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = SMALL;
    ctx.lineJoin = "round";
    ctx.lineWidth = px(4);
    ctx.strokeStyle = input.ground;
    ctx.strokeText(input.caption, px(18), height - px(16));
    ctx.fillStyle = input.muted;
    ctx.fillText(input.caption, px(18), height - px(16));
  }
  return out;
}

/** Hand the picture to the browser as a download. False where the browser gives no file. */
export function savePicture(canvas: HTMLCanvasElement, name: string): Promise<boolean> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) return resolve(false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      resolve(true);
    }, "image/png");
  });
}
