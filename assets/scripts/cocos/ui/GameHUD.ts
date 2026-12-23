import {
  _decorator,
  Button,
  Color as CcColor,
  Component,
  director,
  Graphics,
  Label,
  Layout,
  Node,
  Tween,
  tween,
  UIOpacity,
  UITransform,
  Vec3,
} from 'cc';
import { calculateStars } from '../../core/rules';
import type { GameState, LevelFile, SettingsData } from '../../core/types';
import { getChapterById } from '../../levels/chapters';
import { formatLocalDateKey, selectDailyPuzzle } from '../../levels/daily';
import { CAMPAIGN_LEVELS, getLevelById } from '../../levels/registry';
import {
  ColorSwatch,
  MOTION,
  PALETTE,
  RADII,
  STROKES,
  TOUCH,
  TYPOGRAPHY,
} from '../../theme/tokens';
import { BoardController, calculateBoardMetrics } from '../board/BoardController';
import { drawColorblindShape } from '../board/GridEffects';
import { GameApp } from '../managers/GameApp';
import type { RouteState } from '../managers/SceneRouter';
import { ResultModal } from './ResultModal';
import { TutorialOverlay } from './TutorialOverlay';

import { buttonIcon } from './WovenUI';

const { ccclass, property } = _decorator;

function ccHex(hex: string, alpha = 255): CcColor {
  const c = CcColor.fromHEX(new CcColor(), hex);
  c.a = alpha;
  return c;
}

function resolveGameApp(comp: Component): GameApp | null {
  return (
    GameApp.instance ??
    comp.node.scene?.getComponentInChildren(GameApp) ??
    director.getScene()?.getComponentInChildren(GameApp) ??
    null
  );
}

@ccclass('GameHUD')
export class GameHUD extends Component {
  @property(BoardController)
  private boardController: BoardController | null = null;

  @property(TutorialOverlay)
  private tutorialOverlay: TutorialOverlay | null = null;

  @property(ResultModal)
  private resultModal: ResultModal | null = null;

  @property(Node)
  private topBarNode: Node | null = null;

  @property(Button)
  private pauseButton: Button | null = null;

  @property(Label)
  private titleLabel: Label | null = null;

  @property(Label)
  private chapterLabel: Label | null = null;

  @property(Node)
  private stepsGroupNode: Node | null = null;

  @property(Label)
  private stepsTitleLabel: Label | null = null;

  @property(Label)
  private stepsValueLabel: Label | null = null;

  @property(Node)
  private boardCardNode: Node | null = null;

  @property(Label)
  private progressLabel: Label | null = null;

  @property(Node)
  private progressSquaresContainer: Node | null = null;

  @property(Node)
  private toolbarNode: Node | null = null;

  @property(Button)
  private undoButton: Button | null = null;

  @property(Button)
  private hintButton: Button | null = null;

  @property(Button)
  private resetButton: Button | null = null;

  @property(Node)
  private tipBubbleNode: Node | null = null;

  @property(Label)
  private tipPrimaryLabel: Label | null = null;

  @property(Label)
  private tipSecondaryLabel: Label | null = null;

  @property(Node)
  private weaveTransitionNode: Node | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private unsubscribeSettings: (() => void) | null = null;

  private activeSessionKey = '';
  private currentLevel: LevelFile | null = null;
  private currentIsDaily = false;
  private idleTimerSec = 0;
  private levelElapsedSec = 0;
  private stuckTriggered = false;
  private prevScreen = '';
  private prevActiveModal: RouteState['activeModal'] = null;

