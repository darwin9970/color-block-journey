import {
  _decorator,
  BlockInputEvents,
  Button,
  Color as CcColor,
  Component,
  director,
  Graphics,
  ImageAsset,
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
import {
  CHAPTERS,
  getChapterById,
  getChapterShardProgress,
} from '../../levels/chapters';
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

interface MiniGameFileSystemManager {
  copyFileSync?: (srcPath: string, destPath: string) => void;
  accessSync?: (path: string) => void;
}

interface MiniGameOffscreenCanvas {
  width: number;
  height: number;
  getContext?: (contextId: '2d') => {
    clearRect?: (x: number, y: number, w: number, h: number) => void;
    drawImage?: (image: unknown, dx: number, dy: number, dWidth: number, dHeight: number) => void;
  } | null;
  toTempFilePathSync?: (opts?: { fileType?: string; quality?: number }) => string;
}

interface MiniGameAlbumApi {
  env?: {
    USER_DATA_PATH?: string;
  };
  getFileSystemManager?: () => MiniGameFileSystemManager;
  createOffscreenCanvas?: (opts?: {
    type?: string;
    width?: number;
    height?: number;
  }) => MiniGameOffscreenCanvas;
  saveImageToPhotosAlbum?: (opts: {
    filePath: string;
    success?: () => void;
    fail?: () => void;
  }) => void;
}

interface MiniGameAlbumHost {
  wx?: MiniGameAlbumApi;
  tt?: MiniGameAlbumApi;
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

@ccclass('GalleryUI')
export class GalleryUI extends Component {
  @property(Button)
  private backButton: Button | null = null;

  @property(Label)
  private countLabel: Label | null = null;

  @property(Node)
  private gridContainer: Node | null = null;

  @property(Node)
  private zoomModalNode: Node | null = null;

  @property(Sprite)
  private zoomSprite: Sprite | null = null;

  @property(Label)
  private zoomTitleLabel: Label | null = null;

  @property(Label)
  private zoomDescLabel: Label | null = null;

  @property(Button)
  private zoomSaveButton: Button | null = null;

  @property(Button)
  private zoomCloseButton: Button | null = null;

  @property(Label)
  private zoomStatusLabel: Label | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private currentZoomChapter = 1;
  private zoomImageAsset: ImageAsset | null = null;
  private zoomLoadToken = 0;
  private galleryLoadToken = 0;
  private cardBasePositions = new Map<Node, Vec3>();

  protected onLoad(): void {
    this.ensureUI();
    this.bindEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.app.router.registerScreenNode('gallery', this.node);
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      if (route.screen === 'gallery') {
        this.rebuildGallery();
        const zoomOpen = route.activeModal === 'tapestryZoom';
        if (this.zoomModalNode) {
          this.zoomModalNode.active = zoomOpen;
        }
        if (zoomOpen) {
          this.populateZoomModal(route.params.tapestryChapter ?? 1);
        } else {
          this.zoomLoadToken++;
          this.zoomImageAsset = null;
          if (this.zoomSprite) {
            this.zoomSprite.spriteFrame = null;
          }
        }
      } else {
        this.zoomLoadToken++;
        this.zoomImageAsset = null;
        if (this.zoomSprite) {
          this.zoomSprite.spriteFrame = null;
        }
        if (this.zoomModalNode) {
          this.zoomModalNode.active = false;
        }
      }
    });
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

    if (!this.node.getChildByName('HeaderTitle')) {
      this.createLabel(
        this.node,
        'HeaderTitle',
        0,
        575,
        320,
        52,
        '织画图鉴',
        30,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
    }

    if (!this.countLabel) {
      const c = this.createLabel(
        this.node,
        'CountLabel',
        265,
        575,
        140,
        44,
        '0 / 5',
        22,
        TYPOGRAPHY.mono,
        PALETTE.ink2,
        true
      );
      this.countLabel = c.getComponent(Label);
    }

    if (!this.gridContainer) {
      const grid = new Node('GalleryGrid');
      grid.parent = this.node;
      grid.layer = this.node.layer;
      grid.setPosition(0, 10, 0);
      grid.addComponent(UITransform).setContentSize(640, 960);
      const layout = grid.addComponent(Layout);
      layout.type = Layout.Type.GRID;
      layout.resizeMode = Layout.ResizeMode.NONE;
      layout.constraint = Layout.Constraint.FIXED_COL;
      layout.constraintNum = 2;
      layout.cellSize = new Size(300, 290);
      layout.spacingX = 20;
      layout.spacingY = 24;
      layout.paddingLeft = 10;
      layout.paddingTop = 10;
      this.gridContainer = grid;
    }

    if (!this.zoomModalNode) {
      const zoom = new Node('ZoomModal');
      zoom.parent = this.node;
      zoom.layer = this.node.layer;
      zoom.addComponent(UITransform).setContentSize(750, 1334);
      zoom.addComponent(BlockInputEvents);

      const bg = zoom.addComponent(Graphics);
      bg.fillColor = ccHex(
        PALETTE.pauseMask,
        Math.round(PALETTE.pauseMaskAlpha * 255)
      );
      bg.rect(-375, -667, 750, 1334);
      bg.fill();

      const card = new Node('ZoomCard');
      card.parent = zoom;
      card.layer = zoom.layer;
      card.addComponent(UITransform).setContentSize(620, 820);
      card.addComponent(BlockInputEvents);
      const cg = card.addComponent(Graphics);
      cg.fillColor = ccHex(PALETTE.card, 255);
      cg.strokeColor = ccHex(PALETTE.line, 255);
      cg.lineWidth = STROKES.uiLine;
      cg.roundRect(-310, -410, 620, 820, RADII.card);
      cg.fill();
      cg.stroke();

      const art = new Node('ZoomSprite');
      art.parent = card;
      art.layer = card.layer;
      art.setPosition(0, 95, 0);
      art.addComponent(UITransform).setContentSize(460, 460);
      const sp = art.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      this.zoomSprite = sp;

      this.zoomTitleLabel = this.createLabel(
        card,
        'ZoomTitle',
        0,
        -172,
        540,
        44,
        '小雏菊',
        28,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      ).getComponent(Label);

      this.zoomDescLabel = this.createLabel(
        card,
        'ZoomDesc',
        0,
        -216,
        540,
        36,
        '0 / 8 块',
        21,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      ).getComponent(Label);

      this.zoomStatusLabel = this.createLabel(
        card,
        'ZoomStatus',
        0,
        -258,
        540,
        32,
        '',
        19,
        TYPOGRAPHY.sans,
        PALETTE.colors.mint.dark,
        false
      ).getComponent(Label);

      this.zoomSaveButton = this.createButton(
        card,
        'ZoomSaveButton',
        -118,
        -332,
        210,
        74,
        '保存织画',
        PALETTE.colors.pink.main,
        PALETTE.cardAlt,
        PALETTE.colors.pink.dark,
        true
      );

      this.zoomCloseButton = this.createButton(
        card,
        'ZoomCloseButton',
        118,
        -332,
        210,
        74,
        '关闭',
        PALETTE.paperAlt,
        PALETTE.ink,
        PALETTE.lineStrong,
        false
      );

      buttonIcon(this.zoomSaveButton.node, 'save', PALETTE.cardAlt);
      zoom.active = false;
      this.zoomModalNode = zoom;
    }
  }

  private bindEvents(): void {
    this.backButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.navigate('main');
    });

    this.zoomCloseButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.closeModal();
    });

    this.zoomSaveButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.saveZoomedTapestry();
    });
  }

  private rebuildGallery(): void {
    if (!this.gridContainer || !this.app) return;
    const galleryToken = ++this.galleryLoadToken;
    this.gridContainer.removeAllChildren();
    this.cardBasePositions.clear();

    let completedCount = 0;
    for (let i = 0; i < CHAPTERS.length; i++) {
      const ch = CHAPTERS[i];
      const shard = getChapterShardProgress(ch.id, this.app.save.data.levels);
      if (shard.completed) completedCount++;

      const card = new Node(`TapestryCard_${ch.id}`);
      card.parent = this.gridContainer;
      card.addComponent(UITransform).setContentSize(300, 290);

      const isCompleted = shard.completed;
      const isInProgress = shard.lit > 0 && !isCompleted;
      const g = card.addComponent(Graphics);
      g.fillColor = ccHex(
        isCompleted || isInProgress ? PALETTE.card : PALETTE.paperDim,
        255
      );
      g.strokeColor = ccHex(
        isCompleted ? ch.accentHex : PALETTE.line,
        255
      );
      g.lineWidth = isCompleted ? 2 : STROKES.uiLine;
      g.roundRect(-150, -145, 300, 290, RADII.card);
      g.fill();
      g.stroke();

      const artNode = new Node('ArtPreview');
      artNode.parent = card;
      artNode.layer = card.layer;
      artNode.setPosition(0, 28, 0);
      artNode.addComponent(UITransform).setContentSize(180, 180);

      const artSprite = createTapestrySprite(artNode, 180);
      const assetPath = `tapestries/tapestry_ch${ch.id}_${ch.tapestryId}`;
      loadTapestrySprite(assetPath, artSprite, isCompleted ? 255 : isInProgress ? 175 : 105,
        () => this.galleryLoadToken === galleryToken);

      if (!isCompleted && !isInProgress) {
        const lockNode = new Node('ArtOverlayGraphics');
        lockNode.parent = artNode;
        lockNode.layer = artNode.layer;
        lockNode.addComponent(UITransform).setContentSize(180, 180);
        const lockG = lockNode.addComponent(Graphics);
        lockG.fillColor = ccHex(PALETTE.paperAlt, 220);
        lockG.roundRect(-24, -24, 48, 48, RADII.block);
        lockG.fill();
        lockG.strokeColor = ccHex(PALETTE.ink3, 210);
        lockG.lineWidth = 2;
        lockG.roundRect(-14, -14, 28, 22, 4);
        lockG.stroke();
        lockG.arc(0, 8, 10, 0, Math.PI, false);
        lockG.stroke();
      }

      this.createLabel(
        card,
        'Title',
        0,
        -88,
        260,
        36,
        ch.tapestryName,
        22,
        TYPOGRAPHY.serif,
        isCompleted || isInProgress ? PALETTE.ink : PALETTE.ink3,
        true
      );

      const statusText = isCompleted
        ? '已织成'
        : isInProgress
          ? `进行中 ${Math.round(shard.ratio * 100)}%`
          : '未解锁';
      this.createLabel(
        card,
        'Status',
        0,
        -120,
        260,
        30,
        statusText,
        18,
        TYPOGRAPHY.sans,
        isCompleted ? PALETTE.colors.mint.dark : PALETTE.ink3,
        false
      );

      const btn = card.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = MOTION.buttonPressScale;
      btn.duration = MOTION.buttonPressSec;
      btn.target = card;

      card.on(Button.EventType.CLICK, () => {
        this.app?.audioManager?.unlockOnGesture();
        if (shard.lit === 0) {
          this.app?.audioManager?.playSfx('reject');
          this.shakeNode(card);
          return;
        }
        this.app?.audioManager?.playSfx('ui_click');
        this.app?.router.openModal('tapestryZoom', { tapestryChapter: ch.id });
      });
    }

    // Card 6 placeholder ("第 6 章 · 敬请期待")
    const placeholder = new Node('TapestryCard_Ch6');
    placeholder.parent = this.gridContainer;
    placeholder.addComponent(UITransform).setContentSize(300, 290);
    const pg = placeholder.addComponent(Graphics);
    pg.fillColor = ccHex(PALETTE.paperAlt, 220);
    pg.fill();
    this.drawDashedRect(pg, -150, -145, 300, 290, PALETTE.lineStrong);
    this.createLabel(
      placeholder,
      'Ch6Title',
      0,
      14,
      260,
      40,
      '第 6 章',
      24,
      TYPOGRAPHY.serif,
      PALETTE.ink3,
      true
    );
    this.createLabel(
      placeholder,
      'Ch6Sub',
      0,
      -26,
      260,
      36,
      '敬请期待',
      20,
      TYPOGRAPHY.sans,
      PALETTE.ink3,
      false
    );

    if (this.countLabel) {
      this.countLabel.string = `${completedCount} / 5`;
    }

    this.gridContainer.getComponent(Layout)?.updateLayout(true);
  }

  private populateZoomModal(chapterId: number): void {
    if (!this.app) return;
    const loadToken = ++this.zoomLoadToken;
    this.currentZoomChapter = chapterId;
    this.zoomImageAsset = null;
    if (this.zoomSprite) {
      this.zoomSprite.spriteFrame = null;
    }
    const ch = getChapterById(chapterId) ?? CHAPTERS[0];
    const shard = getChapterShardProgress(ch.id, this.app.save.data.levels);

    if (this.zoomTitleLabel) {
      this.zoomTitleLabel.string = ch.tapestryName;
    }
    if (this.zoomDescLabel) {
      this.zoomDescLabel.string = `${ch.roman} · ${ch.title}　${shard.lit} / ${shard.total} 块`;
    }
    if (this.zoomStatusLabel) {
      this.zoomStatusLabel.string = '';
    }
    if (this.zoomSprite) {
      const assetPath = `tapestries/tapestry_ch${ch.id}_${ch.tapestryId}`;
      loadTapestrySprite(
        assetPath,
        this.zoomSprite,
        shard.completed ? 255 : 185,
        () => this.zoomLoadToken === loadToken && this.currentZoomChapter === ch.id,
        (img) => {
          if (this.zoomLoadToken === loadToken && this.currentZoomChapter === ch.id) {
            this.zoomImageAsset = img;
          }
        }
      );
    }
  }

  private resolveMiniGameTapestryPath(
    miniGame: MiniGameAlbumApi,
    chapterId: number,
    tapestryId: string
  ): string | null {
    const imgAsset = this.zoomImageAsset;
    if (imgAsset && miniGame.createOffscreenCanvas && imgAsset.data) {
      try {
        const w = Math.max(1, imgAsset.width || 512);
        const h = Math.max(1, imgAsset.height || 512);
        const canvas = miniGame.createOffscreenCanvas({
          type: '2d',
          width: w,
          height: h,
        });
        const ctx = canvas?.getContext?.('2d');
        if (ctx?.drawImage && canvas?.toTempFilePathSync) {
          ctx.clearRect?.(0, 0, w, h);
          ctx.drawImage(imgAsset.data, 0, 0, w, h);
          const tempPath = canvas.toTempFilePathSync({ fileType: 'png', quality: 1 });
          if (tempPath) {
            return tempPath;
          }
        }
      } catch {
        // Fall through to nativeUrl / USER_DATA_PATH copy
      }
    }

    const sfTexImage = this.zoomSprite?.spriteFrame?.texture
      ? (this.zoomSprite.spriteFrame.texture as unknown as { image?: ImageAsset }).image
      : null;
    const srcPath = imgAsset?.nativeUrl || sfTexImage?.nativeUrl || '';
    if (!srcPath) {
      return null;
    }

    const userDataPath = miniGame.env?.USER_DATA_PATH;
    const fs = miniGame.getFileSystemManager?.();
    if (userDataPath && fs?.copyFileSync) {
      const destPath = `${userDataPath}/tapestry_ch${chapterId}_${tapestryId}.png`;
      try {
        fs.copyFileSync(srcPath, destPath);
        return destPath;
      } catch {
        // Fall back to srcPath if copy fails
      }
    }
    return srcPath;
  }

  private saveZoomedTapestry(): void {
    const ch = getChapterById(this.currentZoomChapter) ?? CHAPTERS[0];
    const g = (typeof globalThis !== 'undefined'
      ? globalThis
      : {}) as unknown as MiniGameAlbumHost;
    const miniGame = g.wx?.saveImageToPhotosAlbum
      ? g.wx
      : g.tt?.saveImageToPhotosAlbum
        ? g.tt
        : null;

    if (miniGame?.saveImageToPhotosAlbum) {
      try {
        const filePath = this.resolveMiniGameTapestryPath(
          miniGame,
          ch.id,
          ch.tapestryId
        );
        if (!filePath) {
          if (this.zoomStatusLabel) {
            this.zoomStatusLabel.string = `织画资源准备中，请稍后重试`;
          }
          return;
        }
        miniGame.saveImageToPhotosAlbum({
          filePath,
          success: () => {
            if (this.zoomStatusLabel) {
              this.zoomStatusLabel.string = '已保存到相册';
            }
          },
          fail: () => {
            if (this.zoomStatusLabel) {
              this.zoomStatusLabel.string = '请在小程序权限中允许保存相册';
            }
          },
        });
        return;
      } catch {
        // Fallback below
      }
    }

    if (this.zoomStatusLabel) {
      this.zoomStatusLabel.string = `已导出《${ch.tapestryName}》织画`;
    }
  }

  private shakeNode(node: Node): void {
    Tween.stopAllByTarget(node);
    let origin = this.cardBasePositions.get(node);
    if (!origin) {
      origin = node.position.clone();
      this.cardBasePositions.set(node, origin);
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

  private drawDashedRect(
    g: Graphics,
    x: number,
    y: number,
    w: number,
    h: number,
    strokeHex: string
  ): void {
    g.strokeColor = ccHex(strokeHex, 255);
    g.lineWidth = 2;
    const step = 16;
    const dash = 9;
    for (let px = x; px < x + w; px += step) {
      const end = Math.min(x + w, px + dash);
      g.moveTo(px, y);
      g.lineTo(end, y);
      g.moveTo(px, y + h);
      g.lineTo(end, y + h);
    }
    for (let py = y; py < y + h; py += step) {
      const end = Math.min(y + h, py + dash);
      g.moveTo(x, py);
      g.lineTo(x, end);
      g.moveTo(x + w, py);
      g.lineTo(x + w, end);
    }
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
  ): Button {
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

    this.createLabel(
      n,
      'Label',
      0,
      0,
      width - 16,
      h - 8,
      text,
      22,
      TYPOGRAPHY.sans,
      textHex,
      bold
    );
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
