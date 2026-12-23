import {
  _decorator,
  Color as CcColor,
  Component,
  Graphics,
  Node,
  tween,
  UIOpacity,
  UITransform,
  Vec3,
} from 'cc';
import { cellKey } from '../../core/geometry';
import type { Cell, Color, Direction, GameState, Slot } from '../../core/types';
import {
  COLORBLIND_SHAPES,
  ColorSwatch,
  generateSeededYarnEnds,
  MOTION,
  PALETTE,
  RADII,
  seededRandom,
  STROKES,
} from '../../theme/tokens';

const { ccclass } = _decorator;

export interface BoardLayoutMetrics {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly boardWidth: number;
  readonly boardHeight: number;
}

export function gridToBoardLocal(
  col: number,
  row: number,
  metrics: BoardLayoutMetrics
): { x: number; y: number } {
  return {
    x: -metrics.boardWidth * 0.5 + (col + 0.5) * metrics.cellSize,
    y: metrics.boardHeight * 0.5 - (row + 0.5) * metrics.cellSize,
  };
}

export function boardLocalToGrid(
  lx: number,
  ly: number,
  metrics: BoardLayoutMetrics
): { col: number; row: number } {
  return {
    col: (lx + metrics.boardWidth * 0.5) / metrics.cellSize - 0.5,
    row: (metrics.boardHeight * 0.5 - ly) / metrics.cellSize - 0.5,
  };
}

function ccHex(hex: string, alpha = 255): CcColor {
  const c = CcColor.fromHEX(new CcColor(), hex);
  c.a = alpha;
  return c;
}

export function drawColorblindShape(
  g: Graphics,
  cx: number,
  cy: number,
  size: number,
  color: Color,
  strokeHex: string
): void {
  const spec = COLORBLIND_SHAPES[color];
  const r = size * 0.24;
  g.lineWidth = Math.max(1.6, size * spec.strokeWidthRatio * 0.55);
  g.strokeColor = ccHex(strokeHex, 235);
  g.fillColor = ccHex(PALETTE.card, 210);

  switch (spec.shape) {
    case 'circle': {
      g.circle(cx, cy, r);
      g.fill();
      g.stroke();
      break;
    }
    case 'triangle': {
      const h = r * 1.15;
      g.moveTo(cx, cy + h * 0.85);
      g.lineTo(cx - r, cy - h * 0.65);
      g.lineTo(cx + r, cy - h * 0.65);
      g.close();
      g.fill();
      g.stroke();
      break;
    }
    case 'square': {
      const s = r * 1.65;
      g.roundRect(cx - s * 0.5, cy - s * 0.5, s, s, 2);
      g.fill();
      g.stroke();
      break;
    }
    case 'diamond': {
      const d = r * 1.15;
      g.moveTo(cx, cy + d);
      g.lineTo(cx + d, cy);
      g.lineTo(cx, cy - d);
      g.lineTo(cx - d, cy);
      g.close();
      g.fill();
      g.stroke();
      break;
    }
    case 'star': {
      const outer = r * 1.2;
      const inner = r * 0.52;
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI / 2) + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? outer : inner;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.close();
      g.fill();
      g.stroke();
      break;
    }
    case 'cross': {
      const arm = r * 0.95;
      g.moveTo(cx - arm, cy);
      g.lineTo(cx + arm, cy);
      g.moveTo(cx, cy - arm);
      g.lineTo(cx, cy + arm);
      g.stroke();
      break;
    }
  }
}

@ccclass('GridEffects')
export class GridEffects extends Component {
  private bgGraphics: Graphics | null = null;
  private slotContainer: Node | null = null;
  private onewayContainer: Node | null = null;
  private ghostGraphics: Graphics | null = null;
  private hintGraphics: Graphics | null = null;
  private fxContainer: Node | null = null;

