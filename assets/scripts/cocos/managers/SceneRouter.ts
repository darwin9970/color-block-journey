import { Node, tween, UIOpacity, Vec3 } from 'cc';
import { MOTION } from '../../theme/tokens';

export type ScreenRoute =
  | 'startup'
  | 'main'
  | 'levelSelect'
  | 'game'
  | 'gallery'
  | 'settings';

export type ModalOverlay = 'pause' | 'result' | 'share' | 'tapestryZoom' | 'resetConfirm';

export interface RouteParams {
  levelId?: string;
  chapter?: number;
  isDaily?: boolean;
  tapestryChapter?: number;
}

export interface RouteState {
  screen: ScreenRoute;
  params: RouteParams;
  activeModal: ModalOverlay | null;
}

export type RouteListener = (state: RouteState) => void;

export class SceneRouter {
  private current: RouteState = {
    screen: 'startup',
    params: {},
    activeModal: null,
  };
  private readonly listeners = new Set<RouteListener>();
  private readonly screenNodes = new Map<ScreenRoute, Node>();
  private notifyVersion = 0;

  get state(): RouteState {
    return {
      screen: this.current.screen,
      params: { ...this.current.params },
      activeModal: this.current.activeModal,
    };
  }

  registerScreenNode(screen: ScreenRoute, node: Node): void {
    this.screenNodes.set(screen, node);
    node.active = this.current.screen === screen;
  }

  onRouteChange(listener: RouteListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  navigate(screen: ScreenRoute, params: RouteParams = {}): void {
    const prevScreen = this.current.screen;
    this.current = {
      screen,
      params: { ...params },
      activeModal: null,
    };

    if (prevScreen !== screen) {
      const prevNode = this.screenNodes.get(prevScreen);
      if (prevNode && prevNode.isValid) {
        prevNode.active = false;
      }
      const nextNode = this.screenNodes.get(screen);
      if (nextNode && nextNode.isValid) {
        this.animatePageEnter(nextNode);
      }
    }

    this.notify();
  }

  openModal(modal: ModalOverlay, params?: Partial<RouteParams>): void {
    this.current = {
      ...this.current,
      params: params ? { ...this.current.params, ...params } : this.current.params,
      activeModal: modal,
    };
    this.notify();
  }

  closeModal(): void {
    if (this.current.activeModal === null) {
      return;
    }
    this.current = {
      ...this.current,
      activeModal: null,
    };
    this.notify();
  }

  private animatePageEnter(node: Node): void {
    node.active = true;
    const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    opacity.opacity = 0;
    const targetPos = node.position.clone();
    node.setPosition(
      targetPos.x,
      targetPos.y - MOTION.pageSwitchOffsetY,
      targetPos.z
    );

    tween(opacity)
      .to(MOTION.pageSwitchSec, { opacity: 255 }, { easing: 'cubicInOut' })
      .start();

    tween(node)
      .to(
        MOTION.pageSwitchSec,
        { position: new Vec3(targetPos.x, targetPos.y, targetPos.z) },
        { easing: 'cubicInOut' }
      )
      .start();
  }

  private notify(): void {
    const version = ++this.notifyVersion;
    const snapshot = this.state;
    this.listeners.forEach((fn) => {
      if (this.notifyVersion !== version) return;
      fn(snapshot);
    });
  }
}
