import {
  _decorator,
  assetManager,
  Color as CcColor,
  Component,
  Graphics,
  ImageAsset,
  Node,
  Rect,
  Sprite,
  SpriteFrame,
  Texture2D,
  tween,
  UIOpacity,
  UITransform,
  Vec3,
} from 'cc';
import { MOTION, PALETTE } from '../../theme/tokens';

const { ccclass } = _decorator;

export type AntAnimState = 'hidden' | 'walk' | 'carry' | 'idle';

const FRAME_SIZE = 96;
const SHEET_COLS = 4;
const SHEET_ROWS = 3;

@ccclass('AntCourier')
export class AntCourier extends Component {
  private spriteNode: Node | null = null;
  private sprite: Sprite | null = null;
  private fallbackNode: Node | null = null;
  private fallbackGraphics: Graphics | null = null;
  private uiOpacity: UIOpacity | null = null;

  private readonly frames: SpriteFrame[] = [];
  private sheetLoaded = false;
  private animState: AntAnimState = 'hidden';
  private animTimer = 0;
  private frameCursor = 0;
  private approaching = false;

  protected onLoad(): void {
    this.ensureVisualNodes();
    this.loadSpriteSheet();
  }

  private ensureVisualNodes(): void {
    if (!this.spriteNode) {
      this.spriteNode = new Node('AntSprite');
      this.spriteNode.parent = this.node;
      this.spriteNode.addComponent(UITransform).setContentSize(42, 42);
      this.sprite = this.spriteNode.addComponent(Sprite);
      this.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      this.fallbackNode = new Node('FallbackGraphics');
      this.fallbackNode.parent = this.spriteNode;
      this.fallbackNode.addComponent(UITransform).setContentSize(42, 42);
      this.fallbackGraphics = this.fallbackNode.addComponent(Graphics);
      this.uiOpacity = this.spriteNode.addComponent(UIOpacity);
      this.uiOpacity.opacity = 0;
      this.spriteNode.active = false;
    }
  }

  private loadSpriteSheet(): void {
    const main = assetManager.main;
    if (!main) {
      this.drawFallbackAnt();
      return;
    }
    main.load('boot/textures/ant_spritesheet', ImageAsset, (err, img) => {
      if (err || !img) {
        this.drawFallbackAnt();
        return;
      }
      const tex = new Texture2D();
      tex.image = img;
      this.frames.length = 0;
      for (let r = 0; r < SHEET_ROWS; r++) {
        for (let c = 0; c < SHEET_COLS; c++) {
          const sf = new SpriteFrame();
          sf.texture = tex;
          sf.rect = new Rect(c * FRAME_SIZE, r * FRAME_SIZE, FRAME_SIZE, FRAME_SIZE);
          this.frames.push(sf);
        }
      }
      this.sheetLoaded = this.frames.length === 12;
      if (this.sheetLoaded) {
        if (this.fallbackGraphics) {
          this.fallbackGraphics.clear();
        }
        if (this.fallbackNode) {
          this.fallbackNode.active = false;
        }
      }
      this.applyCurrentFrame();
    });
  }

  private drawFallbackAnt(): void {
    const g = this.fallbackGraphics;
    if (!g || this.sheetLoaded) return;
    if (this.fallbackNode) {
      this.fallbackNode.active = true;
    }
    g.clear();
    const ink = CcColor.fromHEX(new CcColor(), PALETTE.ink);
    const ink2 = CcColor.fromHEX(new CcColor(), PALETTE.ink2);
    g.fillColor = ink2;
    g.circle(0, -8, 6.5);
    g.fill();
    g.fillColor = ink;
    g.circle(0, 1, 4.5);
    g.fill();
    g.fillColor = ink2;
    g.circle(0, 9, 5);
    g.fill();
  }