  private readonly slotNodes = new Map<string, Node>();
  private readonly slotBasePositions = new Map<string, Vec3>();
  private readonly onewayNodes = new Map<string, Node>();
  private readonly particlePool: Node[] = [];
  private metrics: BoardLayoutMetrics | null = null;
  private colorblindMode = false;

  protected onLoad(): void {
    this.ensureLayers();
  }

  private ensureLayers(): void {
    if (!this.bgGraphics) {
      const n = new Node('BoardGridBg');
      n.parent = this.node;
      this.bgGraphics = n.addComponent(Graphics);
    }
    if (!this.ghostGraphics) {
      const n = new Node('GhostCells');
      n.parent = this.node;
      this.ghostGraphics = n.addComponent(Graphics);
    }
    if (!this.slotContainer) {
      this.slotContainer = new Node('SlotLayer');
      this.slotContainer.parent = this.node;
    }
    if (!this.onewayContainer) {
      this.onewayContainer = new Node('OnewayLayer');
      this.onewayContainer.parent = this.node;
    }
    if (!this.hintGraphics) {
      const n = new Node('HintLayer');
      n.parent = this.node;
      this.hintGraphics = n.addComponent(Graphics);
    }
    if (!this.fxContainer) {
      this.fxContainer = new Node('ParticlePoolLayer');
      this.fxContainer.parent = this.node;
      this.warmParticlePool(36);
    }
  }

  private warmParticlePool(count: number): void {
    if (!this.fxContainer) return;
    for (let i = 0; i < count; i++) {
      const p = new Node(`PooledParticle_${i}`);
      p.parent = this.fxContainer;
      p.addComponent(UITransform).setContentSize(24, 24);
      p.addComponent(Graphics);
      p.addComponent(UIOpacity);
      p.active = false;
      this.particlePool.push(p);
    }
  }

  private acquireParticle(): Node | null {
    for (let i = 0; i < this.particlePool.length; i++) {
      if (!this.particlePool[i].active) {
        return this.particlePool[i];
      }
    }
    if (this.fxContainer && this.particlePool.length < 64) {
      const p = new Node(`PooledParticle_${this.particlePool.length}`);
      p.parent = this.fxContainer;
      p.addComponent(UITransform).setContentSize(24, 24);
      p.addComponent(Graphics);
      p.addComponent(UIOpacity);
      p.active = false;
      this.particlePool.push(p);
      return p;
    }
    return null;
  }

  private releaseParticle(p: Node): void {
    if (p.isValid) {
      p.active = false;
    }
  }

  renderLevel(
    state: GameState,
    metrics: BoardLayoutMetrics,
    colorblindMode: boolean
  ): void {
    this.ensureLayers();
    this.metrics = metrics;
    this.colorblindMode = colorblindMode;

    this.drawBoardAndWalls(state, metrics);
    this.syncGhosts(state, metrics);
    this.syncSlots(state.slots, metrics, colorblindMode);
    this.syncOneways(state.level.oneways ?? [], metrics);
  }

  updateColorblindMode(state: GameState, colorblindMode: boolean): void {
    this.colorblindMode = colorblindMode;
    if (this.metrics) {
      this.syncSlots(state.slots, this.metrics, colorblindMode);
    }
  }

