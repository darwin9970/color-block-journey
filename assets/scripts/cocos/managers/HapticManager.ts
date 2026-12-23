import { MOTION } from '../../theme/tokens';
import type { SaveManager } from './SaveManager';

interface MiniGameVibrateApi {
  vibrateShort?: (opts: { type: 'heavy' | 'medium' | 'light' }) => void;
}

interface GlobalHapticLike {
  wx?: MiniGameVibrateApi;
  tt?: MiniGameVibrateApi;
  navigator?: {
    vibrate?: (pattern: number | number[]) => boolean;
  };
}

export class HapticManager {
  private readonly saveManager: SaveManager;

  constructor(saveManager: SaveManager) {
    this.saveManager = saveManager;
  }

  isEnabled(): boolean {
    return this.saveManager.settings.hapticsEnabled === true;
  }

  triggerPlace(): void {
    this.triggerLight();
  }

  triggerReject(): void {
    this.triggerLight();
  }

  triggerLight(): void {
    if (!this.isEnabled()) {
      return;
    }
    const g = (typeof globalThis !== 'undefined'
      ? globalThis
      : {}) as unknown as GlobalHapticLike;

    try {
      if (g.wx && typeof g.wx.vibrateShort === 'function') {
        g.wx.vibrateShort({ type: 'light' });
        return;
      }
    } catch {
      // Ignore wx vibrate errors
    }

    try {
      if (g.tt && typeof g.tt.vibrateShort === 'function') {
        g.tt.vibrateShort({ type: 'light' });
        return;
      }
    } catch {
      // Ignore tt vibrate errors
    }

    try {
      if (g.navigator && typeof g.navigator.vibrate === 'function') {
        g.navigator.vibrate(MOTION.hapticLightMs);
      }
    } catch {
      // Ignore browser vibrate errors
    }
  }
}
