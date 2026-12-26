import { withAlpha, type CanvasColors } from "../canvasTheme";
import type { Arrange, Guide } from "./layouts";

/** Label sizes in screen px: a theme's name, an axis word (a year, a column), a section word. */
const PX = { region: 13, axis: 12, small: 10.5 } as const;
const WEIGHT = { region: 700, axis: 600, small: 500 } as const;

/**
 * How much of the usual opacity the links rest at in each arrangement: where position already says what belongs
 * together (a column, a lane, a slice) the links are a faint trace, and a hovered or selected page still lights its own.
 */
export const ARRANGE_EDGE: Readonly<Record<Arrange, number>> = { web: 1, islands: 0.45, hubs: 0.5, shelves: 0.03, timeline: 0.05, spiral: 0.04, wheel: 0.12, orbit: 0.75 };

/** Arrangements whose places already say everything: no standing page names (a hovered or selected page still names itself and its neighbours). */
export const ARRANGE_QUIET: ReadonlySet<Arrange> = new Set<Arrange>(["hubs", "shelves", "timeline", "spiral", "wheel"]);

/** Room (screen px) the guides need round the pages when the camera frames an arrangement: left, top, right, bottom. */
export const ARRANGE_AIR: Readonly<Record<Arrange, readonly [number, number, number, number]>> = {
  web: [0, 0, 0, 0],
  islands: [24, 30, 24, 16],
  hubs: [24, 30, 24, 16],
  spiral: [24, 24, 24, 16],
  shelves: [290, 34, 24, 16],
  timeline: [300, 40, 24, 16],
  wheel: [270, 36, 270, 36],
  orbit: [24, 30, 24, 16],
};

/**
 * The guides of an arrangement, under the pages: soft grounds and lanes in the group's colour, hairline rules and
 * rings, and the names. Names keep one size on screen at every zoom and stand on a halo of the ground, like page labels.
 */
export function drawGuides(ctx: CanvasRenderingContext2D, guides: readonly Guide[], scale: number, colors: CanvasColors, dark: boolean): void {
  if (!guides.length) return;
  ctx.save();
  ctx.globalAlpha = 1;
  const hair = 1 / scale;
  for (const g of guides) {
    if (g.kind === "blob") {
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, 2 * Math.PI);
      ctx.fillStyle = withAlpha(g.color, dark ? 0.13 : 0.1);
      ctx.fill();
      ctx.strokeStyle = withAlpha(g.color, dark ? 0.35 : 0.3);
      ctx.lineWidth = hair;
      ctx.stroke();
    } else if (g.kind === "band") {
      const r = Math.min(10 / scale, (g.y1 - g.y0) / 2);
      ctx.beginPath();
      ctx.roundRect(g.x0, g.y0, g.x1 - g.x0, g.y1 - g.y0, r);
      ctx.fillStyle = withAlpha(g.color, dark ? 0.09 : 0.07);
      ctx.fill();
    } else if (g.kind === "line") {
      ctx.beginPath();
      ctx.moveTo(g.x0, g.y0);
      ctx.lineTo(g.x1, g.y1);
      ctx.strokeStyle = withAlpha(colors.muted, 0.28);
      ctx.lineWidth = hair;
      ctx.stroke();
    } else if (g.kind === "path") {
      ctx.beginPath();
      for (let i = 0; i + 1 < g.points.length; i += 2) {
        if (i) ctx.lineTo(g.points[i]!, g.points[i + 1]!);
        else ctx.moveTo(g.points[i]!, g.points[i + 1]!);
      }
      ctx.strokeStyle = withAlpha(colors.muted, 0.3);
      ctx.lineWidth = hair;
      ctx.stroke();
    } else if (g.kind === "ring") {
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, 2 * Math.PI);
      ctx.strokeStyle = withAlpha(colors.muted, 0.22);
      ctx.lineWidth = hair;
      ctx.stroke();
    }
  }
  // the names last, over every ground and rule
  for (const g of guides) {
    if (g.kind !== "label") continue;
    const px = PX[g.size] / scale;
    const font = `${WEIGHT[g.size]} ${px}px ${colors.font}`;
    const subFont = `500 ${px * 0.88}px ${colors.font}`;
    const text = g.size === "small" ? g.text.toUpperCase() : g.text;
    ctx.font = font;
    const w = ctx.measureText(text).width;
    const gap = px * 0.45;
    const dot = g.color ? px * 0.34 : 0;
    const dotW = g.color ? 2 * dot + gap : 0;
    let subW = 0;
    if (g.sub) {
      ctx.font = subFont;
      subW = ctx.measureText(g.sub).width + gap;
    }
    const total = dotW + w + subW;
    // a word along a curve is drawn about its own place
    const turned = !!g.angle;
    if (turned) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle!);
    }
    const gx = turned ? 0 : g.x;
    const gy = turned ? 0 : g.y;
    const left = g.align === "center" ? gx - total / 2 : g.align === "right" ? gx - total : gx;
    ctx.textAlign = "left";
    ctx.textBaseline = g.baseline === "top" ? "top" : g.baseline === "bottom" ? "alphabetic" : "middle";
    const y = g.baseline === "bottom" ? gy - px * 0.2 : gy;
    const midY = g.baseline === "top" ? y + px * 0.5 : g.baseline === "bottom" ? y - px * 0.32 : y;
    if (g.color) {
      ctx.beginPath();
      ctx.arc(left + dot, midY, dot, 0, 2 * Math.PI);
      ctx.fillStyle = g.color;
      ctx.fill();
    }
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5 / scale;
    ctx.strokeStyle = colors.ground ?? colors.background;
    ctx.font = font;
    ctx.strokeText(text, left + dotW, y);
    ctx.fillStyle = g.size === "small" ? colors.muted : colors.text;
    ctx.fillText(text, left + dotW, y);
    if (g.sub) {
      ctx.font = subFont;
      ctx.strokeText(g.sub, left + dotW + w + gap, y);
      ctx.fillStyle = colors.muted;
      ctx.fillText(g.sub, left + dotW + w + gap, y);
    }
    if (turned) ctx.restore();
  }
  ctx.restore();
}