  private drawBoardAndWalls(state: GameState, m: BoardLayoutMetrics): void {
    const g = this.bgGraphics;
    if (!g) return;
    g.clear();

    const pad = 10;
    const w = m.boardWidth + pad * 2;
    const h = m.boardHeight + pad * 2;

    // Single subtle drop shadow
    g.fillColor = ccHex(PALETTE.ink, 20);
    g.roundRect(-w * 0.5, -h * 0.5 - 5, w, h, RADII.card);
    g.fill();

    // Compressed paper edge and a light inner rim.
    g.fillColor = ccHex('#D8C8B5', 255);
    g.roundRect(-w * 0.5, -h * 0.5 - 3, w, h, RADII.card);
    g.fill();

    // Board breathing surface
    g.fillColor = ccHex(PALETTE.boardBg, 255);
    g.strokeColor = ccHex(PALETTE.line, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-w * 0.5, -h * 0.5, w, h, RADII.card);
    g.fill();
    g.stroke();

    const left = -m.boardWidth * 0.5;
    const top = m.boardHeight * 0.5;
    // Sparse, deterministic paper fibers, built only when the level is rendered.
    g.strokeColor = ccHex('#8B6F57', 30);
    g.lineWidth = 0.6;
    const fiberRandom = seededRandom('board-paper');
    for (let i = 0; i < Math.floor(m.boardWidth * m.boardHeight / 900); i++) {
      const x = left + fiberRandom() * m.boardWidth;
      const y = top - fiberRandom() * m.boardHeight;
      g.moveTo(x, y);
      g.lineTo(x + 2 + fiberRandom() * 2, y - fiberRandom() * 2 + 1);
    }
    g.stroke();

    // Adjacent warm and light lines give the grid a shallow pressed edge.
    for (const [offset, color, alpha] of [[0, '#896951', 66], [1, '#FFFDF5', 184]] as const) {
      g.strokeColor = ccHex(color, alpha);
      g.lineWidth = 1;
      for (let c = 0; c <= m.cols; c++) {
        const x = left + c * m.cellSize + offset;
        g.moveTo(x, top);
        g.lineTo(x, top - m.boardHeight);
      }
      for (let r = 0; r <= m.rows; r++) {
        const y = top - r * m.cellSize - offset;
        g.moveTo(left, y);
        g.lineTo(left + m.boardWidth, y);
      }
      g.stroke();
    }

    // Solid walls (exclude ghost cells which are rendered in ghostGraphics)
    const ghostSet = new Set<string>();
    if (state.level.ghosts) {
      for (let i = 0; i < state.level.ghosts.length; i++) {
        ghostSet.add(cellKey(state.level.ghosts[i]));
      }
    }

    const inset = m.cellSize * 0.08;
    const wallSize = m.cellSize - inset * 2;
    for (let i = 0; i < state.level.walls.length; i++) {
      const cell = state.level.walls[i];
      if (ghostSet.has(cellKey(cell))) {
        continue;
      }
      this.drawWallCell(g, cell, m, wallSize);
    }

    // Relays (shallow staging tray)
    if (state.level.relays) {
      for (let i = 0; i < state.level.relays.length; i++) {
        const pos = gridToBoardLocal(
          state.level.relays[i][0],
          state.level.relays[i][1],
          m
        );
        const s = m.cellSize * 0.82;
        g.fillColor = ccHex(PALETTE.paperAlt, 255);
        g.strokeColor = ccHex(PALETTE.lineStrong, 255);
        g.lineWidth = 1.5;
        g.roundRect(pos.x - s * 0.5, pos.y - s * 0.5, s, s, RADII.slot);
        g.fill();
        g.stroke();

        g.circle(pos.x, pos.y, s * 0.14);
        g.stroke();
      }
    }
  }