  summonForBlock(
    blockX: number,
    blockY: number,
    dirX: number,
    dirY: number,
    boardWidth: number,
    boardHeight: number,
    cellSize: number
  ): void {
    this.ensureVisualNodes();
    if (!this.spriteNode || !this.uiOpacity) return;

    tween(this.spriteNode).stop();
    tween(this.uiOpacity).stop();

    const size = Math.max(30, cellSize * 0.65);
    this.spriteNode.getComponent(UITransform)?.setContentSize(size, size);
    this.fallbackNode?.getComponent(UITransform)?.setContentSize(size, size);

    // Target position is on the opposite side of movement behind the block
    const len = Math.hypot(dirX, dirY);
    const ux = len > 1e-3 ? dirX / len : 0;
    const uy = len > 1e-3 ? dirY / len : 1;
    const offset = cellSize * 0.48;
    const targetX = blockX - ux * offset;
    const targetY = blockY - uy * offset;

    // Nearest board outer edge spawn
    const halfW = boardWidth * 0.5 + cellSize * 0.5;
    const halfH = boardHeight * 0.5 + cellSize * 0.5;
    const dists = [
      { edgeX: -halfW, edgeY: targetY, d: Math.abs(targetX - -halfW) },
      { edgeX: halfW, edgeY: targetY, d: Math.abs(halfW - targetX) },
      { edgeX: targetX, edgeY: -halfH, d: Math.abs(targetY - -halfH) },
      { edgeX: targetX, edgeY: halfH, d: Math.abs(halfH - targetY) },
    ];
    dists.sort((a, b) => a.d - b.d);
    const spawn = dists[0];

    this.spriteNode.active = true;
    this.spriteNode.setPosition(spawn.edgeX, spawn.edgeY, 0);
    this.uiOpacity.opacity = 255;
    this.faceDirection(targetX - spawn.edgeX, targetY - spawn.edgeY);

    this.approaching = true;
    this.setAnimState('walk');

    tween(this.spriteNode)
      .to(
        MOTION.antApproachSec,
        { position: new Vec3(targetX, targetY, 0) },
        { easing: 'cubicOut' }
      )
      .call(() => {
        this.approaching = false;
        this.faceDirection(ux, uy);
        this.setAnimState('carry');
      })
      .start();
  }

  skipToCarry(
    blockX: number,
    blockY: number,
    dirX: number,
    dirY: number,
    cellSize: number
  ): void {
    if (!this.spriteNode || !this.spriteNode.active) return;
    if (this.approaching) {
      tween(this.spriteNode).stop();
      this.approaching = false;
    }
    this.followBlock(blockX, blockY, dirX, dirY, cellSize);
    this.setAnimState('carry');
  }

  followBlock(
    blockX: number,
    blockY: number,
    dirX: number,
    dirY: number,
    cellSize: number
  ): void {
    if (!this.spriteNode || !this.spriteNode.active) return;
    if (this.approaching) {
      tween(this.spriteNode).stop();
      this.approaching = false;
    }
    const len = Math.hypot(dirX, dirY);
    const ux = len > 1e-3 ? dirX / len : 0;
    const uy = len > 1e-3 ? dirY / len : 1;
    const offset = cellSize * 0.48;
    this.spriteNode.setPosition(blockX - ux * offset, blockY - uy * offset, 0);
    this.faceDirection(ux, uy);
    if (this.animState !== 'carry') {
      this.setAnimState('carry');
    }
  }

  releaseToIdle(): void {
    if (!this.spriteNode || !this.uiOpacity || !this.spriteNode.active) return;
    tween(this.spriteNode).stop();
    this.approaching = false;
    this.setAnimState('idle');
    tween(this.uiOpacity)
      .delay(0.2)
      .to(0.22, { opacity: 0 })
      .call(() => {
        if (this.spriteNode && this.spriteNode.isValid) {
          this.spriteNode.active = false;
        }
        this.animState = 'hidden';
      })
      .start();
  }

  hideImmediately(): void {
    if (!this.spriteNode || !this.uiOpacity) return;
    tween(this.spriteNode).stop();
    tween(this.uiOpacity).stop();
    this.approaching = false;
    this.animState = 'hidden';
    this.uiOpacity.opacity = 0;
    this.spriteNode.active = false;
  }

  private faceDirection(dx: number, dy: number): void {
    if (!this.spriteNode) return;
    if (Math.hypot(dx, dy) < 1e-3) return;
    // Ant sheet faces UP (+Y = 0 deg)
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI - 90;
    this.spriteNode.setRotationFromEuler(0, 0, angleDeg);
  }

  private setAnimState(state: AntAnimState): void {
    if (this.animState === state) return;
    this.animState = state;
    this.animTimer = 0;
    this.frameCursor = 0;
    this.applyCurrentFrame();
  }

  protected update(dt: number): void {
    if (this.animState === 'hidden' || !this.sheetLoaded) {
      return;
    }
    const fps = this.animState === 'walk' ? 14 : this.animState === 'carry' ? 12 : 3;
    this.animTimer += dt;
    if (this.animTimer >= 1 / fps) {
      this.animTimer -= 1 / fps;
      this.frameCursor++;
      this.applyCurrentFrame();
    }
  }

  private applyCurrentFrame(): void {
    if (!this.sprite || !this.sheetLoaded) {
      this.drawFallbackAnt();
      return;
    }
    let idx = 10;
    if (this.animState === 'walk') {
      idx = this.frameCursor % 6; // frames 0..5
    } else if (this.animState === 'carry') {
      idx = 6 + (this.frameCursor % 4); // frames 6..9
    } else if (this.animState === 'idle') {
      idx = 10 + (this.frameCursor % 2); // frames 10..11
    }
    if (this.frames[idx]) {
      this.sprite.spriteFrame = this.frames[idx];
    }
  }
}
