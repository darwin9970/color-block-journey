import { evaluateTopology } from './geometry';
import { checkWin } from './rules';
import { createGameState } from './state';
import {
  Block,
  Cell,
  GameState,
  LevelFile,
  LevelProgressRecord,
  LinkedMoveDiff,
  MoveRecord,
  PersistedInLevelState,
  SaveData,
  SettingsData,
  Slot,
} from './types';

export const SAVE_KEY = 'cbj_save_v1';
export const SAVE_VERSION = 1;
export const MAX_PERSISTED_UNDO = 3;
const CAMPAIGN_LEVEL_ID_RE = /^L(0[1-9]|[1-3][0-9]|40)$/;

export function isCampaignLevelId(levelId: string): boolean {
  return CAMPAIGN_LEVEL_ID_RE.test(levelId);
}

export function calculateCampaignTotalStars(
  levels: Readonly<Record<string, LevelProgressRecord>>
): number {
  let total = 0;
  const keys = Object.keys(levels);
  for (let i = 0; i < keys.length; i++) {
    const id = keys[i];
    if (!isCampaignLevelId(id)) continue;
    const rec = levels[id];
    if (rec && typeof rec.bestStars === 'number' && Number.isFinite(rec.bestStars)) {
      total += Math.max(0, Math.min(3, Math.floor(rec.bestStars)));
    }
  }
  return Math.min(120, total);
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface MiniGameStorageApi {
  getStorageSync?: (key: string) => unknown;
  setStorageSync?: (key: string, data: string) => void;
  removeStorageSync?: (key: string) => void;
}

interface GlobalEnvLike {
  wx?: MiniGameStorageApi;
  tt?: MiniGameStorageApi;
  localStorage?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
    removeItem?: (key: string) => void;
  };
}

function getGlobalEnv(): GlobalEnvLike {
  try {
    if (typeof globalThis !== 'undefined') {
      return globalThis as unknown as GlobalEnvLike;
    }
  } catch {
    // Ignore global access error
  }
  return {};
}

