import {
  _decorator,
  Component,
  EventTouch,
  lerp,
  Node,
  UITransform,
  Vec3,
} from 'cc';
import { cellKey } from '../../core/geometry';
import {
  calculateStars,
  canSummonAnt,
  isBlockFree,
  validateDrop,
} from '../../core/rules';
import { solveFromState } from '../../core/solver';
import { applyMove, createGameState, resetLevel, undoMove } from '../../core/state';
import type {
  Block,
  Cell,
  GameState,
  LevelFile,
  MoveRejectReason,
  SolverMove,
} from '../../core/types';
import { MOTION, TOUCH } from '../../theme/tokens';
import type { ActiveBoardHideHandler, GameApp } from '../managers/GameApp';
import { AntCourier } from './AntCourier';
import { BlockView } from './BlockView';
import {
  boardLocalToGrid,
  BoardLayoutMetrics,
  GridEffects,
  gridToBoardLocal,
} from './GridEffects';
import { YarnRenderer } from './YarnRenderer';

const { ccclass } = _decorator;

export type BoardDragPhase = 'IDLE' | 'DOWN' | 'DRAG' | 'VALIDATE';

export interface BoardCallbacks {
  onStateChanged?: (state: GameState) => void;
  onMoveRejected?: (reason: MoveRejectReason) => void;
  onLevelWon?: (state: GameState, stars: 1 | 2 | 3, durationMs: number) => void;
}

