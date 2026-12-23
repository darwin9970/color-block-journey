import {
  _decorator,
  AssetManager,
  assetManager,
  AudioClip,
  AudioSource,
  clamp01,
  Component,
  Node,
} from 'cc';
import { MOTION } from '../../theme/tokens';
import type { SettingsData } from '../../core/types';
import type { SaveManager } from './SaveManager';

const { ccclass, property } = _decorator;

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

const BGM_ASSET_MAP: Record<BgmKey, { bundle: 'main' | 'chapters' | 'gallery'; path: string }> = {
  morning: { bundle: 'main', path: 'boot/audio/bgm_morning' },
  night: { bundle: 'chapters', path: 'audio/bgm_night' },
  gallery: { bundle: 'gallery', path: 'audio/bgm_gallery' },
};

const SFX_ASSET_MAP: Record<SfxKey, string> = {
  pickup: 'boot/audio/sfx_pickup',
  drag_rustle: 'boot/audio/sfx_drag_rustle',
  knot: 'boot/audio/sfx_knot',
  untangle: 'boot/audio/sfx_untangle',
  place: 'boot/audio/sfx_place',
  reject: 'boot/audio/sfx_reject',
  win: 'boot/audio/sfx_win',
  star: 'boot/audio/sfx_star',
  star_1: 'boot/audio/sfx_star_1',
  star_2: 'boot/audio/sfx_star_2',
  star_3: 'boot/audio/sfx_star_3',
  ui_click: 'boot/audio/sfx_ui_click',
};

@ccclass('AudioManager')
export class AudioManager extends Component {
  @property(AudioSource)
  private bgmSource: AudioSource | null = null;

  @property(AudioSource)
  private sfxSource: AudioSource | null = null;

  @property(AudioSource)
  private dragRustleSource: AudioSource | null = null;

  private saveManager: SaveManager | null = null;
  private readonly clipCache = new Map<string, AudioClip>();
  private readonly bundleCache = new Map<string, AssetManager.Bundle>();

  private currentBgmKey: BgmKey | null = null;
  private inLevelDucking = false;
  private bgmEnabled = true;
  private sfxEnabled = true;
  private unlocked = false;
  private dragRustleActive = false;

  bindSaveManager(saveManager: SaveManager): void {
    this.saveManager = saveManager;
    this.applySettings(saveManager.settings);
    saveManager.onSettingsChanged((settings) => {
      this.applySettings(settings);
    });
  }

  protected onLoad(): void {
    this.ensureAudioSources();
  }

  private ensureAudioSources(): void {
    if (!this.bgmSource) {
      const bgmNode = new Node('BgmAudioSource');
      bgmNode.parent = this.node;
      this.bgmSource = bgmNode.addComponent(AudioSource);
      this.bgmSource.playOnAwake = false;
      this.bgmSource.loop = true;
    }
    if (!this.sfxSource) {
      const sfxNode = new Node('SfxAudioSource');
      sfxNode.parent = this.node;
      this.sfxSource = sfxNode.addComponent(AudioSource);
      this.sfxSource.playOnAwake = false;
      this.sfxSource.loop = false;
      this.sfxSource.volume = 1.0;
    }
    if (!this.dragRustleSource) {
      const dragNode = new Node('DragRustleAudioSource');
      dragNode.parent = this.node;
      this.dragRustleSource = dragNode.addComponent(AudioSource);
      this.dragRustleSource.playOnAwake = false;
      this.dragRustleSource.loop = true;
      this.dragRustleSource.volume = 0;
    }
  }

  applySettings(settings: SettingsData): void {
    this.bgmEnabled = settings.bgmEnabled;
    this.sfxEnabled = settings.sfxEnabled;

    this.ensureAudioSources();
    if (!this.bgmEnabled) {
      this.bgmSource?.pause();
    } else {
      this.updateBgmVolume();
      if (this.currentBgmKey && this.bgmSource && !this.bgmSource.playing && this.bgmSource.clip) {
        this.bgmSource.play();
      }
    }

    if (!this.sfxEnabled) {
      this.stopDragRustle();
    }
  }

  unlockOnGesture(): void {
    if (this.unlocked) {
      return;
    }
    this.unlocked = true;
    if (this.bgmEnabled && this.currentBgmKey && this.bgmSource && !this.bgmSource.playing) {
      if (this.bgmSource.clip) {
        this.updateBgmVolume();
        this.bgmSource.play();
      } else {
        void this.playBgm(this.currentBgmKey);
      }
    }
  }

  setInLevelDucking(inLevel: boolean): void {
    this.inLevelDucking = inLevel;
    this.updateBgmVolume();
  }

  getTargetBgmGain(): number {
    return this.inLevelDucking ? MOTION.bgmDuckGain : 1.0;
  }

  private updateBgmVolume(): void {
    if (this.bgmSource) {
      this.bgmSource.volume = this.bgmEnabled ? this.getTargetBgmGain() : 0;
    }
  }

  async playBgmForChapter(chapter: number): Promise<void> {
    const key: BgmKey = chapter >= 3 ? 'night' : 'morning';
    await this.playBgm(key);
  }