export function createMemoryStorage(): KeyValueStorage {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      const val = store.get(key);
      return val === undefined ? null : val;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function wrapMiniGameStorage(api: MiniGameStorageApi): KeyValueStorage {
  return {
    getItem(key: string): string | null {
      try {
        if (!api.getStorageSync) return null;
        const raw = api.getStorageSync(key);
        if (typeof raw !== 'string' || raw === '') {
          return null;
        }
        return raw;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      if (api.setStorageSync) {
        api.setStorageSync(key, value);
      }
    },
    removeItem(key: string): void {
      try {
        if (api.removeStorageSync) {
          api.removeStorageSync(key);
        }
      } catch {
        // Ignore storage remove error
      }
    },
  };
}

export function detectStorageBackend(
  envOverride?: GlobalEnvLike
): KeyValueStorage {
  const env = envOverride !== undefined ? envOverride : getGlobalEnv();

  try {
    if (
      env.wx &&
      typeof env.wx.getStorageSync === 'function' &&
      typeof env.wx.setStorageSync === 'function'
    ) {
      return wrapMiniGameStorage(env.wx);
    }
  } catch {
    // Ignore wx access error
  }

  try {
    if (
      env.tt &&
      typeof env.tt.getStorageSync === 'function' &&
      typeof env.tt.setStorageSync === 'function'
    ) {
      return wrapMiniGameStorage(env.tt);
    }
  } catch {
    // Ignore tt access error
  }

  try {
    const ls = env.localStorage;
    if (
      ls &&
      typeof ls.getItem === 'function' &&
      typeof ls.setItem === 'function'
    ) {
      return {
        getItem(key: string): string | null {
          try {
            return ls.getItem ? ls.getItem(key) : null;
          } catch {
            return null;
          }
        },
        setItem(key: string, value: string): void {
          if (ls.setItem) {
            ls.setItem(key, value);
          }
        },
        removeItem(key: string): void {
          try {
            if (ls.removeItem) ls.removeItem(key);
          } catch {
            // Ignore remove error
          }
        },
      };
    }
  } catch {
    // Ignore localStorage access error (e.g., SecurityError in sandboxed iframes)
  }

  return createMemoryStorage();
}

export function createDefaultSettings(): SettingsData {
  return {
    bgmEnabled: true,
    sfxEnabled: true,
    hapticsEnabled: true,
    colorblindMode: false,
    leftHandedMode: false,
  };
}

export function createDefaultSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    hasSeenIntro: false,
    highestUnlockedLevel: 1,
    levels: {},
    dailyCompletedDates: [],
    tutorialsSeen: {},
    settings: createDefaultSettings(),
    activeLevel: null,
  };
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isCellTuple(val: unknown): val is Cell {
  return (
    Array.isArray(val) &&
    val.length === 2 &&
    typeof val[0] === 'number' &&
    typeof val[1] === 'number' &&
    Number.isInteger(val[0]) &&
    Number.isInteger(val[1])
  );
}

function sanitizeMoveRecord(raw: unknown): MoveRecord | null {
  if (!isPlainRecord(raw)) return null;
  if (
    typeof raw.blockId !== 'string' ||
    !isCellTuple(raw.from) ||
    !isCellTuple(raw.to)
  ) {
    return null;
  }

  const rec: MoveRecord = {
    blockId: raw.blockId,
    from: [raw.from[0], raw.from[1]],
    to: [raw.to[0], raw.to[1]],
  };

  if (Array.isArray(raw.linkedWith)) {
    const linkedWith: LinkedMoveDiff[] = [];
    for (let i = 0; i < raw.linkedWith.length; i++) {
      const item = raw.linkedWith[i];
      if (
        isPlainRecord(item) &&
        typeof item.blockId === 'string' &&
        isCellTuple(item.from) &&
        isCellTuple(item.to)
      ) {
        const diff: LinkedMoveDiff = {
          blockId: item.blockId,
          from: [item.from[0], item.from[1]],
          to: [item.to[0], item.to[1]],
        };
        if (isPlainRecord(item.placed) && typeof item.placed.slotId === 'string') {
          diff.placed = { slotId: item.placed.slotId };
        }
        linkedWith.push(diff);
      }
    }
    if (linkedWith.length > 0) {
      rec.linkedWith = linkedWith;
    }
  }

  if (isPlainRecord(raw.placed) && typeof raw.placed.slotId === 'string') {
    rec.placed = { slotId: raw.placed.slotId };
  }

  if (Array.isArray(raw.revealedGhosts)) {
    const ghosts: Cell[] = [];
    for (let i = 0; i < raw.revealedGhosts.length; i++) {
      const g = raw.revealedGhosts[i];
      if (isCellTuple(g)) {
        ghosts.push([g[0], g[1]]);
      }
    }
    if (ghosts.length > 0) {
      rec.revealedGhosts = ghosts;
    }
  }

  return rec;
}

function sanitizePersistedLevel(raw: unknown): PersistedInLevelState | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.levelId !== 'string' || raw.levelId === '') return null;
  if (!Array.isArray(raw.blocks) || !Array.isArray(raw.slots)) return null;

  const blocks: Array<{ id: string; cell: Cell; placed: boolean }> = [];
  for (let i = 0; i < raw.blocks.length; i++) {
    const b = raw.blocks[i];
    if (
      !isPlainRecord(b) ||
      typeof b.id !== 'string' ||
      !isCellTuple(b.cell)
    ) {
      return null;
    }
    blocks.push({
      id: b.id,
      cell: [b.cell[0], b.cell[1]],
      placed: b.placed === true,
    });
  }

  const slots: Array<{ id: string; filled: boolean }> = [];
  for (let i = 0; i < raw.slots.length; i++) {
    const s = raw.slots[i];
    if (!isPlainRecord(s) || typeof s.id !== 'string') {
      return null;
    }
    slots.push({
      id: s.id,
      filled: s.filled === true,
    });
  }

  const revealedGhosts: string[] = [];
  if (Array.isArray(raw.revealedGhosts)) {
    for (let i = 0; i < raw.revealedGhosts.length; i++) {
      if (typeof raw.revealedGhosts[i] === 'string') {
        revealedGhosts.push(raw.revealedGhosts[i] as string);
      }
    }
  }

  const undoSnapshots: MoveRecord[] = [];
  if (Array.isArray(raw.undoSnapshots)) {
    for (let i = 0; i < raw.undoSnapshots.length; i++) {
      const rec = sanitizeMoveRecord(raw.undoSnapshots[i]);
      if (rec) {
        undoSnapshots.push(rec);
      }
    }
  }

  return {
    levelId: raw.levelId,
    isDaily: raw.isDaily === true ? true : undefined,
    blocks,
    slots,
    revealedGhosts,
    steps:
      typeof raw.steps === 'number' && raw.steps >= 0 ? Math.floor(raw.steps) : 0,
    undoCount:
      typeof raw.undoCount === 'number' && raw.undoCount >= 0
        ? Math.floor(raw.undoCount)
        : 0,
    undoSnapshots: undoSnapshots.slice(-MAX_PERSISTED_UNDO),
    elapsedMs:
      typeof raw.elapsedMs === 'number' && raw.elapsedMs >= 0
        ? raw.elapsedMs
        : 0,
  };
}

