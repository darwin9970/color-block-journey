import { cellKey } from '../assets/scripts/core/geometry';
import {
  calculateStars,
  canSummonAnt,
  isBlockFree,
  validateDrop,
} from '../assets/scripts/core/rules';
import { solveFromState } from '../assets/scripts/core/solver';
import { applyMove, createGameState, resetLevel, undoMove } from '../assets/scripts/core/state';
import type {
  Block,
  Cell,
  Color,
  Direction,
  GameState,
  LevelFile,
  MoveRejectReason,
  SolverMove,
} from '../assets/scripts/core/types';
import {
  FELT_CONTACT_SHADOW,
  getFeltMaterial,
  getYarnMaterial,
  knotStrokes,
  traceMaterialPath,
  yarnStrokes,
} from '../assets/scripts/theme/board-materials';
import type { MaterialStroke, YarnVertex } from '../assets/scripts/theme/board-materials';
import {
  COLORBLIND_SHAPES,
  ColorSwatch,
  generateSeededYarnEnds,
  MOTION,
  PALETTE,
  RADII,
  seededRandom,
  STROKES,
  TOUCH,
} from '../assets/scripts/theme/tokens';
import type { PreviewAudioController } from './audio';

export interface BoardLayoutMetrics {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly boardWidth: number;
  readonly boardHeight: number;
}

export type BoardDragPhase = 'IDLE' | 'DOWN' | 'DRAG' | 'VALIDATE';

export interface BoardControllerCallbacks {
  onStateChanged?: (state: GameState) => void;
  onMoveCommitted?: (state: GameState, unlockedStrands: string[]) => void;
  onMoveRejected?: (reason: MoveRejectReason) => void;
  onLevelWon?: (state: GameState, stars: 1 | 2 | 3, durationMs: number) => void;
  onKnotCreated?: (state: GameState) => void;
  onHintUsed?: (move: SolverMove) => void;
  onUserInteraction?: () => void;
}

interface Vec2 {
  x: number;
  y: number;
}

interface Particle {
  x: number;
  y: number;
  tx: number;
  ty: number;
  elapsed: number;
  duration: number;
  kind: 'thread' | 'mote' | 'sparkle';
  color: string;
  angleRad: number;
  curveRad: number;
  len: number;
}

interface BlockTween {
  kind: 'squeeze' | 'reject';
  originX: number;
  originY: number;
  elapsed: number;
  duration: number;
}

interface AntState {
  active: boolean;
  mode: 'walk' | 'carry' | 'idle';
  x: number;
  y: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  angleRad: number;
  opacity: number;
  approachElapsed: number;
  idleElapsed: number;
  animTimer: number;
  frameCursor: number;
}

export function calculateBoardMetrics(
  availableWidth: number,
  availableHeight: number,
  cols: number,
  rows: number
): BoardLayoutMetrics {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(1, rows);
  const usableW = Math.max(TOUCH.minBoardSizePt, availableWidth - TOUCH.boardMarginPt * 2);
  const usableH = Math.max(TOUCH.minBoardSizePt, availableHeight - TOUCH.boardMarginPt * 2);
  const cellSize = Math.floor(Math.min(usableW / safeCols, usableH / safeRows));
  const clampedCell = Math.max(
    Math.ceil(TOUCH.minBoardSizePt / Math.max(safeCols, safeRows)),
    cellSize
  );
  return {
    cols: safeCols,
    rows: safeRows,
    cellSize: clampedCell,
    boardWidth: clampedCell * safeCols,
    boardHeight: clampedCell * safeRows,
  };
}

export function gridToCanvas(col: number, row: number, m: BoardLayoutMetrics): Vec2 {
  return {
    x: (col + 0.5) * m.cellSize,
    y: (row + 0.5) * m.cellSize,
  };
}

export function canvasToGrid(lx: number, ly: number, m: BoardLayoutMetrics): { col: number; row: number } {
  return {
    col: lx / m.cellSize - 0.5,
    row: ly / m.cellSize - 0.5,
  };
}

