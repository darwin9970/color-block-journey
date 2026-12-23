import {
  _decorator,
  Button,
  Color as CcColor,
  Component,
  director,
  EventTouch,
  Graphics,
  Label,
  Layout,
  Node,
  Size,
  Sprite,
  Tween,
  tween,
  UITransform,
  Vec3,
} from 'cc';
import { CHAPTERS, getChapterById, getChapterShardProgress } from '../../levels/chapters';
import { getChapterLevels, getLevelById } from '../../levels/registry';
import {
  MOTION,
  PALETTE,
  RADII,
  STROKES,
  TOUCH,
  TYPOGRAPHY,
} from '../../theme/tokens';
import { GameApp } from '../managers/GameApp';
import type { RouteState } from '../managers/SceneRouter';

import { buttonIcon, createTapestrySprite, loadTapestrySprite } from './WovenUI';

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

@ccclass('LevelSelectUI')
export class LevelSelectUI extends Component {
  @property(Button)
  private backButton: Button | null = null;

  @property(Label)
  private headerTitleLabel: Label | null = null;

  @property(Label)
  private totalStarsLabel: Label | null = null;

  @property(Node)
  private tabsContainer: Node | null = null;

  @property(Node)
  private gridContainer: Node | null = null;

  @property(Label)
  private unlockHintLabel: Label | null = null;

  @property(Node)
  private tapestryPreviewContainer: Node | null = null;

  @property(Label)
  private tapestryStatusLabel: Label | null = null;

  @property(Node)
  private swipeZone: Node | null = null;

  private tapestrySprite: Sprite | null = null;
  private tapestryKey = '';
  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private selectedChapter = 1;
  private swipeTouchId: number | null = null;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private nodeBasePositions = new Map<Node, Vec3>();