export function loadSaveData(storage: KeyValueStorage): SaveData {
  const defaults = createDefaultSaveData();
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(SAVE_KEY);
  } catch {
    return defaults;
  }

  if (!rawText) {
    return defaults;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return defaults;
  }

  if (!isPlainRecord(parsed)) {
    return defaults;
  }

  const levels: Record<string, LevelProgressRecord> = {};
  if (isPlainRecord(parsed.levels)) {
    const keys = Object.keys(parsed.levels);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const rec = parsed.levels[k];
      if (isPlainRecord(rec)) {
        const bestStars =
          typeof rec.bestStars === 'number' &&
          rec.bestStars >= 0 &&
          rec.bestStars <= 3
            ? Math.floor(rec.bestStars)
            : 0;
        const bestSteps =
          typeof rec.bestSteps === 'number' && rec.bestSteps >= 0
            ? Math.floor(rec.bestSteps)
            : null;
        levels[k] = {
          completed: rec.completed === true,
          bestStars,
          bestSteps,
        };
      }
    }
  }

  const dailyCompletedDates: string[] = [];
  if (Array.isArray(parsed.dailyCompletedDates)) {
    for (let i = 0; i < parsed.dailyCompletedDates.length; i++) {
      if (typeof parsed.dailyCompletedDates[i] === 'string') {
        dailyCompletedDates.push(parsed.dailyCompletedDates[i] as string);
      }
    }
  }

  const tutorialsSeen: Record<string, boolean> = {};
  if (isPlainRecord(parsed.tutorialsSeen)) {
    const keys = Object.keys(parsed.tutorialsSeen);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (typeof parsed.tutorialsSeen[k] === 'boolean') {
        tutorialsSeen[k] = parsed.tutorialsSeen[k] as boolean;
      }
    }
  }

  const defaultSettings = createDefaultSettings();
  const rawSettings = isPlainRecord(parsed.settings) ? parsed.settings : {};
  const settings: SettingsData = {
    bgmEnabled:
      typeof rawSettings.bgmEnabled === 'boolean'
        ? rawSettings.bgmEnabled
        : defaultSettings.bgmEnabled,
    sfxEnabled:
      typeof rawSettings.sfxEnabled === 'boolean'
        ? rawSettings.sfxEnabled
        : defaultSettings.sfxEnabled,
    hapticsEnabled:
      typeof rawSettings.hapticsEnabled === 'boolean'
        ? rawSettings.hapticsEnabled
        : defaultSettings.hapticsEnabled,
    colorblindMode:
      typeof rawSettings.colorblindMode === 'boolean'
        ? rawSettings.colorblindMode
        : defaultSettings.colorblindMode,
    leftHandedMode:
      typeof rawSettings.leftHandedMode === 'boolean'
        ? rawSettings.leftHandedMode
        : defaultSettings.leftHandedMode,
  };

  return {
    version:
      typeof parsed.version === 'number' ? parsed.version : SAVE_VERSION,
    hasSeenIntro: parsed.hasSeenIntro === true,
    highestUnlockedLevel:
      typeof parsed.highestUnlockedLevel === 'number' &&
      parsed.highestUnlockedLevel >= 1
        ? Math.floor(parsed.highestUnlockedLevel)
        : 1,
    levels,
    dailyCompletedDates,
    tutorialsSeen,
    settings,
    activeLevel: sanitizePersistedLevel(parsed.activeLevel),
  };
}

