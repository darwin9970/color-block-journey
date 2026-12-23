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
  UITransform,
} from 'cc';
import {
  MOTION,
  PALETTE,
  RADII,
  STROKES,
  TOUCH,
  TYPOGRAPHY,
} from '../../theme/tokens';
import { BoardController } from '../board/BoardController';
import { GameApp } from '../managers/GameApp';
import type { RouteState } from '../managers/SceneRouter';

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

@ccclass('PauseModal')
export class PauseModal extends Component {
  @property(Node)
  private backdropNode: Node | null = null;

  @property(Node)
  private cardNode: Node | null = null;

  @property(Label)
  private levelInfoLabel: Label | null = null;

  @property(Button)
  private resumeButton: Button | null = null;

  @property(Button)
  private restartButton: Button | null = null;

  @property(Button)
  private audioHapticsButton: Button | null = null;

  @property(Label)
  private audioHapticsLabel: Label | null = null;

  @property(Button)
  private quitButton: Button | null = null;

  @property(Label)
  private hintFooterLabel: Label | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;

  protected onLoad(): void {
    this.ensureUI();
    this.bindEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      const visible = route.screen === 'game' && route.activeModal === 'pause';
      this.node.active = visible;
      if (visible) {
        this.refreshContent();
      }
    });

    const route = this.app.router.state;
    this.node.active = route.screen === 'game' && route.activeModal === 'pause';
  }

  protected onDestroy(): void {
    this.unsubscribeRoute?.();
  }

  private ensureUI(): void {
    const rootTf =
      this.getComponent(UITransform) ?? this.addComponent(UITransform);
    rootTf?.setContentSize(750, 1334);
    if (!this.getComponent(BlockInputEvents)) {
      this.addComponent(BlockInputEvents);
    }

    if (!this.backdropNode) {
      const bg = new Node('Backdrop');
      bg.parent = this.node;
      bg.layer = this.node.layer;
      bg.addComponent(UITransform).setContentSize(750, 1334);
      bg.addComponent(BlockInputEvents);
      const g = bg.addComponent(Graphics);
      g.fillColor = ccHex(
        PALETTE.pauseMask,
        Math.round(PALETTE.pauseMaskAlpha * 255)
      );
      g.rect(-375, -667, 750, 1334);
      g.fill();
      const btn = bg.addComponent(Button);
      btn.transition = Button.Transition.NONE;
      btn.target = bg;
      this.backdropNode = bg;
    }

    if (!this.cardNode) {
      const card = new Node('PauseCard');
      card.parent = this.node;
      card.layer = this.node.layer;
      card.addComponent(UITransform).setContentSize(540, 620);
      card.addComponent(BlockInputEvents);
      const g = card.addComponent(Graphics);
      g.fillColor = ccHex(PALETTE.card, 255);
      g.strokeColor = ccHex(PALETTE.line, 255);
      g.lineWidth = STROKES.uiLine;
      g.roundRect(-270, -310, 540, 620, RADII.card);
      g.fill();
      g.stroke();

      this.createLabel(
        card,
        'PauseTitle',
        0,
        245,
        460,
        48,
        '游戏暂停',
        32,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );

      const info = this.createLabel(
        card,
        'LevelInfo',
        0,
        192,
        460,
        36,
        'L01 · 步数 0',
        21,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.levelInfoLabel = info.getComponent(Label);

      const res = this.createCardButton(
        card,
        'ResumeButton',
        0,
        96,
        '继续游戏',
        PALETTE.colors.pink.main,
        PALETTE.cardAlt,
        PALETTE.colors.pink.dark,
        true
      );
      this.resumeButton = res.button;

      const rst = this.createCardButton(
        card,
        'RestartButton',
        0,
        0,
        '重开本关',
        PALETTE.paperAlt,
        PALETTE.ink,
        PALETTE.lineStrong,
        false
      );
      this.restartButton = rst.button;

      const aud = this.createCardButton(
        card,
        'AudioHapticsButton',
        0,
        -96,
        '音效 / 震动：开',
        PALETTE.paperAlt,
        PALETTE.ink,
        PALETTE.lineStrong,
        false
      );
      this.audioHapticsButton = aud.button;
      this.audioHapticsLabel = aud.label;

      const quit = this.createCardButton(
        card,
        'QuitButton',
        0,
        -192,
        '保存并退出',
        PALETTE.paperAlt,
        PALETTE.ink2,
        PALETTE.lineStrong,
        false
      );
      this.quitButton = quit.button;
      buttonIcon(res.button.node, 'play', PALETTE.cardAlt, -86);
      buttonIcon(rst.button.node, 'restart', PALETTE.ink, -86);
      buttonIcon(aud.button.node, 'audio', PALETTE.ink, -146);
      buttonIcon(quit.button.node, 'back', PALETTE.ink2, -137);

      const footer = this.createLabel(
        card,
        'HintFooter',
        0,
        -268,
        460,
        32,
        '点击空白处继续',
        18,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.hintFooterLabel = footer.getComponent(Label);
      this.cardNode = card;
    }
  }

  private bindEvents(): void {
    this.backdropNode?.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.closeModal();
    });

    this.resumeButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.closeModal();
    });

    this.restartButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      const board = this.findBoardController();
      board?.reset();
      this.app?.router.closeModal();
    });

    this.audioHapticsButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      if (!this.app) return;
      const next = !this.app.save.settings.sfxEnabled;
      this.app.save.updateSettings({
        sfxEnabled: next,
        hapticsEnabled: next,
      });
      this.refreshContent();
    });

    this.quitButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      const board = this.findBoardController();
      const state = board?.state;
      let chapter = 1;
      if (state) {
        chapter = state.level.chapter;
        const remainingSlots = state.slots.filter((s) => !s.filled).length;
        this.app?.emitTelemetry({
          type: 'level_quit',
          timestamp: Date.now(),
          levelId: state.level.id,
          steps: state.steps,
          remaining_slots: remainingSlots,
        });
      }
      if (!this.app) return;
      const isDaily = Boolean(this.app.router.state.params.isDaily);
      if (state && !state.won) {
        this.app.save.saveActiveLevel(state, isDaily);
      }
      if (isDaily) {
        this.app.router.navigate('main');
      } else {
        this.app.save.markIntroSeen();
        this.app.router.navigate('levelSelect', { chapter });
      }
    });
  }

  private findBoardController(): BoardController | null {
    return (
      this.node.parent?.getComponentInChildren(BoardController) ??
      director.getScene()?.getComponentInChildren(BoardController) ??
      null
    );
  }

  private refreshContent(): void {
    if (!this.app) return;
    const state = this.findBoardController()?.state;
    const resumeLabel = this.resumeButton?.node.getChildByName('Label')?.getComponent(Label);
    const quitLabel = this.quitButton?.node.getChildByName('Label')?.getComponent(Label);
    if (resumeLabel) resumeLabel.string = state?.won ? '查看结算' : '继续游戏';
    if (quitLabel) quitLabel.string = state?.won ? '退出' : '保存并退出';
    if (this.levelInfoLabel && state) {
      this.levelInfoLabel.string = `${state.level.id} · ${state.level.name}　步数 ${state.steps}`;
    }
    if (this.audioHapticsLabel) {
      const on = this.app.save.settings.sfxEnabled;
      this.audioHapticsLabel.string = `音效 / 震动：${on ? '开' : '关'}`;
    }
  }

  private createCardButton(
    parent: Node,
    name: string,
    x: number,
    y: number,
    text: string,
    fillHex: string,
    textHex: string,
    strokeHex: string,
    bold: boolean
  ): { button: Button; label: Label } {
    const w = 440;
    const h = Math.max(TOUCH.minTouchTargetPt, 72);
    const n = new Node(name);
    n.parent = parent;
    n.layer = parent.layer;
    n.setPosition(x, y, 0);
    n.addComponent(UITransform).setContentSize(w, h);
    const g = n.addComponent(Graphics);
    g.fillColor = ccHex(fillHex, 255);
    g.strokeColor = ccHex(strokeHex, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-w * 0.5, -h * 0.5, w, h, RADII.button);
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
      w - 20,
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
