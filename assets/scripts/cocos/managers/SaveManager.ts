import {
  calculateCampaignTotalStars,
  createDefaultSaveData,
  createDefaultSettings,
  restoreGameStateFromSnapshot,
  SaveStorage,
  snapshotGameState,
} from '../../core/storage';
import type {
  GameState,
  LevelFile,
  LevelProgressRecord,
  SaveData,
  SettingsData,
} from '../../core/types';

export type SettingsListener = (settings: SettingsData) => void;

export class SaveManager {
  private readonly storage: SaveStorage;
  private saveData: SaveData;
  private readonly settingsListeners = new Set<SettingsListener>();
  private resetConfirmPending = false;

  constructor(storage?: SaveStorage) {
    this.storage = storage ?? new SaveStorage();
    this.saveData = this.storage.load();
  }

  get data(): SaveData {
    return this.saveData;
  }

  get settings(): SettingsData {
    return this.saveData.settings;
  }

  reload(): SaveData {
    this.saveData = this.storage.load();
    this.notifySettings();
    return this.saveData;
  }

  persist(): boolean {
    return this.storage.save(this.saveData);
  }

  onSettingsChanged(listener: SettingsListener): () => void {
    this.settingsListeners.add(listener);
    return () => {
      this.settingsListeners.delete(listener);
    };
  }

  private notifySettings(): void {
    const snap: SettingsData = { ...this.saveData.settings };
    this.settingsListeners.forEach((fn) => fn(snap));
  }

  updateSettings(partial: Partial<SettingsData>): SettingsData {
    this.saveData = {
      ...this.saveData,
      settings: {
        ...this.saveData.settings,
        ...partial,
      },
    };
    this.persist();
    this.notifySettings();
    return this.saveData.settings;
  }

  resetSettingsToDefault(): SettingsData {
    return this.updateSettings(createDefaultSettings());
  }

  hasSeenIntro(): boolean {
    return this.saveData.hasSeenIntro;
  }

  markIntroSeen(): void {
    if (!this.saveData.hasSeenIntro) {
      this.saveData.hasSeenIntro = true;
      this.persist();
    }
  }

  isTutorialSeen(key: string): boolean {
    return this.saveData.tutorialsSeen[key] === true;
  }

  markTutorialSeen(key: string): void {
    if (!this.saveData.tutorialsSeen[key]) {
      this.saveData.tutorialsSeen[key] = true;
      this.persist();
    }
  }

  getLevelProgress(levelId: string): LevelProgressRecord {
    return (
      this.saveData.levels[levelId] ?? {
        completed: false,
        bestStars: 0,
        bestSteps: null,
      }
    );
  }

  recordLevelComplete(
    levelId: string,
    levelNumber: number,
    stars: 1 | 2 | 3,
    steps: number,
    isDaily = false,
    dailyDateKey?: string
  ): void {
    if (!isDaily) {
      const prev = this.getLevelProgress(levelId);
      const bestStars = Math.max(prev.bestStars, stars);
      const bestSteps =
        prev.bestSteps === null ? steps : Math.min(prev.bestSteps, steps);

      this.saveData.levels[levelId] = {
        completed: true,
        bestStars,
        bestSteps,
      };

      if (levelNumber >= this.saveData.highestUnlockedLevel) {
        this.saveData.highestUnlockedLevel = Math.min(40, levelNumber + 1);
      }
    } else if (dailyDateKey) {
      if (this.saveData.dailyCompletedDates.indexOf(dailyDateKey) === -1) {
        this.saveData.dailyCompletedDates.push(dailyDateKey);
      }
    }

    this.saveData.activeLevel = null;
    this.persist();
  }

  isDailyCompleted(dateKey: string): boolean {
    return this.saveData.dailyCompletedDates.indexOf(dateKey) !== -1;
  }

  getTotalStars(): number {
    return calculateCampaignTotalStars(this.saveData.levels);
  }

  saveActiveLevel(state: GameState, isDaily = false, nowMs = Date.now()): boolean {
    this.saveData.activeLevel = snapshotGameState(state, isDaily, nowMs);
    return this.persist();
  }

  clearActiveLevel(): boolean {
    this.saveData.activeLevel = null;
    return this.persist();
  }

  restoreActiveLevel(level: LevelFile, nowMs = Date.now()): GameState | null {
    const snap = this.saveData.activeLevel;
    if (!snap || snap.levelId !== level.id) {
      return null;
    }
    return restoreGameStateFromSnapshot(level, snap, nowMs);
  }

  requestProgressReset(): void {
    this.resetConfirmPending = true;
  }

  cancelProgressReset(): void {
    this.resetConfirmPending = false;
  }

  isProgressResetPending(): boolean {
    return this.resetConfirmPending;
  }

  confirmProgressReset(): SaveData {
    if (!this.resetConfirmPending) {
      return this.saveData;
    }
    this.resetConfirmPending = false;
    const preservedSettings = { ...this.saveData.settings };
    this.storage.clear();
    this.saveData = {
      ...createDefaultSaveData(),
      settings: preservedSettings,
    };
    this.persist();
    this.notifySettings();
    return this.saveData;
  }
}
