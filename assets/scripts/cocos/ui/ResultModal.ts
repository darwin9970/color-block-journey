import {
  _decorator,
  BlockInputEvents,
  Button,
  Color as CcColor,
  Component,
  director,
  Graphics,
  Label,
  Node,
  Sprite,
  Tween,
  tween,
  UITransform,
  Vec3,
} from 'cc';
import type { LevelFile } from '../../core/types';
import { CHAPTERS, getChapterById, getChapterShardProgress } from '../../levels/chapters';
import { CAMPAIGN_LEVELS } from '../../levels/registry';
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

const BERRY = '#4D2634';
const CREAM = '#FDF0E4';
const GOLD = '#F5D29A';

const { ccclass, property } = _decorator;

export interface LevelResultSummary {
  level: LevelFile;
  stars: 1 | 2 | 3;
  steps: number;
  undoCount: number;
  durationMs: number;
  isDaily: boolean;
  isFirstCompletion: boolean;
}

interface MiniGameShareHost {
  wx?: { shareAppMessage?: (opts: { title: string }) => void };
  tt?: { shareAppMessage?: (opts: { title: string }) => void };
}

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

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec < 10 ? `0${sec}` : String(sec)}`;
}

@ccclass('ResultModal')
export class ResultModal extends Component {
  @property(Label)
  private chapterLabel: Label | null = null;

  @property(Label)
  private titleLabel: Label | null = null;

  @property(Label)
  private flavorLabel: Label | null = null;

  @property([Node])
  private starNodes: Node[] = [];

  @property(Label)
  private shardLabel: Label | null = null;

  @property(Button)
  private nextButton: Button | null = null;

  @property(Label)
  private nextButtonLabel: Label | null = null;

  @property(Button)
  private backToSelectButton: Button | null = null;

  @property(Button)
  private shareButton: Button | null = null;

  @property(Node)
  private shareCardModalNode: Node | null = null;

  @property(Button)
  private shareCardCloseButton: Button | null = null;

  @property(Button)
  private shareCardSaveButton: Button | null = null;

  @property(Label)
  private shareCardSummaryLabel: Label | null = null;

  @property(Label)
  private shareCardStatusLabel: Label | null = null;

  private artSprite: Sprite | null = null;
  private artKey = '';
  private statsLabel: Label | null = null;
  private homeButton: Button | null = null;
  private shareBackdrop: Node | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private summary: LevelResultSummary | null = null;
  private lastActiveModal: RouteState['activeModal'] = null;
  private hasRenderedSummary = false;

  protected onLoad(): void {
    this.ensureUI();
    this.bindEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      const prevModal = this.lastActiveModal;
      this.lastActiveModal = route.screen === 'game' ? route.activeModal : null;

      const visible =
        route.screen === 'game' &&
        (route.activeModal === 'result' || route.activeModal === 'share');
      this.node.active = visible;
      const sharing = visible && route.activeModal === 'share';
      if (this.shareBackdrop) this.shareBackdrop.active = sharing;
      if (this.shareCardModalNode) this.shareCardModalNode.active = sharing;
      if (visible && route.activeModal === 'result') {
        const animateStars = prevModal !== 'share' && !this.hasRenderedSummary;
        this.renderSummary(animateStars);
      } else if (visible && route.activeModal === 'share') {
        this.renderShareCard();
      }
    });

    const route = this.app.router.state;
    this.lastActiveModal = route.screen === 'game' ? route.activeModal : null;
    this.node.active =
      route.screen === 'game' &&
      (route.activeModal === 'result' || route.activeModal === 'share');
  }

  protected onDestroy(): void {
    this.unsubscribeRoute?.();
  }

  setResultSummary(summary: LevelResultSummary): void {
    this.summary = summary;
    this.hasRenderedSummary = false;
    if (this.node.active) {
      this.renderSummary(true);
    }
  }

  private ensureUI(): void {
    const rootTf =
      this.getComponent(UITransform) ?? this.addComponent(UITransform);
    rootTf?.setContentSize(750, 1334);
    if (!this.getComponent(BlockInputEvents)) {
      this.addComponent(BlockInputEvents);
    }

    if (!this.node.getChildByName('Backdrop')) {
      const bg = new Node('Backdrop');
      bg.parent = this.node;
      bg.layer = this.node.layer;
      bg.addComponent(UITransform).setContentSize(750, 1334);
      bg.addComponent(BlockInputEvents);
      const g = bg.addComponent(Graphics);
      g.fillColor = ccHex(BERRY);
      g.rect(-2000, -2100, 4000, 4200);
      g.fill();
    }

    let card = this.node.getChildByName('ResultCard');
    if (!card) {
      card = new Node('ResultCard');
      card.parent = this.node;
      card.layer = this.node.layer;
      card.addComponent(UITransform).setContentSize(750, 1334);
      card.addComponent(BlockInputEvents);

      this.chapterLabel = this.createLabel(card, 'ChapterLabel', 0, 514, 650, 38,
        '', 22, TYPOGRAPHY.sans, GOLD, true).getComponent(Label);
      this.titleLabel = this.createLabel(card, 'TitleLabel', 0, 459, 650, 80,
        '织好了', 64, TYPOGRAPHY.serif, CREAM, true).getComponent(Label);
      this.flavorLabel = this.createLabel(card, 'FlavorLabel', 0, 401, 650, 38,
        '', 24, TYPOGRAPHY.sans, CREAM, false).getComponent(Label);

      this.starNodes = [];
      for (let i = 0; i < 3; i++) {
        const star = new Node(`Star_${i + 1}`);
        star.parent = card;
        star.layer = card.layer;
        star.setPosition((i - 1) * 58, 341, 0);
        star.addComponent(UITransform).setContentSize(44, 44);
        this.drawStarGraphic(star.addComponent(Graphics), PALETTE.starEmpty);
        this.starNodes.push(star);
      }

      const frame = new Node('TapestryFrame');
      frame.parent = card;
      frame.layer = card.layer;
      frame.setPosition(0, -8, 0);
      frame.addComponent(UITransform).setContentSize(556, 556);
      const frameGraphics = frame.addComponent(Graphics);
      frameGraphics.fillColor = ccHex('#351925');
      frameGraphics.roundRect(-278, -287, 556, 556, 25);
      frameGraphics.fill();
      frameGraphics.fillColor = ccHex('#D5AA8E');
      frameGraphics.roundRect(-278, -278, 556, 556, 25);
      frameGraphics.fill();
      frameGraphics.strokeColor = ccHex('#8B5A56');
      frameGraphics.lineWidth = 2;
      frameGraphics.roundRect(-268, -268, 536, 536, 19);
      frameGraphics.stroke();
      this.artSprite = createTapestrySprite(frame, 512);

      this.shardLabel = this.createLabel(card, 'ShardLabel', 0, -313, 670, 52,
        '', 26, TYPOGRAPHY.serif, GOLD, true).getComponent(Label);
      this.statsLabel = this.createLabel(card, 'StatsLabel', 0, -384, 675, 48,
        '', 22, TYPOGRAPHY.sans, CREAM, true).getComponent(Label);
      const rules = card.addComponent(Graphics);
      rules.strokeColor = ccHex('#92606B');
      rules.lineWidth = 1;
      for (const y of [-410, -358]) {
        rules.moveTo(-337, y);
        rules.lineTo(337, y);
      }
      rules.stroke();

      const next = this.createButton(card, 'NextButton', 0, -463, 675, 80,
        '下一关', GOLD, BERRY, '#FBE4BD', true);
      this.nextButton = next.button;
      this.nextButtonLabel = next.label;
      buttonIcon(next.button.node, 'next', BERRY, 289, 0);

      this.backToSelectButton = this.createButton(card, 'BackToSelectButton',
        -229, -556, 217, 74, '选关', '#603542', CREAM, '#92606B', false).button;
      this.homeButton = this.createButton(card, 'HomeButton',
        0, -556, 217, 74, '首页', '#603542', CREAM, '#92606B', false).button;
      this.shareButton = this.createButton(card, 'ShareButton',
        229, -556, 217, 74, '分享', '#603542', CREAM, '#92606B', false).button;
      buttonIcon(this.backToSelectButton.node, 'list', CREAM);
      buttonIcon(this.homeButton.node, 'home', CREAM);
      buttonIcon(this.shareButton.node, 'share', CREAM);
    }

    if (!this.shareCardModalNode) {
      const shade = new Node('ShareBackdrop');
      shade.parent = this.node;
      shade.layer = this.node.layer;
      shade.addComponent(UITransform).setContentSize(4000, 4200);
      shade.addComponent(BlockInputEvents);
      const shadeGraphics = shade.addComponent(Graphics);
      shadeGraphics.fillColor = ccHex('#28131D', 170);
      shadeGraphics.rect(-2000, -2100, 4000, 4200);
      shadeGraphics.fill();
      shade.active = false;
      this.shareBackdrop = shade;

      const share = new Node('ShareCardModal');
      share.parent = this.node;
      share.layer = this.node.layer;
      share.addComponent(UITransform).setContentSize(620, 640);
      share.addComponent(BlockInputEvents);
      const g = share.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.cardAlt, 255);
      g.strokeColor = ccHex(PALETTE.lineStrong, 255);
      g.lineWidth = 2;
      g.roundRect(-310, -320, 620, 640, RADII.card);
      g.fill();
      g.stroke();

      this.createLabel(
        share,
        'ShareTitle',
        0,
        245,
        520,
        46,
        '织旅留念卡',
        30,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );

      this.shareCardSummaryLabel = this.createLabel(
        share,
        'ShareSummary',
        0,
        105,
        520,
        140,
        '',
        24,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      ).getComponent(Label);

      this.shareCardStatusLabel = this.createLabel(
        share,
        'ShareStatus',
        0,
        -25,
        520,
        36,
        '',
        20,
        TYPOGRAPHY.sans,
        PALETTE.colors.mint.dark,
        false
      ).getComponent(Label);

      this.shareCardSaveButton = this.createButton(
        share,
        'ShareSaveButton',
        0,
        -125,
        440,
        78,
        '保存 / 分享卡片',
        PALETTE.colors.pink.main,
        PALETTE.cardAlt,
        PALETTE.colors.pink.dark,
        true
      ).button;

      this.shareCardCloseButton = this.createButton(
        share,
        'ShareCloseButton',
        0,
        -225,
        440,
        72,
        '关闭',
        PALETTE.paperAlt,
        PALETTE.ink,
        PALETTE.lineStrong,
        false
      ).button;

      buttonIcon(this.shareCardSaveButton.node, 'share', PALETTE.cardAlt);
      share.active = false;
      this.shareCardModalNode = share;
    }
  }

  private bindEvents(): void {
    this.nextButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      const s = this.summary;
      if (s && !s.isDaily && s.level.index < 40) {
        const nextLevel = CAMPAIGN_LEVELS[s.level.index];
        if (nextLevel) {
          this.app?.router.navigate('game', {
            levelId: nextLevel.id,
            chapter: nextLevel.chapter,
            isDaily: false,
          });
          return;
        }
      }
      this.app?.router.navigate('main');
    });

    this.backToSelectButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      const chapter = this.summary?.level.chapter ?? 1;
      this.app?.router.closeModal();
      this.app?.router.navigate('levelSelect', { chapter });
    });

    this.homeButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.navigate('main');
    });

    this.shareButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.openModal('share');
    });

    this.shareCardSaveButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.handleShareCardAction();
    });

    this.shareCardCloseButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.openModal('result');
    });
  }

  private renderSummary(animateStars: boolean): void {
    const s = this.summary;
    if (!s) return;
    this.hasRenderedSummary = true;
    const ch = getChapterById(s.level.chapter) ?? CHAPTERS[0];

    if (this.chapterLabel) {
      this.chapterLabel.string = s.isDaily ? '每日挑战' : `第 ${ch.roman} 章 · ${ch.title}`;
    }
    if (this.titleLabel) {
      this.titleLabel.string = s.isDaily ? '今日已织成' : '织好了';
    }
    if (this.flavorLabel) {
      this.flavorLabel.string = s.isDaily
        ? (s.isFirstCompletion ? '今日挑战完成' : '今日挑战已完成')
        : (s.isFirstCompletion ? '新织入 1 块碎片' : '本关已织入织画');
    }
    if (this.statsLabel) {
      this.statsLabel.string = `步数 ${s.steps}　　 │　　 撤销 ${s.undoCount}　　 │　　 用时 ${formatDuration(s.durationMs)}`;
    }
    if (this.shardLabel && this.app) {
      const shard = getChapterShardProgress(ch.id, this.app.save.data.levels);
      this.shardLabel.string = s.isDaily
        ? ch.tapestryName
        : `${ch.tapestryName}　已织 ${shard.lit} / ${shard.total} 块碎片`;
    }
    const key = `tapestries/tapestry_ch${ch.id}_${ch.tapestryId}`;
    if (this.artSprite && this.artKey !== key) {
      this.artKey = key;
      this.artSprite.spriteFrame = null;
      loadTapestrySprite(key, this.artSprite, 255, () => this.artKey === key);
    }
    const nextLevel = s.isDaily ? undefined : CAMPAIGN_LEVELS[s.level.index];
    if (this.nextButtonLabel) {
      this.nextButtonLabel.string = nextLevel ? `下一关 · ${nextLevel.id}` : '回到首页';
    }
    buttonIcon(this.nextButton?.node, nextLevel ? 'next' : 'home', BERRY, 289, 0);

    for (let i = 0; i < this.starNodes.length; i++) {
      const star = this.starNodes[i];
      const g = star.getComponent(Graphics);
      Tween.stopAllByTarget(star);
      if (g) {
        this.drawStarGraphic(g, PALETTE.starEmpty);
      }
      star.setScale(0.3, 0.3, 1);

      if (i < s.stars) {
        const starIdx = (i + 1) as 1 | 2 | 3;
        if (animateStars) {
          tween(star)
            .delay(i * (MOTION.starStaggerMs / 1000))
            .call(() => {
              const sg = star.getComponent(Graphics);
              if (sg) {
                this.drawStarGraphic(sg, PALETTE.colors.butter.main);
              }
              this.app?.audioManager?.playStarSfx(starIdx);
            })
            .to(MOTION.starPopSec, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' })
            .start();
        } else {
          if (g) {
            this.drawStarGraphic(g, PALETTE.colors.butter.main);
          }
          star.setScale(1, 1, 1);
        }
      } else {
        star.setScale(0.85, 0.85, 1);
      }
    }
  }

  private renderShareCard(): void {
    const s = this.summary;
    if (!s) return;
    const ch = getChapterById(s.level.chapter) ?? CHAPTERS[0];
    let starGlyphs = '';
    for (let i = 0; i < 3; i++) {
      starGlyphs += i < s.stars ? '★' : '☆';
    }
    if (this.shareCardSummaryLabel) {
      this.shareCardSummaryLabel.string = `色块织旅 · ${s.level.id} ${s.level.name}\n${starGlyphs}\n${s.steps} 步 · ${ch.tapestryName}`;
    }
    if (this.shareCardStatusLabel) {
      this.shareCardStatusLabel.string = '';
    }
  }

  private handleShareCardAction(): void {
    const s = this.summary;
    if (!s) return;
    const ch = getChapterById(s.level.chapter) ?? CHAPTERS[0];
    const title = `色块织旅 · ${s.level.id} ${s.level.name}（${s.steps} 步 · ${ch.tapestryName}）`;

    const g = (typeof globalThis !== 'undefined'
      ? globalThis
      : {}) as unknown as MiniGameShareHost;
    try {
      if (g.wx?.shareAppMessage) {
        g.wx.shareAppMessage({ title });
        if (this.shareCardStatusLabel) {
          this.shareCardStatusLabel.string = '已唤起微信分享';
        }
        return;
      }
      if (g.tt?.shareAppMessage) {
        g.tt.shareAppMessage({ title });
        if (this.shareCardStatusLabel) {
          this.shareCardStatusLabel.string = '已唤起抖音分享';
        }
        return;
      }
    } catch {
      // Fallback below
    }

    const nav = (typeof globalThis !== 'undefined'
      ? (globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }).navigator
      : undefined);
    if (nav?.clipboard?.writeText) {
      void nav.clipboard.writeText(title).catch(() => undefined);
    }
    if (this.shareCardStatusLabel) {
      this.shareCardStatusLabel.string = '已复制战绩卡片';
    }
  }

  private drawStarGraphic(g: Graphics, fillHex: string): void {
    g.clear();
    g.fillColor = ccHex(fillHex, 255);
    g.strokeColor = ccHex(PALETTE.colors.butter.dark, 180);
    g.lineWidth = 2;
    const outer = 21;
    const inner = 9;
    for (let i = 0; i < 10; i++) {
      const ang = Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? outer : inner;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.close();
    g.fill();
    g.stroke();
  }

  private createButton(
    parent: Node,
    name: string,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    fillHex: string,
    textHex: string,
    strokeHex: string,
    bold: boolean
  ): { button: Button; label: Label } {
    const h = Math.max(TOUCH.minTouchTargetPt, height);
    const n = new Node(name);
    n.parent = parent;
    n.layer = parent.layer;
    n.setPosition(x, y, 0);
    n.addComponent(UITransform).setContentSize(width, h);
    const g = n.addComponent(Graphics);
    g.fillColor = ccHex(fillHex, 255);
    g.strokeColor = ccHex(strokeHex, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-width * 0.5, -h * 0.5, width, h, RADII.button);
    g.fill();
    g.stroke();

    const btn = n.addComponent(Button);
    btn.transition = Button.Transition.SCALE;
    btn.zoomScale = MOTION.buttonPressScale;
    btn.duration = MOTION.buttonPressSec;
    btn.target = n;

    const lbl = this.createLabel(
      n,
      'Label',
      0,
      0,
      width - 20,
      h - 8,
      text,
      23,
      TYPOGRAPHY.sans,
      textHex,
      bold
    );
    return { button: btn, label: lbl.getComponent(Label)! };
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