  protected onLoad(): void {
    this.ensureUI();
    this.bindButtonEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.app.router.registerScreenNode('game', this.node);
    this.tutorialOverlay?.bindApp(this.app);

    this.boardController?.bindApp(this.app, {
      onStateChanged: (state) => this.handleBoardStateChanged(state),
      onMoveRejected: () => {
        this.idleTimerSec = 0;
      },
      onLevelWon: (state, stars, durationMs) =>
        this.handleLevelWon(state, stars, durationMs),
    });

    this.app.setPauseCallback(() => {
      this.idleTimerSec = 0;
      this.cancelWeaveTransition();
    });

    this.applyHudSettings(this.app.save.settings);
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = this.app.save.onSettingsChanged((s) =>
      this.applyHudSettings(s)
    );

    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) =>
      this.handleRouteChange(route)
    );

    if (this.app.router.state.screen === 'game') {
      this.handleRouteChange(this.app.router.state);
    }
  }

  protected onDisable(): void {
    this.cancelWeaveTransition();
  }

  protected onDestroy(): void {
    this.cancelWeaveTransition();
    this.unsubscribeRoute?.();
    this.unsubscribeSettings?.();
    this.app?.setPauseCallback(null);
  }

  protected update(dt: number): void {
    if (!this.app || !this.boardController) return;
    const route = this.app.router.state;
    const state = this.boardController.state;
    if (
      route.screen !== 'game' ||
      route.activeModal !== null ||
      !state ||
      state.won
    ) {
      return;
    }

    this.levelElapsedSec += dt;

    if (this.boardController.currentDragPhase === 'IDLE') {
      this.idleTimerSec += dt;
    } else {
      this.idleTimerSec = 0;
    }

    if (
      this.levelElapsedSec >= MOTION.stuckHintSec &&
      !this.stuckTriggered
    ) {
      this.stuckTriggered = true;
      this.showTipBubble(
        '卡住了吗？要看提示吗？',
        '轻点此处或下方提示按钮查看下一步'
      );
    } else if (
      this.idleTimerSec >= MOTION.idleHintSec &&
      this.tipBubbleNode &&
      !this.tipBubbleNode.active
    ) {
      if (state.knots.length > 0) {
        this.showTipBubble(
          `还有 ${state.knots.length} 处交叉：先解开红结`,
          '点击提示可看下一步（不消耗步数）'
        );
      } else {
        this.showTipBubble(
          '试着把松开的色块拖进同色凹槽',
          '点击提示可看下一步（不消耗步数）'
        );
      }
    }
  }

  private ensureUI(): void {
    const rootTf =
      this.getComponent(UITransform) ?? this.addComponent(UITransform);
    rootTf?.setContentSize(750, 1334);

    if (!this.node.getChildByName('Backdrop')) {
      const bg = new Node('Backdrop');
      bg.parent = this.node;
      bg.layer = this.node.layer;
      bg.addComponent(UITransform).setContentSize(750, 1334);
      const g = bg.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.paper, 255);
      g.rect(-375, -667, 750, 1334);
      g.fill();
    }

    if (!this.topBarNode) {
      const bar = new Node('TopBar');
      bar.parent = this.node;
      bar.layer = this.node.layer;
      bar.setPosition(0, 565, 0);
      bar.addComponent(UITransform).setContentSize(700, 96);
      this.topBarNode = bar;

      const pauseNode = new Node('PauseButton');
      pauseNode.parent = bar;
      pauseNode.layer = bar.layer;
      pauseNode.setPosition(-295, 0, 0);
      pauseNode.addComponent(UITransform).setContentSize(72, 64);
      const pg = pauseNode.addComponent(Graphics);
      pg.fillColor = ccHex(PALETTE.card, 255);
      pg.strokeColor = ccHex(PALETTE.line, 255);
      pg.lineWidth = STROKES.uiLine;
      pg.roundRect(-36, -32, 72, 64, RADII.button);
      pg.fill();
      pg.stroke();
      buttonIcon(pauseNode, 'pause', PALETTE.ink, 0, 0);
      const pBtn = pauseNode.addComponent(Button);
      pBtn.transition = Button.Transition.SCALE;
      pBtn.zoomScale = MOTION.buttonPressScale;
      pBtn.duration = MOTION.buttonPressSec;
      pBtn.target = pauseNode;
      this.pauseButton = pBtn;

      const titleN = this.createLabel(
        bar,
        'TitleLabel',
        0,
        14,
        360,
        42,
        'L01 · 初遇',
        26,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
      this.titleLabel = titleN.getComponent(Label);

      const chN = this.createLabel(
        bar,
        'ChapterLabel',
        0,
        -20,
        360,
        30,
        '第 Ⅰ 章 · 毛线初醒',
        18,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.chapterLabel = chN.getComponent(Label);

      const stepsGroup = new Node('StepsGroup');
      stepsGroup.parent = bar;
      stepsGroup.layer = bar.layer;
      stepsGroup.setPosition(280, 0, 0);
      stepsGroup.addComponent(UITransform).setContentSize(110, 72);
      this.stepsGroupNode = stepsGroup;

      const stTitle = this.createLabel(
        stepsGroup,
        'StepsTitle',
        0,
        20,
        100,
        24,
        '步数',
        17,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.stepsTitleLabel = stTitle.getComponent(Label);

      const stVal = this.createLabel(
        stepsGroup,
        'StepsValue',
        0,
        -12,
        100,
        40,
        '0',
        32,
        TYPOGRAPHY.mono,
        PALETTE.ink,
        true
      );
      this.stepsValueLabel = stVal.getComponent(Label);
    }

    if (!this.boardCardNode) {
      const card = new Node('BoardCard');
      card.parent = this.node;
      card.layer = this.node.layer;
      card.setPosition(0, 65, 0);
      card.addComponent(UITransform).setContentSize(690, 790);
      const g = card.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.boardBg, 255);
      g.strokeColor = ccHex(PALETTE.line, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-345, -395, 690, 790, RADII.card);
      g.fill();
      g.stroke();
      this.boardCardNode = card;
    }

    if (!this.boardController) {
      let existing = this.getComponentInChildren(BoardController);
      if (!existing) {
        const bNode = new Node('BoardNode');
        bNode.parent = this.node;
        bNode.layer = this.node.layer;
        bNode.setPosition(0, 65, 0);
        existing = bNode.addComponent(BoardController);
      }
      this.boardController = existing;
    }

    if (!this.progressSquaresContainer) {
      const progRow = new Node('PlacementProgressRow');
      progRow.parent = this.node;
      progRow.layer = this.node.layer;
      progRow.setPosition(0, -372, 0);
      progRow.addComponent(UITransform).setContentSize(660, 56);

      const pLabel = this.createLabel(
        progRow,
        'ProgressLabel',
        -200,
        0,
        220,
        40,
        '就位 0 / 0',
        20,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.progressLabel = pLabel.getComponent(Label);

      const squares = new Node('ProgressSquares');
      squares.parent = progRow;
      squares.layer = progRow.layer;
      squares.setPosition(100, 0, 0);
      squares.addComponent(UITransform).setContentSize(360, 40);
      squares.addComponent(Graphics);
      this.progressSquaresContainer = squares;
    }

    if (!this.toolbarNode) {
      const bar = new Node('Toolbar');
      bar.parent = this.node;
      bar.layer = this.node.layer;
      bar.setPosition(0, -490, 0);
      bar.addComponent(UITransform).setContentSize(600, 96);
      const layout = bar.addComponent(Layout);
      layout.type = Layout.Type.HORIZONTAL;
      layout.resizeMode = Layout.ResizeMode.NONE;
      layout.spacingX = 28;
      layout.paddingLeft = 24;
      this.toolbarNode = bar;

      this.undoButton = this.createToolbarButton(bar, 'UndoButton', '撤销');
      this.hintButton = this.createToolbarButton(bar, 'HintButton', '提示');
      this.resetButton = this.createToolbarButton(bar, 'ResetButton', '重置');
      buttonIcon(this.undoButton.node, 'back', PALETTE.ink);
      buttonIcon(this.hintButton.node, 'hint', PALETTE.ink);
      buttonIcon(this.resetButton.node, 'restart', PALETTE.ink);
      layout.updateLayout(true);
    }

    if (!this.tipBubbleNode) {
      const bubble = new Node('TipBubble');
      bubble.parent = this.node;
      bubble.layer = this.node.layer;
      bubble.setPosition(0, -312, 0);
      bubble.addComponent(UITransform).setContentSize(540, 86);
      const g = bubble.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 248);
      g.strokeColor = ccHex(PALETTE.colors.butter.dark, 255);
      g.lineWidth = 1.5;
      g.roundRect(-270, -43, 540, 86, RADII.card);
      g.fill();
      g.stroke();

      const btn = bubble.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = bubble;

      const pLbl = this.createLabel(
        bubble,
        'TipPrimary',
        0,
        14,
        500,
        34,
        '',
        21,
        TYPOGRAPHY.sans,
        PALETTE.ink,
        true
      );
      const sLbl = this.createLabel(
        bubble,
        'TipSecondary',
        0,
        -18,
        500,
        28,
        '',
        18,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.tipPrimaryLabel = pLbl.getComponent(Label);
      this.tipSecondaryLabel = sLbl.getComponent(Label);
      bubble.active = false;
      this.tipBubbleNode = bubble;
    }

    if (!this.tutorialOverlay) {
      let existing = this.getComponentInChildren(TutorialOverlay);
      if (!existing) {
        const tutNode = new Node('TutorialOverlay');
        tutNode.parent = this.node;
        tutNode.layer = this.node.layer;
        existing = tutNode.addComponent(TutorialOverlay);
      }
      this.tutorialOverlay = existing;
    }

    if (!this.weaveTransitionNode) {
      const weave = new Node('WeaveTransition');
      weave.parent = this.node;
      weave.layer = this.node.layer;
      weave.setPosition(0, 65, 0);
      weave.addComponent(UITransform).setContentSize(320, 320);
      const op = weave.addComponent(UIOpacity);
      op.opacity = 0;
      const g = weave.addComponent(Graphics);
      g.strokeColor = ccHex(PALETTE.colors.pink.main, 230);
      g.lineWidth = 6;
      g.circle(0, 0, 120);
      g.stroke();
      g.strokeColor = ccHex(PALETTE.colors.butter.main, 210);
      g.lineWidth = 4;
      g.circle(0, 0, 88);
      g.stroke();
      weave.active = false;
      this.weaveTransitionNode = weave;
    }

    const orderedChildren: Array<Node | null | undefined> = [
      this.node.getChildByName('Backdrop'),
      this.boardCardNode ?? this.node.getChildByName('BoardCard'),
      this.boardController?.node ?? this.node.getChildByName('BoardNode'),
      this.topBarNode ?? this.node.getChildByName('TopBar'),
      this.progressSquaresContainer?.parent ??
        this.node.getChildByName('PlacementProgressRow'),
      this.toolbarNode ?? this.node.getChildByName('Toolbar'),
      this.tipBubbleNode ?? this.node.getChildByName('TipBubble'),
      this.tutorialOverlay?.node ?? this.node.getChildByName('TutorialOverlay'),
      this.weaveTransitionNode ?? this.node.getChildByName('WeaveTransition'),
    ];
    let siblingIdx = 0;
    for (let i = 0; i < orderedChildren.length; i++) {
      const child = orderedChildren[i];
      if (child && child.parent === this.node) {
        child.setSiblingIndex(siblingIdx++);
      }
    }
  }

  private bindButtonEvents(): void {
    this.pauseButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      this.cancelWeaveTransition();
      this.boardController?.cancelDragOnHide();
      this.app?.router.openModal('pause');
    });

    this.undoButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.cancelWeaveTransition();
      this.idleTimerSec = 0;
      this.hideTipBubble();
      this.boardController?.undo();
    });

    this.hintButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.idleTimerSec = 0;
      this.hideTipBubble();
      this.boardController?.requestHint();
    });

    this.resetButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.cancelWeaveTransition();
      this.idleTimerSec = 0;
      this.hideTipBubble();
      this.boardController?.reset();
    });

    this.tipBubbleNode?.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      const wasStuck = this.stuckTriggered;
      this.hideTipBubble();
      this.idleTimerSec = 0;
      if (wasStuck) {
        this.boardController?.requestHint();
      }
    });
  }

  private handleRouteChange(route: RouteState): void {
    const prevModal = this.prevActiveModal;
    this.prevActiveModal = route.screen === 'game' ? route.activeModal : null;

    if (route.screen !== 'game') {
      this.cancelWeaveTransition();
      this.prevScreen = route.screen;
      return;
    }

    const levelId = route.params.levelId ?? 'L01';
    const isDaily = Boolean(route.params.isDaily);
    const sessionKey = `${levelId}:${isDaily ? 'daily' : 'campaign'}`;
    const enteringGame = this.prevScreen !== 'game';
    this.prevScreen = route.screen;

    if (!enteringGame && sessionKey === this.activeSessionKey) {
      if (
        prevModal === 'pause' &&
        route.activeModal === null &&
        this.boardController?.state?.won
      ) {
        this.app?.router.openModal('result');
      }
      return;
    }

    this.activeSessionKey = sessionKey;
    const level = isDaily
      ? getLevelById(levelId) ?? selectDailyPuzzle()
      : getLevelById(levelId) ?? CAMPAIGN_LEVELS[0];

    this.currentLevel = level;
    this.currentIsDaily = isDaily;
    this.idleTimerSec = 0;
    this.levelElapsedSec = 0;
    this.stuckTriggered = false;
    this.hideTipBubble();
    this.cancelWeaveTransition();

    const snap = this.app?.save.data.activeLevel;
    const shouldRestore =
      snap && Boolean(snap.isDaily) === isDaily ? this.app?.save.restoreActiveLevel(level) : null;

    const availW = 660;
    const availH = Math.max(TOUCH.minBoardSizePt, 740);
    if (this.boardController) {
      const state = this.boardController.loadLevel(
        level,
        availW,
        availH,
        isDaily,
        shouldRestore
      );
      const metrics = calculateBoardMetrics(
        availW,
        availH,
        level.size[0],
        level.size[1]
      );
      this.tutorialOverlay?.beginForState(
        state,
        level,
        metrics,
        this.boardController.node
      );
    }
  }

  private handleBoardStateChanged(state: GameState): void {
    this.idleTimerSec = 0;
    if (state.steps > 0) {
      this.hideTipBubble();
    }

    const level = state.level;
    const ch = getChapterById(level.chapter);
    if (this.titleLabel) {
      this.titleLabel.string = this.currentIsDaily
        ? `每日 · ${level.name}`
        : `${level.id} · ${level.name}`;
    }
    if (this.chapterLabel && ch) {
      this.chapterLabel.string = `第 ${ch.roman} 章 · ${ch.title}`;
    }
    if (this.stepsValueLabel) {
      this.stepsValueLabel.string = String(state.steps);
    }

    if (this.undoButton) {
      this.undoButton.interactable = state.undoStack.length > 0;
    }

    this.renderPlacementProgress(state);
    this.tutorialOverlay?.onStateChanged(state);
  }

  private renderPlacementProgress(state: GameState): void {
    if (!this.progressSquaresContainer || !this.app) return;
    const g = this.progressSquaresContainer.getComponent(Graphics);
    if (!g) return;
    g.clear();

    const colorblind = this.app.save.settings.colorblindMode;
    const sqSize = 26;
    const gap = 10;

    if (state.slots.length > 0) {
      let filled = 0;
      for (let i = 0; i < state.slots.length; i++) {
        if (state.slots[i].filled) filled++;
      }
      if (this.progressLabel) {
        this.progressLabel.string = `就位 ${filled} / ${state.slots.length}`;
      }

      const count = state.slots.length;
      const totalW = count * sqSize + (count - 1) * gap;
      const startX = -totalW * 0.5;
      for (let i = 0; i < count; i++) {
        const slot = state.slots[i];
        const swatch: ColorSwatch = PALETTE.colors[slot.accepts];
        const x = startX + i * (sqSize + gap);
        g.fillColor = ccHex(
          slot.filled ? swatch.main : PALETTE.card,
          255
        );
        g.strokeColor = ccHex(swatch.border ?? swatch.main, 255);
        g.lineWidth = 2;
        g.roundRect(x, -sqSize * 0.5, sqSize, sqSize, 5);
        g.fill();
        g.stroke();

        if (colorblind) {
          drawColorblindShape(
            g,
            x + sqSize * 0.5,
            0,
            sqSize * 0.9,
            slot.accepts,
            swatch.dark
          );
        }
      }
    } else {
      const threads = state.level.threads;
      let freeCount = 0;
      for (let i = 0; i < threads.length; i++) {
        if (state.strands[threads[i].id] === 'free') freeCount++;
      }
      if (this.progressLabel) {
        this.progressLabel.string = `解线 ${freeCount} / ${threads.length}`;
      }

      const count = threads.length;
      const totalW = count * sqSize + Math.max(0, count - 1) * gap;
      const startX = -totalW * 0.5;
      for (let i = 0; i < count; i++) {
        const t = threads[i];
        const isFree = state.strands[t.id] === 'free';
        const swatch = PALETTE.colors[t.color];
        const x = startX + i * (sqSize + gap);
        g.fillColor = ccHex(isFree ? swatch.main : PALETTE.paperDim, 255);
        g.strokeColor = ccHex(isFree ? swatch.dark : PALETTE.knotStroke, 255);
        g.lineWidth = 2;
        g.roundRect(x, -sqSize * 0.5, sqSize, sqSize, 5);
        g.fill();
        g.stroke();
      }
    }
  }

  private applyHudSettings(settings: SettingsData): void {
    const left = settings.leftHandedMode;
    if (this.pauseButton) {
      this.pauseButton.node.setPosition(left ? 295 : -295, 0, 0);
    }
    if (this.stepsGroupNode) {
      this.stepsGroupNode.setPosition(left ? -280 : 280, 0, 0);
    }
    if (this.stepsValueLabel) {
      this.stepsValueLabel.horizontalAlign = left
        ? Label.HorizontalAlign.LEFT
        : Label.HorizontalAlign.RIGHT;
    }

    if (this.toolbarNode && this.undoButton && this.hintButton && this.resetButton) {
      if (left) {
        this.resetButton.node.setSiblingIndex(0);
        this.hintButton.node.setSiblingIndex(1);
        this.undoButton.node.setSiblingIndex(2);
      } else {
        this.undoButton.node.setSiblingIndex(0);
        this.hintButton.node.setSiblingIndex(1);
        this.resetButton.node.setSiblingIndex(2);
      }
      this.toolbarNode.getComponent(Layout)?.updateLayout(true);
    }

    if (this.boardController?.state) {
      this.renderPlacementProgress(this.boardController.state);
    }
  }

  private handleLevelWon(
    state: GameState,
    stars: 1 | 2 | 3,
    durationMs: number
  ): void {
    if (!this.app) return;
    const level = state.level;
    if (level.id === 'L01') {
      this.app.save.markIntroSeen();
    }
    const dailyKey = this.currentIsDaily ? formatLocalDateKey() : undefined;
    const isFirstCompletion = dailyKey
      ? !this.app.save.isDailyCompleted(dailyKey)
      : !this.app.save.getLevelProgress(level.id).completed;
    this.app.save.recordLevelComplete(
      level.id,
      level.index,
      stars,
      state.steps,
      this.currentIsDaily,
      dailyKey
    );

    const summary = {
      level,
      stars: calculateStars(state.steps, level.par),
      steps: state.steps,
      undoCount: state.undoCount,
      durationMs,
      isDaily: this.currentIsDaily,
      isFirstCompletion,
    };

    const modal =
      this.resultModal ??
      this.node.parent?.getComponentInChildren(ResultModal) ??
      director.getScene()?.getComponentInChildren(ResultModal) ??
      null;
    modal?.setResultSummary(summary);

    this.playWeaveAndOpenResult();
  }

  private cancelWeaveTransition(): void {
    const weave = this.weaveTransitionNode;
    if (!weave) return;
    Tween.stopAllByTarget(weave);
    const op = weave.getComponent(UIOpacity);
    if (op) {
      Tween.stopAllByTarget(op);
      op.opacity = 0;
    }
    weave.active = false;
  }

  private playWeaveAndOpenResult(): void {
    const weave = this.weaveTransitionNode;
    if (!weave) {
      const route = this.app?.router.state;
      if (
        route?.screen === 'game' &&
        route.activeModal === null &&
        this.boardController?.state?.won
      ) {
        this.app?.router.openModal('result');
      }
      return;
    }

    const op = weave.getComponent(UIOpacity) ?? weave.addComponent(UIOpacity);
    Tween.stopAllByTarget(weave);
    Tween.stopAllByTarget(op);

    weave.active = true;
    weave.setScale(0.4, 0.4, 1);
    op.opacity = 230;

    tween(weave)
      .to(
        MOTION.weaveSec,
        { scale: new Vec3(1.5, 1.5, 1) },
        { easing: 'sineInOut' }
      )
      .call(() => {
        if (!this.isValid || !this.app) return;
        weave.active = false;
        const route = this.app.router.state;
        if (
          route.screen === 'game' &&
          route.activeModal === null &&
          this.boardController?.state?.won
        ) {
          this.app.router.openModal('result');
        }
      })
      .start();

    tween(op)
      .delay(MOTION.weaveSec * 0.5)
      .to(MOTION.weaveSec * 0.5, { opacity: 0 }, { easing: 'sineInOut' })
      .start();
  }

  private showTipBubble(primary: string, secondary: string): void {
    if (!this.tipBubbleNode) return;
    this.tipBubbleNode.active = true;
    if (this.tipPrimaryLabel) {
      this.tipPrimaryLabel.string = primary;
    }
    if (this.tipSecondaryLabel) {
      this.tipSecondaryLabel.string = secondary;
    }
  }

  private hideTipBubble(): void {
    if (this.tipBubbleNode) {
      this.tipBubbleNode.active = false;
    }
  }

  private createToolbarButton(
    parent: Node,
    name: string,
    text: string
  ): Button {
    const w = 164;
    const h = Math.max(TOUCH.minTouchTargetPt, 72);
    const n = new Node(name);
    n.parent = parent;
    n.layer = parent.layer;
    n.addComponent(UITransform).setContentSize(w, h);
    const g = n.addComponent(Graphics);
    g.fillColor = ccHex(PALETTE.card, 255);
    g.strokeColor = ccHex(PALETTE.lineStrong, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-w * 0.5, -h * 0.5, w, h, RADII.button);
    g.fill();
    g.stroke();

    const btn = n.addComponent(Button);
    btn.transition = Button.Transition.SCALE;
    btn.zoomScale = MOTION.buttonPressScale;
    btn.duration = MOTION.buttonPressSec;
    btn.target = n;

    this.createLabel(n, 'Label', 0, 0, w - 16, h - 8, text, 23, TYPOGRAPHY.sans, PALETTE.ink, false);
    return btn;
  }

  private createLabel(
    parent: Node,
    name: string,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    fontSize: number,
    fontFamily: string,
    hexColor: string,
    bold: boolean
  ): Node {
    const n = new Node(name);
    n.parent = parent;
    n.layer = parent.layer;
    n.setPosition(x, y, 0);
    n.addComponent(UITransform).setContentSize(width, height);
    const lbl = n.addComponent(Label);
    lbl.string = text;
    lbl.fontSize = fontSize;
    lbl.lineHeight = Math.round(fontSize * 1.25);
    lbl.useSystemFont = TYPOGRAPHY.useSystemFont;
    lbl.fontFamily = fontFamily;
    lbl.isBold = bold;
    lbl.color = ccHex(hexColor, 255);
    lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
    lbl.verticalAlign = Label.VerticalAlign.CENTER;
    return n;
  }
}