  private drawWallCell(
    g: Graphics,
    cell: Cell,
    m: BoardLayoutMetrics,
    wallSize: number
  ): void {
    const pos = gridToBoardLocal(cell[0], cell[1], m);
    g.fillColor = ccHex(PALETTE.paperDim, 255);
    g.strokeColor = ccHex(PALETTE.lineStrong, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(
      pos.x - wallSize * 0.5,
      pos.y - wallSize * 0.5,
      wallSize,
      wallSize,
      RADII.block
    );
    g.fill();
    g.stroke();
    // Short inset diagonal fibers keep wall tiles matte and distinct from slots.
    g.strokeColor = ccHex('#756454', 35);
    g.lineWidth = 1;
    for (let i = -2; i <= 2; i++) {
      const x = pos.x + i * wallSize * 0.12;
      g.moveTo(x - wallSize * 0.14, pos.y - wallSize * 0.14);
      g.lineTo(x + wallSize * 0.14, pos.y + wallSize * 0.14);
    }
    g.stroke();
  }

  syncGhosts(state: GameState, m: BoardLayoutMetrics): void {
    const g = this.ghostGraphics;
    if (!g) return;
    g.clear();

    const ghosts = state.level.ghosts ?? [];
    if (ghosts.length === 0) return;

    const revealed = new Set<string>(state.revealedGhosts);
    const inset = m.cellSize * 0.08;
    const size = m.cellSize - inset * 2;

    for (let i = 0; i < ghosts.length; i++) {
      const cell = ghosts[i];
      const pos = gridToBoardLocal(cell[0], cell[1], m);
      if (revealed.has(cellKey(cell))) {
        // Permanently revealed passable ghost tile
        g.fillColor = ccHex(PALETTE.colors.sky.light, 140);
        g.strokeColor = ccHex(PALETTE.colors.sky.main, 210);
        g.lineWidth = 1.5;
        g.roundRect(
          pos.x - size * 0.5,
          pos.y - size * 0.5,
          size,
          size,
          RADII.block
        );
        g.fill();
        g.stroke();
      } else {
        // Disguised as wall until entered
        this.drawWallCell(g, cell, m, size);
      }
    }
  }

  private syncSlots(
    slots: ReadonlyArray<Slot>,
    m: BoardLayoutMetrics,
    colorblind: boolean
  ): void {
    if (!this.slotContainer) return;
    const activeIds = new Set<string>();

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      activeIds.add(slot.id);
      let node = this.slotNodes.get(slot.id);
      if (!node || !node.isValid) {
        node = new Node(`Slot_${slot.id}`);
        node.parent = this.slotContainer;
        node.addComponent(Graphics);
        this.slotNodes.set(slot.id, node);
      }

      const pos = gridToBoardLocal(slot.cell[0], slot.cell[1], m);
      this.slotBasePositions.set(slot.id, new Vec3(pos.x, pos.y, 0));
      tween(node).stop();
      node.setPosition(pos.x, pos.y, 0);

      const g = node.getComponent(Graphics)!;
      g.clear();
      const s = m.cellSize * 0.84;
      const swatch: ColorSwatch = PALETTE.colors[slot.accepts];

      g.fillColor = ccHex(swatch.light, slot.filled ? 110 : 210);
      g.roundRect(-s * 0.5, -s * 0.5, s, s, RADII.slot);
      g.fill();

      g.lineWidth = 1.5;
      g.strokeColor = ccHex('#6F523E', 56);
      g.moveTo(-s * 0.34, s * 0.5 - 2);
      g.lineTo(s * 0.34, s * 0.5 - 2);
      g.stroke();
      g.strokeColor = ccHex('#FFFFFA', 178);
      g.moveTo(-s * 0.34, -s * 0.5 + 2);
      g.lineTo(s * 0.34, -s * 0.5 + 2);
      g.stroke();

      g.strokeColor = ccHex(swatch.border ?? swatch.main, 240);
      g.lineWidth = 2;
      g.roundRect(-s * 0.5, -s * 0.5, s, s, RADII.slot);
      g.stroke();

      if (colorblind) {
        drawColorblindShape(g, 0, 0, s, slot.accepts, swatch.dark);
      }
    }

    this.slotNodes.forEach((node, id) => {
      if (!activeIds.has(id)) {
        tween(node).stop();
        node.destroy();
        this.slotNodes.delete(id);
        this.slotBasePositions.delete(id);
      }
    });
  }

