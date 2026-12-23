import {
  _decorator,
  Color as CcColor,
  Component,
  Graphics,
  lerp,
  Node,
  tween,
  Vec2,
  Vec3,
} from 'cc';
import type { GameState, Thread } from '../../core/types';
import {
  getYarnMaterial,
  knotStrokes,
  traceMaterialPath,
  yarnStrokes,
} from '../../theme/board-materials';
import type { MaterialStroke, YarnVertex } from '../../theme/board-materials';
import { MOTION, PALETTE, STROKES } from '../../theme/tokens';
import { BoardLayoutMetrics, gridToBoardLocal } from './GridEffects';

const { ccclass } = _decorator;

function ccHex(hex: string, alpha = 255): CcColor {
  const c = CcColor.fromHEX(new CcColor(), hex);
  c.a = alpha;
  return c;
}

function strokeMaterial(g: Graphics, pass: MaterialStroke, x: number, y: number): void {
  if (pass.spans.length === 0) return;
  g.strokeColor = ccHex(pass.color, Math.round(pass.alpha * 255));
  g.lineWidth = pass.width;
  traceMaterialPath(g, pass.spans, x, y, -1);
  g.stroke();
}

@ccclass('YarnRenderer')
export class YarnRenderer extends Component {
  private strandsRoot: Node | null = null;
  private knotsGraphics: Graphics | null = null;

  private readonly strandNodes = new Map<string, Node>();
  private readonly dirtyStrands = new Set<string>();
  private readonly springPositions = new Map<string, Vec2>();
  private readonly targetPositions = new Map<string, Vec2>();
  private readonly blockToStrands = new Map<string, string[]>();

  private currentState: GameState | null = null;
  private lastLevelId: string | null = null;
  private metrics: BoardLayoutMetrics | null = null;
  private knotJitterTime = 0;

  protected onLoad(): void {
    this.ensureLayers();
  }

  private ensureLayers(): void {
    if (!this.strandsRoot) {
      this.strandsRoot = new Node('StrandsLayer');
      this.strandsRoot.parent = this.node;
    }
    if (!this.knotsGraphics) {
      const kNode = new Node('KnotsLayer');
      kNode.parent = this.node;
      this.knotsGraphics = kNode.addComponent(Graphics);
    }
  }

  syncState(
    state: GameState,
    metrics: BoardLayoutMetrics,
    unlockedStrandIdsOrSnap: string[] | boolean = [],
    snapSprings = false
  ): void {
    this.ensureLayers();
    const unlockedStrandIds = Array.isArray(unlockedStrandIdsOrSnap)
      ? unlockedStrandIdsOrSnap
      : [];
    const shouldSnapSprings =
      typeof unlockedStrandIdsOrSnap === 'boolean'
        ? unlockedStrandIdsOrSnap
        : snapSprings;
    const levelChanged = this.lastLevelId !== state.level.id;
    const resetSprings = levelChanged || shouldSnapSprings;

    this.lastLevelId = state.level.id;
    this.currentState = state;
    this.metrics = metrics;

    if (resetSprings) {
      this.springPositions.clear();
      this.targetPositions.clear();
      this.knotJitterTime = 0;
      this.strandNodes.forEach((n) => {
        if (n.isValid) {
          tween(n).stop();
          n.setScale(1, 1, 1);
        }
      });
    }

    this.blockToStrands.clear();
    const activeIds = new Set<string>();

    for (let i = 0; i < state.level.threads.length; i++) {
      const t = state.level.threads[i];
      activeIds.add(t.id);
      for (let k = 0; k < t.through.length; k++) {
        const bId = t.through[k];
        const list = this.blockToStrands.get(bId);
        if (list) {
          if (list.indexOf(t.id) === -1) list.push(t.id);
        } else {
          this.blockToStrands.set(bId, [t.id]);
        }
      }

      let node = this.strandNodes.get(t.id);
      if (!node || !node.isValid) {
        node = new Node(`Strand_${t.id}`);
        node.parent = this.strandsRoot!;
        node.addComponent(Graphics);
        this.strandNodes.set(t.id, node);
      }
      this.dirtyStrands.add(t.id);
    }

    this.strandNodes.forEach((node, id) => {
      if (!activeIds.has(id)) {
        node.destroy();
        this.strandNodes.delete(id);
      }
    });

    const activeBlockIds = new Set<string>();
    for (let i = 0; i < state.blocks.length; i++) {
      const b = state.blocks[i];
      activeBlockIds.add(b.id);
      const pos = gridToBoardLocal(b.cell[0], b.cell[1], metrics);
      this.targetPositions.set(b.id, new Vec2(pos.x, pos.y));
      if (resetSprings || !this.springPositions.has(b.id)) {
        this.springPositions.set(b.id, new Vec2(pos.x, pos.y));
      }
    }

    this.springPositions.forEach((_, id) => {
      if (!activeBlockIds.has(id)) {
        this.springPositions.delete(id);
      }
    });
    this.targetPositions.forEach((_, id) => {
      if (!activeBlockIds.has(id)) {
        this.targetPositions.delete(id);
      }
    });

    this.rebuildDirtyStrands();
    this.drawKnots(0);

    for (let i = 0; i < unlockedStrandIds.length; i++) {
      this.playUnlockBounce(unlockedStrandIds[i]);
    }
  }

  setBlockVisualPosition(blockId: string, lx: number, ly: number): void {
    const target = this.targetPositions.get(blockId);
    if (target) {
      target.set(lx, ly);
    } else {
      this.targetPositions.set(blockId, new Vec2(lx, ly));
    }
    this.markBlockDirty(blockId);
  }

