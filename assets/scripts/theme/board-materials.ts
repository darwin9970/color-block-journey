import { hashStringSeed, PALETTE, RADII, seededRandom, STROKES } from './tokens';
import type { ColorSwatch } from './tokens';

export interface Point {
  readonly x: number;
  readonly y: number;
}

interface Span {
  readonly from: Point;
  readonly to: Point;
  readonly control?: Point;
}

export interface MaterialStroke {
  readonly spans: readonly Span[];
  readonly color: string;
  readonly width: number;
  readonly alpha: number;
}

interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
}

export function traceMaterialPath(
  sink: PathSink,
  spans: readonly Span[],
  x = 0,
  y = 0,
  ySign = 1,
  scale = 1
): void {
  let previous: Point | undefined;
  for (const { from, to, control } of spans) {
    if (from !== previous) sink.moveTo(x + scale * from.x, y + ySign * scale * from.y);
    if (control) {
      sink.quadraticCurveTo(
        x + scale * control.x, y + ySign * scale * control.y,
        x + scale * to.x, y + ySign * scale * to.y
      );
    } else {
      sink.lineTo(x + scale * to.x, y + ySign * scale * to.y);
    }
    previous = to;
  }
}

function mix(from: Point, to: Point, t: number): Point {
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

export const FELT_CONTACT_SHADOW = [
  { x: 0.65, y: 1.7, alpha: 0.085 },
  { x: 0.25, y: 0.9, alpha: 0.14 },
] as const;

export interface FeltMaterial {
  readonly outline: readonly Span[];
  readonly fibers: readonly MaterialStroke[];
  readonly edge: MaterialStroke;
}

let feltSize = 0;
const feltByColor = new Map<string, FeltMaterial>();

export function getFeltMaterial(size: number, fill: string, dark: string): FeltMaterial {
  if (size !== feltSize) {
    feltByColor.clear();
    feltSize = size;
  }
  const cached = feltByColor.get(fill);
  if (cached) return cached;

  const rng = seededRandom(`felt:${fill}`);
  const half = size / 2;
  const radius = Math.min(RADII.block, size * 0.25);
  const flat = half - radius;
  const sideSamples = Math.max(2, Math.ceil(2 * flat / 2.8));
  const edgePoints: Point[] = [];
  const lightEdge: Span[] = [];
  const darkEdge: Span[] = [];

  // Start with a rounded square and vary the cut along its outward normal.
  for (let side = 0; side < 4; side++) {
    const c = [1, 0, -1, 0][side];
    const s = [0, 1, 0, -1][side];
    for (let i = 0; i < sideSamples + 5; i++) {
      const angle = -Math.PI / 2 + Math.max(0, i - sideSamples) * Math.PI / 10;
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      const jitter = (rng() - 0.52) * 0.9;
      const px = i < sideSamples ? -flat + 2 * flat * i / sideSamples : flat;
      const baseX = px + (radius + jitter) * nx;
      const baseY = -flat + (radius + jitter) * ny;
      const x = c * baseX - s * baseY;
      const y = s * baseX + c * baseY;
      const normalX = c * nx - s * ny;
      const normalY = s * nx + c * ny;
      edgePoints.push({ x, y });

      if (rng() < 0.3) continue;
      const reach = 0.45 + rng() * 0.4;
      const drift = (rng() - 0.5) * 1.25;
      const edgeFiber = {
        from: { x: x - normalX * 0.65, y: y - normalY * 0.65 },
        to: { x: x + normalX * reach - normalY * drift, y: y + normalY * reach + normalX * drift },
      };
      (rng() < 0.78 ? darkEdge : lightEdge).push(edgeFiber);
    }
  }

  const outline: Span[] = [];
  let from = mix(edgePoints[edgePoints.length - 1], edgePoints[0], 0.5);
  const start = from;
  edgePoints.forEach((control, i) => {
    const to = i === edgePoints.length - 1 ? start : mix(control, edgePoints[i + 1], 0.5);
    outline.push({ from, to, control });
    from = to;
  });

  const lightFibers: Span[] = [];
  const darkFibers: Span[] = [];
  const paleFibers: Span[] = [];
  const inside = ({ x, y }: Point): boolean =>
    Math.hypot(Math.max(0, Math.abs(x) - flat), Math.max(0, Math.abs(y) - flat)) < radius - 0.7;
  const attempts = Math.min(2400, Math.ceil(size * size / 3.8));
  for (let i = 0; i < attempts; i++) {
    const x = (rng() - 0.5) * size;
    const y = (rng() - 0.5) * size;
    const angle = rng() * Math.PI * 2;
    const length = 0.65 + 3.05 * rng() ** 1.5;
    const dx = Math.cos(angle) * length;
    const dy = Math.sin(angle) * length;
    const turn = rng() - 0.5;
    const fiber = {
      from: { x, y },
      control: { x: x + dx * 0.5 - dy * turn, y: y + dy * 0.5 + dx * turn },
      to: { x: x + dx, y: y + dy },
    };
    if (!inside(fiber.from) || !inside(fiber.control) || !inside(fiber.to)) continue;
    const shade = rng();
    (shade < 0.42 ? darkFibers : shade < 0.77 ? paleFibers : lightFibers).push(fiber);
  }

  const material = {
    outline,
    edge: { spans: outline, color: dark, width: 0.85, alpha: 0.23 },
    fibers: [
      { spans: darkFibers, color: dark, width: 0.54, alpha: 0.31 },
      { spans: paleFibers, color: PALETTE.white, width: 0.59, alpha: 0.23 },
      { spans: lightFibers, color: PALETTE.card, width: 0.66, alpha: 0.37 },
      { spans: darkEdge, color: dark, width: 0.52, alpha: 0.48 },
      { spans: lightEdge, color: PALETTE.card, width: 0.52, alpha: 0.45 },
    ],
  };
  feltByColor.set(fill, material);
  return material;
}

export interface YarnVertex extends Point {
  readonly blockId?: string;
}

interface YarnMaterial {
  readonly path: readonly Span[];
  readonly twistLight: readonly Span[];
  readonly twistDark: readonly Span[];
  readonly ends: readonly Span[];
}

function roundedYarnPath(pts: readonly Point[]): Span[] {
  if (pts.length < 2) return [];
  const path: Span[] = [];
  let from = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const lenIn = Math.hypot(prev.x - curr.x, prev.y - curr.y);
    const lenOut = Math.hypot(next.x - curr.x, next.y - curr.y);
    const r = Math.min(STROKES.yarnBendRadius, lenIn * 0.5, lenOut * 0.5);
    const entry = mix(curr, prev, r / lenIn);
    const exit = mix(curr, next, r / lenOut);
    path.push({ from, to: entry }, { from: entry, to: exit, control: curr });
    from = exit;
  }
  path.push({ from, to: pts[pts.length - 1] });
  return path;
}