  private syncOneways(
    oneways: ReadonlyArray<{ cell: Cell; dir: Direction }>,
    m: BoardLayoutMetrics
  ): void {
    if (!this.onewayContainer) return;
    const activeKeys = new Set<string>();

    for (let i = 0; i < oneways.length; i++) {
      const ow = oneways[i];
      const key = cellKey(ow.cell);
      activeKeys.add(key);
      let node = this.onewayNodes.get(key);
      if (!node || !node.isValid) {
        node = new Node(`Oneway_${key}`);
        node.parent = this.onewayContainer;
        node.addComponent(Graphics);
        node.addComponent(UIOpacity);
        this.onewayNodes.set(key, node);
      }

      const pos = gridToBoardLocal(ow.cell[0], ow.cell[1], m);
      node.setPosition(pos.x, pos.y, 0);

      const g = node.getComponent(Graphics)!;
      g.clear();
      const r = m.cellSize * 0.24;
      g.strokeColor = ccHex(PALETTE.ink2, 200);
      g.lineWidth = 2.2;
      g.lineCap = Graphics.LineCap.ROUND;
      g.lineJoin = Graphics.LineJoin.ROUND;

      let angle = 0;
      if (ow.dir === 'up') angle = Math.PI * 0.5;
      else if (ow.dir === 'down') angle = -Math.PI * 0.5;
      else if (ow.dir === 'left') angle = Math.PI;
      else angle = 0;

      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rot = (x: number, y: number): [number, number] => [
        x * cos - y * sin,
        x * sin + y * cos,
      ];

      const [tx, ty] = rot(r, 0);
      const [bx, by] = rot(-r, 0);
      const [lx, ly] = rot(r * 0.2, r * 0.65);
      const [rx, ry] = rot(r * 0.2, -r * 0.65);

      g.moveTo(bx, by);
      g.lineTo(tx, ty);
      g.moveTo(lx, ly);
      g.lineTo(tx, ty);
      g.lineTo(rx, ry);
      g.stroke();
    }

    this.onewayNodes.forEach((node, key) => {
      if (!activeKeys.has(key)) {
        node.destroy();
        this.onewayNodes.delete(key);
      }
    });
  }

  blinkOneway(cell: Cell): void {
    const key = cellKey(cell);
    const node = this.onewayNodes.get(key);
    if (!node || !node.isValid) return;
    const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    tween(opacity).stop();
    opacity.opacity = 255;
    tween(opacity)
      .to(0.08, { opacity: 60 })
      .to(0.08, { opacity: 255 })
      .to(0.08, { opacity: 60 })
      .to(0.1, { opacity: 255 })
      .start();
  }

  shakeSlot(slotId: string): void {
    const node = this.slotNodes.get(slotId);
    if (!node || !node.isValid) return;
    tween(node).stop();
    const base =
      this.slotBasePositions.get(slotId)?.clone() ?? node.position.clone();
    node.setPosition(base.x, base.y, base.z);
    const dx = MOTION.rejectShakePx;
    const stepDur = MOTION.rejectShakeSec / 5;
    tween(node)
      .to(stepDur, { position: new Vec3(base.x - dx, base.y, base.z) }, { easing: 'quadOut' })
      .to(stepDur, { position: new Vec3(base.x + dx, base.y, base.z) }, { easing: 'quadOut' })
      .to(stepDur, { position: new Vec3(base.x - dx, base.y, base.z) }, { easing: 'quadOut' })
      .to(stepDur, { position: new Vec3(base.x + dx, base.y, base.z) }, { easing: 'quadOut' })
      .to(stepDur, { position: new Vec3(base.x, base.y, base.z) }, { easing: 'quadOut' })
      .start();
  }