  snapBlockSpring(blockId: string, lx: number, ly: number): void {
    this.targetPositions.set(blockId, new Vec2(lx, ly));
    this.springPositions.set(blockId, new Vec2(lx, ly));
    this.markBlockDirty(blockId);
    this.rebuildDirtyStrands();
  }

  markBlockDirty(blockId: string): void {
    const strands = this.blockToStrands.get(blockId);
    if (!strands) return;
    for (let i = 0; i < strands.length; i++) {
      this.dirtyStrands.add(strands[i]);
    }
  }

  playUnlockBounce(strandId: string): void {
    const node = this.strandNodes.get(strandId);
    if (!node || !node.isValid) return;
    tween(node).stop();
    const peak = 1 + MOTION.untangleBounce; // 1.06
    node.setScale(peak, peak, 1);
    tween(node)
      .to(
        MOTION.untangleSec,
        { scale: new Vec3(1, 1, 1) },
        { easing: 'backOut' }
      )
      .start();
  }

  protected update(dt: number): void {
    if (!this.currentState || !this.metrics) {
      return;
    }

    // Spring-follow yarn endpoints toward dragged/target block positions
    const alpha = Math.min(1, MOTION.yarnSpringStiffness + dt * 12);
    this.targetPositions.forEach((target, blockId) => {
      const spring = this.springPositions.get(blockId);
      if (!spring) {
        this.springPositions.set(blockId, target.clone());
        this.markBlockDirty(blockId);
        return;
      }
      const dx = target.x - spring.x;
      const dy = target.y - spring.y;
      if (Math.abs(dx) > 0.15 || Math.abs(dy) > 0.15) {
        spring.x = lerp(spring.x, target.x, alpha);
        spring.y = lerp(spring.y, target.y, alpha);
        this.markBlockDirty(blockId);
      } else if (dx !== 0 || dy !== 0) {
        spring.x = target.x;
        spring.y = target.y;
        this.markBlockDirty(blockId);
      }
    });

    if (this.dirtyStrands.size > 0) {
      this.rebuildDirtyStrands();
    }

    if (this.currentState.knots.length > 0) {
      this.knotJitterTime += dt;
      this.drawKnots(this.knotJitterTime);
    }
  }

  private rebuildDirtyStrands(): void {
    if (!this.currentState || !this.metrics) return;
    const threads = this.currentState.level.threads;
    for (let i = 0; i < threads.length; i++) {
      const thread = threads[i];
      if (!this.dirtyStrands.has(thread.id)) continue;
      const node = this.strandNodes.get(thread.id);
      if (!node || !node.isValid) continue;
      const g = node.getComponent(Graphics);
      if (g) {
        this.drawSingleStrand(g, thread, this.currentState, this.metrics);
      }
    }
    this.dirtyStrands.clear();
  }

  private getBlockLocalPos(blockId: string): Vec2 | null {
    const sp = this.springPositions.get(blockId);
    if (sp) return sp;
    return this.targetPositions.get(blockId) ?? null;
  }

  private drawSingleStrand(
    g: Graphics,
    thread: Thread,
    state: GameState,
    metrics: BoardLayoutMetrics
  ): void {
    g.clear();
    const isLocked = state.strands[thread.id] === 'locked';
    const swatch = PALETTE.colors[thread.color];
    const mainWidth =
      thread.style === 'double' ? STROKES.yarnDoubleMain : STROKES.yarnMain;

    // Expand bends in the same order as core/geometry.ts, using screen Y for the material.
    const vertices: YarnVertex[] = [];
    for (let i = 0; i < thread.through.length - 1; i++) {
      const fromId = thread.through[i];
      const toId = thread.through[i + 1];
      const from = this.getBlockLocalPos(fromId);
      const to = this.getBlockLocalPos(toId);
      if (!from || !to) continue;
      if (vertices.length === 0) vertices.push({ x: from.x, y: -from.y, blockId: fromId });
      for (const [x, y] of thread.bends?.[i] ?? []) {
        const bend = gridToBoardLocal(x, y, metrics);
        vertices.push({ x: bend.x, y: -bend.y });
      }
      vertices.push({ x: to.x, y: -to.y, blockId: toId });
    }

    const material = getYarnMaterial(vertices, thread.id, metrics.cellSize * 0.4, mainWidth);
    if (material.path.length === 0) return;
    g.lineCap = Graphics.LineCap.ROUND;
    g.lineJoin = Graphics.LineJoin.ROUND;
    for (const pass of yarnStrokes(material, swatch, mainWidth, isLocked)) {
      strokeMaterial(g, pass, pass.x, -pass.y);
    }
  }

  private drawKnots(timeSec: number): void {
    const g = this.knotsGraphics;
    if (!g || !this.currentState || !this.metrics) return;
    g.clear();

    const knots = this.currentState.knots;
    if (knots.length === 0) return;
    const passes = knotStrokes(Math.max(5.5, this.metrics.cellSize * 0.14));
    g.lineCap = Graphics.LineCap.ROUND;
    g.lineJoin = Graphics.LineJoin.ROUND;
    for (let i = 0; i < knots.length; i++) {
      const k = knots[i];
      const base = gridToBoardLocal(k.x, k.y, this.metrics);
      const jx = Math.sin(timeSec * 14 + i * 2.1) * 1.1;
      const jy = Math.cos(timeSec * 11 + i * 1.7) * 0.8;
      const kx = base.x + jx;
      const ky = base.y + jy;

      for (const pass of passes) {
        strokeMaterial(g, pass, kx + pass.x, ky - pass.y);
      }
    }
  }
}
