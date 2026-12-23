import { _decorator, Component, Game, game } from 'cc';
import { createTelemetryQueue, TelemetryQueue } from '../../core/state';
import type { TelemetryEvent } from '../../core/types';
import { AudioManager } from './AudioManager';
import { HapticManager } from './HapticManager';
import { SaveManager } from './SaveManager';
import { SceneRouter } from './SceneRouter';

const { ccclass, property } = _decorator;

export interface ActiveBoardHideHandler {
  cancelDragOnHide(): void;
}

interface MiniGameLifecycleHost {
  wx?: { onHide?: (cb: () => void) => void; offHide?: (cb: () => void) => void };
  tt?: { onHide?: (cb: () => void) => void; offHide?: (cb: () => void) => void };
}

@ccclass('GameApp')
export class GameApp extends Component {
  private static _instance: GameApp | null = null;

  static get instance(): GameApp | null {
    return GameApp._instance;
  }

  @property(AudioManager)
  private audioManagerRef: AudioManager | null = null;

  private saveManager!: SaveManager;
  private hapticManager!: HapticManager;
  private sceneRouter!: SceneRouter;
  private telemetryQueue!: TelemetryQueue;
  private activeBoardHandler: ActiveBoardHideHandler | null = null;
  private onPauseRequested: (() => void) | null = null;

  private readonly handleAppHide = (): void => {
    this.activeBoardHandler?.cancelDragOnHide();
    this.audioManager?.stopDragRustle();
    if (this.sceneRouter.state.screen === 'game' && this.sceneRouter.state.activeModal === null) {
      this.sceneRouter.openModal('pause');
      this.onPauseRequested?.();
    }
  };

  private readonly handleAppShow = (): void => {
    // Resume BGM volume state if enabled
    if (this.audioManagerRef && this.saveManager) {
      this.audioManagerRef.applySettings(this.saveManager.settings);
    }
  };

  get save(): SaveManager {
    return this.saveManager;
  }

  get haptics(): HapticManager {
    return this.hapticManager;
  }

  get router(): SceneRouter {
    return this.sceneRouter;
  }

  get audioManager(): AudioManager | null {
    return this.audioManagerRef;
  }

  get telemetry(): TelemetryQueue {
    return this.telemetryQueue;
  }

  protected onLoad(): void {
    GameApp._instance = this;
    this.saveManager = new SaveManager();
    this.hapticManager = new HapticManager(this.saveManager);
    this.sceneRouter = new SceneRouter();
    this.telemetryQueue = createTelemetryQueue(200);

    if (!this.audioManagerRef) {
      this.audioManagerRef =
        this.getComponent(AudioManager) ?? this.addComponent(AudioManager);
    }
    this.audioManagerRef?.bindSaveManager(this.saveManager);

    this.sceneRouter.onRouteChange((route) => {
      if (!this.audioManagerRef) {
        return;
      }
      const inGame = route.screen === 'game';
      this.audioManagerRef.setInLevelDucking(inGame);
      if (route.screen === 'gallery') {
        void this.audioManagerRef.playBgm('gallery');
      } else if (route.screen === 'main' || route.screen === 'levelSelect') {
        void this.audioManagerRef.playBgm('morning');
      } else if (route.screen === 'game') {
        const chapter = route.params.chapter ?? 1;
        void this.audioManagerRef.playBgmForChapter(chapter);
      }
    });

    this.bindLifecycleEvents();
  }

  protected onDestroy(): void {
    this.unbindLifecycleEvents();
    if (GameApp._instance === this) {
      GameApp._instance = null;
    }
  }

  registerActiveBoard(handler: ActiveBoardHideHandler | null): void {
    this.activeBoardHandler = handler;
  }

  setPauseCallback(cb: (() => void) | null): void {
    this.onPauseRequested = cb;
  }

  emitTelemetry(event: TelemetryEvent): void {
    this.telemetryQueue.push(event);
  }

  getTelemetryEvents(): TelemetryEvent[] {
    return this.telemetryQueue.getEvents();
  }

  private bindLifecycleEvents(): void {
    game.on(Game.EVENT_HIDE, this.handleAppHide, this);
    game.on(Game.EVENT_SHOW, this.handleAppShow, this);

    const g = (typeof globalThis !== 'undefined'
      ? globalThis
      : {}) as unknown as MiniGameLifecycleHost;
    try {
      g.wx?.onHide?.(this.handleAppHide);
    } catch {
      // Ignore wx onHide errors
    }
    try {
      g.tt?.onHide?.(this.handleAppHide);
    } catch {
      // Ignore tt onHide errors
    }
  }

  private unbindLifecycleEvents(): void {
    game.off(Game.EVENT_HIDE, this.handleAppHide, this);
    game.off(Game.EVENT_SHOW, this.handleAppShow, this);

    const g = (typeof globalThis !== 'undefined'
      ? globalThis
      : {}) as unknown as MiniGameLifecycleHost;
    try {
      g.wx?.offHide?.(this.handleAppHide);
    } catch {
      // Ignore wx offHide errors
    }
    try {
      g.tt?.offHide?.(this.handleAppHide);
    } catch {
      // Ignore tt offHide errors
    }
  }
}