export function calculateBoardMetrics(
  availableWidth: number,
  availableHeight: number,
  cols: number,
  rows: number
): BoardLayoutMetrics {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(1, rows);
  const usableW = Math.max(
    TOUCH.minBoardSizePt,
    availableWidth - TOUCH.boardMarginPt * 2
  );
  const usableH = Math.max(
    TOUCH.minBoardSizePt,
    availableHeight - TOUCH.boardMarginPt * 2
  );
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

@ccclass('BoardController')
export class BoardController
  extends Component
  implements ActiveBoardHideHandler
{
  private gridEffects: GridEffects | null = null;
  private yarnRenderer: YarnRenderer | null = null;
  private blockLayer: Node | null = null;
  private antCourier: AntCourier | null = null;

  private readonly blockViews = new Map<string, BlockView>();
  private gameApp: GameApp | null = null;
  private callbacks: BoardCallbacks = {};

  private gameState: GameState | null = null;
  private metrics: BoardLayoutMetrics | null = null;
  private isDaily = false;
  private colorblindMode = false;

  // Single-finger drag state machine
  private dragPhase: BoardDragPhase = 'IDLE';
  private activeTouchId: number | null = null;
  private activeBlockId: string | null = null;
  private linkedGroupIds: string[] = [];
  private pointerStartLocal = new Vec3(0, 0, 0);
  private pointerOffsetLocal = new Vec3(0, 0, 0);
  private dragTargetLocal = new Vec3(0, 0, 0);
  private dragCurrentLocal = new Vec3(0, 0, 0);
  private dragPrevFrameLocal = new Vec3(0, 0, 0);
  private activeBlockOriginLocal = new Vec3(0, 0, 0);

  private lastHintTimeSec = -10;
  private elapsedTimeSec = 0;
  private unsubscribeSettings: (() => void) | null = null;

  get state(): GameState | null {
    return this.gameState;
  }

  get currentDragPhase(): BoardDragPhase {
    return this.dragPhase;
  }

  get currentTouchId(): number | null {
    return this.activeTouchId;
  }

  protected onLoad(): void {
    this.ensureSubLayers();
    this.bindTouchEvents();
  }

  protected onDisable(): void {
    this.cancelDragOnHide();
    this.stopAllActiveTweens();
  }

  protected onDestroy(): void {
    this.unbindTouchEvents();
    this.unsubscribeSettings?.();
    this.gameApp?.registerActiveBoard(null);
  }

  private ensureSubLayers(): void {
    if (!this.getComponent(UITransform)) {
      this.addComponent(UITransform)?.setContentSize(640, 640);
    }
    if (!this.gridEffects) {
      const n = new Node('GridEffectsLayer');
      n.parent = this.node;
      this.gridEffects = n.addComponent(GridEffects);
    }
    if (!this.yarnRenderer) {
      const n = new Node('YarnRendererLayer');
      n.parent = this.node;
      this.yarnRenderer = n.addComponent(YarnRenderer);
    }
    if (!this.blockLayer) {
      this.blockLayer = new Node('BlockViewsLayer');
      this.blockLayer.parent = this.node;
    }
    if (!this.antCourier) {
      const n = new Node('AntCourierLayer');
      n.parent = this.node;
      this.antCourier = n.addComponent(AntCourier);
    }
  }

  bindApp(app: GameApp, callbacks: BoardCallbacks = {}): void {
    this.gameApp = app;
    this.callbacks = callbacks;
    this.colorblindMode = app.save.settings.colorblindMode;
    app.registerActiveBoard(this);

    this.unsubscribeSettings?.();
    this.unsubscribeSettings = app.save.onSettingsChanged((settings) => {
      this.colorblindMode = settings.colorblindMode;
      this.refreshColorblindOverlays();
    });
  }

  loadLevel(
    level: LevelFile,
    availableWidth = 660,
    availableHeight = 760,
    isDaily = false,
    restoredState?: GameState | null
  ): GameState {
    this.ensureSubLayers();
    this.cancelDragOnHide();
    this.stopAllActiveTweens();

    this.isDaily = isDaily;
    this.gameState = restoredState ?? createGameState(level, Date.now());
    this.metrics = calculateBoardMetrics(
      availableWidth,
      availableHeight,
      level.size[0],
      level.size[1]
    );

    this.getComponent(UITransform)?.setContentSize(
      this.metrics.boardWidth + 24,
      this.metrics.boardHeight + 24
    );

    this.gridEffects?.clearHint();
    this.gridEffects?.renderLevel(
      this.gameState,
      this.metrics,
      this.colorblindMode
    );
    this.syncBlockViews();
    this.yarnRenderer?.syncState(this.gameState, this.metrics, [], true);

    this.gameApp?.emitTelemetry({
      type: 'level_start',
      timestamp: Date.now(),
      levelId: level.id,
    });
    this.callbacks.onStateChanged?.(this.gameState);
    return this.gameState;
  }

  private syncBlockViews(): void {
    if (!this.gameState || !this.metrics || !this.blockLayer) return;
    const activeIds = new Set<string>();

    for (let i = 0; i < this.gameState.blocks.length; i++) {
      const b = this.gameState.blocks[i];
      activeIds.add(b.id);
      let view = this.blockViews.get(b.id);
      if (!view || !view.isValid) {
        const bNode = new Node(`Block_${b.id}`);
        bNode.parent = this.blockLayer;
        view = bNode.addComponent(BlockView);
        this.blockViews.set(b.id, view);
      }
      const locked = !isBlockFree(this.gameState, b.id);
      view.configure(b, this.metrics.cellSize, this.colorblindMode, locked);
      const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
      view.setAnchorPosition(pos.x, pos.y);
    }

    this.blockViews.forEach((view, id) => {
      if (!activeIds.has(id)) {
        view.node.destroy();
        this.blockViews.delete(id);
      }
    });
  }

  private refreshColorblindOverlays(): void {
    if (!this.gameState) return;
    this.gridEffects?.updateColorblindMode(this.gameState, this.colorblindMode);
    this.blockViews.forEach((view) => {
      view.setColorblindMode(this.colorblindMode);
    });
  }

  undo(): boolean {
    if (!this.gameState || !this.metrics) return false;
    this.cancelDragOnHide();
    this.stopAllActiveTweens();
    const { state: prevState, undone } = undoMove(this.gameState);
    if (!undone) return false;

    this.gameState = prevState;
    this.gridEffects?.clearHint();
    this.gridEffects?.syncGhosts(this.gameState, this.metrics);
    this.gridEffects?.renderLevel(
      this.gameState,
      this.metrics,
      this.colorblindMode
    );
    this.syncBlockViews();
    this.yarnRenderer?.syncState(this.gameState, this.metrics);
    this.gameApp?.save.saveActiveLevel(this.gameState, this.isDaily);
    this.gameApp?.audioManager?.playSfx('ui_click');
    this.callbacks.onStateChanged?.(this.gameState);
    return true;
  }

  reset(): boolean {
    if (!this.gameState || !this.metrics) return false;
    this.cancelDragOnHide();
    this.stopAllActiveTweens();
    this.gameState = resetLevel(this.gameState, Date.now());
    this.gridEffects?.clearHint();
    this.gridEffects?.renderLevel(
      this.gameState,
      this.metrics,
      this.colorblindMode
    );
    this.syncBlockViews();
    this.yarnRenderer?.syncState(this.gameState, this.metrics, [], true);
    this.gameApp?.save.saveActiveLevel(this.gameState, this.isDaily);
    this.gameApp?.audioManager?.playSfx('ui_click');
    this.callbacks.onStateChanged?.(this.gameState);
    return true;
  }

  requestHint(): SolverMove | null {
    if (!this.gameState || !this.metrics) return null;
    if (this.elapsedTimeSec - this.lastHintTimeSec < MOTION.hintCooldownSec) {
      return null;
    }
    this.lastHintTimeSec = this.elapsedTimeSec;

    const solved = solveFromState(this.gameState, { timeoutMs: 2500 });
    if (!solved.nextHintMove) {
      return null;
    }

    const block = this.findBlock(solved.nextHintMove.blockId);
    if (block) {
      this.gridEffects?.showHint(
        block.cell,
        solved.nextHintMove.to,
        this.metrics
      );
    }
    this.gameApp?.emitTelemetry({
      type: 'hint_click',
      timestamp: Date.now(),
      levelId: this.gameState.level.id,
      steps: this.gameState.steps,
    });
    this.gameApp?.audioManager?.playSfx('ui_click');
    return solved.nextHintMove;
  }

  cancelDragOnHide(): void {
    if (this.dragPhase === 'IDLE' || !this.gameState || !this.metrics) {
      this.activeTouchId = null;
      this.activeBlockId = null;
      this.dragPhase = 'IDLE';
      this.antCourier?.hideImmediately();
      return;
    }

    const movingIds = this.activeBlockId
      ? [this.activeBlockId, ...this.linkedGroupIds]
      : [];
    for (let i = 0; i < movingIds.length; i++) {
      const b = this.findBlock(movingIds[i]);
      const view = this.blockViews.get(movingIds[i]);
      if (b && view && this.metrics) {
        const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
        view.stopActiveTweens();
        view.setAnchorPosition(pos.x, pos.y);
        this.yarnRenderer?.snapBlockSpring(b.id, pos.x, pos.y);
      }
    }

    this.gameApp?.audioManager?.stopDragRustle();
    this.antCourier?.hideImmediately();
    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';
  }

  protected update(dt: number): void {
    this.elapsedTimeSec += dt;
    if (
      this.dragPhase !== 'DRAG' ||
      !this.activeBlockId ||
      !this.metrics ||
      !this.gameState
    ) {
      return;
    }

    // 8% drag lag -> follow factor 1 - 0.08 = 0.92 modulated gently by dt
    const follow = Math.min(1, (1 - MOTION.dragLag) * Math.min(1, dt * 60));
    this.dragPrevFrameLocal.set(this.dragCurrentLocal);
    this.dragCurrentLocal.x = lerp(
      this.dragCurrentLocal.x,
      this.dragTargetLocal.x,
      follow
    );
    this.dragCurrentLocal.y = lerp(
      this.dragCurrentLocal.y,
      this.dragTargetLocal.y,
      follow
    );

    const dx = this.dragCurrentLocal.x - this.activeBlockOriginLocal.x;
    const dy = this.dragCurrentLocal.y - this.activeBlockOriginLocal.y;

    const primaryView = this.blockViews.get(this.activeBlockId);
    primaryView?.node.setPosition(
      this.dragCurrentLocal.x,
      this.dragCurrentLocal.y,
      0
    );
    this.yarnRenderer?.setBlockVisualPosition(
      this.activeBlockId,
      this.dragCurrentLocal.x,
      this.dragCurrentLocal.y
    );

    for (let i = 0; i < this.linkedGroupIds.length; i++) {
      const lid = this.linkedGroupIds[i];
      const lb = this.findBlock(lid);
      const lv = this.blockViews.get(lid);
      if (lb && lv) {
        const origin = gridToBoardLocal(lb.cell[0], lb.cell[1], this.metrics);
        const lx = origin.x + dx;
        const ly = origin.y + dy;
        lv.node.setPosition(lx, ly, 0);
        this.yarnRenderer?.setBlockVisualPosition(lid, lx, ly);
      }
    }

    if (canSummonAnt(this.gameState, this.activeBlockId)) {
      this.antCourier?.followBlock(
        this.dragCurrentLocal.x,
        this.dragCurrentLocal.y,
        dx,
        dy,
        this.metrics.cellSize
      );
    }

    const frameDist = Math.hypot(
      this.dragCurrentLocal.x - this.dragPrevFrameLocal.x,
      this.dragCurrentLocal.y - this.dragPrevFrameLocal.y
    );
    const speed = dt > 1e-4 ? frameDist / dt : 0;
    this.gameApp?.audioManager?.updateDragRustleSpeed(speed);
  }

  private bindTouchEvents(): void {
    this.node.on(Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.on(Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.on(Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.on(Node.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
  }

  private unbindTouchEvents(): void {
    this.node.off(Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.off(Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.off(Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.off(Node.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
  }

  private toBoardLocal(event: EventTouch): Vec3 | null {
    const uiTransform = this.getComponent(UITransform);
    if (!uiTransform) return null;
    const uiLoc = event.getUILocation();
    const local = uiTransform.convertToNodeSpaceAR(
      new Vec3(uiLoc.x, uiLoc.y, 0)
    );
    return local;
  }

  private onTouchStart(event: EventTouch): void {
    const touchId = event.getID();
    // Strict null check + first-touch wins (ignore multi-touch & pinch)
    if (touchId === null || this.activeTouchId !== null) {
      return;
    }
    if (!this.gameState || !this.metrics || this.gameState.won) {
      return;
    }

    this.gameApp?.audioManager?.unlockOnGesture();

    const local = this.toBoardLocal(event);
    if (!local) return;

    const hitBlock = this.hitTestMovableBlock(local.x, local.y);
    if (!hitBlock) return;

    // Non-queueing interruption: snap/stop lingering tweens immediately
    this.stopAllActiveTweens();

    this.activeTouchId = touchId;
    this.activeBlockId = hitBlock.id;
    this.dragPhase = 'DOWN';
    this.pointerStartLocal.set(local);

    const origin = gridToBoardLocal(
      hitBlock.cell[0],
      hitBlock.cell[1],
      this.metrics
    );
    this.activeBlockOriginLocal.set(origin.x, origin.y, 0);
    this.dragCurrentLocal.set(origin.x, origin.y, 0);
    this.dragTargetLocal.set(origin.x, origin.y, 0);
    this.pointerOffsetLocal.set(origin.x - local.x, origin.y - local.y, 0);

    this.linkedGroupIds = [];
    if (hitBlock.type === 'linked' && hitBlock.linkGroup) {
      for (let i = 0; i < this.gameState.blocks.length; i++) {
        const b = this.gameState.blocks[i];
        if (
          b.id !== hitBlock.id &&
          b.type === 'linked' &&
          b.linkGroup === hitBlock.linkGroup &&
          !b.placed
        ) {
          this.linkedGroupIds.push(b.id);
        }
      }
    }

    this.gameApp?.audioManager?.playSfx('pickup');
    if (canSummonAnt(this.gameState, hitBlock.id)) {
      this.antCourier?.summonForBlock(
        origin.x,
        origin.y,
        0,
        1,
        this.metrics.boardWidth,
        this.metrics.boardHeight,
        this.metrics.cellSize
      );
    }
  }

  private onTouchMove(event: EventTouch): void {
    const touchId = event.getID();
    if (
      touchId === null ||
      touchId !== this.activeTouchId ||
      !this.activeBlockId ||
      !this.metrics ||
      !this.gameState
    ) {
      return;
    }

    const local = this.toBoardLocal(event);
    if (!local) return;

    if (this.dragPhase === 'DOWN') {
      const dist = Math.hypot(
        local.x - this.pointerStartLocal.x,
        local.y - this.pointerStartLocal.y
      );
      if (dist <= MOTION.dragThresholdPx) {
        return;
      }
      this.dragPhase = 'DRAG';
      this.gridEffects?.clearHint();
      this.gameApp?.audioManager?.startDragRustle();
      if (canSummonAnt(this.gameState, this.activeBlockId)) {
        this.antCourier?.skipToCarry(
          this.dragCurrentLocal.x,
          this.dragCurrentLocal.y,
          local.x - this.pointerStartLocal.x,
          local.y - this.pointerStartLocal.y,
          this.metrics.cellSize
        );
      }
    }

    if (this.dragPhase === 'DRAG') {
      const rawX = local.x + this.pointerOffsetLocal.x;
      const rawY = local.y + this.pointerOffsetLocal.y;
      const clamped = this.clampDragPosition(rawX, rawY);
      this.dragTargetLocal.set(clamped.x, clamped.y, 0);
    }
  }

  private onTouchEnd(event: EventTouch): void {
    const touchId = event.getID();
    if (touchId === null || touchId !== this.activeTouchId) {
      return;
    }
    this.finishDrag();
  }

  private onTouchCancel(event: EventTouch): void {
    const touchId = event.getID();
    if (touchId === null || touchId !== this.activeTouchId) {
      return;
    }
    this.cancelDragOnHide();
  }

  private finishDrag(): void {
    if (!this.gameState || !this.metrics || !this.activeBlockId) {
      this.cancelDragOnHide();
      return;
    }

    const blockId = this.activeBlockId;
    const wasDragging = this.dragPhase === 'DRAG';
    this.dragPhase = 'VALIDATE';
    this.gameApp?.audioManager?.stopDragRustle();

    if (!wasDragging) {
      this.activeTouchId = null;
      this.activeBlockId = null;
      this.linkedGroupIds = [];
      this.dragPhase = 'IDLE';
      this.antCourier?.releaseToIdle();
      return;
    }

    const dropGrid = boardLocalToGrid(
      this.dragTargetLocal.x,
      this.dragTargetLocal.y,
      this.metrics
    );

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
        const movingIds = [blockId, ...this.linkedGroupIds];
        for (let i = 0; i < movingIds.length; i++) {
          const b = this.findBlock(movingIds[i]);
          const view = this.blockViews.get(movingIds[i]);
          if (b && view) {
            const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
            view.setAnchorPosition(pos.x, pos.y);
            this.yarnRenderer?.snapBlockSpring(b.id, pos.x, pos.y);
          }
        }
        this.antCourier?.releaseToIdle();
        this.activeTouchId = null;
        this.activeBlockId = null;
        this.linkedGroupIds = [];
        this.dragPhase = 'IDLE';
        return;
      }
      this.rejectAndRebound(
        blockId,
        validation.reason,
        validation.blockedCell,
        validation.targetCell
      );
      return;
    }

    const { state: nextState, moveRecord } = applyMove(
      this.gameState,
      blockId,
      validation.targetCell
    );
    this.gameState = nextState;

    const unlockedStrands: string[] = [];
    const strandKeys = Object.keys(this.gameState.strands);
    for (let i = 0; i < strandKeys.length; i++) {
      const sid = strandKeys[i];
      if (prevStrands[sid] === 'locked' && this.gameState.strands[sid] === 'free') {
        unlockedStrands.push(sid);
      }
    }

    this.syncBlockViews();
    this.yarnRenderer?.syncState(this.gameState, this.metrics, unlockedStrands);

    if (
      validation.newlyRevealedGhosts &&
      validation.newlyRevealedGhosts.length > 0
    ) {
      this.gridEffects?.syncGhosts(this.gameState, this.metrics);
    }

    const placedBlockIds: string[] = [];
    if (moveRecord?.placed) {
      placedBlockIds.push(blockId);
    }
    if (moveRecord?.linkedWith) {
      for (let i = 0; i < moveRecord.linkedWith.length; i++) {
        const lm = moveRecord.linkedWith[i];
        if (lm.placed) {
          placedBlockIds.push(lm.blockId);
        }
      }
    }

    if (placedBlockIds.length > 0) {
      for (let i = 0; i < placedBlockIds.length; i++) {
        const pid = placedBlockIds[i];
        const placedBlock = this.findBlock(pid);
        const view = this.blockViews.get(pid);
        if (placedBlock && view) {
          const pos = gridToBoardLocal(
            placedBlock.cell[0],
            placedBlock.cell[1],
            this.metrics
          );
          view.playPlaceSqueeze();
          this.gridEffects?.spawnPlacementBurst(pos.x, pos.y, placedBlock.color);
        }
      }
      this.gameApp?.audioManager?.playSfx('place');
      this.gameApp?.haptics.triggerPlace();
    }

    if (unlockedStrands.length > 0) {
      if (placedBlockIds.length === 0) {
        this.gameApp?.audioManager?.playSfx('untangle');
      }
      const b = this.findBlock(blockId);
      if (b) {
        const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
        this.gridEffects?.spawnUntangleSparkle(pos.x, pos.y);
      }
    }

    if (this.gameState.knots.length > prevKnotCount) {
      this.gameApp?.audioManager?.playSfx('knot');
      this.gameApp?.emitTelemetry({
        type: 'knot_created',
        timestamp: Date.now(),
        levelId: this.gameState.level.id,
        knotCount: this.gameState.knots.length,
      });
    }

    this.antCourier?.releaseToIdle();
    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';

    this.gameApp?.save.saveActiveLevel(this.gameState, this.isDaily);
    this.callbacks.onStateChanged?.(this.gameState);

    if (this.gameState.won) {
      const durationMs = Math.max(0, Date.now() - this.gameState.startTimeMs);
      const stars = calculateStars(
        this.gameState.steps,
        this.gameState.level.par
      );
      this.gameApp?.audioManager?.playSfx('win');
      this.gameApp?.emitTelemetry({
        type: 'level_finish',
        timestamp: Date.now(),
        levelId: this.gameState.level.id,
        steps: this.gameState.steps,
        par: this.gameState.level.par,
        undo_count: this.gameState.undoCount,
        duration: durationMs,
      });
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

    const movingIds = [blockId, ...this.linkedGroupIds];
    for (let i = 0; i < movingIds.length; i++) {
      const b = this.findBlock(movingIds[i]);
      const view = this.blockViews.get(movingIds[i]);
      if (b && view) {
        const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
        view.playRejectShake(pos.x, pos.y);
        this.yarnRenderer?.snapBlockSpring(b.id, pos.x, pos.y);
      }
    }

    if (reason === 'oneway_blocked' && blockedCell) {
      this.gridEffects?.blinkOneway(blockedCell);
    }

    if (
      (reason === 'slot_wrong_color' ||
        reason === 'strand_locked' ||
        reason === 'slot_already_filled') &&
      targetCell
    ) {
      const k = cellKey(targetCell);
      for (let i = 0; i < this.gameState.slots.length; i++) {
        if (cellKey(this.gameState.slots[i].cell) === k) {
          this.gridEffects?.shakeSlot(this.gameState.slots[i].id);
          break;
        }
      }
    }

    this.gameApp?.audioManager?.playSfx('reject');
    this.gameApp?.haptics.triggerReject();
    this.antCourier?.releaseToIdle();

    this.activeTouchId = null;
    this.activeBlockId = null;
    this.linkedGroupIds = [];
    this.dragPhase = 'IDLE';

    this.callbacks.onMoveRejected?.(reason);
  }

  private stopAllActiveTweens(): void {
    this.blockViews.forEach((view) => view.stopActiveTweens());
    this.antCourier?.hideImmediately();
  }

  private hitTestMovableBlock(lx: number, ly: number): Block | null {
    if (!this.gameState || !this.metrics) return null;
    const halfHit = this.metrics.cellSize * 0.4 + TOUCH.dragHitPadPt;

    for (let i = this.gameState.blocks.length - 1; i >= 0; i--) {
      const b = this.gameState.blocks[i];
      if (b.type === 'anchor' || b.placed) {
        continue;
      }
      const pos = gridToBoardLocal(b.cell[0], b.cell[1], this.metrics);
      if (
        Math.abs(lx - pos.x) <= halfHit &&
        Math.abs(ly - pos.y) <= halfHit
      ) {
        return b;
      }
    }
    return null;
  }

  private clampDragPosition(lx: number, ly: number): { x: number; y: number } {
    if (!this.metrics) return { x: lx, y: ly };
    const halfW = this.metrics.boardWidth * 0.5 - this.metrics.cellSize * 0.5;
    const halfH = this.metrics.boardHeight * 0.5 - this.metrics.cellSize * 0.5;
    return {
      x: Math.max(-halfW, Math.min(halfW, lx)),
      y: Math.max(-halfH, Math.min(halfH, ly)),
    };
  }

  private findBlock(blockId: string): Block | undefined {
    if (!this.gameState) return undefined;
    for (let i = 0; i < this.gameState.blocks.length; i++) {
      if (this.gameState.blocks[i].id === blockId) {
        return this.gameState.blocks[i];
      }
    }
    return undefined;
  }
}
