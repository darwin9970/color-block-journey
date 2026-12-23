import type { SettingsData } from '../assets/scripts/core/types';
import { MOTION } from '../assets/scripts/theme/tokens';

export type BgmKey = 'morning' | 'night' | 'gallery';

export type SfxKey =
  | 'pickup'
  | 'drag_rustle'
  | 'knot'
  | 'untangle'
  | 'place'
  | 'reject'
  | 'win'
  | 'star'
  | 'star_1'
  | 'star_2'
  | 'star_3'
  | 'ui_click';

export interface CbjAudioRuntimeState {
  bgmKey: BgmKey;
  bgmGain: number;
  bgmEnabled: boolean;
  sfxEnabled: boolean;
  inLevelDucking: boolean;
}

const BGM_URLS: Record<BgmKey, string> = {
  morning: '/assets/boot/audio/bgm_morning.m4a',
  night: '/assets/chapters/audio/bgm_night.m4a',
  gallery: '/assets/gallery/audio/bgm_gallery.m4a',
};

const SFX_URLS: Record<SfxKey, string> = {
  pickup: '/assets/boot/audio/sfx_pickup.m4a',
  drag_rustle: '/assets/boot/audio/sfx_drag_rustle.m4a',
  knot: '/assets/boot/audio/sfx_knot.m4a',
  untangle: '/assets/boot/audio/sfx_untangle.m4a',
  place: '/assets/boot/audio/sfx_place.m4a',
  reject: '/assets/boot/audio/sfx_reject.m4a',
  win: '/assets/boot/audio/sfx_win.m4a',
  star: '/assets/boot/audio/sfx_star.m4a',
  star_1: '/assets/boot/audio/sfx_star_1.m4a',
  star_2: '/assets/boot/audio/sfx_star_2.m4a',
  star_3: '/assets/boot/audio/sfx_star_3.m4a',
  ui_click: '/assets/boot/audio/sfx_ui_click.m4a',
};

declare global {
  interface Window {
    __cbjAudioState?: CbjAudioRuntimeState;
  }
}

export class PreviewAudioController {
  private readonly bgmEl: HTMLAudioElement;
  private dragRustleEl: HTMLAudioElement | null = null;
  private readonly sfxPool = new Map<SfxKey, HTMLAudioElement>();

  private currentBgmKey: BgmKey = 'morning';
  private inLevelDucking = false;
  private bgmEnabled = true;
  private sfxEnabled = true;
  private hapticsEnabled = true;
  private unlocked = false;
  private dragRustleActive = false;

  constructor(bgmAudioEl: HTMLAudioElement) {
    this.bgmEl = bgmAudioEl;
    this.bgmEl.loop = true;
    this.syncGlobalState();
  }

  applySettings(settings: SettingsData): void {
    this.bgmEnabled = settings.bgmEnabled;
    this.sfxEnabled = settings.sfxEnabled;
    this.hapticsEnabled = settings.hapticsEnabled;
    this.bgmEl.setAttribute('data-bgm-enabled', String(this.bgmEnabled));

    if (!this.bgmEnabled) {
      try {
        this.bgmEl.pause();
      } catch {
        // Ignore headless audio pause errors
      }
      this.bgmEl.volume = 0;
    } else {
      this.bgmEl.volume = this.getTargetBgmGain();
      if (this.unlocked && this.bgmEl.paused && this.bgmEl.src) {
        this.safePlay(this.bgmEl);
      }
    }

    if (!this.sfxEnabled) {
      this.stopDragRustle();
    }

    this.syncGlobalState();
  }

  unlockOnGesture(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    if (this.bgmEnabled && this.bgmEl.src && this.bgmEl.paused) {
      this.bgmEl.volume = this.getTargetBgmGain();
      this.safePlay(this.bgmEl);
    }
  }

  setInLevelDucking(inLevel: boolean): void {
    this.inLevelDucking = inLevel;
    this.bgmEl.volume = this.bgmEnabled ? this.getTargetBgmGain() : 0;
    this.syncGlobalState();
  }

  getTargetBgmGain(): number {
    return this.inLevelDucking ? MOTION.bgmDuckGain : 1.0;
  }

  playBgmForChapter(chapter: number): void {
    const key: BgmKey = chapter >= 3 ? 'night' : 'morning';
    this.playBgm(key);
  }

  playBgm(key: BgmKey): void {
    const url = BGM_URLS[key];
    const changed = this.currentBgmKey !== key || !this.bgmEl.src.endsWith(url);
    this.currentBgmKey = key;

    if (changed) {
      this.bgmEl.src = url;
      this.bgmEl.loop = true;
    }

    this.bgmEl.volume = this.bgmEnabled ? this.getTargetBgmGain() : 0;
    if (this.bgmEnabled) {
      this.safePlay(this.bgmEl);
    }
    this.syncGlobalState();
  }

  playSfx(key: SfxKey, volume = 1.0): void {
    if (!this.sfxEnabled) return;
    let el = this.sfxPool.get(key);
    if (!el) {
      el = new Audio(SFX_URLS[key]);
      el.preload = 'auto';
      this.sfxPool.set(key, el);
    }
    try {
      el.currentTime = 0;
    } catch {
      // Ignore seek errors before metadata load
    }
    el.volume = Math.max(0, Math.min(1, volume));
    this.safePlay(el);
  }

  playStarSfx(starIndex: 1 | 2 | 3): void {
    const key: SfxKey = starIndex === 1 ? 'star_1' : starIndex === 2 ? 'star_2' : 'star_3';
    this.playSfx(key);
  }

  startDragRustle(): void {
    if (!this.sfxEnabled || this.dragRustleActive) return;
    this.dragRustleActive = true;
    if (!this.dragRustleEl) {
      this.dragRustleEl = new Audio(SFX_URLS.drag_rustle);
      this.dragRustleEl.loop = true;
      this.dragRustleEl.preload = 'auto';
    }
    this.dragRustleEl.volume = 0.08;
    this.safePlay(this.dragRustleEl);
  }

  updateDragRustleSpeed(speedPxPerSec: number): void {
    if (!this.dragRustleActive || !this.sfxEnabled || !this.dragRustleEl) return;
    const norm = Math.max(0, Math.min(1, speedPxPerSec / 900));
    this.dragRustleEl.volume = speedPxPerSec < 8 ? 0.02 : 0.08 + norm * 0.47;
  }

  stopDragRustle(): void {
    this.dragRustleActive = false;
    if (this.dragRustleEl) {
      this.dragRustleEl.volume = 0;
      try {
        this.dragRustleEl.pause();
        this.dragRustleEl.currentTime = 0;
      } catch {
        // Ignore pause/seek errors
      }
    }
  }

  triggerHapticLight(): void {
    if (!this.hapticsEnabled) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(MOTION.hapticLightMs);
      }
    } catch {
      // Ignore vibrate errors
    }
  }

  private safePlay(audio: HTMLAudioElement): void {
    try {
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Swallow autoplay policy rejections cleanly
        });
      }
    } catch {
      // Swallow synchronous playback errors
    }
  }

  private syncGlobalState(): void {
    window.__cbjAudioState = {
      bgmKey: this.currentBgmKey,
      bgmGain: this.getTargetBgmGain(),
      bgmEnabled: this.bgmEnabled,
      sfxEnabled: this.sfxEnabled,
      inLevelDucking: this.inLevelDucking,
    };
  }
}
