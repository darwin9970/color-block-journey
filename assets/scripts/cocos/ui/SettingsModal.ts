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
  Toggle,
  UITransform,
} from 'cc';
import type { SettingsData } from '../../core/types';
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

@ccclass('SettingsModal')
export class SettingsModal extends Component {
  @property(Button)
  private backButton: Button | null = null;

  @property(Toggle)
  private bgmToggle: Toggle | null = null;

  @property(Toggle)
  private sfxToggle: Toggle | null = null;

  @property(Toggle)
  private hapticsToggle: Toggle | null = null;

  @property(Toggle)
  private colorblindToggle: Toggle | null = null;

  @property(Toggle)
  private leftHandedToggle: Toggle | null = null;

  @property(Button)
  private resetProgressButton: Button | null = null;

  @property(Node)
  private confirmOverlayNode: Node | null = null;

  @property(Button)
  private confirmCancelButton: Button | null = null;

  @property(Button)
  private confirmOkButton: Button | null = null;

  private app: GameApp | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private isSyncingToggles = false;

  protected onLoad(): void {
    this.ensureUI();
    this.bindEvents();
  }

  protected start(): void {
    this.app = resolveGameApp(this);
    if (!this.app) return;

    this.app.router.registerScreenNode('settings', this.node);
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = this.app.router.onRouteChange((route: RouteState) => {
      if (route.screen === 'settings') {
        this.syncTogglesFromSettings(this.app!.save.settings);
        const confirmOpen = route.activeModal === 'resetConfirm';
        if (this.confirmOverlayNode) {
          this.confirmOverlayNode.active = confirmOpen;
        }
        if (!confirmOpen && this.app!.save.isProgressResetPending()) {
          this.app!.save.cancelProgressReset();
        }
      } else if (this.confirmOverlayNode) {
        this.confirmOverlayNode.active = false;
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
        '设置',
        30,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );
    }

    if (!this.bgmToggle) {
      this.bgmToggle = this.createToggleRow('BgmRow', 390, '背景音乐');
    }
    if (!this.sfxToggle) {
      this.sfxToggle = this.createToggleRow('SfxRow', 285, '音效');
    }
    if (!this.hapticsToggle) {
      this.hapticsToggle = this.createToggleRow('HapticsRow', 180, '震动反馈');
    }
    if (!this.colorblindToggle) {
      this.colorblindToggle = this.createToggleRow(
        'ColorblindRow',
        75,
        '色弱模式（形状辅助标记）'
      );
    }
    if (!this.leftHandedToggle) {
      this.leftHandedToggle = this.createToggleRow(
        'LeftHandedRow',
        -30,
        '左手模式（界面镜像）'
      );
    }

    if (!this.resetProgressButton) {
      this.resetProgressButton = this.createButton(
        this.node,
        'ResetProgressButton',
        0,
        -210,
        540,
        80,
        '清除进度',
        PALETTE.paperAlt,
        PALETTE.knotStroke,
        PALETTE.knotStroke,
        true
      );
      buttonIcon(this.resetProgressButton.node, 'restart', PALETTE.knotStroke);
    }

    if (!this.confirmOverlayNode) {
      const overlay = new Node('ConfirmOverlay');
      overlay.parent = this.node;
      overlay.layer = this.node.layer;
      overlay.addComponent(UITransform).setContentSize(750, 1334);
      overlay.addComponent(BlockInputEvents);
      const bg = overlay.addComponent(Graphics);
      bg.fillColor = ccHex(
        PALETTE.pauseMask,
        Math.round(PALETTE.pauseMaskAlpha * 255)
      );
      bg.rect(-375, -667, 750, 1334);
      bg.fill();

      const card = new Node('ConfirmCard');
      card.parent = overlay;
      card.layer = overlay.layer;
      card.addComponent(UITransform).setContentSize(540, 380);
      card.addComponent(BlockInputEvents);
      const cg = card.addComponent(Graphics);
      cg.fillColor = ccHex(PALETTE.card, 255);
      cg.strokeColor = ccHex(PALETTE.lineStrong, 255);
      cg.lineWidth = STROKES.uiLine;
      cg.roundRect(-270, -190, 540, 380, RADII.card);
      cg.fill();
      cg.stroke();

      this.createLabel(
        card,
        'ConfirmTitle',
        0,
        105,
        460,
        44,
        '确认清除所有进度？',
        26,
        TYPOGRAPHY.serif,
        PALETTE.ink,
        true
      );

      this.createLabel(
        card,
        'ConfirmBody',
        0,
        38,
        460,
        56,
        '通关记录、星级与织画收集将重置，但保留当前设置。',
        20,
        TYPOGRAPHY.sans,
        PALETTE.ink2,
        false
      );

      this.confirmCancelButton = this.createButton(
        card,
        'ConfirmCancelButton',
        -118,
        -95,
        200,
        74,
        '取消',
        PALETTE.paperAlt,
        PALETTE.ink,
        PALETTE.lineStrong,
        false
      );

      this.confirmOkButton = this.createButton(
        card,
        'ConfirmOkButton',
        118,
        -95,
        200,
        74,
        '确认清除',
        PALETTE.knotStroke,
        PALETTE.cardAlt,
        PALETTE.knotStroke,
        true
      );

      overlay.active = false;
      this.confirmOverlayNode = overlay;
    }
  }

  private bindEvents(): void {
    this.backButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.router.navigate('main');
    });

