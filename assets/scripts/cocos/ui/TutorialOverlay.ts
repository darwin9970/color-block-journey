import {
  _decorator,
  assetManager,
  Color as CcColor,
  Component,
  Graphics,
  ImageAsset,
  Label,
  Node,
  Rect,
  Sprite,
  SpriteFrame,
  Texture2D,
  Tween,
  tween,
  UIOpacity,
  UITransform,
  Vec3,
} from 'cc';
import { solveFromState } from '../../core/solver';
import type { GameState, LevelFile } from '../../core/types';
import { MOTION, PALETTE, RADII, STROKES, TYPOGRAPHY } from '../../theme/tokens';
import { BoardLayoutMetrics, gridToBoardLocal } from '../board/GridEffects';
import type { GameApp } from '../managers/GameApp';

const { ccclass, property } = _decorator;

function ccHex(hex: string, alpha = 255): CcColor {
  const c = CcColor.fromHEX(new CcColor(), hex);
  c.a = alpha;
  return c;
}

@ccclass('TutorialOverlay')
export class TutorialOverlay extends Component {
  @property(Node)
  private fingerNode: Node | null = null;

  @property(Sprite)
  private fingerSprite: Sprite | null = null;

  @property(Node)
  private antDemoNode: Node | null = null;

  @property(Graphics)
  private dashedGraphics: Graphics | null = null;

  @property(Node)
  private captionCard: Node | null = null;

  @property(Label)
  private captionLabel: Label | null = null;

  private app: GameApp | null = null;
  private fingerGraphicsNode: Node | null = null;
  private activeTutorial: 'L01' | 'L02' | 'L04' | 'L09' | null = null;
  private boardNodeRef: Node | null = null;
  private boardOffset = new Vec3(0, 0, 0);

  protected onLoad(): void {
    this.ensureUI();
    this.hideAll();
  }

  protected onDisable(): void {
    this.restoreBoardZoom();
    this.hideAll();
  }

  bindApp(app: GameApp): void {
    this.app = app;
  }

  private ensureUI(): void {
    // Non-blocking overlay: never attach BlockInputEvents so board touches pass through!
    const rootTf =
      this.getComponent(UITransform) ?? this.addComponent(UITransform);
    rootTf?.setContentSize(750, 1334);

    if (!this.dashedGraphics) {
      const n = new Node('DashedPointer');
      n.parent = this.node;
      n.addComponent(UITransform).setContentSize(750, 1334);
      this.dashedGraphics = n.addComponent(Graphics);
    }

    if (!this.fingerNode) {
      const n = new Node('FingerHint');
      n.parent = this.node;
      n.addComponent(UITransform).setContentSize(56, 56);
      const op = n.addComponent(UIOpacity);
      op.opacity = 255;

      const fgNode = new Node('FingerGraphics');
      fgNode.parent = n;
      fgNode.addComponent(UITransform).setContentSize(56, 56);
      const g = fgNode.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 235);
      g.strokeColor = ccHex(PALETTE.colors.pink.dark, 255);
      g.lineWidth = 2.4;
      g.circle(0, 0, 18);
      g.fill();
      g.stroke();
      this.fingerGraphicsNode = fgNode;

      const fsNode = new Node('FingerSprite');
      fsNode.parent = n;
      fsNode.addComponent(UITransform).setContentSize(56, 56);
      const sp = fsNode.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      fsNode.active = false;

      this.fingerSprite = sp;
      this.fingerNode = n;
      this.loadFingerTexture();
    }

    if (!this.antDemoNode) {
      const n = new Node('AntDemo');
      n.parent = this.node;
      n.addComponent(UITransform).setContentSize(44, 44);
      n.addComponent(UIOpacity);

      const agNode = new Node('AntGraphics');
      agNode.parent = n;
      agNode.addComponent(UITransform).setContentSize(44, 44);
      const g = agNode.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.ink2, 240);
      g.circle(0, -6, 6);
      g.fill();
      g.fillColor = ccHex(PALETTE.ink, 240);
      g.circle(0, 2, 4.5);
      g.fill();
      g.fillColor = ccHex(PALETTE.ink2, 240);
      g.circle(0, 9, 4.8);
      g.fill();

      const asNode = new Node('AntSprite');
      asNode.parent = n;
      asNode.addComponent(UITransform).setContentSize(44, 44);
      const sp = asNode.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      asNode.active = false;