  async playBgm(key: BgmKey): Promise<void> {
    this.ensureAudioSources();
    const sameTrack = this.currentBgmKey === key;
    this.currentBgmKey = key;

    if (!this.bgmEnabled) {
      return;
    }

    const spec = BGM_ASSET_MAP[key];
    const clip = await this.loadAudioClip(spec.bundle, spec.path);
    if (!clip || this.currentBgmKey !== key || !this.bgmSource) {
      return;
    }

    if (sameTrack && this.bgmSource.playing && this.bgmSource.clip === clip) {
      this.updateBgmVolume();
      return;
    }

    this.bgmSource.stop();
    this.bgmSource.clip = clip;
    this.bgmSource.loop = true;
    this.updateBgmVolume();
    this.bgmSource.play();
  }

  stopBgm(): void {
    if (this.bgmSource) {
      this.bgmSource.stop();
    }
  }

  playSfx(key: SfxKey, volumeScale = 1.0): void {
    if (!this.sfxEnabled) {
      return;
    }
    this.ensureAudioSources();
    const path = SFX_ASSET_MAP[key];
    const cached = this.clipCache.get(`main:${path}`);
    if (cached && this.sfxSource) {
      this.sfxSource.volume = 1.0;
      this.sfxSource.playOneShot(cached, clamp01(volumeScale));
      return;
    }
    void this.loadAudioClip('main', path).then((clip) => {
      if (clip && this.sfxEnabled && this.sfxSource) {
        this.sfxSource.volume = 1.0;
        this.sfxSource.playOneShot(clip, clamp01(volumeScale));
      }
    });
  }

  playStarSfx(starIndex: 1 | 2 | 3): void {
    const key: SfxKey = starIndex === 1 ? 'star_1' : starIndex === 2 ? 'star_2' : 'star_3';
    this.playSfx(key);
  }

  startDragRustle(): void {
    if (!this.sfxEnabled || this.dragRustleActive) {
      return;
    }
    this.ensureAudioSources();
    this.dragRustleActive = true;
    const path = SFX_ASSET_MAP.drag_rustle;
    const startLoop = (clip: AudioClip): void => {
      if (!this.dragRustleActive || !this.sfxEnabled || !this.dragRustleSource) {
        return;
      }
      this.dragRustleSource.clip = clip;
      this.dragRustleSource.loop = true;
      this.dragRustleSource.volume = 0.08;
      if (!this.dragRustleSource.playing) {
        this.dragRustleSource.play();
      }
    };

    const cached = this.clipCache.get(`main:${path}`);
    if (cached) {
      startLoop(cached);
    } else {
      void this.loadAudioClip('main', path).then((clip) => {
        if (clip) startLoop(clip);
      });
    }
  }

  updateDragRustleSpeed(speedPxPerSec: number): void {
    if (!this.dragRustleActive || !this.sfxEnabled || !this.dragRustleSource) {
      return;
    }
    // Map pointer velocity (0..900 px/s) gently onto [0.04..0.55]
    const norm = clamp01(speedPxPerSec / 900);
    this.dragRustleSource.volume = speedPxPerSec < 8 ? 0.02 : 0.08 + norm * 0.47;
  }

  stopDragRustle(): void {
    this.dragRustleActive = false;
    if (this.dragRustleSource) {
      this.dragRustleSource.volume = 0;
      if (this.dragRustleSource.playing) {
        this.dragRustleSource.stop();
      }
    }
  }

  async preloadBootAudio(): Promise<void> {
    const paths = (Object.keys(SFX_ASSET_MAP) as SfxKey[]).map(
      (k) => SFX_ASSET_MAP[k]
    );
    await Promise.all(paths.map((p) => this.loadAudioClip('main', p)));
    await this.loadAudioClip('main', BGM_ASSET_MAP.morning.path);
  }

  private getBundle(bundleName: 'main' | 'chapters' | 'gallery'): Promise<AssetManager.Bundle | null> {
    if (bundleName === 'main') {
      return Promise.resolve(assetManager.main ?? null);
    }
    const existing = this.bundleCache.get(bundleName);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise((resolve) => {
      assetManager.loadBundle(bundleName, (err, bundle) => {
        if (err || !bundle) {
          resolve(null);
          return;
        }
        this.bundleCache.set(bundleName, bundle);
        resolve(bundle);
      });
    });
  }

  private async loadAudioClip(
    bundleName: 'main' | 'chapters' | 'gallery',
    assetPath: string
  ): Promise<AudioClip | null> {
    const cacheKey = `${bundleName}:${assetPath}`;
    const hit = this.clipCache.get(cacheKey);
    if (hit) {
      return hit;
    }

    const bundle = await this.getBundle(bundleName);
    if (!bundle) {
      return null;
    }

    return new Promise((resolve) => {
      bundle.load(assetPath, AudioClip, (err, clip) => {
        if (err || !clip) {
          resolve(null);
          return;
        }
        this.clipCache.set(cacheKey, clip);
        resolve(clip);
      });
    });
  }
}
