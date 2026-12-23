import {
  _decorator,
  Color as CcColor,
  Component,
  director,
  Graphics,
  Label,
  Node,
  tween,
  UITransform,
  Vec3,
} from 'cc';
import { MOTION, PALETTE, RADII, STROKES, TYPOGRAPHY } from '../../theme/tokens';
import { GameApp } from '../managers/GameApp';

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

@ccclass('StartupUI')
export class StartupUI extends Component {
  @property(Label)
  private titleLabel: Label | null = null;

  @property(Label)
  private subtitleLabel: Label | null = null;

  @property(Node)
  private progressBarFill: Node | null = null;

  @property(Label)
  private statusLabel: Label | null = null;

  private backdropGraphics: Graphics | null = null;
  private bootStarted = false;

  protected onLoad(): void {
    this.ensureUI();
  }

  protected start(): void {
    const app = resolveGameApp(this);
    if (!app) return;
    app.router.registerScreenNode('startup', this.node);
    if (!this.bootStarted) {
      this.bootStarted = true;
      void this.runBootSequence(app);
    }
  }

  private ensureUI(): void {
    const rootTf =
      this.getComponent(UITransform) ?? this.addComponent(UITransform);
    rootTf?.setContentSize(750, 1334);

    if (!this.backdropGraphics) {
      let bg = this.node.getChildByName('Backdrop');
      if (!bg) {
        bg = new Node('Backdrop');
        bg.parent = this.node;
      }
      const tf = bg.getComponent(UITransform) ?? bg.addComponent(UITransform);
      tf.setContentSize(750, 1334);
      this.backdropGraphics =
        bg.getComponent(Graphics) ?? bg.addComponent(Graphics);
      this.drawBackdrop(this.backdropGraphics);
    }

    if (!this.titleLabel) {
      const n = this.ensureTextNode(
        'TitleLabel',
        0,
        140,
        560,
        76,
        '色块织旅',
        46,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
      this.titleLabel = n.getComponent(Label);
    }

    if (!this.subtitleLabel) {
      const n = this.ensureTextNode(
        'SubtitleLabel',
        0,
        72,
        580,
        44,
        '蚂蚁、毛线与一张会呼吸的织画',
        22,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );
      this.subtitleLabel = n.getComponent(Label);
    }

    if (!this.progressBarFill) {
      let track = this.node.getChildByName('ProgressTrack');
      if (!track) {
        track = new Node('ProgressTrack');
        track.parent = this.node;
      }
      track.setPosition(0, -140, 0);
      const trackTf =
        track.getComponent(UITransform) ?? track.addComponent(UITransform);
      trackTf.setContentSize(360, 14);
      const trackG =
        track.getComponent(Graphics) ?? track.addComponent(Graphics);
      trackG.clear();
      trackG.fillColor = ccHex(PALETTE.paperDim, 255);
      trackG.strokeColor = ccHex(PALETTE.lineStrong, 255);
      trackG.lineWidth = STROKES.uiLine;
      trackG.roundRect(-180, -7, 360, 14, 7);
      trackG.fill();
      trackG.stroke();

      const fill = new Node('ProgressFill');
      fill.parent = track;
      fill.setPosition(-180, 0, 0);
      const fillTf =
        fill.getComponent(UITransform) ?? fill.addComponent(UITransform);
      fillTf.setAnchorPoint(0, 0.5);
      fillTf.setContentSize(360, 14);
      const fillG = fill.addComponent(Graphics);
      fillG.fillColor = ccHex(PALETTE.colors.pink.main, 255);
      fillG.roundRect(0, -7, 360, 14, 7);
      fillG.fill();
      fill.setScale(0.05, 1, 1);
      this.progressBarFill = fill;
    }

    if (!this.statusLabel) {
      const n = this.ensureTextNode(
        'StatusLabel',
        0,
        -188,
        420,
        36,
        '正在整理毛线…',
        20,
        TYPOGRAPHY.sans,
        PALETTE.ink3,
        false
      );
      this.statusLabel = n.getComponent(Label);
    }
  }

  private drawBackdrop(g: Graphics): void {
    g.clear();
    g.fillColor = ccHex(PALETTE.paper, 255);
    g.rect(-375, -667, 750, 1334);
    g.fill();

    // Gentle woven card emblem behind title
    g.fillColor = ccHex(PALETTE.card, 255);
    g.strokeColor = ccHex(PALETTE.line, 255);
    g.lineWidth = STROKES.uiLine;
    g.roundRect(-240, -10, 480, 260, RADII.card);
    g.fill();
    g.stroke();

    // Decorative dual-stroke curved cotton yarn across emblem
    const colors = [
      PALETTE.colors.pink.main,
      PALETTE.colors.mint.main,
      PALETTE.colors.butter.main,
    ];
    for (let i = 0; i < colors.length; i++) {
      const y = -60 - i * 18;
      g.strokeColor = ccHex(colors[i], 235);
      g.lineWidth = STROKES.yarnMain;
      g.lineCap = Graphics.LineCap.ROUND;
      g.moveTo(-220, y);
      g.bezierCurveTo(-90, y + 48, 90, y - 48, 220, y + 12);
      g.stroke();

      g.strokeColor = ccHex(PALETTE.white, 85);
      g.lineWidth = STROKES.yarnHighlight;
      g.moveTo(-220, y - STROKES.yarnHighlightOffset);
      g.bezierCurveTo(
        -90,
        y + 48 - STROKES.yarnHighlightOffset,
        90,
        y - 48 - STROKES.yarnHighlightOffset,
        220,
        y + 12 - STROKES.yarnHighlightOffset
      );
      g.stroke();
    }
  }

  private ensureTextNode(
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
    let n = this.node.getChildByName(name);
    if (!n) {
      n = new Node(name);
      n.parent = this.node;
    }
    n.setPosition(x, y, 0);
    const tf = n.getComponent(UITransform) ?? n.addComponent(UITransform);
    tf.setContentSize(width, height);
    const lbl = n.getComponent(Label) ?? n.addComponent(Label);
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

  private async runBootSequence(app: GameApp): Promise<void> {
    if (this.progressBarFill) {
      tween(this.progressBarFill)
        .to(0.65, { scale: new Vec3(1, 1, 1) }, { easing: 'cubicOut' })
        .start();
    }

    const minDelay = new Promise<void>((resolve) => {
      this.scheduleOnce(() => resolve(), 0.7);
    });

    const preloadPromise = app.audioManager
      ? app.audioManager.preloadBootAudio().catch(() => undefined)
      : Promise.resolve();

    await Promise.all([preloadPromise, minDelay]);

    if (!this.isValid || !this.node.isValid) {
      return;
    }

    if (this.statusLabel) {
      this.statusLabel.string = '织布准备就绪';
    }

    if (!app.save.hasSeenIntro()) {
      app.router.navigate('game', {
        levelId: 'L01',
        chapter: 1,
        isDaily: false,
      });
    } else {
      app.router.navigate('main');
    }
  }
}