function addYarnEnds(
  ends: Span[],
  threadId: string,
  blockId: string,
  from: Point,
  to: Point,
  half: number,
  width: number
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const contact = half / Math.max(Math.abs(ux), Math.abs(uy));
  if (len < contact + 2) return;

  const seed = hashStringSeed(`yarn-end:${threadId}:${blockId}`);
  const count = 2 + seed % 2;
  const point = (along: number, across: number): Point => ({
    x: from.x + along * ux - across * uy,
    y: from.y + along * uy + across * ux,
  });
  for (let i = 0; i < count; i++) {
    const spread = 2 * i / (count - 1) - 1;
    const length = Math.min(len - contact, 2.9 + (seed >>> (i * 5) & 7) * 0.28);
    const side = spread * (width * 0.68 + 0.8);
    ends.push({
      from: point(contact - 0.7, spread * 0.8),
      control: point(contact + length * 0.42, side * 0.6),
      to: point(contact + length, side),
    });
  }
}

export function getYarnMaterial(
  vertices: readonly YarnVertex[],
  threadId: string,
  blockHalf: number,
  width: number
): YarnMaterial {
  const points: Point[] = [];
  const contactIndices: { index: number; blockId: string }[] = [];
  for (const point of vertices) {
    const prev = points[points.length - 1];
    if (!prev || Math.hypot(point.x - prev.x, point.y - prev.y) > 1e-3) points.push(point);
    if (point.blockId) contactIndices.push({ index: points.length - 1, blockId: point.blockId });
  }

  const path = roundedYarnPath(points);
  const twistLight: Span[] = [];
  const twistDark: Span[] = [];
  const ends: Span[] = [];

  for (const { index, blockId } of contactIndices) {
    const here = points[index];
    const prev = points[index - 1];
    const next = points[index + 1];
    if (prev) addYarnEnds(ends, threadId, blockId, here, prev, blockHalf, width);
    if (next && (!prev || Math.cos(
      Math.atan2(next.y - here.y, next.x - here.x) - Math.atan2(prev.y - here.y, prev.x - here.x)
    ) < Math.cos(0.06))) {
      addYarnEnds(ends, threadId, blockId, here, next, blockHalf, width);
    }
  }

  const pitch = width * 0.96;
  let pending = pitch * 0.45;
  const addTwists = (from: Point, to: Point): void => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const ux = dx / len;
    const uy = dy / len;
    for (; pending <= len; pending += pitch) {
      const x = from.x + ux * pending;
      const y = from.y + uy * pending;
      const point = (along: number, across: number): Point => ({
        x: x + ux * along - uy * across,
        y: y + uy * along + ux * across,
      });
      twistDark.push({ from: point(-width * 0.28, -width * 0.32), to: point(width * 0.23, width * 0.32) });
      twistLight.push({ from: point(-width * 0.11, -width * 0.30), to: point(width * 0.40, width * 0.30) });
    }
    pending -= len;
  };

  for (const { from, to, control } of path) {
    if (!control) {
      addTwists(from, to);
      continue;
    }
    // The same phase runs from straight segments into short samples of each quadratic.
    let last = from;
    for (let step = 1; step <= 8; step++) {
      const t = step / 8;
      const point = mix(mix(from, control, t), mix(control, to, t), t);
      addTwists(last, point);
      last = point;
    }
  }

  return { path, twistLight, twistDark, ends };
}

