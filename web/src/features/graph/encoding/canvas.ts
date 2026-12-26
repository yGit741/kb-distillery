import { ON_MARK } from "@/theme/palette";
import { withAlpha } from "./theme";
import { graphLook, markArt, markSet, type MarkArt } from "./markSets";
import { GEOMETRY as G, gitBranchPath, GLYPH_SVG, glyphOf, hexPath, isConceptSymbol, markOf, STATE, symbolPath, type NodeMark, type NodeState, type SourceGlyph } from "./spec";

const PATHS = new Map<string, Path2D>();
const pathOf = (d: string): Path2D => {
  let p = PATHS.get(d);
  if (!p) PATHS.set(d, (p = new Path2D(d)));
  return p;
};

/** A mark of an icon set (./markSets) at (x, y), radius r: its silhouette, then its picture. */
function drawArt(ctx: CanvasRenderingContext2D, art: MarkArt, x: number, y: number, r: number, col: string, bg: string, detail: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(r, r);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const body = pathOf(art.body);
  if (art.solid) {
    ctx.fillStyle = col;
    ctx.fill(body);
    if (art.round) {
      ctx.strokeStyle = col;
      ctx.lineWidth = art.round;
      ctx.stroke(body);
    }
  } else {
    ctx.fillStyle = bg;
    ctx.fill(body);
    ctx.strokeStyle = col;
    ctx.lineWidth = G.ringStroke;
    ctx.stroke(body);
  }
  if (art.inner && (detail || !art.inner.detail)) {
    const ink = art.solid ? ON_MARK : col;
    const p = pathOf(art.inner.d);
    if (art.inner.fill) {
      ctx.fillStyle = ink;
      ctx.fill(p);
    } else {
      ctx.strokeStyle = ink;
      ctx.lineWidth = art.inner.stroke ?? 0.14;
      ctx.stroke(p);
    }
  }
  ctx.restore();
}

/** The soft light under a mark in the glow look: one small picture per colour, stretched under each node. */
const GLOWS = new Map<string, HTMLCanvasElement | null>();
function glowOf(col: string): HTMLCanvasElement | null {
  const hit = GLOWS.get(col);
  if (hit !== undefined) return hit;
  let sprite: HTMLCanvasElement | null = null;
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    if (g) {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, withAlpha(col, 0.5));
      grad.addColorStop(0.35, withAlpha(col, 0.22));
      grad.addColorStop(1, withAlpha(col, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      sprite = c;
    }
  }
  if (GLOWS.size > 400) GLOWS.clear();
  GLOWS.set(col, sprite);
  return sprite;
}

/** A source glyph (`glyphOf(type)`) of a dot of radius r at (x, y), in `color` (white inside a coloured dot). */
export function drawSourceGlyph(ctx: CanvasRenderingContext2D, type: string, x: number, y: number, r: number, color = ON_MARK): void {
  drawGlyph(ctx, glyphOf(type), x, y, r, color);
}