  protected onLoad(): void {
    this.ensureUI();
    this.bindEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.app.router.registerScreenNode('levelSelect', this.node);
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      if (route.screen === 'levelSelect') {
        const fallback = this.getChapterForHighestUnlocked();
        this.selectedChapter = route.params.chapter ?? fallback;
        this.rebuildScreen();
      }
    });
  }

  protected onDisable(): void {
    this.swipeTouchId = null;
  }

  protected onDestroy(): void {
    this.unsubscribeRoute?.();
    if (this.swipeZone && this.swipeZone.isValid) {
      this.swipeZone.off(Node.EventType.TOUCH_START, this.onSwipeStart, this);
      this.swipeZone.off(Node.EventType.TOUCH_END, this.onSwipeEnd, this);
      this.swipeZone.off(Node.EventType.TOUCH_CANCEL, this.onSwipeCancel, this);
    }
  }

  private getChapterForHighestUnlocked(): number {
    if (!this.app) return 1;
    const highest = this.app.save.data.highestUnlockedLevel;
    const padId = highest < 10 ? `L0${highest}` : `L${highest}`;
    return getLevelById(padId)?.chapter ?? 1;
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

    if (!this.swipeZone) {
      this.swipeZone = this.node;
    }

    if (!this.backButton) {
      const n = new Node('BackButton');
      n.parent = this.node;
      n.layer = this.node.layer;
      n.setPosition(-295, 575, 0);
      n.addComponent(UITransform).setContentSize(88, 56);
      const g = n.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 255);
      g.strokeColor = ccHex(PALETTE.line, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-44, -28, 88, 56, RADII.button);
      g.fill();
      g.stroke();
      const btn = n.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = n;
      buttonIcon(n, 'back', PALETTE.ink, 0, 0);
      this.backButton = btn;
    }

    if (!this.headerTitleLabel) {
      const n = this.createLabel(
        this.node,
        'HeaderTitle',
        0,
        575,
        360,
        56,
        '第 Ⅰ 章 · 毛线初醒',
        26,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
      this.headerTitleLabel = n.getComponent(Label);
    }

    if (!this.totalStarsLabel) {
      const n = this.createLabel(
        this.node,
        'TotalStarsLabel',
        265,
        575,
        140,
        44,
        '★ 0',
        22,
        TYPOGRAPHY.mono,
        PALETTE.colors.butter.dark,
        true
      );
      this.totalStarsLabel = n.getComponent(Label);
    }

    if (!this.tabsContainer) {
      const tabs = new Node('ChapterTabs');
      tabs.parent = this.node;
      tabs.layer = this.node.layer;
      tabs.setPosition(0, 475, 0);
      tabs.addComponent(UITransform).setContentSize(650, 72);
      const layout = tabs.addComponent(Layout);
      layout.type = Layout.Type.HORIZONTAL;
      layout.resizeMode = Layout.ResizeMode.NONE;
      layout.spacingX = 14;
      layout.paddingLeft = 10;
      this.tabsContainer = tabs;
    }

    if (!this.gridContainer) {
      const grid = new Node('LevelGrid');
      grid.parent = this.node;
      grid.layer = this.node.layer;
      grid.setPosition(0, 125, 0);
      grid.addComponent(UITransform).setContentSize(630, 500);
      const layout = grid.addComponent(Layout);
      layout.type = Layout.Type.GRID;
      layout.resizeMode = Layout.ResizeMode.NONE;
      layout.constraint = Layout.Constraint.FIXED_COL;
      layout.constraintNum = 4;
      layout.cellSize = new Size(134, 134);
      layout.spacingX = 20;
      layout.spacingY = 24;
      layout.paddingLeft = 12;
      layout.paddingTop = 12;
      this.gridContainer = grid;
    }

    if (!this.unlockHintLabel) {
      const n = this.createLabel(
        this.node,
        'UnlockHintLabel',
        0,
        -195,
        580,
        40,
        '左右滑动可切换章节',
        20,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.unlockHintLabel = n.getComponent(Label);
    }

    if (!this.tapestryPreviewContainer) {
      const box = new Node('ChapterTapestryBox');
      box.parent = this.node;
      box.layer = this.node.layer;
      box.setPosition(0, -370, 0);
      box.addComponent(UITransform).setContentSize(620, 240);
      const g = box.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 255);
      g.strokeColor = ccHex(PALETTE.line, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-310, -120, 620, 240, RADII.card);
      g.fill();
      g.stroke();

      this.tapestrySprite = createTapestrySprite(box, 176);
      this.tapestrySprite.node.setPosition(-194, 0, 0);
      const tiles = new Node('TapestryTiles');
      tiles.parent = box;
      tiles.layer = box.layer;
      tiles.setPosition(80, 20, 0);
      tiles.addComponent(UITransform).setContentSize(520, 130);
      tiles.addComponent(Graphics);
      this.tapestryPreviewContainer = tiles;

      const status = this.createLabel(
        box,
        'TapestryStatusLabel',
        80,
        -48,
        410,
        40,
        '小雏菊 · 0 / 8 块就位',
        21,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.tapestryStatusLabel = status.getComponent(Label);
    }
  }

  private bindEvents(): void {
    this.backButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.navigate('main');
    });

    this.swipeZone?.on(Node.EventType.TOUCH_START, this.onSwipeStart, this);
    this.swipeZone?.on(Node.EventType.TOUCH_END, this.onSwipeEnd, this);
    this.swipeZone?.on(Node.EventType.TOUCH_CANCEL, this.onSwipeCancel, this);
  }

  private onSwipeStart(event: EventTouch): void {
    const touchId = event.getID();
    if (touchId === null || this.swipeTouchId !== null) return;
    this.swipeTouchId = touchId;
    const loc = event.getUILocation();
    this.swipeStartX = loc.x;
    this.swipeStartY = loc.y;
  }

  private onSwipeEnd(event: EventTouch): void {
    const touchId = event.getID();
    if (touchId === null || touchId !== this.swipeTouchId) return;
    this.swipeTouchId = null;

    const loc = event.getUILocation();
    const dx = loc.x - this.swipeStartX;
    const dy = loc.y - this.swipeStartY;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const next = dx < 0 ? Math.min(5, this.selectedChapter + 1) : Math.max(1, this.selectedChapter - 1);
      if (next !== this.selectedChapter && this.isChapterUnlocked(next)) {
        this.app?.audioManager?.playSfx('ui_click');
        this.selectedChapter = next;
        this.rebuildScreen();
      }
    }
  }

  private onSwipeCancel(event: EventTouch): void {
    const touchId = event.getID();
    if (touchId === null || touchId !== this.swipeTouchId) return;
    this.swipeTouchId = null;
  }

  private isChapterUnlocked(chapterId: number): boolean {
    if (!this.app) return chapterId === 1;
    if (chapterId === 1) return true;
    const chLevels = getChapterLevels(chapterId);
    const firstIdx = chLevels.length > 0 ? chLevels[0].index : 1;
    return this.app.save.data.highestUnlockedLevel >= firstIdx;
  }

  private rebuildScreen(): void {
    if (!this.app) return;
    this.nodeBasePositions.clear();
    const ch = getChapterById(this.selectedChapter) ?? CHAPTERS[0];
    if (this.headerTitleLabel) {
      this.headerTitleLabel.string = `第 ${ch.roman} 章 · ${ch.title}`;
    }
    if (this.totalStarsLabel) {
      this.totalStarsLabel.string = `★ ${this.app.save.getTotalStars()}`;
    }
    if (this.unlockHintLabel) {
      this.unlockHintLabel.string = '左右滑动或点击上方胶囊切换章节';
    }

    this.buildChapterTabs();
    this.buildLevelGrid();
    this.renderTapestryTiles();
  }

  private buildChapterTabs(): void {
    if (!this.tabsContainer) return;
    this.tabsContainer.removeAllChildren();

    for (let i = 0; i < CHAPTERS.length; i++) {
      const ch = CHAPTERS[i];
      const unlocked = this.isChapterUnlocked(ch.id);
      const selected = ch.id === this.selectedChapter;

      const tab = new Node(`Tab_${ch.id}`);
      tab.parent = this.tabsContainer;
      tab.addComponent(UITransform).setContentSize(116, 62);

      const g = tab.addComponent(Graphics);
      const fillHex = selected
        ? PALETTE.colors.pink.main
        : unlocked
          ? PALETTE.card
          : PALETTE.paperDim;
      const strokeHex = selected
        ? PALETTE.colors.pink.dark
        : unlocked
          ? PALETTE.line
          : PALETTE.lineStrong;
      const textHex = selected
        ? PALETTE.cardAlt
        : unlocked
          ? PALETTE.ink3
          : PALETTE.lineStrong;

      g.fillColor = ccHex(fillHex, 255);
      g.strokeColor = ccHex(strokeHex, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-58, -31, 116, 62, 31);
      g.fill();
      g.stroke();

      this.createLabel(tab, 'Roman', 0, 0, 100, 48, ch.roman, 26, TYPOGRAPHY.serif, textHex, true);

      const btn = tab.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = tab;

      tab.on(Button.EventType.CLICK, () => {
        this.app?.audioManager?.unlockOnGesture();
        if (!unlocked) {
          this.app?.audioManager?.playSfx('reject');
          this.shakeNode(tab);
          if (this.unlockHintLabel) {
            const firstIdx = getChapterLevels(ch.id)[0]?.index ?? 1;
            this.unlockHintLabel.string = `通过第 ${firstIdx - 1} 关解锁第 ${ch.roman} 章`;
          }
          return;
        }
        this.app?.audioManager?.playSfx('ui_click');
        this.selectedChapter = ch.id;
        this.rebuildScreen();
      });
    }

    this.tabsContainer.getComponent(Layout)?.updateLayout(true);
  }

  private buildLevelGrid(): void {
    if (!this.gridContainer || !this.app) return;
    this.gridContainer.removeAllChildren();

    const levels = getChapterLevels(this.selectedChapter);
    const highest = this.app.save.data.highestUnlockedLevel;

    const layout = this.gridContainer.getComponent(Layout);
    if (layout) {
      layout.constraintNum = levels.length <= 6 ? 3 : 4;
    }

    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      const prog = this.app.save.getLevelProgress(level.id);
      const isCompleted = prog.completed;
      const isCurrent = level.index === highest && !isCompleted;
      const isLocked = level.index > highest;

      const cell = new Node(`Level_${level.id}`);
      cell.parent = this.gridContainer;
      const size = Math.max(TOUCH.minTouchTargetPt, 134);
      cell.addComponent(UITransform).setContentSize(size, size);

      const g = cell.addComponent(Graphics);
      const half = size * 0.5;
      if (isCompleted) {
        g.fillColor = ccHex(PALETTE.colors.pink.main, 255);
        g.strokeColor = ccHex(PALETTE.colors.pink.dark, 255);
        g.lineWidth = STROKES.uiLine;
      } else if (isCurrent) {
        g.fillColor = ccHex(PALETTE.card, 255);
        g.strokeColor = ccHex(PALETTE.colors.pink.main, 255);
        g.lineWidth = 2.5;
      } else if (!isLocked) {
        g.fillColor = ccHex(PALETTE.card, 255);
        g.strokeColor = ccHex(PALETTE.line, 255);
        g.lineWidth = STROKES.uiLine;
      } else {
        g.fillColor = ccHex(PALETTE.paperDim, 255);
        g.strokeColor = ccHex(PALETTE.lineStrong, 255);
        g.lineWidth = STROKES.uiLine;
      }
      g.roundRect(-half, -half, size, size, RADII.card);
      g.fill();
      g.stroke();

      const numHex = isCompleted
        ? PALETTE.cardAlt
        : isCurrent
          ? PALETTE.colors.pink.dark
          : isLocked
            ? PALETTE.lineStrong
            : PALETTE.ink2;

      this.createLabel(
        cell,
        'Num',
        0,
        12,
        size - 16,
        48,
        String(level.index),
        32,
        TYPOGRAPHY.mono,
        numHex,
        true
      );

      this.createLabel(
        cell,
        'Name',
        0,
        -22,
        size - 14,
        28,
        level.name,
        17,
        TYPOGRAPHY.sans,
        isCompleted ? PALETTE.cardAlt : PALETTE.ink3,
        false
      );

      if (isCompleted) {
        // Top-right mint completion check badge
        g.fillColor = ccHex(PALETTE.colors.mint.main, 255);
        g.circle(half - 18, half - 18, 11);
        g.fill();

        // Bottom mini star dots
        for (let s = 0; s < 3; s++) {
          const sx = (s - 1) * 18;
          g.fillColor = ccHex(
            s < prog.bestStars ? PALETTE.colors.butter.main : PALETTE.starEmpty,
            255
          );
          g.circle(sx, -half + 18, 5);
          g.fill();
        }
      } else if (isLocked) {
        // Simple lock outline in top-right
        g.strokeColor = ccHex(PALETTE.ink3, 210);
        g.lineWidth = 1.8;
        g.roundRect(half - 26, half - 28, 12, 10, 2);
        g.stroke();
        g.arc(half - 20, half - 18, 4.5, 0, Math.PI, false);
        g.stroke();
      } else if (isCurrent) {
        Tween.stopAllByTarget(cell);
        tween(cell)
          .repeatForever(
            tween()
              .to(0.9, { scale: new Vec3(1.05, 1.05, 1) }, { easing: 'sineInOut' })
              .to(0.9, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' })
          )
          .start();
      }

      const btn = cell.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = cell;

      cell.on(Button.EventType.CLICK, () => {
        this.app?.audioManager?.unlockOnGesture();
        if (isLocked) {
          this.app?.audioManager?.playSfx('reject');
          this.shakeNode(cell);
          if (this.unlockHintLabel) {
            this.unlockHintLabel.string = `通过第 ${level.index - 1} 关解锁`;
          }
          return;
        }
        this.app?.audioManager?.playSfx('ui_click');
        this.app?.router.navigate('game', {
          levelId: level.id,
          chapter: level.chapter,
          isDaily: false,
        });
      });
    }

    layout?.updateLayout(true);
  }

  private renderTapestryTiles(): void {
    if (!this.tapestryPreviewContainer || !this.app) return;
    const g = this.tapestryPreviewContainer.getComponent(Graphics);
    if (!g) return;
    g.clear();

    const ch = getChapterById(this.selectedChapter) ?? CHAPTERS[0];
    const shard = getChapterShardProgress(ch.id, this.app.save.data.levels);
    if (this.tapestryStatusLabel) {
      this.tapestryStatusLabel.string = `${shard.tapestryName} · ${shard.lit} / ${shard.total} 块就位`;
    }

    const key = `tapestries/tapestry_ch${ch.id}_${ch.tapestryId}`;
    if (this.tapestrySprite && this.tapestryKey !== key) {
      this.tapestryKey = key;
      this.tapestrySprite.spriteFrame = null;
      loadTapestrySprite(key, this.tapestrySprite, 230, () => this.tapestryKey === key);
    }

    const tileW = 30;
    const gap = 7;
    const totalW = shard.total * tileW + (shard.total - 1) * gap;
    const startX = -totalW * 0.5;
    for (let i = 0; i < shard.total; i++) {
      const x = startX + i * (tileW + gap);
      const lit = i < shard.lit;
      g.fillColor = ccHex(lit ? ch.accentHex : PALETTE.paperDim, 255);
      g.strokeColor = ccHex(lit ? PALETTE.card : PALETTE.lineStrong, 255);
      g.lineWidth = 1.5;
      g.roundRect(x, -tileW * 0.5, tileW, tileW, RADII.block);
      g.fill();
      g.stroke();
    }
  }

  private shakeNode(node: Node): void {
    Tween.stopAllByTarget(node);
    let origin = this.nodeBasePositions.get(node);
    if (!origin) {
      origin = node.position.clone();
      this.nodeBasePositions.set(node, origin);
    }
    const dx = MOTION.rejectShakePx;
    const step = MOTION.rejectShakeSec / 5;
    tween(node)
      .to(step, { position: new Vec3(origin.x - dx, origin.y, 0) }, { easing: 'quadOut' })
      .to(step, { position: new Vec3(origin.x + dx, origin.y, 0) }, { easing: 'quadOut' })
      .to(step, { position: new Vec3(origin.x - dx, origin.y, 0) }, { easing: 'quadOut' })
      .to(step, { position: new Vec3(origin.x + dx, origin.y, 0) }, { easing: 'quadOut' })
      .to(step, { position: new Vec3(origin.x, origin.y, 0) }, { easing: 'quadOut' })
      .start();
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
