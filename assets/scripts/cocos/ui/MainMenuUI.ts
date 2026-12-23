import {
  _decorator,
  Button,
  Color as CcColor,
  Component,
  director,
  Graphics,
  Label,
  Node,
  Sprite,
  UITransform,
} from 'cc';
import {
  CHAPTERS,
  getChapterById,
  getChapterShardProgress,
} from '../../levels/chapters';
import { formatLocalDateKey, selectDailyPuzzle } from '../../levels/daily';
import { CAMPAIGN_LEVELS, getLevelById } from '../../levels/registry';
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

import { buttonIcon, loadTapestrySprite } from './WovenUI';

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

@ccclass('MainMenuUI')
export class MainMenuUI extends Component {
  @property(Label)
  private chapterLabel: Label | null = null;

  @property(Node)
  private progressBarRoot: Node | null = null;

  @property(Node)
  private tapestryPreviewNode: Node | null = null;

  @property(Sprite)
  private tapestrySprite: Sprite | null = null;

  @property(Label)
  private tapestryCaptionLabel: Label | null = null;

  @property(Button)
  private primaryButton: Button | null = null;

  @property(Label)
  private primaryButtonLabel: Label | null = null;

  @property(Button)
  private levelSelectButton: Button | null = null;

  @property(Button)
  private dailyButton: Button | null = null;

  @property(Node)
  private dailyBadgeNode: Node | null = null;

  @property(Button)
  private galleryButton: Button | null = null;

  @property(Button)
  private settingsButton: Button | null = null;

  @property(Label)
  private footerStatsLabel: Label | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private shardGridGraphics: Graphics | null = null;
  private targetLevelId = 'L01';
  private targetChapter = 1;
  private loadedTapestryKey = '';