export function saveSaveData(
  storage: KeyValueStorage,
  data: SaveData
): boolean {
  try {
    const normalized: SaveData = {
      version: data.version,
      hasSeenIntro: data.hasSeenIntro,
      highestUnlockedLevel: data.highestUnlockedLevel,
      levels: data.levels,
      dailyCompletedDates: data.dailyCompletedDates,
      tutorialsSeen: data.tutorialsSeen,
      settings: data.settings,
      activeLevel: data.activeLevel
        ? {
            levelId: data.activeLevel.levelId,
            isDaily: data.activeLevel.isDaily,
            blocks: data.activeLevel.blocks,
            slots: data.activeLevel.slots,
            revealedGhosts: data.activeLevel.revealedGhosts,
            steps: data.activeLevel.steps,
            undoCount: data.activeLevel.undoCount,
            undoSnapshots: data.activeLevel.undoSnapshots.slice(
              -MAX_PERSISTED_UNDO
            ),
            elapsedMs: data.activeLevel.elapsedMs,
          }
        : null,
    };
    storage.setItem(SAVE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function snapshotGameState(
  state: GameState,
  isDaily = false,
  nowMs: number = Date.now()
): PersistedInLevelState {
  const blocks = state.blocks.map((b) => ({
    id: b.id,
    cell: [b.cell[0], b.cell[1]] as Cell,
    placed: b.placed,
  }));

  const slots = state.slots.map((s) => ({
    id: s.id,
    filled: s.filled,
  }));

  return {
    levelId: state.level.id,
    isDaily: isDaily ? true : undefined,
    blocks,
    slots,
    revealedGhosts: state.revealedGhosts.slice(),
    steps: state.steps,
    undoCount: state.undoCount,
    undoSnapshots: state.undoStack.slice(-MAX_PERSISTED_UNDO),
    elapsedMs: Math.max(0, nowMs - state.startTimeMs),
  };
}

export function restoreGameStateFromSnapshot(
  level: LevelFile,
  snap: PersistedInLevelState,
  nowMs: number = Date.now()
): GameState {
  if (!snap || snap.levelId !== level.id) {
    return createGameState(level, nowMs);
  }

  const snapBlockMap = new Map<
    string,
    { id: string; cell: Cell; placed: boolean }
  >();
  for (let i = 0; i < snap.blocks.length; i++) {
    snapBlockMap.set(snap.blocks[i].id, snap.blocks[i]);
  }

  const snapSlotMap = new Map<string, { id: string; filled: boolean }>();
  for (let i = 0; i < snap.slots.length; i++) {
    snapSlotMap.set(snap.slots[i].id, snap.slots[i]);
  }

  // Validate all level blocks/slots exist in snapshot
  for (let i = 0; i < level.blocks.length; i++) {
    if (!snapBlockMap.has(level.blocks[i].id)) {
      return createGameState(level, nowMs);
    }
  }
  for (let i = 0; i < level.slots.length; i++) {
    if (!snapSlotMap.has(level.slots[i].id)) {
      return createGameState(level, nowMs);
    }
  }

  const cols = level.size[0];
  const rows = level.size[1];
  const blocks: Block[] = [];
  for (let i = 0; i < level.blocks.length; i++) {
    const def = level.blocks[i];
    const sb = snapBlockMap.get(def.id)!;
    if (
      sb.cell[0] < 0 ||
      sb.cell[0] >= cols ||
      sb.cell[1] < 0 ||
      sb.cell[1] >= rows
    ) {
      return createGameState(level, nowMs);
    }
    blocks.push({
      id: def.id,
      color: def.color,
      cell: [sb.cell[0], sb.cell[1]],
      type: def.type,
      linkGroup: def.linkGroup,
      placed: sb.placed === true,
    });
  }

  const slots: Slot[] = [];
  for (let i = 0; i < level.slots.length; i++) {
    const def = level.slots[i];
    const ss = snapSlotMap.get(def.id)!;
    slots.push({
      id: def.id,
      cell: [def.cell[0], def.cell[1]],
      accepts: def.accepts,
      filled: ss.filled === true,
    });
  }

  const topology = evaluateTopology(level.threads, blocks);

  const restored: GameState = {
    level,
    blocks,
    slots,
    revealedGhosts: snap.revealedGhosts.slice(),
    strands: topology.strands,
    knots: topology.knots,
    steps: snap.steps,
    undoCount: snap.undoCount,
    undoStack: snap.undoSnapshots.slice(-MAX_PERSISTED_UNDO),
    won: false,
    startTimeMs: nowMs - Math.max(0, snap.elapsedMs),
  };
  restored.won = checkWin(restored);
  return restored;
}

export function clearSaveData(storage: KeyValueStorage): SaveData {
  try {
    storage.removeItem(SAVE_KEY);
  } catch {
    // Ignore remove error
  }
  return createDefaultSaveData();
}

export class SaveStorage {
  private readonly storage: KeyValueStorage;

  constructor(storage?: KeyValueStorage) {
    this.storage = storage !== undefined ? storage : detectStorageBackend();
  }

  load(): SaveData {
    return loadSaveData(this.storage);
  }

  save(data: SaveData): boolean {
    return saveSaveData(this.storage, data);
  }

  clear(): SaveData {
    return clearSaveData(this.storage);
  }

  getBackend(): KeyValueStorage {
    return this.storage;
  }
}