function strokeMaterial(
  ctx: CanvasRenderingContext2D,
  pass: MaterialStroke,
  x: number,
  y: number
): void {
  if (pass.spans.length === 0) return;
  ctx.beginPath();
  traceMaterialPath(ctx, pass.spans, x, y);
  ctx.strokeStyle = pass.color;
  ctx.globalAlpha = pass.alpha;
  ctx.lineWidth = pass.width;
  ctx.stroke();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function drawColorblindShape2D(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: Color,
  strokeHex: string
): void {
  const spec = COLORBLIND_SHAPES[color];
  const r = size * 0.24;
  ctx.save();
  ctx.lineWidth = Math.max(1.6, size * spec.strokeWidthRatio * 0.55);
  ctx.strokeStyle = strokeHex;
  ctx.fillStyle = 'rgba(255, 252, 247, 0.84)';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (spec.shape) {
    case 'circle': {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'triangle': {
      const h = r * 1.15;
      ctx.beginPath();
      ctx.moveTo(cx, cy - h * 0.85);
      ctx.lineTo(cx - r, cy + h * 0.65);
      ctx.lineTo(cx + r, cy + h * 0.65);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'square': {
      const s = r * 1.65;
      roundRectPath(ctx, cx - s * 0.5, cy - s * 0.5, s, s, 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'diamond': {
      const d = r * 1.15;
      ctx.beginPath();
      ctx.moveTo(cx, cy - d);
      ctx.lineTo(cx + d, cy);
      ctx.lineTo(cx, cy + d);
      ctx.lineTo(cx - d, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'star': {
      const outer = r * 1.2;
      const inner = r * 0.52;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? outer : inner;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'cross': {
      const arm = r * 0.95;
      ctx.beginPath();
      ctx.moveTo(cx - arm, cy);
      ctx.lineTo(cx + arm, cy);
      ctx.moveTo(cx, cy - arm);
      ctx.lineTo(cx, cy + arm);
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function renderBoardSnapshotToContext(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  width: number,
  height: number,
  colorblindMode = false
): void {
  const cols = state.level.size[0];
  const rows = state.level.size[1];
  const cellSize = Math.floor(Math.min((width - 20) / cols, (height - 20) / rows));
  const bw = cellSize * cols;
  const bh = cellSize * rows;
  const ox = (width - bw) * 0.5;
  const oy = (height - bh) * 0.5;
  const metrics: BoardLayoutMetrics = {
    cols,
    rows,
    cellSize,
    boardWidth: bw,
    boardHeight: bh,
  };

  ctx.save();
  ctx.fillStyle = PALETTE.boardBg;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(ox, oy);

  // Grid lines
  ctx.strokeStyle = PALETTE.gridLine;
  ctx.lineWidth = STROKES.uiLine;
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    ctx.moveTo(c * cellSize, 0);
    ctx.lineTo(c * cellSize, bh);
  }
  for (let r = 0; r <= rows; r++) {
    ctx.moveTo(0, r * cellSize);
    ctx.lineTo(bw, r * cellSize);
  }
  ctx.stroke();

  // Slots
  for (const slot of state.slots) {
    const pos = gridToCanvas(slot.cell[0], slot.cell[1], metrics);
    const s = cellSize * 0.84;
    const sw: ColorSwatch = PALETTE.colors[slot.accepts];
    ctx.fillStyle = sw.light;
    roundRectPath(ctx, pos.x - s * 0.5, pos.y - s * 0.5, s, s, RADII.slot);
    ctx.fill();
    ctx.strokeStyle = sw.border ?? sw.main;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Threads
  const blockMap = new Map<string, Block>();
  for (const b of state.blocks) blockMap.set(b.id, b);

  for (const thread of state.level.threads) {
    const sw = PALETTE.colors[thread.color];
    const pts: Vec2[] = [];
    for (let i = 0; i < thread.through.length - 1; i++) {
      const fb = blockMap.get(thread.through[i]);
      const tb = blockMap.get(thread.through[i + 1]);
      if (!fb || !tb) continue;
      if (pts.length === 0) pts.push(gridToCanvas(fb.cell[0], fb.cell[1], metrics));
      const bends = thread.bends?.[i] ?? [];
      for (const b of bends) pts.push(gridToCanvas(b[0], b[1], metrics));
      pts.push(gridToCanvas(tb.cell[0], tb.cell[1], metrics));
    }
    if (pts.length >= 2) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = sw.main;
      ctx.lineWidth = thread.style === 'double' ? STROKES.yarnDoubleMain : STROKES.yarnMain;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Blocks
  for (const b of state.blocks) {
    const pos = gridToCanvas(b.cell[0], b.cell[1], metrics);
    const s = cellSize * 0.8;
    const half = s * 0.5;
    const r = Math.min(RADII.block, s * 0.25);
    ctx.fillStyle = b.type === 'anchor' ? PALETTE.anchor : PALETTE.colors[b.color].main;
    roundRectPath(ctx, pos.x - half, pos.y - half, s, s, r);
    ctx.fill();
    ctx.strokeStyle = PALETTE.white;
    ctx.lineWidth = STROKES.blockOutline;
    ctx.stroke();
    if (colorblindMode) {
      drawColorblindShape2D(ctx, pos.x, pos.y, s, b.color, PALETTE.colors[b.color].dark);
    }
  }
  ctx.restore();
}

export class PreviewBoardController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly audio: PreviewAudioController;
  private callbacks: BoardControllerCallbacks;

  private gameState: GameState | null = null;
  private metrics: BoardLayoutMetrics | null = null;
  private colorblindMode = false;

  private dragPhase: BoardDragPhase = 'IDLE';
  private activeTouchId: number | null = null;
  private activeBlockId: string | null = null;
  private linkedGroupIds: string[] = [];
  private pointerStart: Vec2 = { x: 0, y: 0 };
  private pointerOffset: Vec2 = { x: 0, y: 0 };
  private dragTarget: Vec2 = { x: 0, y: 0 };
  private dragCurrent: Vec2 = { x: 0, y: 0 };
  private dragPrevFrame: Vec2 = { x: 0, y: 0 };
  private activeBlockOrigin: Vec2 = { x: 0, y: 0 };
  private lastTouchTimestamp = 0;

  private lastHintAtMs = -10000;
  private activeHint: SolverMove | null = null;
  private l04DashedGuideActive = false;

  private readonly blockVisualPos = new Map<string, Vec2>();
  private readonly springPos = new Map<string, Vec2>();
  private readonly blockTweens = new Map<string, BlockTween>();
  private readonly strandBounce = new Map<string, number>();
  private readonly slotShake = new Map<string, number>();
  private readonly onewayBlink = new Map<string, number>();
  private readonly particles: Particle[] = [];

  private antImg: HTMLImageElement | null = null;
  private antImgLoaded = false;
  private ant: AntState = {
    active: false,
    mode: 'idle',
    x: 0,
    y: 0,
    startX: 0,
    startY: 0,
    targetX: 0,
    targetY: 0,
    angleRad: 0,
    opacity: 0,
    approachElapsed: 0,
    idleElapsed: 0,
    animTimer: 0,
    frameCursor: 0,
  };
  private l09DemoTimer = 0;
  private l09DemoActive = false;

  private knotTimeSec = 0;
  private lastRafMs = 0;
  private rafId: number | null = null;
  private dpr = 1;
  private boardSurface: HTMLCanvasElement | null = null;
  private readonly feltFaces = new Map<string, { canvas: HTMLCanvasElement; outline: Path2D }>();
  private readonly strandMaterials = new Map<string, {
    vertices: YarnVertex[];
    material: ReturnType<typeof getYarnMaterial>;
  }>();

  constructor(
    canvas: HTMLCanvasElement,
    audio: PreviewAudioController,
    callbacks: BoardControllerCallbacks = {}
  ) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = context;
    this.audio = audio;
    this.callbacks = callbacks;

    this.loadAntSpritesheet();
    this.bindInputEvents();
    this.startLoop();
  }

  get state(): GameState | null {
    return this.gameState;
  }

  get layoutMetrics(): BoardLayoutMetrics | null {
    return this.metrics;
  }

  setColorblindMode(enabled: boolean): void {
    this.colorblindMode = enabled;
    this.render();
  }

  setCallbacks(callbacks: BoardControllerCallbacks): void {
    this.callbacks = callbacks;
  }

  resize(availableWidth: number, availableHeight: number): void {
    if (!this.gameState) return;
    const cols = this.gameState.level.size[0];
    const rows = this.gameState.level.size[1];
    this.metrics = calculateBoardMetrics(availableWidth, availableHeight, cols, rows);
    this.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    this.boardSurface = null;
    this.feltFaces.clear();
    this.strandMaterials.clear();

    this.canvas.setAttribute('data-cols', String(cols));
    this.canvas.setAttribute('data-rows', String(rows));
    this.canvas.style.width = `${this.metrics.boardWidth}px`;
    this.canvas.style.height = `${this.metrics.boardHeight}px`;
    this.canvas.width = Math.round(this.metrics.boardWidth * this.dpr);
    this.canvas.height = Math.round(this.metrics.boardHeight * this.dpr);

    this.syncBlockPositions(true);
    this.render();
  }

  loadLevel(
    level: LevelFile,
    availableWidth: number,
    availableHeight: number,
    restoredState?: GameState | null,
    showL09Demo = false
  ): GameState {
    this.cancelDragOnHide();
    this.clearTransientFx();
    this.activeHint = null;
    this.l04DashedGuideActive = level.tutorial === 'L04';
    this.gameState = restoredState ?? createGameState(level, Date.now());
    this.resize(availableWidth, availableHeight);
    this.syncBlockPositions(true);

    if (showL09Demo && level.tutorial === 'L09' && this.metrics) {
      const b0 = this.gameState.blocks[0];
      if (b0) {
        const p = gridToCanvas(b0.cell[0], b0.cell[1], this.metrics);
        this.summonAnt(p.x, p.y, 1, 0, true);
      }
    }

    this.render();
    this.callbacks.onStateChanged?.(this.gameState);
    return this.gameState;
  }

  undo(): boolean {
    if (!this.gameState || !this.metrics) return false;
    this.cancelDragOnHide();
    this.clearTransientFx();
    const { state: prevState, undone } = undoMove(this.gameState);
    if (!undone) return false;

    this.gameState = prevState;
    this.activeHint = null;
    this.syncBlockPositions(false);
    this.audio.playSfx('ui_click');
    this.render();
    this.callbacks.onStateChanged?.(this.gameState);
    return true;
  }

  reset(): boolean {
    if (!this.gameState || !this.metrics) return false;
    this.cancelDragOnHide();
    this.clearTransientFx();
    this.gameState = resetLevel(this.gameState, Date.now());
    this.activeHint = null;
    this.l04DashedGuideActive = this.gameState.level.tutorial === 'L04';
    this.syncBlockPositions(true);
    this.audio.playSfx('ui_click');
    this.render();
    this.callbacks.onStateChanged?.(this.gameState);
    return true;
  }

  requestHint(): { accepted: boolean; move: SolverMove | null } {
    if (!this.gameState || !this.metrics) {
      return { accepted: false, move: null };
    }
    const now = Date.now();
    if (now - this.lastHintAtMs < MOTION.hintCooldownSec * 1000) {
      return { accepted: false, move: null };
    }
    this.lastHintAtMs = now;

    const solved = solveFromState(this.gameState, { timeoutMs: 2500 });
    this.activeHint = solved.nextHintMove;
    this.audio.playSfx('ui_click');
    if (solved.nextHintMove) {
      this.callbacks.onHintUsed?.(solved.nextHintMove);
    }
    this.render();
    return { accepted: true, move: solved.nextHintMove };
  }

  isHintInCooldown(): boolean {
    return Date.now() - this.lastHintAtMs < MOTION.hintCooldownSec * 1000;
  }

  clearHint(): void {
    this.activeHint = null;
    this.render();
  }

  cancelDragOnHide(): void {
    if (this.dragPhase !== 'IDLE' && this.gameState && this.metrics && this.activeBlockId) {
      const ids = [this.activeBlockId, ...this.linkedGroupIds];
      for (const id of ids) {
        const b = this.findBlock(id);
        if (b) {
          const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
          this.blockVisualPos.set(id, { ...p });
          this.springPos.set(id, { ...p });
        }
      }
    }
    this.audio.stopDragRustle();
    this.ant.active = false;
    this.l09DemoActive = false;
    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';
    this.render();
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindInputEvents();
  }

  private clearTransientFx(): void {
    this.blockTweens.clear();
    this.strandBounce.clear();
    this.slotShake.clear();
    this.onewayBlink.clear();
    this.particles.length = 0;
    this.ant.active = false;
    this.l09DemoActive = false;
  }

  private loadAntSpritesheet(): void {
    const img = new Image();
    img.onload = () => {
      this.antImgLoaded = img.naturalWidth > 0;
      this.render();
    };
    img.onerror = () => {
      this.antImgLoaded = false;
    };
    img.src = '/assets/boot/textures/ant_spritesheet.png';
    this.antImg = img;
  }

  private syncBlockPositions(snapSprings: boolean): void {
    if (!this.gameState || !this.metrics) return;
    const activeIds = new Set<string>();
    for (const b of this.gameState.blocks) {
      activeIds.add(b.id);
      const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
      this.blockVisualPos.set(b.id, { ...p });
      if (snapSprings || !this.springPos.has(b.id)) {
        this.springPos.set(b.id, { ...p });
      }
    }
    for (const k of [...this.blockVisualPos.keys()]) {
      if (!activeIds.has(k)) this.blockVisualPos.delete(k);
    }
    for (const k of [...this.springPos.keys()]) {
      if (!activeIds.has(k)) this.springPos.delete(k);
    }
  }

  private toCanvasLocal(clientX: number, clientY: number): Vec2 | null {
    if (!this.metrics) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * this.metrics.boardWidth,
      y: ((clientY - rect.top) / rect.height) * this.metrics.boardHeight,
    };
  }

  private hitTestMovableBlock(lx: number, ly: number): Block | null {
    if (!this.gameState || !this.metrics) return null;
    const halfHit = this.metrics.cellSize * 0.4 + TOUCH.dragHitPadPt;
    for (let i = this.gameState.blocks.length - 1; i >= 0; i--) {
      const b = this.gameState.blocks[i];
      if (b.type === 'anchor' || b.placed) continue;
      const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
      if (Math.abs(lx - p.x) <= halfHit && Math.abs(ly - p.y) <= halfHit) {
        return b;
      }
    }
    return null;
  }

  private clampDragPosition(lx: number, ly: number): Vec2 {
    if (!this.metrics) return { x: lx, y: ly };
    const halfCell = this.metrics.cellSize * 0.5;
    return {
      x: Math.max(halfCell, Math.min(this.metrics.boardWidth - halfCell, lx)),
      y: Math.max(halfCell, Math.min(this.metrics.boardHeight - halfCell, ly)),
    };
  }

  private findBlock(id: string): Block | undefined {
    return this.gameState?.blocks.find((b) => b.id === id);
  }

  private readonly onTouchStart = (e: TouchEvent): void => {
    this.lastTouchTimestamp = Date.now();
    e.preventDefault();
    if (this.activeTouchId !== null) return;
    const t = e.changedTouches[0];
    if (!t) return;
    this.handlePointerDown(t.identifier, t.clientX, t.clientY);
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (this.activeTouchId === null || this.activeTouchId === -1) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.activeTouchId) {
        e.preventDefault();
        this.handlePointerMove(t.identifier, t.clientX, t.clientY);
        return;
      }
    }
  };

  private readonly onTouchEnd = (e: TouchEvent): void => {
    this.lastTouchTimestamp = Date.now();
    if (this.activeTouchId === null || this.activeTouchId === -1) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === this.activeTouchId) {
        e.preventDefault();
        this.handlePointerMove(t.identifier, t.clientX, t.clientY);
        this.handlePointerUp(t.identifier);
        return;
      }
    }
  };

  private readonly onTouchCancel = (e: TouchEvent): void => {
    if (this.activeTouchId === null || this.activeTouchId === -1) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === this.activeTouchId) {
        this.cancelDragOnHide();
        return;
      }
    }
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (Date.now() - this.lastTouchTimestamp < 500) return;
    if (e.button !== 0 || this.activeTouchId !== null) return;
    this.handlePointerDown(-1, e.clientX, e.clientY);
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (this.activeTouchId !== -1) return;
    this.handlePointerMove(-1, e.clientX, e.clientY);
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (this.activeTouchId !== -1) return;
    this.handlePointerMove(-1, e.clientX, e.clientY);
    this.handlePointerUp(-1);
  };

  private bindInputEvents(): void {
    this.canvas.addEventListener('touchstart', this.onTouchStart, { passive: false });
    window.addEventListener('touchmove', this.onTouchMove, { passive: false });
    window.addEventListener('touchend', this.onTouchEnd, { passive: false });
    window.addEventListener('touchcancel', this.onTouchCancel, { passive: false });

    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  private unbindInputEvents(): void {
    this.canvas.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('touchcancel', this.onTouchCancel);

    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
  }

  private handlePointerDown(touchId: number, clientX: number, clientY: number): void {
    this.audio.unlockOnGesture();
    this.callbacks.onUserInteraction?.();

    if (this.activeTouchId !== null) return;
    if (!this.gameState || !this.metrics || this.gameState.won) return;

    const local = this.toCanvasLocal(clientX, clientY);
    if (!local) return;

    const hitBlock = this.hitTestMovableBlock(local.x, local.y);
    if (!hitBlock) return;

    this.blockTweens.clear();
    this.l09DemoActive = false;

    this.activeTouchId = touchId;
    this.activeBlockId = hitBlock.id;
    this.dragPhase = 'DOWN';
    this.pointerStart = { ...local };

    const origin = gridToCanvas(hitBlock.cell[0], hitBlock.cell[1], this.metrics);
    this.activeBlockOrigin = { ...origin };
    this.dragCurrent = { ...origin };
    this.dragPrevFrame = { ...origin };
    this.dragTarget = { ...origin };
    this.pointerOffset = { x: origin.x - local.x, y: origin.y - local.y };

    this.linkedGroupIds = [];
    if (hitBlock.type === 'linked' && hitBlock.linkGroup) {
      for (const b of this.gameState.blocks) {
        if (b.id !== hitBlock.id && b.type === 'linked' && b.linkGroup === hitBlock.linkGroup && !b.placed) {
          this.linkedGroupIds.push(b.id);
        }
      }
    }

    this.audio.playSfx('pickup');
    if (canSummonAnt(this.gameState, hitBlock.id)) {
      this.summonAnt(origin.x, origin.y, 1, 0, false);
    }
  }

  private handlePointerMove(touchId: number, clientX: number, clientY: number): void {
    if (touchId !== this.activeTouchId || !this.activeBlockId || !this.metrics || !this.gameState) {
      return;
    }
    const local = this.toCanvasLocal(clientX, clientY);
    if (!local) return;

    if (this.dragPhase === 'DOWN') {
      const dist = Math.hypot(local.x - this.pointerStart.x, local.y - this.pointerStart.y);
      if (dist <= MOTION.dragThresholdPx) return;
      this.dragPhase = 'DRAG';
      this.activeHint = null;
      this.audio.startDragRustle();
      if (canSummonAnt(this.gameState, this.activeBlockId)) {
        this.skipAntToCarry(
          this.dragCurrent.x,
          this.dragCurrent.y,
          local.x - this.pointerStart.x,
          local.y - this.pointerStart.y
        );
      }
    }

    if (this.dragPhase === 'DRAG') {
      const clamped = this.clampDragPosition(
        local.x + this.pointerOffset.x,
        local.y + this.pointerOffset.y
      );
      this.dragTarget = clamped;
    }
  }

  private handlePointerUp(touchId: number): void {
    if (touchId !== this.activeTouchId) return;
    this.finishDrag();
  }

  private finishDrag(): void {
    if (!this.gameState || !this.metrics || !this.activeBlockId) {
      this.cancelDragOnHide();
      return;
    }

    const blockId = this.activeBlockId;
    const wasDragging = this.dragPhase === 'DRAG';
    this.dragPhase = 'VALIDATE';
    this.audio.stopDragRustle();

    if (!wasDragging) {
      this.activeTouchId = null;
      this.activeBlockId = null;
      this.linkedGroupIds = [];
      this.dragPhase = 'IDLE';
      this.releaseAntToIdle();
      this.render();
      return;
    }

    const dropGrid = canvasToGrid(this.dragTarget.x, this.dragTarget.y, this.metrics);
    if (!Number.isFinite(dropGrid.col) || !Number.isFinite(dropGrid.row)) {
      this.rejectAndRebound(blockId, 'out_of_bounds');
      return;
    }

    const prevStrands = { ...this.gameState.strands };
    const prevKnotCount = this.gameState.knots.length;
    const validation = validateDrop(
      this.gameState,
      blockId,
      dropGrid.col,
      dropGrid.row,
      MOTION.slotDropRadius
    );

    if (!validation.valid) {
      if (validation.reason === 'same_cell') {
        const ids = [blockId, ...this.linkedGroupIds];
        for (const id of ids) {
          const b = this.findBlock(id);
          if (b) {
            const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
            this.blockVisualPos.set(id, { ...p });
            this.springPos.set(id, { ...p });
          }
        }
        this.releaseAntToIdle();
        this.activeTouchId = null;
        this.activeBlockId = null;
        this.linkedGroupIds = [];
        this.dragPhase = 'IDLE';
        this.render();
        return;
      }
      this.rejectAndRebound(blockId, validation.reason, validation.blockedCell, validation.targetCell);
      return;
    }

    const { state: nextState, moveRecord } = applyMove(
      this.gameState,
      blockId,
      validation.targetCell
    );
    this.gameState = nextState;
    this.l04DashedGuideActive = false;

    const unlockedStrands: string[] = [];
    for (const sid of Object.keys(this.gameState.strands)) {
      if (prevStrands[sid] === 'locked' && this.gameState.strands[sid] === 'free') {
        unlockedStrands.push(sid);
        this.strandBounce.set(sid, 0);
      }
    }

    this.syncBlockPositions(false);

    const placedBlockIds: string[] = [];
    if (moveRecord?.placed) {
      placedBlockIds.push(blockId);
    }
    if (moveRecord?.linkedWith) {
      for (const lm of moveRecord.linkedWith) {
        if (lm.placed) {
          placedBlockIds.push(lm.blockId);
        }
      }
    }

    if (placedBlockIds.length > 0) {
      for (const pid of placedBlockIds) {
        const placedBlock = this.findBlock(pid);
        if (placedBlock) {
          const p = gridToCanvas(placedBlock.cell[0], placedBlock.cell[1], this.metrics);
          this.blockTweens.set(pid, {
            kind: 'squeeze',
            originX: p.x,
            originY: p.y,
            elapsed: 0,
            duration: MOTION.placeSec,
          });
          this.spawnPlacementBurst(p.x, p.y, placedBlock.color);
        }
      }
      this.audio.playSfx('place');
      this.audio.triggerHapticLight();
      if (unlockedStrands.length > 0) {
        const b = this.findBlock(blockId);
        if (b) {
          const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
          this.spawnUntangleSparkle(p.x, p.y);
        }
      }
    } else if (unlockedStrands.length > 0) {
      this.audio.playSfx('untangle');
      const b = this.findBlock(blockId);
      if (b) {
        const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
        this.spawnUntangleSparkle(p.x, p.y);
      }
    }

    if (this.gameState.knots.length > prevKnotCount) {
      this.audio.playSfx('knot');
      this.callbacks.onKnotCreated?.(this.gameState);
    }

    this.releaseAntToIdle();
    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';

    this.render();
    this.callbacks.onMoveCommitted?.(this.gameState, unlockedStrands);
    this.callbacks.onStateChanged?.(this.gameState);

    if (this.gameState.won) {
      const durationMs = Math.max(0, Date.now() - this.gameState.startTimeMs);
      const stars = calculateStars(this.gameState.steps, this.gameState.level.par);
      this.audio.playSfx('win');
      this.callbacks.onLevelWon?.(this.gameState, stars, durationMs);
    }
  }

  private rejectAndRebound(
    blockId: string,
    reason: MoveRejectReason,
    blockedCell?: Cell,
    targetCell?: Cell
  ): void {
    if (!this.gameState || !this.metrics) return;

    const ids = [blockId, ...this.linkedGroupIds];
    for (const id of ids) {
      const b = this.findBlock(id);
      if (b) {
        const p = gridToCanvas(b.cell[0], b.cell[1], this.metrics);
        this.blockVisualPos.set(id, { ...p });
        this.springPos.set(id, { ...p });
        this.blockTweens.set(id, {
          kind: 'reject',
          originX: p.x,
          originY: p.y,
          elapsed: 0,
          duration: MOTION.rejectShakeSec,
        });
      }
    }

    if (reason === 'oneway_blocked' && blockedCell) {
      this.onewayBlink.set(cellKey(blockedCell), 0);
    }

    if (
      (reason === 'slot_wrong_color' ||
        reason === 'strand_locked' ||
        reason === 'slot_already_filled') &&
      targetCell
    ) {
      const k = cellKey(targetCell);
      const slot = this.gameState.slots.find((s) => cellKey(s.cell) === k);
      if (slot) {
        this.slotShake.set(slot.id, 0);
      }
    }

    this.audio.playSfx('reject');
    this.audio.triggerHapticLight();
    this.releaseAntToIdle();

    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';

    this.render();
    this.callbacks.onMoveRejected?.(reason);
  }

  private summonAnt(
    blockX: number,
    blockY: number,
    dirX: number,
    dirY: number,
    isDemo: boolean
  ): void {
    if (!this.metrics) return;
    const len = Math.hypot(dirX, dirY);
    const ux = len > 1e-3 ? dirX / len : 0;
    const uy = len > 1e-3 ? dirY / len : 1;
    const offset = this.metrics.cellSize * 0.48;
    const targetX = blockX - ux * offset;
    const targetY = blockY - uy * offset;

    const pad = this.metrics.cellSize * 0.5;
    const w = this.metrics.boardWidth;
    const h = this.metrics.boardHeight;
    const edges = [
      { x: -pad, y: targetY, d: Math.abs(targetX - -pad) },
      { x: w + pad, y: targetY, d: Math.abs(w + pad - targetX) },
      { x: targetX, y: -pad, d: Math.abs(targetY - -pad) },
      { x: targetX, y: h + pad, d: Math.abs(h + pad - targetY) },
    ];
    edges.sort((a, b) => a.d - b.d);
    const spawn = edges[0];

    this.l09DemoActive = isDemo;
    this.l09DemoTimer = 0;
    this.ant = {
      active: true,
      mode: 'walk',
      x: spawn.x,
      y: spawn.y,
      startX: spawn.x,
      startY: spawn.y,
      targetX,
      targetY,
      angleRad: Math.atan2(targetY - spawn.y, targetX - spawn.x) + Math.PI / 2,
      opacity: 1,
      approachElapsed: 0,
      idleElapsed: 0,
      animTimer: 0,
      frameCursor: 0,
    };
  }

  private skipAntToCarry(blockX: number, blockY: number, dirX: number, dirY: number): void {
    if (!this.ant.active || !this.metrics) return;
    this.followAnt(blockX, blockY, dirX, dirY);
    this.ant.mode = 'carry';
    this.ant.approachElapsed = MOTION.antApproachSec;
  }

  private followAnt(blockX: number, blockY: number, dirX: number, dirY: number): void {
    if (!this.ant.active || !this.metrics) return;
    const len = Math.hypot(dirX, dirY);
    const ux = len > 1e-3 ? dirX / len : 0;
    const uy = len > 1e-3 ? dirY / len : 1;
    const offset = this.metrics.cellSize * 0.48;
    this.ant.x = blockX - ux * offset;
    this.ant.y = blockY - uy * offset;
    this.ant.targetX = this.ant.x;
    this.ant.targetY = this.ant.y;
    this.ant.angleRad = Math.atan2(uy, ux) + Math.PI / 2;
    this.ant.mode = 'carry';
  }

  private releaseAntToIdle(): void {
    if (!this.ant.active) return;
    this.ant.mode = 'idle';
    this.ant.idleElapsed = 0;
  }

  private spawnPlacementBurst(x: number, y: number, color: Color): void {
    const swatch = PALETTE.colors[color];
    const ends = generateSeededYarnEnds(`place:${Math.round(x)}:${Math.round(y)}`, MOTION.placeExtrudedEnds);
    for (let i = 0; i < ends.length; i++) {
      const w = ends[i];
      const dist = 22 + (i % 3) * 8;
      this.particles.push({
        x,
        y,
        tx: x + Math.cos(w.angleRad) * dist,
        ty: y + Math.sin(w.angleRad) * dist,
        elapsed: 0,
        duration: 0.45,
        kind: 'thread',
        color: swatch.main,
        angleRad: w.angleRad,
        curveRad: w.curveRad,
        len: 7 + (i % 3) * 2,
      });
    }
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + 0.4;
      this.particles.push({
        x,
        y,
        tx: x + Math.cos(ang) * 28,
        ty: y + Math.sin(ang) * 28 - 10,
        elapsed: 0,
        duration: 0.55,
        kind: 'mote',
        color: i % 2 === 0 ? PALETTE.colors.butter.main : PALETTE.card,
        angleRad: ang,
        curveRad: 0,
        len: 3.2,
      });
    }
  }

  private spawnUntangleSparkle(x: number, y: number): void {
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      this.particles.push({
        x,
        y,
        tx: x + Math.cos(ang) * 20,
        ty: y + Math.sin(ang) * 20,
        elapsed: 0,
        duration: 0.38,
        kind: 'sparkle',
        color: PALETTE.colors.butter.main,
        angleRad: ang,
        curveRad: 0,
        len: 2.8,
      });
    }
  }

  private startLoop(): void {
    this.lastRafMs = performance.now();
    const tick = (nowMs: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastRafMs) / 1000));
      this.lastRafMs = nowMs;
      this.step(dt);
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private step(dt: number): void {
    if (!this.gameState || !this.metrics) return;

    if (this.gameState.knots.length > 0) {
      this.knotTimeSec += dt;
    }

    if (this.dragPhase === 'DRAG' && this.activeBlockId) {
      const follow = Math.min(1, (1 - MOTION.dragLag) * Math.min(1, dt * 60));
      this.dragPrevFrame = { ...this.dragCurrent };
      this.dragCurrent.x += (this.dragTarget.x - this.dragCurrent.x) * follow;
      this.dragCurrent.y += (this.dragTarget.y - this.dragCurrent.y) * follow;

      const dx = this.dragCurrent.x - this.activeBlockOrigin.x;
      const dy = this.dragCurrent.y - this.activeBlockOrigin.y;
      this.blockVisualPos.set(this.activeBlockId, { ...this.dragCurrent });

      for (const lid of this.linkedGroupIds) {
        const lb = this.findBlock(lid);
        if (lb) {
          const origin = gridToCanvas(lb.cell[0], lb.cell[1], this.metrics);
          this.blockVisualPos.set(lid, { x: origin.x + dx, y: origin.y + dy });
        }
      }

      if (canSummonAnt(this.gameState, this.activeBlockId)) {
        this.followAnt(this.dragCurrent.x, this.dragCurrent.y, dx, dy);
      }

      const dist = Math.hypot(
        this.dragCurrent.x - this.dragPrevFrame.x,
        this.dragCurrent.y - this.dragPrevFrame.y
      );
      this.audio.updateDragRustleSpeed(dt > 1e-4 ? dist / dt : 0);
    }

    // Spring-follow yarn endpoints
    const springAlpha = Math.min(1, MOTION.yarnSpringStiffness + dt * 12);
    for (const [id, target] of this.blockVisualPos.entries()) {
      const sp = this.springPos.get(id);
      if (!sp) {
        this.springPos.set(id, { ...target });
      } else {
        const dx = target.x - sp.x;
        const dy = target.y - sp.y;
        if (Math.abs(dx) > 0.15 || Math.abs(dy) > 0.15) {
          sp.x += dx * springAlpha;
          sp.y += dy * springAlpha;
        } else {
          sp.x = target.x;
          sp.y = target.y;
        }
      }
    }

    // Block tweens
    for (const [id, tw] of [...this.blockTweens.entries()]) {
      tw.elapsed += dt;
      if (tw.elapsed >= tw.duration) {
        this.blockTweens.delete(id);
      }
    }

    // Strand untangle bounce
    for (const [sid, el] of [...this.strandBounce.entries()]) {
      const next = el + dt;
      if (next >= MOTION.untangleSec) this.strandBounce.delete(sid);
      else this.strandBounce.set(sid, next);
    }

    // Slot shakes & oneway blinks
    for (const [sid, el] of [...this.slotShake.entries()]) {
      const next = el + dt;
      if (next >= MOTION.rejectShakeSec) this.slotShake.delete(sid);
      else this.slotShake.set(sid, next);
    }
    for (const [key, el] of [...this.onewayBlink.entries()]) {
      const next = el + dt;
      if (next >= 0.34) this.onewayBlink.delete(key);
      else this.onewayBlink.set(key, next);
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      this.particles[i].elapsed += dt;
      if (this.particles[i].elapsed >= this.particles[i].duration) {
        this.particles.splice(i, 1);
      }
    }

    // Ant courier animation
    if (this.ant.active) {
      const fps = this.ant.mode === 'walk' ? 14 : this.ant.mode === 'carry' ? 12 : 3;
      this.ant.animTimer += dt;
      if (this.ant.animTimer >= 1 / fps) {
        this.ant.animTimer -= 1 / fps;
        this.ant.frameCursor++;
      }

      if (this.ant.mode === 'walk') {
        this.ant.approachElapsed += dt;
        const t = Math.min(1, this.ant.approachElapsed / MOTION.antApproachSec);
        const ease = 1 - Math.pow(1 - t, 3);
        this.ant.x = this.ant.startX + (this.ant.targetX - this.ant.startX) * ease;
        this.ant.y = this.ant.startY + (this.ant.targetY - this.ant.startY) * ease;
        if (t >= 1) {
          this.ant.mode = 'carry';
          this.ant.angleRad = Math.PI / 2;
        }
      } else if (this.ant.mode === 'idle') {
        this.ant.idleElapsed += dt;
        if (this.ant.idleElapsed > 0.2) {
          this.ant.opacity = Math.max(0, 1 - (this.ant.idleElapsed - 0.2) / 0.22);
          if (this.ant.idleElapsed >= 0.42) {
            this.ant.active = false;
          }
        }
      }

      if (this.l09DemoActive) {
        this.l09DemoTimer += dt;
        if (this.l09DemoTimer >= MOTION.tutorialAntDemoSec && this.ant.mode !== 'idle') {
          this.l09DemoActive = false;
          this.releaseAntToIdle();
        }
      }
    }
  }

  render(): void {
    const ctx = this.ctx;
    const state = this.gameState;
    const m = this.metrics;
    if (!state || !m) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, m.boardWidth, m.boardHeight);

    // The paper and embossed grid are static until the board is resized.
    if (!this.boardSurface) {
      const surface = document.createElement('canvas');
      surface.width = this.canvas.width;
      surface.height = this.canvas.height;
      const paper = surface.getContext('2d')!;
      paper.scale(this.dpr, this.dpr);
      paper.fillStyle = PALETTE.boardBg;
      paper.fillRect(0, 0, m.boardWidth, m.boardHeight);
      const wash = paper.createLinearGradient(0, 0, m.boardWidth, m.boardHeight);
      wash.addColorStop(0, 'rgba(255, 253, 247, 0.32)');
      wash.addColorStop(1, 'rgba(151, 118, 88, 0.06)');
      paper.fillStyle = wash;
      paper.fillRect(0, 0, m.boardWidth, m.boardHeight);
      paper.strokeStyle = 'rgba(139, 111, 87, 0.12)';
      paper.lineWidth = 0.6;
      paper.beginPath();
      const fiberRandom = seededRandom('board-paper');
      for (let i = 0; i < Math.floor(m.boardWidth * m.boardHeight / 900); i++) {
        const x = fiberRandom() * m.boardWidth;
        const y = fiberRandom() * m.boardHeight;
        paper.moveTo(x, y);
        paper.lineTo(x + 2 + fiberRandom() * 2, y + fiberRandom() * 2 - 1);
      }
      paper.stroke();
      for (const [offset, color] of [[0, 'rgba(137, 105, 81, 0.26)'], [1, 'rgba(255, 253, 245, 0.72)']] as const) {
        paper.strokeStyle = color;
        paper.lineWidth = 1;
        paper.beginPath();
        for (let c = 0; c <= m.cols; c++) {
          const x = c * m.cellSize + offset;
          paper.moveTo(x, 0);
          paper.lineTo(x, m.boardHeight);
        }
        for (let r = 0; r <= m.rows; r++) {
          const y = r * m.cellSize + offset;
          paper.moveTo(0, y);
          paper.lineTo(m.boardWidth, y);
        }
        paper.stroke();
      }
      this.boardSurface = surface;
    }
    ctx.drawImage(this.boardSurface, 0, 0, m.boardWidth, m.boardHeight);

    // 2. Walls (excluding ghosts)
    const ghostSet = new Set<string>((state.level.ghosts ?? []).map((g) => cellKey(g)));
    const wallInset = m.cellSize * 0.08;
    const wallSize = m.cellSize - wallInset * 2;
    const drawWallTile = (cell: Cell): void => {
      const p = gridToCanvas(cell[0], cell[1], m);
      ctx.fillStyle = PALETTE.paperDim;
      ctx.strokeStyle = PALETTE.lineStrong;
      ctx.lineWidth = STROKES.uiLine;
      roundRectPath(ctx, p.x - wallSize * 0.5, p.y - wallSize * 0.5, wallSize, wallSize, RADII.block);
      ctx.fill();
      ctx.stroke();
      ctx.save();
      roundRectPath(ctx, p.x - wallSize * 0.5, p.y - wallSize * 0.5, wallSize, wallSize, RADII.block);
      ctx.clip();
      ctx.strokeStyle = 'rgba(117, 100, 84, 0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let d = -wallSize; d < wallSize; d += 9) {
        ctx.moveTo(p.x - wallSize * 0.5 + d, p.y + wallSize * 0.5);
        ctx.lineTo(p.x - wallSize * 0.5 + d + wallSize, p.y - wallSize * 0.5);
      }
      ctx.stroke();
      ctx.restore();
    };

    for (const w of state.level.walls) {
      if (!ghostSet.has(cellKey(w))) {
        drawWallTile(w);
      }
    }

    // 3. Ghosts (disguised as wall until entered)
    const revealedSet = new Set<string>(state.revealedGhosts);
    for (const gCell of state.level.ghosts ?? []) {
      if (revealedSet.has(cellKey(gCell))) {
        const p = gridToCanvas(gCell[0], gCell[1], m);
        ctx.fillStyle = 'rgba(147, 185, 223, 0.55)';
        ctx.strokeStyle = PALETTE.colors.sky.main;
        ctx.lineWidth = 1.5;
        roundRectPath(ctx, p.x - wallSize * 0.5, p.y - wallSize * 0.5, wallSize, wallSize, RADII.block);
        ctx.fill();
        ctx.stroke();
      } else {
        drawWallTile(gCell);
      }
    }

    // 4. Relays
    for (const rCell of state.level.relays ?? []) {
      const p = gridToCanvas(rCell[0], rCell[1], m);
      const s = m.cellSize * 0.82;
      ctx.fillStyle = PALETTE.paperAlt;
      ctx.strokeStyle = PALETTE.lineStrong;
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, p.x - s * 0.5, p.y - s * 0.5, s, s, RADII.slot);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, s * 0.14, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Slots
    for (const slot of state.slots) {
      const base = gridToCanvas(slot.cell[0], slot.cell[1], m);
      let sx = 0;
      const shakeEl = this.slotShake.get(slot.id);
      if (shakeEl !== undefined) {
        const phase = (shakeEl / MOTION.rejectShakeSec) * Math.PI * 4;
        sx = Math.sin(phase) * MOTION.rejectShakePx;
      }
      const s = m.cellSize * 0.84;
      const sw: ColorSwatch = PALETTE.colors[slot.accepts];
      ctx.save();
      ctx.globalAlpha = slot.filled ? 0.43 : 0.82;
      ctx.fillStyle = sw.light;
      roundRectPath(ctx, base.x + sx - s * 0.5, base.y - s * 0.5, s, s, RADII.slot);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(111, 82, 62, 0.22)';
      ctx.beginPath();
      ctx.moveTo(base.x + sx - s * 0.34, base.y - s * 0.5 + 2);
      ctx.lineTo(base.x + sx + s * 0.34, base.y - s * 0.5 + 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 250, 0.7)';
      ctx.beginPath();
      ctx.moveTo(base.x + sx - s * 0.34, base.y + s * 0.5 - 2);
      ctx.lineTo(base.x + sx + s * 0.34, base.y + s * 0.5 - 2);
      ctx.stroke();
      roundRectPath(ctx, base.x + sx - s * 0.5, base.y - s * 0.5, s, s, RADII.slot);
      ctx.globalAlpha = 0.94;
      ctx.strokeStyle = sw.border ?? sw.main;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      if (this.colorblindMode) {
        drawColorblindShape2D(ctx, base.x + sx, base.y, s, slot.accepts, sw.dark);
      }
    }

    // 6. Oneways
    for (const ow of state.level.oneways ?? []) {
      const k = cellKey(ow.cell);
      const p = gridToCanvas(ow.cell[0], ow.cell[1], m);
      const blinkEl = this.onewayBlink.get(k);
      let alpha = 0.78;
      if (blinkEl !== undefined) {
        alpha = Math.floor(blinkEl / 0.08) % 2 === 0 ? 0.24 : 1;
      }
      const angle = this.directionToCanvasAngle(ow.dir);
      const r = m.cellSize * 0.24;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = PALETTE.ink2;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.lineTo(r, 0);
      ctx.moveTo(r * 0.2, -r * 0.65);
      ctx.lineTo(r, 0);
      ctx.lineTo(r * 0.2, r * 0.65);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Cotton yarn
    for (const thread of state.level.threads) {
      this.drawStrand(ctx, thread, state, m);
    }

    // 8. Red knots
    for (let i = 0; i < state.knots.length; i++) {
      const k = state.knots[i];
      const base = gridToCanvas(k.x, k.y, m);
      const jx = Math.sin(this.knotTimeSec * 14 + i * 2.1) * 1.1;
      const jy = Math.cos(this.knotTimeSec * 11 + i * 1.7) * 0.8;
      const kx = base.x + jx;
      const ky = base.y + jy;
      const r = Math.max(5.5, m.cellSize * 0.14);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const pass of knotStrokes(r)) {
        strokeMaterial(ctx, pass, kx + pass.x, ky + pass.y);
      }
      ctx.restore();
    }

    // 9. L04 dashed tutorial pointer
    if (this.l04DashedGuideActive && state.knots.length > 0 && state.steps === 0) {
      const k0 = state.knots[0];
      const butter = state.blocks.find((b) => b.id === 'b_butter');
      if (k0 && butter) {
        const kp = gridToCanvas(k0.x, k0.y, m);
        const bp = gridToCanvas(butter.cell[0], butter.cell[1], m);
        const tp = gridToCanvas(1, 1, m);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = PALETTE.knotStroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(kp.x, kp.y);
        ctx.lineTo(bp.x, bp.y);
        ctx.lineTo(tp.x, tp.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 10. Hint highlight
    if (this.activeHint) {
      const hb = this.findBlock(this.activeHint.blockId);
      if (hb) {
        const p1 = gridToCanvas(hb.cell[0], hb.cell[1], m);
        const p2 = gridToCanvas(this.activeHint.to[0], this.activeHint.to[1], m);
        ctx.save();
        ctx.strokeStyle = PALETTE.colors.butter.dark;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(239, 200, 115, 0.48)';
        ctx.beginPath();
        ctx.arc(p2.x, p2.y, m.cellSize * 0.28, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 11. Blocks
    for (const b of state.blocks) {
      this.drawBlock(ctx, b, state, m);
    }

    // 12. Ant courier
    if (this.ant.active) {
      this.drawAnt(ctx, m);
    }

    // 13. Particles
    for (const p of this.particles) {
      const t = Math.min(1, p.elapsed / p.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const cx = p.x + (p.tx - p.x) * ease;
      const cy = p.y + (p.ty - p.y) * ease;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      if (p.kind === 'thread') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.quadraticCurveTo(
          cx + Math.cos(p.angleRad + p.curveRad) * p.len * 0.5,
          cy + Math.sin(p.angleRad + p.curveRad) * p.len * 0.5,
          cx + Math.cos(p.angleRad) * p.len,
          cy + Math.sin(p.angleRad) * p.len
        );
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(cx, cy, p.len, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  private directionToCanvasAngle(dir: Direction): number {
    switch (dir) {
      case 'right':
        return 0;
      case 'down':
        return Math.PI * 0.5;
      case 'left':
        return Math.PI;
      case 'up':
        return -Math.PI * 0.5;
    }
  }

  private drawStrand(
    ctx: CanvasRenderingContext2D,
    thread: LevelFile['threads'][number],
    state: GameState,
    m: BoardLayoutMetrics
  ): void {
    const isLocked = state.strands[thread.id] === 'locked';
    const swatch = PALETTE.colors[thread.color];
    const mainWidth = thread.style === 'double' ? STROKES.yarnDoubleMain : STROKES.yarnMain;

    const vertices: YarnVertex[] = [];
    for (let i = 0; i < thread.through.length - 1; i++) {
      const fromId = thread.through[i];
      const toId = thread.through[i + 1];
      const from = this.springPos.get(fromId);
      const to = this.springPos.get(toId);
      if (!from || !to) continue;
      if (vertices.length === 0) vertices.push({ ...from, blockId: fromId });
      for (const [x, y] of thread.bends?.[i] ?? []) {
        vertices.push(gridToCanvas(x, y, m));
      }
      vertices.push({ ...to, blockId: toId });
    }

    let cached = this.strandMaterials.get(thread.id);
    const previous = cached?.vertices;
    if (!cached || previous?.length !== vertices.length || vertices.some((p, i) => {
      const old = previous[i];
      return p.x !== old.x || p.y !== old.y || p.blockId !== old.blockId;
    })) {
      cached = {
        vertices,
        material: getYarnMaterial(vertices, thread.id, m.cellSize * 0.4, mainWidth),
      };
      this.strandMaterials.set(thread.id, cached);
    }
    if (cached.material.path.length === 0) return;

    ctx.save();
    const bounceEl = this.strandBounce.get(thread.id);
    if (bounceEl !== undefined) {
      const t = Math.min(1, bounceEl / MOTION.untangleSec);
      const scale = 1 + MOTION.untangleBounce * (1 - t) * Math.cos(t * Math.PI * 1.5);
      const cx = m.boardWidth * 0.5;
      const cy = m.boardHeight * 0.5;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pass of yarnStrokes(cached.material, swatch, mainWidth, isLocked)) {
      strokeMaterial(ctx, pass, pass.x, pass.y);
    }
    ctx.restore();
  }

  private feltFace(size: number, fill: string, dark: string): {
    canvas: HTMLCanvasElement;
    outline: Path2D;
  } {
    const cached = this.feltFaces.get(fill);
    if (cached) return cached;

    const { outline, edge, fibers } = getFeltMaterial(size, fill, dark);
    const shape = new Path2D();
    traceMaterialPath(shape, outline);
    shape.closePath();

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.ceil((size + 4) * this.dpr);
    const ctx = canvas.getContext('2d')!;
    const center = canvas.width / 2;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, center, center);
    ctx.fillStyle = fill;
    ctx.fill(shape);
    ctx.strokeStyle = edge.color;
    ctx.globalAlpha = edge.alpha;
    ctx.lineWidth = edge.width;
    ctx.stroke(shape);
    for (const pass of fibers) strokeMaterial(ctx, pass, 0, 0);

    const face = { canvas, outline: shape };
    this.feltFaces.set(fill, face);
    return face;
  }

  private drawBlock(
    ctx: CanvasRenderingContext2D,
    b: Block,
    state: GameState,
    m: BoardLayoutMetrics
  ): void {
    const basePos = this.blockVisualPos.get(b.id) ?? gridToCanvas(b.cell[0], b.cell[1], m);
    let drawX = basePos.x;
    let drawY = basePos.y;
    let scale = 1;

    const tw = this.blockTweens.get(b.id);
    if (tw) {
      if (tw.kind === 'squeeze') {
        const p = Math.min(1, tw.elapsed / tw.duration);
        scale = p < 0.45 ? 1 - 0.15 * (p / 0.45) : 0.85 + 0.15 * ((p - 0.45) / 0.55);
      } else if (tw.kind === 'reject') {
        const p = Math.min(1, tw.elapsed / tw.duration);
        drawX = tw.originX + Math.sin(p * Math.PI * 4) * MOTION.rejectShakePx * (1 - p);
        drawY = tw.originY;
      }
    }

    const s = m.cellSize * 0.8;
    const half = s * 0.5;
    const fillHex = b.type === 'anchor' ? PALETTE.anchor : PALETTE.colors[b.color].main;
    const darkHex = b.type === 'anchor' ? PALETTE.colors.pink.dark : PALETTE.colors[b.color].dark;
    const locked = !isBlockFree(state, b.id);

    ctx.save();
    ctx.translate(drawX, drawY);
    ctx.scale(scale, scale);

    const felt = this.feltFace(s, fillHex, darkHex);
    if (!b.placed) {
      ctx.fillStyle = PALETTE.ink;
      for (const { x, y, alpha } of FELT_CONTACT_SHADOW) {
        ctx.save();
        ctx.translate(x, y);
        ctx.globalAlpha = alpha;
        ctx.fill(felt.outline);
        ctx.restore();
      }
    }

    const feltSize = felt.canvas.width / this.dpr;
    ctx.globalAlpha = b.placed ? 225 / 255 : 1;
    ctx.drawImage(felt.canvas, -feltSize / 2, -feltSize / 2, feltSize, feltSize);

    ctx.globalAlpha = 0.96;
    if (b.type === 'anchor') {
      const pinX = this.colorblindMode ? half - s * 0.18 : 0;
      const pinY = this.colorblindMode ? -half + s * 0.18 : 0;
      const pinR = this.colorblindMode ? s * 0.1 : s * 0.16;
      const dotR = this.colorblindMode ? s * 0.04 : s * 0.06;
      ctx.fillStyle = PALETTE.card;
      ctx.strokeStyle = darkHex;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(pinX, pinY, pinR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = darkHex;
      ctx.beginPath();
      ctx.arc(pinX, pinY, dotR, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.type === 'linked') {
      const ox = half - s * 0.22;
      const oy = -half + s * 0.22;
      ctx.fillStyle = PALETTE.card;
      ctx.strokeStyle = darkHex;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ox, oy, s * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (this.colorblindMode) {
      drawColorblindShape2D(ctx, 0, 0, s, b.color, darkHex);
    }

    if (locked && !b.placed && b.type !== 'anchor') {
      ctx.fillStyle = PALETTE.knotStroke;
      ctx.beginPath();
      ctx.arc(-half + s * 0.2, half - s * 0.2, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawAnt(ctx: CanvasRenderingContext2D, m: BoardLayoutMetrics): void {
    const size = Math.max(30, m.cellSize * 0.65);
    ctx.save();
    ctx.translate(this.ant.x, this.ant.y);
    ctx.rotate(this.ant.angleRad);
    ctx.globalAlpha = this.ant.opacity;

    if (this.antImgLoaded && this.antImg) {
      let idx = 10;
      if (this.ant.mode === 'walk') idx = this.ant.frameCursor % 6;
      else if (this.ant.mode === 'carry') idx = 6 + (this.ant.frameCursor % 4);
      else idx = 10 + (this.ant.frameCursor % 2);

      const col = idx % 4;
      const row = Math.floor(idx / 4);
      ctx.drawImage(
        this.antImg,
        col * 96,
        row * 96,
        96,
        96,
        -size * 0.5,
        -size * 0.5,
        size,
        size
      );
    } else {
      ctx.fillStyle = PALETTE.ink2;
      ctx.beginPath();
      ctx.arc(0, 7, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ink;
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.ink2;
      ctx.beginPath();
      ctx.arc(0, -7, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
