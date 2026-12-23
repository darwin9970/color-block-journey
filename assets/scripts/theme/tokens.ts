import type { Color } from '../core/types';

export interface ColorSwatch {
  readonly main: string;
  readonly light: string;
  readonly dark: string;
  readonly border?: string;
}

export const COLOR_KEYS: readonly Color[] = [
  'pink',
  'mint',
  'butter',
  'lav',
  'sky',
  'cream',
] as const;

export const PALETTE = {
  paper: '#F7F2EA',
  paperAlt: '#FBF6EE',
  paperDim: '#EFE7DA',
  boardBg: '#FAF7F2',
  card: '#FFFCF7',
  cardAlt: '#FFFDF9',
  ink: '#2B2724',
  ink2: '#5B524A',
  ink3: '#8C8279',
  line: '#E4DACE',
  lineStrong: '#D8CBBA',
  gridLine: '#EFE6DA',
  starEmpty: '#E9E0D2',
  pauseMask: '#2B2724',
  pauseMaskAlpha: 0.28,
  pauseMaskRgba: 'rgba(43, 39, 36, 0.28)',
  anchor: '#D98289',
  knotFill: '#FFFCF7',
  knotStroke: '#C9525F',
  white: '#FFFFFF',
  colors: {
    pink: {
      main: '#E59AA9',
      light: '#FBE6EA',
      dark: '#A85463',
    },
    mint: {
      main: '#8FC7B1',
      light: '#E4F2EC',
      dark: '#437A66',
    },
    butter: {
      main: '#EFC873',
      light: '#FBF0D8',
      dark: '#8C6A1E',
    },
    lav: {
      main: '#B4A6DE',
      light: '#EEE9FA',
      dark: '#6B5CA5',
    },
    sky: {
      main: '#93B9DF',
      light: '#E6F0FA',
      dark: '#456E96',
    },
    cream: {
      main: '#F5EBDC',
      light: '#FBF6EE',
      dark: '#8C8279',
      border: '#D8CBBA',
    },
  } satisfies Record<Color, ColorSwatch>,
} as const;

export const TYPOGRAPHY = {
  serif: 'Noto Serif SC',
  sans: 'Noto Sans SC',
  mono: 'JetBrains Mono',
  useSystemFont: true,
  fallbackStacks: {
    serif: ['Noto Serif SC', 'Songti SC', 'SimSun', 'serif'] as readonly string[],
    sans: [
      'Noto Sans SC',
      'PingFang SC',
      'Hiragino Sans GB',
      'Microsoft YaHei',
      'system-ui',
      '-apple-system',
      'sans-serif',
    ] as readonly string[],
    mono: ['JetBrains Mono', 'SFMono-Regular', 'Consolas', 'monospace'] as readonly string[],
  },
  sizes: {
    pageTitle: 24,
    sectionTitle: 15,
    body: 13,
    secondary: 10.5,
    footnote: 9,
  },
  weights: {
    title: 700,
    hero: 900,
    regular: 400,
    medium: 500,
  },
} as const;

export const RADII = {
  button: 12,
  card: 16,
  block: 7,
  slot: 7,
} as const;

export const STROKES = {
  uiLine: 1,
  blockOutline: 2,
  icon: 1.6,
  yarnMain: 5,
  yarnDoubleMain: 7,
  yarnHighlight: 2,
  yarnHighlightAlpha: 0.3,
  yarnHighlightOffset: -1,
  yarnBendRadius: 12,
  yarnEndCount: 3,
  yarnEndMinPx: 6,
  yarnEndMaxPx: 9,
  knotStroke: 2,
} as const;

export const SHADOW = {
  offsetX: 0,
  offsetY: 6,
  blur: 18,
  alpha: 0.1,
  color: 'rgba(90, 70, 50, 0.10)',
  hex: '#5A4632',
} as const;

export const LIGHTING = {
  orthoAngleDeg: 90,
  lightAngleDeg: 45,
} as const;

export const TOUCH = {
  minTouchTargetPt: 44,
  minElementGapPt: 8,
  dragHitPadPt: 8,
  minBoardSizePt: 220,
  boardMarginPt: 12,
} as const;