    this.bindSettingToggle(this.bgmToggle, 'bgmEnabled');
    this.bindSettingToggle(this.sfxToggle, 'sfxEnabled');
    this.bindSettingToggle(this.hapticsToggle, 'hapticsEnabled');
    this.bindSettingToggle(this.colorblindToggle, 'colorblindMode');
    this.bindSettingToggle(this.leftHandedToggle, 'leftHandedMode');

    this.resetProgressButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.unlockOnGesture();
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.save.requestProgressReset();
      this.app?.router.openModal('resetConfirm');
    });

    this.confirmCancelButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.save.cancelProgressReset();
      this.app?.router.closeModal();
    });

    this.confirmOkButton?.node.on(Button.EventType.CLICK, () => {
      this.app?.audioManager?.playSfx('ui_click');
      this.app?.save.confirmProgressReset();
      this.app?.router.closeModal();
      this.app?.router.navigate('game', {
        levelId: 'L01',
        chapter: 1,
        isDaily: false,
      });
    });
  }

  private bindSettingToggle(
    toggle: Toggle | null,
    key: keyof SettingsData
  ): void {
    if (!toggle) return;
    toggle.node.on(Toggle.EventType.TOGGLE, (t: Toggle) => {
      if (this.isSyncingToggles || !this.app) return;
      this.app.audioManager?.unlockOnGesture();
      this.app.audioManager?.playSfx('ui_click');
      this.app.save.updateSettings({ [key]: t.isChecked });
      this.redrawToggleVisual(t);
    });
  }

  private syncTogglesFromSettings(settings: SettingsData): void {
    this.isSyncingToggles = true;
    try {
      this.setToggleState(this.bgmToggle, settings.bgmEnabled);
      this.setToggleState(this.sfxToggle, settings.sfxEnabled);
      this.setToggleState(this.hapticsToggle, settings.hapticsEnabled);
      this.setToggleState(this.colorblindToggle, settings.colorblindMode);
      this.setToggleState(this.leftHandedToggle, settings.leftHandedMode);
    } finally {
      this.isSyncingToggles = false;
    }
  }

  private setToggleState(toggle: Toggle | null, checked: boolean): void {
    if (!toggle) return;
    if (toggle.isChecked !== checked) {
      toggle.isChecked = checked;
    }
    this.redrawToggleVisual(toggle);
  }

  private redrawToggleVisual(toggle: Toggle): void {
    const g = toggle.node.getComponent(Graphics);
    if (!g) return;
    g.clear();
    const checked = toggle.isChecked;
    g.fillColor = ccHex(
      checked ? PALETTE.colors.pink.main : PALETTE.paperDim,
      255
    );
    g.strokeColor = ccHex(
      checked ? PALETTE.colors.pink.dark : PALETTE.lineStrong,
      255
    );
    g.lineWidth = 1.5;
    g.roundRect(-42, -22, 84, 44, 22);
    g.fill();
    g.stroke();

    const knobX = checked ? 20 : -20;
    g.fillColor = ccHex(PALETTE.cardAlt, 255);
    g.circle(knobX, 0, 17);
    g.fill();
  }

  private createToggleRow(
    name: string,
    y: number,
    title: string
  ): Toggle {
    const row = new Node(name);
    row.parent = this.node;
    row.layer = this.node.layer;
    row.setPosition(0, y, 0);
    row.addComponent(UITransform).setContentSize(600, 84);
    const rg = row.addComponent(Graphics);
    rg.fillColor = ccHex(PALETTE.card, 255);
    rg.strokeColor = ccHex(PALETTE.line, 255);
    rg.lineWidth = STROKES.uiLine;
    rg.roundRect(-300, -42, 600, 84, RADII.card);
    rg.fill();
    rg.stroke();

    const lbl = this.createLabel(
      row,
      'RowTitle',
      -70,
      0,
      400,
      48,
      title,
      22,
      TYPOGRAPHY.sans,
      PALETTE.ink,
      false
    );
    const labelComp = lbl.getComponent(Label);
    if (labelComp) {
      labelComp.horizontalAlign = Label.HorizontalAlign.LEFT;
    }

    const tNode = new Node('Toggle');
    tNode.parent = row;
    tNode.layer = row.layer;
    tNode.setPosition(222, 0, 0);
    tNode.addComponent(UITransform).setContentSize(88, 52);
    tNode.addComponent(Graphics);

    const checkNode = new Node('Checkmark');
    checkNode.parent = tNode;
    checkNode.layer = tNode.layer;
    checkNode.addComponent(UITransform).setContentSize(1, 1);
    const checkSprite = checkNode.addComponent(Sprite);

    const toggle = tNode.addComponent(Toggle);
    toggle.transition = Button.Transition.SCALE;
    toggle.zoomScale = MOTION.buttonPressScale;
    toggle.duration = MOTION.buttonPressSec;
    toggle.target = tNode;
    toggle.checkMark = checkSprite;

    this.redrawToggleVisual(toggle);
    return toggle;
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
      width - 20,
      h - 8,
      text,
      23,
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
