import {
  _decorator,
  Color as CcColor,
  Component,
  Graphics,
  Node,
  tween,
  UITransform,
  Vec3,
} from 'cc';
import type { Block } from '../../core/types';
import {
  FELT_CONTACT_SHADOW,
  getFeltMaterial,
  traceMaterialPath,
} from '../../theme/board-materials';
import { MOTION, PALETTE } from '../../theme/tokens';
import { drawColorblindShape } from './GridEffects';

const { ccclass } = _decorator;

// The 750-unit Cocos design is roughly twice the size of the phone preview.
const FELT_MATERIAL_SCALE = 2;

function ccHex(hex: string, alpha = 255): CcColor {
  const c = CcColor.fromHEX(new CcColor(), hex);
  c.a = alpha;
  return c;
}

@ccclass('BlockView')
export class BlockView extends Component {
  private graphics: Graphics | null = null;
  private blockData: Block | null = null;
  private visualSize = 48;
  private colorblindMode = false;
  private isLocked = false;
  private basePosition = new Vec3(0, 0, 0);

  get blockId(): string {
    return this.blockData?.id ?? '';
  }

  protected onLoad(): void {
    this.ensureGraphics();
  }

  private ensureGraphics(): void {
    if (!this.getComponent(UITransform)) {
      this.addComponent(UITransform);
    }
    if (!this.graphics) {
      this.graphics =
        this.getComponent(Graphics) ?? this.addComponent(Graphics);
    }
  }

  configure(
    block: Block,
    cellSize: number,
    colorblindMode: boolean,
    isLocked: boolean
  ): void {
    this.ensureGraphics();
    this.blockData = block;
    this.visualSize = cellSize * 0.8;
    this.colorblindMode = colorblindMode;
    this.isLocked = isLocked;
    this.getComponent(UITransform)?.setContentSize(cellSize, cellSize);
    this.redraw();
  }

  setAnchorPosition(x: number, y: number): void {
    this.stopActiveTweens();
    this.basePosition.set(x, y, 0);
    this.node.setPosition(x, y, 0);
  }

  setColorblindMode(enabled: boolean): void {
    if (this.colorblindMode === enabled) return;
    this.colorblindMode = enabled;
    this.redraw();
  }

  setLockedState(locked: boolean): void {
    if (this.isLocked === locked) return;
    this.isLocked = locked;
    this.redraw();
  }

  stopActiveTweens(): void {
    tween(this.node).stop();
    this.node.setScale(1, 1, 1);
  }

  playPlaceSqueeze(): void {
    this.stopActiveTweens();
    const [s0, s1, s2] = MOTION.placeScaleKeyframes;
    this.node.setScale(s0, s0, 1);
    tween(this.node)
      .to(
        MOTION.placeSec * 0.45,
        { scale: new Vec3(s1, s1, 1) },
        { easing: 'cubicOut' }
      )
      .to(
        MOTION.placeSec * 0.55,
        { scale: new Vec3(s2, s2, 1) },
        { easing: 'cubicOut' }
      )
      .start();
  }

  playRejectShake(originX: number, originY: number): void {
    this.stopActiveTweens();
    this.basePosition.set(originX, originY, 0);
    this.node.setPosition(originX, originY, 0);

    const dx = MOTION.rejectShakePx;
    const stepSec = MOTION.rejectShakeSec / 5;
    tween(this.node)
      .to(stepSec, { position: new Vec3(originX - dx, originY, 0) }, { easing: 'quadOut' })
      .to(stepSec, { position: new Vec3(originX + dx, originY, 0) }, { easing: 'quadOut' })
      .to(stepSec, { position: new Vec3(originX - dx, originY, 0) }, { easing: 'quadOut' })
      .to(stepSec, { position: new Vec3(originX + dx, originY, 0) }, { easing: 'quadOut' })
      .to(stepSec, { position: new Vec3(originX, originY, 0) }, { easing: 'quadOut' })
      .start();
  }

  private redraw(): void {
    const g = this.graphics;
    const b = this.blockData;
    if (!g || !b) return;

    g.clear();
    const s = this.visualSize;
    const half = s * 0.5;

    const fillHex =
      b.type === 'anchor' ? PALETTE.anchor : PALETTE.colors[b.color].main;
    const darkHex =
      b.type === 'anchor' ? PALETTE.colors.pink.dark : PALETTE.colors[b.color].dark;

    const scale = FELT_MATERIAL_SCALE;
    const felt = getFeltMaterial(s / scale, fillHex, darkHex);
    if (!b.placed) {
      for (const { x, y, alpha } of FELT_CONTACT_SHADOW) {
        g.fillColor = ccHex(PALETTE.ink, Math.round(alpha * 255));
        traceMaterialPath(g, felt.outline, x * scale, -y * scale, -1, scale);
        g.close();
        g.fill();
      }
    }

    const alpha = b.placed ? 225 : 255;
    g.fillColor = ccHex(fillHex, alpha);
    traceMaterialPath(g, felt.outline, 0, 0, -1, scale);
    g.close();
    g.fill();
    g.lineJoin = Graphics.LineJoin.ROUND;
    g.strokeColor = ccHex(felt.edge.color, Math.round(felt.edge.alpha * alpha));
    g.lineWidth = felt.edge.width * scale;
    traceMaterialPath(g, felt.outline, 0, 0, -1, scale);
    g.close();
    g.stroke();

    g.lineCap = Graphics.LineCap.BUTT;
    for (const pass of felt.fibers) {
      g.strokeColor = ccHex(pass.color, Math.round(pass.alpha * alpha));
      g.lineWidth = pass.width * scale;
      traceMaterialPath(g, pass.spans, 0, 0, -1, scale);
      g.stroke();
    }

    // Anchor pin badge (offset to corner in colorblind mode so centered shape stays clear)
    if (b.type === 'anchor') {
      const pinX = this.colorblindMode ? half - s * 0.18 : 0;
      const pinY = this.colorblindMode ? half - s * 0.18 : 0;
      const pinR = this.colorblindMode ? s * 0.1 : s * 0.16;
      const dotR = this.colorblindMode ? s * 0.04 : s * 0.06;
      g.fillColor = ccHex(PALETTE.card, 245);
      g.strokeColor = ccHex(darkHex, 240);
      g.lineWidth = 1.6;
      g.circle(pinX, pinY, pinR);
      g.fill();
      g.stroke();
      g.fillColor = ccHex(darkHex, 240);
      g.circle(pinX, pinY, dotR);
      g.fill();
    } else if (b.type === 'linked') {
      // Linked indicator dot-ring in corner
      const ox = half - s * 0.22;
      const oy = half - s * 0.22;
      g.fillColor = ccHex(PALETTE.card, 235);
      g.strokeColor = ccHex(darkHex, 235);
      g.lineWidth = 1.5;
      g.circle(ox, oy, s * 0.11);
      g.fill();
      g.stroke();
    }

    // Colorblind geometric shape overlay
    if (this.colorblindMode) {
      drawColorblindShape(g, 0, 0, s, b.color, darkHex);
    }

    // Subtle locked indicator dot when strand is locked
    if (this.isLocked && !b.placed && b.type !== 'anchor') {
      g.fillColor = ccHex(PALETTE.knotStroke, 200);
      g.circle(-half + s * 0.2, -half + s * 0.2, 3);
      g.fill();
    }
  }
}