export const MOTION = {
  untangleSec: 0.45,
  untangleEasing: 'backOut',
  untangleBounce: 0.06,
  placeSec: 0.55,
  placeEasing: 'cubicOut',
  placeScaleKeyframes: [1.0, 0.85, 1.0] as readonly [number, number, number],
  placeExtrudedEnds: 6,
  rejectShakeSec: 0.28,
  rejectEasing: 'quadOut',
  rejectShakePx: 3,
  rejectShakeCount: 2,
  weaveSec: 1.2,
  weaveEasing: 'sineInOut',
  pageSwitchSec: 0.3,
  pageSwitchEasing: 'cubicInOut',
  pageSwitchOffsetY: 12,
  buttonPressSec: 0.12,
  buttonPressScale: 0.96,
  buttonPressDarken: 0.06,
  antApproachSec: 0.25,
  antApproachEasing: 'cubicOut',
  levelEnterSec: 0.6,
  levelEnterEasing: 'cubicOut',
  starPopSec: 0.3,
  starPopEasing: 'backOut',
  starStaggerMs: 250,
  tutorialKnotZoomSec: 0.4,
  tutorialKnotZoomScale: 1.15,
  tutorialAntDemoSec: 0.6,
  hintCooldownSec: 0.4,
  idleHintSec: 40,
  stuckHintSec: 300,
  dragThresholdPx: 6,
  dragLag: 0.08,
  yarnSpringStiffness: 0.35,
  slotDropRadius: 0.4,
  bgmDuckDb: -6,
  bgmDuckGain: 0.501187,
  hapticLightMs: 20,
} as const;

export type ColorblindShapeId =
  | 'circle'
  | 'triangle'
  | 'square'
  | 'diamond'
  | 'star'
  | 'cross';

export interface ColorblindShapeSpec {
  readonly color: Color;
  readonly shape: ColorblindShapeId;
  readonly label: string;
  readonly symbol: string;
  readonly strokeWidthRatio: number;
}

export const COLORBLIND_SHAPES: Readonly<Record<Color, ColorblindShapeSpec>> = {
  pink: {
    color: 'pink',
    shape: 'circle',
    label: '圆',
    symbol: '○',
    strokeWidthRatio: 0.12,
  },
  mint: {
    color: 'mint',
    shape: 'triangle',
    label: '三角',
    symbol: '△',
    strokeWidthRatio: 0.12,
  },
  butter: {
    color: 'butter',
    shape: 'square',
    label: '方块',
    symbol: '□',
    strokeWidthRatio: 0.12,
  },
  lav: {
    color: 'lav',
    shape: 'diamond',
    label: '菱形',
    symbol: '◇',
    strokeWidthRatio: 0.12,
  },
  sky: {
    color: 'sky',
    shape: 'star',
    label: '星形',
    symbol: '☆',
    strokeWidthRatio: 0.12,
  },
  cream: {
    color: 'cream',
    shape: 'cross',
    label: '十字',
    symbol: '+',
    strokeWidthRatio: 0.14,
  },
} as const;

export function hashStringSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 1 : h;
}

/** Deterministic Mulberry32 PRNG returning values in [0, 1). */
export function seededRandom(seed: number | string): () => number {
  let a = (typeof seed === 'string' ? hashStringSeed(seed) : seed) >>> 0;
  if (a === 0) a = 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface YarnEndWhisker {
  readonly angleRad: number;
  readonly lengthPx: number;
  readonly curveRad: number;
}

export function generateSeededYarnEnds(
  seedKey: string,
  count: number = STROKES.yarnEndCount
): YarnEndWhisker[] {
  const rng = seededRandom(seedKey);
  const ends: YarnEndWhisker[] = [];
  const baseStep = (Math.PI * 2) / Math.max(1, count);
  const startAngle = rng() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const jitter = (rng() - 0.5) * 0.7;
    const angleRad = startAngle + i * baseStep + jitter;
    const lengthPx =
      STROKES.yarnEndMinPx +
      rng() * (STROKES.yarnEndMaxPx - STROKES.yarnEndMinPx);
    const curveRad = (rng() - 0.5) * 0.65;
    ends.push({ angleRad, lengthPx, curveRad });
  }
  return ends;
}

export function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace(/^#/, '');
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return [r, g, b];
}

export function darkenHex(hex: string, ratio: number): string {
  const [r, g, b] = hexToRgb(hex);
  const factor = Math.max(0, Math.min(1, 1 - ratio));
  const toHex = (n: number): string => {
    const h = Math.round(n * factor).toString(16).toUpperCase();
    return h.length < 2 ? `0${h}` : h;
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}