  protected onLoad(): void {
    this.ensureUI();
    this.bindButtonEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.app.router.registerScreenNode('main', this.node);
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      if (route.screen === 'main') {
        this.refreshView();
      }
    });
    if (this.app.router.state.screen === 'main') {
      this.refreshView();
    }
  }

  protected onDestroy(): void {
    this.unsubscribeRoute?.();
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

    if (!this.node.getChildByName('HeroTitle')) {
      this.createLabelNode(
        'HeroTitle',
        this.node,
        0,
        545,
        620,
        64,
        '色块织旅',
        50,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
    }

    if (!this.chapterLabel) {
      const chNode = this.createLabelNode(
        'ChapterLabel',
        this.node,
        0,
        482,
        620,
        36,
        '第 Ⅰ 章 · 毛线初醒',
        22,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.chapterLabel = chNode.getComponent(Label);
    }

    if (!this.progressBarRoot) {
      const bar = new Node('ChapterProgressBar');
      bar.parent = this.node;
      bar.layer = this.node.layer;
      bar.setPosition(0, 426, 0);
      bar.addComponent(UITransform).setContentSize(620, 44);
      bar.addComponent(Graphics);
      const btn = bar.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = bar;
      this.progressBarRoot = bar;
    }

    if (!this.tapestryPreviewNode) {
      const card = new Node('TapestryPreviewCard');
      card.parent = this.node;
      card.layer = this.node.layer;
      card.setPosition(0, 125, 0);
      card.addComponent(UITransform).setContentSize(600, 480);
      const g = card.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.ink, 18);
      g.roundRect(-300, -245, 600, 480, RADII.card);
      g.fill();
      g.fillColor = ccHex(PALETTE.card, 255);
      g.strokeColor = ccHex(PALETTE.line, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-300, -240, 600, 480, RADII.card);
      g.fill();
      g.stroke();

      const artNode = new Node('TapestryArt');
      artNode.parent = card;
      artNode.layer = card.layer;
      artNode.setPosition(0, 22, 0);
      artNode.addComponent(UITransform).setContentSize(390, 390);
      const sprite = artNode.addComponent(Sprite);
      sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      this.tapestrySprite = sprite;

      const shardNode = new Node('ShardGrid');
      shardNode.parent = card;
      shardNode.layer = card.layer;
      shardNode.setPosition(0, 22, 0);
      shardNode.addComponent(UITransform).setContentSize(390, 390);
      this.shardGridGraphics = shardNode.addComponent(Graphics);

      const capNode = this.createLabelNode(
        'TapestryCaption',
        card,
        0,
        -190,
        540,
        40,
        '小雏菊 · 收集 0%',
        22,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.tapestryCaptionLabel = capNode.getComponent(Label);
      this.tapestryPreviewNode = card;
    }

    if (!this.primaryButton) {
      const { button, label } = this.createPillButton(
        'PrimaryButton',
        0,
        -200,
        560,
        96,
        '开始 · 第 1 关',
        PALETTE.colors.pink.main,
        PALETTE.cardAlt,
        PALETTE.colors.pink.dark,
        28,
        true
      );
      this.primaryButton = button;
      this.primaryButtonLabel = label;
    }

    if (!this.levelSelectButton) {
      const { button } = this.createPillButton(
        'LevelSelectButton',
        0,
        -316,
        560,
        78,
        '关卡选择',
        PALETTE.card,
        PALETTE.ink,
        PALETTE.lineStrong,
        24,
        false
      );
      this.levelSelectButton = button;
    }

    if (!this.dailyButton) {
      const { button } = this.createPillButton(
        'DailyButton',
        -196,
        -424,
        172,
        78,
        '每日',
        PALETTE.card,
        PALETTE.ink,
        PALETTE.lineStrong,
        22,
        false
      );
      this.dailyButton = button;

      const badge = new Node('DailyRedDot');
      badge.parent = button.node;
      badge.setPosition(58, 22, 0);
      badge.addComponent(UITransform).setContentSize(16, 16);
      const bg = badge.addComponent(Graphics);
      bg.fillColor = ccHex(PALETTE.knotStroke, 255);
      bg.circle(0, 0, 7);
      bg.fill();
      this.dailyBadgeNode = badge;
    }

    if (!this.galleryButton) {
      const { button } = this.createPillButton(
        'GalleryButton',
        0,
        -424,
        172,
        78,
        '图鉴',
        PALETTE.card,
        PALETTE.ink,
        PALETTE.lineStrong,
        22,
        false
      );
      this.galleryButton = button;
    }

    if (!this.settingsButton) {
      const { button } = this.createPillButton(
        'SettingsButton',
        196,
        -424,
        172,
        78,
        '设置',
        PALETTE.card,
        PALETTE.ink,
        PALETTE.lineStrong,
        22,
        false
      );
      this.settingsButton = button;
    }

    buttonIcon(this.primaryButton?.node, 'next', PALETTE.cardAlt, 228, 0);
    buttonIcon(this.levelSelectButton?.node, 'list', PALETTE.ink);
    buttonIcon(this.dailyButton?.node, 'daily', PALETTE.ink);
    buttonIcon(this.galleryButton?.node, 'gallery', PALETTE.ink);
    buttonIcon(this.settingsButton?.node, 'settings', PALETTE.ink);

    if (!this.footerStatsLabel) {
      const footerNode = this.createLabelNode(
        'FooterStats',
        this.node,
        0,
        -548,
        620,
        40,
        '总星数 0 / 120 · 已织 0 / 5 幅',
        21,
        TYPOGRAPHY.mono,
        PALETTE.ink3,
        false
      );
      this.footerStatsLabel = footerNode.getComponent(Label);
    }
  }

  private bindButtonEvents(): void {
    this.progressBarRoot?.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      this.app?.router.navigate('levelSelect', { chapter: this.targetChapter });
    });

    this.primaryButton?.node.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      this.app?.router.navigate('game', {
        levelId: this.targetLevelId,
        chapter: this.targetChapter,
        isDaily: false,
      });
    });

    this.levelSelectButton?.node.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      this.app?.router.navigate('levelSelect', { chapter: this.targetChapter });
    });

    this.dailyButton?.node.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      const daily = selectDailyPuzzle();
      this.app?.router.navigate('game', {
        levelId: daily.id,
        chapter: daily.chapter,
        isDaily: true,
      });
    });

    this.galleryButton?.node.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      this.app?.router.navigate('gallery');
    });

    this.settingsButton?.node.on(Button.EventType.CLICK, () => {
      this.onButtonFeedback();
      this.app?.router.navigate('settings');
    });
  }

  private onButtonFeedback(): void {
    this.app?.audioManager?.unlockOnGesture();
    this.app?.audioManager?.playSfx('ui_click');
  }

  private refreshView(): void {
    if (!this.app) return;
    const save = this.app.save;
    save.markIntroSeen();
    const nextIndex = Math.min(40, Math.max(1, save.data.highestUnlockedLevel));
    const activeSnap = save.data.activeLevel;
    const activeCampaign = activeSnap && !activeSnap.isDaily
      ? getLevelById(activeSnap.levelId)
      : null;
    const targetLevel = activeCampaign ?? CAMPAIGN_LEVELS[nextIndex - 1] ?? CAMPAIGN_LEVELS[0];
    this.targetLevelId = targetLevel.id;
    this.targetChapter = targetLevel.chapter;

    const chapterMeta = getChapterById(targetLevel.chapter) ?? CHAPTERS[0];
    if (this.chapterLabel) {
      this.chapterLabel.string = `第 ${chapterMeta.roman} 章 · ${chapterMeta.title}`;
    }

    const l40Done = save.getLevelProgress('L40').completed;
    if (this.primaryButtonLabel) {
      if (activeSnap && !activeSnap.isDaily && activeSnap.levelId === targetLevel.id) {
        this.primaryButtonLabel.string = `继续 · 第 ${targetLevel.index} 关`;
      } else if (l40Done) {
        this.primaryButtonLabel.string = `重温 · 第 ${targetLevel.index} 关`;
      } else {
        this.primaryButtonLabel.string = `开始 · 第 ${targetLevel.index} 关`;
      }
    }

    this.renderChapterProgressBar(targetLevel.chapter);
    this.renderTapestryPreview(chapterMeta.id);

    if (this.dailyBadgeNode) {
      this.dailyBadgeNode.active = !save.isDailyCompleted(formatLocalDateKey());
    }

    let completedTapestries = 0;
    for (let i = 0; i < CHAPTERS.length; i++) {
      if (getChapterShardProgress(CHAPTERS[i].id, save.data.levels).completed) {
        completedTapestries++;
      }
    }
    if (this.footerStatsLabel) {
      this.footerStatsLabel.string = `总星数 ${save.getTotalStars()} / 120 · 已织 ${completedTapestries} / 5 幅`;
    }
  }

  private renderChapterProgressBar(currentChapter: number): void {
    if (!this.progressBarRoot || !this.app) return;
    const g = this.progressBarRoot.getComponent(Graphics);
    if (!g) return;
    g.clear();

    const segW = 108;
    const gap = 16;
    const totalW = CHAPTERS.length * segW + (CHAPTERS.length - 1) * gap;
    const startX = -totalW * 0.5;

    for (let i = 0; i < CHAPTERS.length; i++) {
      const ch = CHAPTERS[i];
      const prog = getChapterShardProgress(ch.id, this.app.save.data.levels);
      const x = startX + i * (segW + gap);
      let fillHex: string = PALETTE.lineStrong;
      if (prog.completed) {
        fillHex = ch.accentHex;
      } else if (ch.id === currentChapter) {
        fillHex = PALETTE.colors.pink.main;
      }

      g.fillColor = ccHex(fillHex, 255);
      g.roundRect(x, -8, segW, 16, 8);
      g.fill();

      if (prog.completed) {
        g.fillColor = ccHex(PALETTE.colors.butter.main, 255);
        g.circle(x + segW - 10, 0, 5);
        g.fill();
      }
    }
  }

  private renderTapestryPreview(chapterId: number): void {
    if (!this.app) return;
    const ch = getChapterById(chapterId) ?? CHAPTERS[0];
    const shard = getChapterShardProgress(ch.id, this.app.save.data.levels);
    if (this.tapestryCaptionLabel) {
      this.tapestryCaptionLabel.string = `${shard.tapestryName} · 收集 ${Math.round(shard.ratio * 100)}%`;
    }

    if (this.shardGridGraphics) {
      const g = this.shardGridGraphics;
      g.clear();
      const cols = shard.total <= 6 ? 3 : 4;
      const rows = Math.ceil(shard.total / cols);
      const cellW = 72;
      const cellH = 72;
      const gap = 10;
      const w = cols * cellW + (cols - 1) * gap;
      const h = rows * cellH + (rows - 1) * gap;
      const left = -w * 0.5;
      const top = h * 0.5;

      for (let i = 0; i < shard.total; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = left + col * (cellW + gap);
        const y = top - (row + 1) * cellH - row * gap;
        const isLit = i < shard.lit;
        g.fillColor = ccHex(isLit ? ch.accentHex : PALETTE.paperDim, isLit ? 55 : 18);
        g.strokeColor = ccHex(isLit ? PALETTE.card : PALETTE.lineStrong, 96);
        g.lineWidth = 2;
        g.roundRect(x, y, cellW, cellH, RADII.block);
        g.fill();
        g.stroke();
      }
    }

    const assetPath = `tapestries/tapestry_ch${ch.id}_${ch.tapestryId}`;
    if (this.tapestrySprite && this.loadedTapestryKey !== assetPath) {
      this.loadedTapestryKey = assetPath;
      this.tapestrySprite.spriteFrame = null;
      loadTapestrySprite(assetPath, this.tapestrySprite, 255, () => this.loadedTapestryKey === assetPath);
    }
  }

  private createLabelNode(
    name: string,
    parent: Node,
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
    lbl.lineHeight = Math.round(fontSize * 1.3);
    lbl.useSystemFont = TYPOGRAPHY.useSystemFont;
    lbl.fontFamily = fontFamily;
    lbl.isBold = bold;
    lbl.color = ccHex(hexColor, 255);
    lbl.horizontalAlign = Label.HorizontalAlign.CENTER;
    lbl.verticalAlign = Label.VerticalAlign.CENTER;
    return n;
  }

  private createPillButton(
    name: string,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    fillHex: string,
    textHex: string,
    strokeHex: string,
    fontSize: number,
    bold: boolean
  ): { button: Button; label: Label } {
    const safeW = Math.max(TOUCH.minTouchTargetPt, width);
    const safeH = Math.max(TOUCH.minTouchTargetPt, height);

    const n = new Node(name);
    n.parent = this.node;
    n.layer = this.node.layer;
    n.setPosition(x, y, 0);
    n.addComponent(UITransform).setContentSize(safeW, safeH);

    const g = n.addComponent(Graphics);
    g.fillColor = ccHex(fillHex, 255);
    g.strokeColor = ccHex(strokeHex, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-safeW * 0.5, -safeH * 0.5, safeW, safeH, RADII.button);
    g.fill();
    g.stroke();

    const btn = n.addComponent(Button);
    btn.transition = Button.Transition.SCALE;
    btn.zoomScale = MOTION.buttonPressScale;
    btn.duration = MOTION.buttonPressSec;
    btn.target = n;

    const labelNode = this.createLabelNode(
      'Label',
      n,
      0,
      0,
      safeW - 16,
      safeH - 8,
      text,
      fontSize,
      TYPOGRAPHY.sans,
      textHex,
      bold
    );
    return { button: btn, label: labelNode.getComponent(Label)! };
  }
}