  spawnPlacementBurst(lx: number, ly: number, color: Color): void {
    const swatch = PALETTE.colors[color];
    const ends = generateSeededYarnEnds(`place:${Math.round(lx)}:${Math.round(ly)}`, MOTION.placeExtrudedEnds);

    for (let i = 0; i < ends.length; i++) {
      const p = this.acquireParticle();
      if (!p) break;
      const w = ends[i];
      const g = p.getComponent(Graphics)!;
      const op = p.getComponent(UIOpacity)!;
      g.clear();
      g.strokeColor = ccHex(swatch.main, 255);
      g.lineWidth = 2.6;
      g.lineCap = Graphics.LineCap.ROUND;
      const len = 7 + (i % 3) * 2;
      g.moveTo(0, 0);
      g.quadraticCurveTo(
        Math.cos(w.angleRad + w.curveRad) * len * 0.5,
        Math.sin(w.angleRad + w.curveRad) * len * 0.5,
        Math.cos(w.angleRad) * len,
        Math.sin(w.angleRad) * len
      );
      g.stroke();

      p.active = true;
      p.setPosition(lx, ly, 0);
      p.setScale(0.6, 0.6, 1);
      op.opacity = 255;

      const dist = 22 + (i % 3) * 8;
      const tx = lx + Math.cos(w.angleRad) * dist;
      const ty = ly + Math.sin(w.angleRad) * dist;

      tween(p)
        .to(0.45, { position: new Vec3(tx, ty, 0), scale: new Vec3(1.1, 1.1, 1) }, { easing: 'cubicOut' })
        .call(() => this.releaseParticle(p))
        .start();
      tween(op).to(0.45, { opacity: 0 }, { easing: 'cubicOut' }).start();
    }

    // Floating dust/starlight motes
    for (let i = 0; i < 4; i++) {
      const p = this.acquireParticle();
      if (!p) break;
      const g = p.getComponent(Graphics)!;
      const op = p.getComponent(UIOpacity)!;
      g.clear();
      g.fillColor = ccHex(i % 2 === 0 ? PALETTE.colors.butter.main : PALETTE.card, 240);
      g.circle(0, 0, 3.2);
      g.fill();

      const ang = (i / 4) * Math.PI * 2 + 0.4;
      p.active = true;
      p.setPosition(lx, ly, 0);
      op.opacity = 230;
      tween(p)
        .to(0.55, { position: new Vec3(lx + Math.cos(ang) * 28, ly + Math.sin(ang) * 28 + 10, 0) }, { easing: 'cubicOut' })
        .call(() => this.releaseParticle(p))
        .start();
      tween(op).to(0.55, { opacity: 0 }).start();
    }
  }

  spawnUntangleSparkle(lx: number, ly: number): void {
    for (let i = 0; i < 6; i++) {
      const p = this.acquireParticle();
      if (!p) break;
      const g = p.getComponent(Graphics)!;
      const op = p.getComponent(UIOpacity)!;
      g.clear();
      g.fillColor = ccHex(PALETTE.colors.butter.main, 255);
      g.circle(0, 0, 2.8);
      g.fill();

      const ang = (i / 6) * Math.PI * 2;
      p.active = true;
      p.setPosition(lx, ly, 0);
      op.opacity = 255;
      tween(p)
        .to(0.38, { position: new Vec3(lx + Math.cos(ang) * 20, ly + Math.sin(ang) * 20, 0) }, { easing: 'quadOut' })
        .call(() => this.releaseParticle(p))
        .start();
      tween(op).to(0.38, { opacity: 0 }).start();
    }
  }

  showHint(from: Cell, to: Cell, m: BoardLayoutMetrics): void {
    const g = this.hintGraphics;
    if (!g) return;
    g.clear();
    const p1 = gridToBoardLocal(from[0], from[1], m);
    const p2 = gridToBoardLocal(to[0], to[1], m);
    g.strokeColor = ccHex(PALETTE.colors.butter.dark, 220);
    g.lineWidth = 3;
    g.lineCap = Graphics.LineCap.ROUND;
    g.moveTo(p1.x, p1.y);
    g.lineTo(p2.x, p2.y);
    g.stroke();

    g.fillColor = ccHex(PALETTE.colors.butter.main, 120);
    g.circle(p2.x, p2.y, m.cellSize * 0.25);
    g.fill();
  }

  clearHint(): void {
    this.hintGraphics?.clear();
  }
}