export function yarnStrokes(
  material: YarnMaterial,
  swatch: ColorSwatch,
  width: number,
  locked: boolean
): ReadonlyArray<MaterialStroke & Point> {
  const { path, twistLight, twistDark, ends } = material;
  const alpha = locked ? 165 / 255 : 1;
  const main = locked ? swatch.dark : swatch.main;
  return [
    { spans: path, color: PALETTE.ink, width: width + 0.65, alpha: 0.12, x: 0.25, y: 0.85 },
    { spans: path, color: main, width, alpha, x: 0, y: 0 },
    { spans: path, color: swatch.light, width: STROKES.yarnHighlight, alpha: 0.42 * alpha, x: -0.8, y: -0.85 },
    { spans: path, color: swatch.light, width: width * 0.18, alpha: 0.21 * alpha, x: 0.85, y: 0.7 },
    { spans: twistDark, color: locked ? PALETTE.ink : swatch.dark, width: 0.68, alpha: locked ? 0.29 : 0.45, x: 0, y: 0 },
    { spans: twistLight, color: swatch.light, width: 0.55, alpha: 0.33 * alpha, x: 0, y: 0 },
    { spans: ends, color: locked ? swatch.dark : main, width: 1.25, alpha, x: 0, y: 0 },
    { spans: ends, color: swatch.light, width: 0.55, alpha: 0.66 * alpha, x: -0.2, y: -0.25 },
  ];
}

const tie = { x: 0, y: 0 };
const leftBend = { x: -0.79, y: -0.22 };
const rightBend = { x: 0.85, y: 0.04 };
const knotLoops: Span[] = [
  { from: { x: -0.39, y: 0.76 }, control: { x: -0.1, y: 0.40 }, to: tie },
  { from: tie, control: { x: -0.57, y: -0.88 }, to: leftBend },
  { from: leftBend, control: { x: -0.93, y: 0.30 }, to: { x: 0.12, y: 0.06 } },
  { from: { x: -0.10, y: 0.01 }, control: { x: 0.47, y: -0.62 }, to: rightBend },
  { from: rightBend, control: { x: 0.8, y: 0.51 }, to: tie },
  { from: tie, control: { x: 0.17, y: 0.37 }, to: { x: 0.42, y: 0.63 } },
];
const knotWrap: Span[] = [
  { from: { x: 0.12, y: -0.23 }, control: { x: -0.16, y: -0.03 }, to: { x: 0.03, y: 0.24 } },
];

export function knotStrokes(radius: number): ReadonlyArray<MaterialStroke & Point> {
  const scale = (p: Point): Point => ({ x: p.x * radius, y: p.y * radius });
  const scaleSpans = (spans: readonly Span[]): Span[] => {
    let previous: Span | undefined;
    let last: Span | undefined;
    return spans.map((span) => {
      const result = {
        from: (previous?.to === span.from ? last?.to : undefined) ?? scale(span.from),
        to: scale(span.to),
        control: span.control ? scale(span.control) : undefined,
      };
      previous = span;
      last = result;
      return result;
    });
  };
  const loops = scaleSpans(knotLoops);
  const wrap = scaleSpans(knotWrap);
  const dark = PALETTE.colors.pink.dark;
  return [
    { spans: loops, color: dark, width: radius * 0.42, alpha: 1, x: 0, y: 0.45 },
    { spans: loops, color: PALETTE.knotStroke, width: radius * 0.34, alpha: 1, x: 0, y: 0 },
    { spans: loops, color: PALETTE.anchor, width: radius * 0.15, alpha: 0.86, x: -0.18, y: -0.34 },
    { spans: wrap, color: dark, width: radius * 0.43, alpha: 1, x: 0, y: 0.25 },
    { spans: wrap, color: PALETTE.anchor, width: radius * 0.28, alpha: 1, x: 0, y: 0 },
    { spans: wrap, color: PALETTE.colors.pink.light, width: radius * 0.1, alpha: 0.6, x: -0.23, y: -0.30 },
  ];
}