      this.antDemoNode = n;
      this.loadAntDemoFrame(sp, agNode);
    }

    if (!this.captionCard) {
      const card = new Node('CaptionCard');
      card.parent = this.node;
      card.setPosition(0, -280, 0);
      card.addComponent(UITransform).setContentSize(480, 68);
      const g = card.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 245);
      g.strokeColor = ccHex(PALETTE.lineStrong, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-240, -34, 480, 68, RADII.card);
      g.fill();
      g.stroke();

      const lblNode = new Node('CaptionLabel');
      lblNode.parent = card;
      lblNode.addComponent(UITransform).setContentSize(450, 56);
      const lbl = lblNode.addComponent(Label);
      lbl.fontSize = 22;
      lbl.lineHeight = 30;
      lbl.useSystemFont = TYPOGRAPHY.useSystemFont;
      lbl.fontFamily = TYPOGRAPHY.sans;
      lbl.color = ccHex(PALETTE.ink, 255);
      lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
      lbl.verticalAlign = Label.VerticalAlign.CENTER;

      this.captionCard = card;
      this.captionLabel = lbl;
    }
  }

  private loadFingerTexture(): void {
    const main = assetManager.main;
    if (!main) return;
    main.load('boot/textures/finger_hint', ImageAsset, (err, img) => {
      if (
        err ||
        !img ||
        !this.isValid ||
        !this.fingerSprite ||
        !this.fingerSprite.isValid
      ) {
        return;
      }
      const tex = new Texture2D();
      tex.image = img;
      const sf = new SpriteFrame();
      sf.texture = tex;
      this.fingerSprite.spriteFrame = sf;
      this.fingerSprite.node.active = true;
      if (this.fingerGraphicsNode && this.fingerGraphicsNode.isValid) {
        this.fingerGraphicsNode.active = false;
      }
    });
  }

  private loadAntDemoFrame(sp: Sprite, fallbackNode: Node): void {
    const main = assetManager.main;
    if (!main) return;
    main.load('boot/textures/ant_spritesheet', ImageAsset, (err, img) => {
      if (err || !img || !this.isValid || !sp.isValid) return;
      const tex = new Texture2D();
      tex.image = img;
      const sf = new SpriteFrame();
      sf.texture = tex;
      sf.rect = new Rect(0, 0, 96, 96);
      sp.spriteFrame = sf;
      sp.node.active = true;
      if (fallbackNode.isValid) {
        fallbackNode.active = false;
      }
    });
  }

  beginForState(
    state: GameState,
    level: LevelFile,
    metrics: BoardLayoutMetrics,
    boardNode: Node
  ): void {
    this.ensureUI();
    this.restoreBoardZoom();
    this.hideAll();
    this.boardNodeRef = boardNode;
    this.boardOffset.set(boardNode.position);

    const tut = level.tutorial;
    if (!tut || !this.app || this.app.save.isTutorialSeen(tut)) {
      return;
    }

    this.activeTutorial = tut;
    if (tut === 'L01') {
      this.startL01FingerSwipe(state, metrics);
    } else if (tut === 'L02') {
      this.startL02KnotZoom(state, metrics, boardNode);
    } else if (tut === 'L04') {
      this.startL04DashedPointer(state, metrics);
    } else if (tut === 'L09') {
      this.startL09AntDemo(state, metrics);
    }
  }

  onStateChanged(state: GameState): void {
    if (!this.activeTutorial || !this.app) return;

    if (this.activeTutorial === 'L01' && state.steps >= 1) {
      this.app.save.markTutorialSeen('L01');
      this.hideAll();
    } else if (
      this.activeTutorial === 'L02' &&
      (state.knots.length === 0 || state.steps > 0)
    ) {
      this.app.save.markTutorialSeen('L02');
      this.restoreBoardZoom(true);
      this.hideAll();
    } else if (
      this.activeTutorial === 'L04' &&
      (state.knots.length === 0 || state.steps > 0)
    ) {
      this.app.save.markTutorialSeen('L04');
      this.hideAll();
    } else if (this.activeTutorial === 'L09' && state.steps >= 1) {
      this.app.save.markTutorialSeen('L09');
      this.hideAll();
    }
  }

  private toOverlayPos(boardLocalX: number, boardLocalY: number): Vec3 {
    return new Vec3(
      this.boardOffset.x + boardLocalX,
      this.boardOffset.y + boardLocalY,
      0
    );
  }

  private startL01FingerSwipe(
    state: GameState,
    metrics: BoardLayoutMetrics
  ): void {
    if (!this.fingerNode || !this.captionCard || !this.captionLabel) return;
    const solved = solveFromState(state, { timeoutMs: 1200 });
    const hintMove = solved.nextHintMove;
    const block =
      (hintMove
        ? state.blocks.find((b) => b.id === hintMove.blockId)
        : undefined) ?? state.blocks[0];
    if (!block) return;

    const fromLocal = gridToBoardLocal(block.cell[0], block.cell[1], metrics);
    const toCell = hintMove ? hintMove.to : ([1, 0] as const);
    const toLocal = gridToBoardLocal(toCell[0], toCell[1], metrics);
    const fromPos = this.toOverlayPos(fromLocal.x, fromLocal.y);
    const toPos = this.toOverlayPos(toLocal.x, toLocal.y);

    this.fingerNode.active = true;
    const op =
      this.fingerNode.getComponent(UIOpacity) ??
      this.fingerNode.addComponent(UIOpacity);
    Tween.stopAllByTarget(this.fingerNode);
    Tween.stopAllByTarget(op);

    this.fingerNode.setScale(1, 1, 1);
    this.fingerNode.setPosition(fromPos);
    op.opacity = 255;

    tween(this.fingerNode)
      .repeatForever(
        tween()
          .call(() => {
            this.fingerNode?.setPosition(fromPos);
            op.opacity = 255;
          })
          .to(0.7, { position: toPos }, { easing: 'cubicInOut' })
          .delay(0.2)
          .call(() => {
            op.opacity = 0;
          })
          .delay(0.25)
      )
      .start();

    this.showCaption('拖动色块，理顺毛线', 0, -320);
  }

  private startL02KnotZoom(
    state: GameState,
    metrics: BoardLayoutMetrics,
    boardNode: Node
  ): void {
    if (state.knots.length === 0) return;
    Tween.stopAllByTarget(boardNode);
    tween(boardNode)
      .to(
        MOTION.tutorialKnotZoomSec,
        {
          scale: new Vec3(
            MOTION.tutorialKnotZoomScale,
            MOTION.tutorialKnotZoomScale,
            1
          ),
        },
        { easing: 'cubicOut' }
      )
      .start();

    const knot = state.knots[0];
    const pos = gridToBoardLocal(knot.x, knot.y, metrics);
    this.showCaption(
      '线缠住了，动一动旁边的块',
      this.boardOffset.x + pos.x,
      this.boardOffset.y + pos.y - 120
    );
  }

  private startL04DashedPointer(
    state: GameState,
    metrics: BoardLayoutMetrics
  ): void {
    if (state.knots.length === 0 || !this.dashedGraphics) return;
    const k = state.knots[0];
    const solved = solveFromState(state, { timeoutMs: 1200 });
    const targetId = solved.nextHintMove?.blockId ?? 'b_butter';
    const targetBlock =
      state.blocks.find((b) => b.id === targetId) ?? state.blocks[0];
    if (!targetBlock) return;

    const kLocal = gridToBoardLocal(k.x, k.y, metrics);
    const bLocal = gridToBoardLocal(
      targetBlock.cell[0],
      targetBlock.cell[1],
      metrics
    );
    const p1 = this.toOverlayPos(kLocal.x, kLocal.y);
    const p2 = this.toOverlayPos(bLocal.x, bLocal.y);

    const g = this.dashedGraphics;
    g.clear();
    g.strokeColor = ccHex(PALETTE.knotStroke, 230);
    g.lineWidth = 3;
    g.lineCap = Graphics.LineCap.ROUND;
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const dashLen = 10;
    const gapLen = 8;
    const step = dashLen + gapLen;
    if (dist > 1) {
      const ux = (p2.x - p1.x) / dist;
      const uy = (p2.y - p1.y) / dist;
      for (let d = 0; d < dist; d += step) {
        const end = Math.min(dist, d + dashLen);
        g.moveTo(p1.x + ux * d, p1.y + uy * d);
        g.lineTo(p1.x + ux * end, p1.y + uy * end);
      }
      g.stroke();
    }

    if (this.fingerNode) {
      const op =
        this.fingerNode.getComponent(UIOpacity) ??
        this.fingerNode.addComponent(UIOpacity);
      Tween.stopAllByTarget(this.fingerNode);
      Tween.stopAllByTarget(op);
      this.fingerNode.active = true;
      this.fingerNode.setScale(1, 1, 1);
      this.fingerNode.setPosition(p2);
      op.opacity = 255;
      tween(this.fingerNode)
        .repeatForever(
          tween()
            .to(0.45, { scale: new Vec3(1.15, 1.15, 1) }, { easing: 'sineInOut' })
            .to(0.45, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' })
        )
        .start();
    }

    this.showCaption('红结 = 缠死，先移动被拉住的块', 0, -320);
  }

  private startL09AntDemo(
    state: GameState,
    metrics: BoardLayoutMetrics
  ): void {
    if (!this.antDemoNode) return;
    const block =
      state.blocks.find((b) => b.type !== 'anchor' && !b.placed) ??
      state.blocks[0];
    if (!block) return;

    const matchingSlot = state.slots.find((s) => s.accepts === block.color);
    const blockLocal = gridToBoardLocal(block.cell[0], block.cell[1], metrics);
    const slotLocal = matchingSlot
      ? gridToBoardLocal(matchingSlot.cell[0], matchingSlot.cell[1], metrics)
      : { x: blockLocal.x + metrics.cellSize, y: blockLocal.y };

    const startPos = this.toOverlayPos(
      blockLocal.x - metrics.cellSize * 0.9,
      blockLocal.y
    );
    const midPos = this.toOverlayPos(blockLocal.x, blockLocal.y);
    const nudgePos = this.toOverlayPos(
      blockLocal.x + (slotLocal.x - blockLocal.x) * 0.25,
      blockLocal.y + (slotLocal.y - blockLocal.y) * 0.25
    );

    const op =
      this.antDemoNode.getComponent(UIOpacity) ??
      this.antDemoNode.addComponent(UIOpacity);
    Tween.stopAllByTarget(this.antDemoNode);
    Tween.stopAllByTarget(op);

    this.antDemoNode.active = true;
    this.antDemoNode.setPosition(startPos);
    op.opacity = 255;

    this.showCaption('小蚂蚁会帮忙把松开的色块搬进同色凹槽', 0, -320);

    tween(this.antDemoNode)
      .to(MOTION.tutorialAntDemoSec * 0.55, { position: midPos }, { easing: 'cubicOut' })
      .to(MOTION.tutorialAntDemoSec * 0.45, { position: nudgePos }, { easing: 'cubicOut' })
      .call(() => {
        tween(op)
          .to(0.25, { opacity: 0 }, { easing: 'cubicOut' })
          .call(() => {
            this.app?.save.markTutorialSeen('L09');
            this.hideAll();
          })
          .start();
      })
      .start();
  }

  private showCaption(text: string, x: number, y: number): void {
    if (!this.captionCard || !this.captionLabel) return;
    this.captionCard.active = true;
    const clampedY = Math.max(-420, Math.min(340, y));
    const clampedX = Math.max(-110, Math.min(110, x));
    this.captionCard.setPosition(clampedX, clampedY, 0);
    this.captionLabel.string = text;
  }

  private restoreBoardZoom(animated = false): void {
    if (!this.boardNodeRef || !this.boardNodeRef.isValid) return;
    Tween.stopAllByTarget(this.boardNodeRef);
    if (animated) {
      tween(this.boardNodeRef)
        .to(0.3, { scale: new Vec3(1, 1, 1) }, { easing: 'cubicOut' })
        .start();
    } else {
      this.boardNodeRef.setScale(1, 1, 1);
    }
  }

  private hideAll(): void {
    this.activeTutorial = null;
    if (this.fingerNode) {
      Tween.stopAllByTarget(this.fingerNode);
      const op = this.fingerNode.getComponent(UIOpacity);
      if (op) {
        Tween.stopAllByTarget(op);
      }
      this.fingerNode.active = false;
    }
    if (this.antDemoNode) {
      Tween.stopAllByTarget(this.antDemoNode);
      const op = this.antDemoNode.getComponent(UIOpacity);
      if (op) {
        Tween.stopAllByTarget(op);
      }
      this.antDemoNode.active = false;
    }
    if (this.dashedGraphics) {
      this.dashedGraphics.clear();
    }
    if (this.captionCard) {
      this.captionCard.active = false;
    }
  }
}