export function drawGlyph(ctx: CanvasRenderingContext2D, glyph: SourceGlyph, x: number, y: number, r: number, color = ON_MARK): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = r * 0.12;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (glyph === "paper") {
    const w = r * 0.9, h = r * 1.15, f = r * 0.32, l = x - w / 2, t = y - h / 2;
    ctx.moveTo(l, t);
    ctx.lineTo(l + w - f, t);
    ctx.lineTo(l + w, t + f);
    ctx.lineTo(l + w, t + h);
    ctx.lineTo(l, t + h);
    ctx.closePath();
    for (let i = 0; i < 3; i++) {
      ctx.moveTo(l + r * 0.2, t + h * (0.42 + i * 0.18));
      ctx.lineTo(l + w - r * 0.2, t + h * (0.42 + i * 0.18));
    }
    ctx.stroke();
  } else if (glyph === "sparkle") {
    // a four-point sparkle: the mark AI assistants use
    const k = r * 0.62, w = r * 0.16;
    ctx.moveTo(x, y - k);
    ctx.quadraticCurveTo(x + w, y - w, x + k, y);
    ctx.quadraticCurveTo(x + w, y + w, x, y + k);
    ctx.quadraticCurveTo(x - w, y + w, x - k, y);
    ctx.quadraticCurveTo(x - w, y - w, x, y - k);
    ctx.fill();
  } else if (glyph === "mail") {
    const w = r * 1.1, h = r * 0.78, l = x - w / 2, t = y - h / 2;
    ctx.rect(l, t, w, h);
    ctx.moveTo(l, t);
    ctx.lineTo(x, y + h * 0.08);
    ctx.lineTo(l + w, t);
    ctx.stroke();
  } else if (glyph === "play") {
    ctx.moveTo(x - r * 0.28, y - r * 0.42);
    ctx.lineTo(x + r * 0.45, y);
    ctx.lineTo(x - r * 0.28, y + r * 0.42);
    ctx.closePath();
    ctx.fill();
  } else if (glyph === "book") {
    ctx.moveTo(x, y - r * 0.32);
    ctx.quadraticCurveTo(x - r * 0.3, y - r * 0.45, x - r * 0.58, y - r * 0.32);
    ctx.lineTo(x - r * 0.58, y + r * 0.42);
    ctx.quadraticCurveTo(x - r * 0.3, y + r * 0.3, x, y + r * 0.42);
    ctx.quadraticCurveTo(x + r * 0.3, y + r * 0.3, x + r * 0.58, y + r * 0.42);
    ctx.lineTo(x + r * 0.58, y - r * 0.32);
    ctx.quadraticCurveTo(x + r * 0.3, y - r * 0.45, x, y - r * 0.32);
    ctx.lineTo(x, y + r * 0.42);
    ctx.stroke();
  } else if (glyph === "clip" || glyph === "slides" || glyph === "image" || glyph === "handwritten") {
    // the raw-format glyphs: the legend's SVG path (16 px box), scaled into the dot
    const k = r / 10;
    ctx.translate(x - 8 * k, y - 8 * k);
    ctx.scale(k, k);
    ctx.lineWidth = 1.2;
    ctx.stroke(new Path2D(GLYPH_SVG[glyph].d));
  } else {
    // article, blog post and the rest: lines of text
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(x - r * 0.45, y + i * r * 0.3);
      ctx.lineTo(x + (i === 1 ? r * 0.12 : r * 0.45), y + i * r * 0.3);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw a node's mark of radius r at (x, y) in `col`; `bg` fills the hollow ones, `text` is a person's initials. */
export function drawMark(ctx: CanvasRenderingContext2D, mark: NodeMark, x: number, y: number, r: number, col: string, bg: string, font: string, text = "", type = "", detail = true): void {
  // an icon set (./markSets) redraws the mark from its own paths; where it has none, the classic drawing below
  const art = markArt(markSet(), mark, type);
  if (art) return drawArt(ctx, art, x, y, r, col, bg, detail);
  const sw = r * G.ringStroke;
  const ring = (rr: number) => {
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, 2 * Math.PI);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = sw;
    ctx.stroke();
  };
  const label = (s: string, px: number, color: string) => {
    ctx.fillStyle = color;
    ctx.font = `700 ${px}px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(s, x, y + r * G.textDy);
  };
  if (mark === "question") {
    ring(r);
    label("?", r * G.questionText, col);
  } else if (mark === "idea") {
    ring(r);
    ctx.beginPath();
    ctx.arc(x, y, r * G.ideaDot, 0, 2 * Math.PI);
    ctx.fillStyle = col;
    ctx.fill();
  } else if (mark === "topic") {
    ring(r);
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) {
      ctx.moveTo(x - r * G.topicLineHalf, y + i * r * G.topicLineGap);
      ctx.lineTo(x + r * G.topicLineHalf, y + i * r * G.topicLineGap);
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = r * G.topicLineStroke;
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.lineCap = "butt";
  } else if (isConceptSymbol(mark)) {
    ring(r);
    const sym = symbolPath(mark, x, y, r);
    const path = new Path2D(sym.d);
    if (sym.fill) {
      ctx.fillStyle = col;
      ctx.fill(path);
    } else {
      ctx.strokeStyle = col;
      ctx.lineWidth = r * G.symbolStroke;
      ctx.lineCap = "round";
      ctx.stroke(path);
      ctx.lineCap = "butt";
    }
  } else if (mark === "ring") {
    ring(r);
  } else if (mark === "repo") {
    const hex = new Path2D(hexPath(x, y, r * 1.08));
    ctx.fillStyle = bg;
    ctx.fill(hex);
    ctx.strokeStyle = col;
    ctx.lineWidth = sw;
    ctx.lineJoin = "round";
    ctx.stroke(hex);
    ctx.lineJoin = "miter";
    const git = gitBranchPath(x, y, r);
    ctx.lineWidth = git.width;
    ctx.lineCap = "round";
    ctx.stroke(new Path2D(git.line));
    ctx.lineCap = "butt";
    ctx.fillStyle = col;
    ctx.fill(new Path2D(git.dots));
  } else if (mark === "collection") {
    ctx.beginPath();
    ctx.arc(x, y, r * G.collectionOuter, 0, 2 * Math.PI);
    ctx.strokeStyle = col;
    ctx.lineWidth = r * G.collectionOuterStroke;
    ctx.stroke();
    ring(r);
  } else {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = col;
    ctx.fill();
    if (mark === "person" && text) label(text, r * (text.length > 2 ? G.initials3 : G.initials2), ON_MARK);
  }
}

/**
 * The state ring under a mark of radius r (graph units at zoom `scale`; pass 1 for screen px): the selection, focus
 * and drawn-source rings sit `STATE.gap` px outside it; the hovered page gets a soft glow in its own colour instead.
 */
export function drawNodeState(ctx: CanvasRenderingContext2D, state: NodeState, x: number, y: number, r: number, col: string, ring: string, scale = 1): void {
  if (!state) return;
  if (state === "hover") {
    const g = ctx.createRadialGradient(x, y, r, x, y, r + STATE.glow / scale);
    g.addColorStop(0, withAlpha(col, STATE.glowAlpha));
    g.addColorStop(1, withAlpha(col, 0));
    ctx.beginPath();
    ctx.arc(x, y, r + STATE.glow / scale, 0, 2 * Math.PI);
    ctx.fillStyle = g;
    ctx.fill();
    return;
  }
  const s = STATE[state];
  ctx.beginPath();
  ctx.arc(x, y, r + STATE.gap / scale, 0, 2 * Math.PI);
  ctx.strokeStyle = withAlpha(ring, s.alpha);
  ctx.lineWidth = s.width / scale;
  ctx.stroke();
}

export interface NodeDraw {
  x: number;
  y: number;
  /** radius in the context's units */
  r: number;
  /** the surface's colour channel for this page */
  color: string;
  /** the canvas background (fills hollow marks) and the label font */
  background: string;
  font: string;
  /** the selection colour (`--primary`) */
  ring: string;
  /** a person's initials (`personInitials`) */
  initials?: string;
  state?: NodeState;
  /** opacity of the mark (dimming); the state ring is always drawn in full */
  alpha?: number;
  /** the ground colour: a dimmed mark is first laid on a solid disc of it, so links under the node never show through */
  ground?: string;
  /** a source shows its type glyph (big enough on screen, or hovered) */
  glyph?: boolean;
  /** the zoom: px values (state rings) are divided by it; 1 when drawing in screen px */
  scale?: number;
}

/** One page as a node, the same on every surface: its state ring, then its type's mark (and a source's glyph). */
export function drawNode(ctx: CanvasRenderingContext2D, type: string, d: NodeDraw): void {
  drawNodeState(ctx, d.state ?? null, d.x, d.y, d.r, d.color, d.ring, d.scale ?? 1);
  if (d.ground && (d.alpha ?? 1) < 1) {
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, 2 * Math.PI);
    ctx.fillStyle = d.ground;
    ctx.fill();
  }
  ctx.globalAlpha = d.alpha ?? 1;
  const mark = markOf(type);
  const look = graphLook();
  const scale = d.scale ?? 1;
  if (look === "glow") {
    // a light of the mark's own colour under it; it fades with the mark
    const sprite = glowOf(d.color);
    const reach = d.r * 1.6 + 9 / scale;
    if (sprite) ctx.drawImage(sprite, d.x - reach, d.y - reach, 2 * reach, 2 * reach);
  } else if (look === "outlined") {
    // a rim of the ground round the mark: touching pages stay apart, links stop short of them
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r * (markArt(markSet(), mark, type)?.reach ?? 1.1) + 1.6 / scale, 0, 2 * Math.PI);
    ctx.fillStyle = d.ground ?? d.background;
    ctx.fill();
  }
  drawMark(ctx, mark, d.x, d.y, d.r, d.color, d.background, d.font, d.initials, type, d.glyph ?? true);
  if (mark === "source" && d.glyph) drawSourceGlyph(ctx, type, d.x, d.y, d.r);
  ctx.globalAlpha = 1;
}
