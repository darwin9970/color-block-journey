import { describe, expect, it } from 'vitest';
import { calculateStars } from '../assets/scripts/core/rules';
import {
  applyMove,
  createGameState,
  createTelemetryQueue,
  resetLevel,
  undoMove,
} from '../assets/scripts/core/state';
import {
  clearSaveData,
  createDefaultSaveData,
  createMemoryStorage,
  detectStorageBackend,
  loadSaveData,
  restoreGameStateFromSnapshot,
  SAVE_KEY,
  saveSaveData,
  SaveStorage,
  snapshotGameState,
} from '../assets/scripts/core/storage';
import { LevelFile } from '../assets/scripts/core/types';

function makeMixedLevel(): LevelFile {
  return {
    id: 'L_undo',
    chapter: 4,
    index: 1,
    name: 'UndoTest',
    size: [5, 5],
    par: 4,
    blocks: [
      { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
      { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      { id: 'b3', color: 'butter', cell: [0, 3], type: 'normal' },
    ],
    threads: [],
    slots: [
      { id: 's1', cell: [0, 1], accepts: 'pink' },
      { id: 's2', cell: [1, 1], accepts: 'mint' },
      { id: 's3', cell: [4, 3], accepts: 'butter' },
    ],
    walls: [
      [1, 3],
      [2, 3],
    ],
    ghosts: [
      [1, 3],
      [2, 3],
    ],
  };
}

describe('undo, reset, storage adapter, snapshots & telemetry (F04, F05, F12, F39, E15)', () => {
  it('E15: undoMove reverses basic move, linked group move, slot placement, won flag, and ghost reveals selectively', () => {
    const lvl = makeMixedLevel();
    const s0 = createGameState(lvl, 1000);

    // Move 1: b3 passes ghost [1,3] only -> reveals [1,3]
    const s1 = applyMove(s0, 'b3', [1, 3]).state;
    expect(s1.revealedGhosts).toEqual(['1,3']);
    expect(s1.steps).toBe(1);

    // Move 2: b3 passes ghost [2,3] to [3,3] -> reveals [2,3]
    const s2 = applyMove(s1, 'b3', [3, 3]).state;
    expect(s2.revealedGhosts).toEqual(['1,3', '2,3']);
    expect(s2.steps).toBe(2);

    // Move 3: b3 places into slot s3 at [4,3]
    const s3 = applyMove(s2, 'b3', [4, 3]).state;
    expect(s3.blocks[2].placed).toBe(true);
    expect(s3.slots[2].filled).toBe(true);
    expect(s3.steps).toBe(3);

    // Move 4: linked pair l1+l2 simultaneously place into s1+s2 -> won = true
    const s4 = applyMove(s3, 'l1', [0, 1]).state;
    expect(s4.won).toBe(true);
    expect(s4.steps).toBe(4);

    // Undo move 4 -> unplaces both l1 & l2, won reverts to false
    const u1 = undoMove(s4);
    expect(u1.undone?.blockId).toBe('l1');
    expect(u1.state.won).toBe(false);
    expect(u1.state.blocks[0].cell).toEqual([0, 0]);
    expect(u1.state.blocks[0].placed).toBe(false);
    expect(u1.state.blocks[1].cell).toEqual([1, 0]);
    expect(u1.state.blocks[1].placed).toBe(false);
    expect(u1.state.slots[0].filled).toBe(false);
    expect(u1.state.slots[1].filled).toBe(false);
    expect(u1.state.steps).toBe(3);
    expect(u1.state.undoCount).toBe(1);

    // Undo move 3 -> unplaces b3 & s3
    const u2 = undoMove(u1.state).state;
    expect(u2.blocks[2].placed).toBe(false);
    expect(u2.slots[2].filled).toBe(false);
    expect(u2.revealedGhosts).toEqual(['1,3', '2,3']);

    // Undo move 2 -> hides [2,3] while keeping [1,3] revealed
    const u3 = undoMove(u2).state;
    expect(u3.revealedGhosts).toEqual(['1,3']);
    expect(u3.blocks[2].cell).toEqual([1, 3]);
    expect(u3.steps).toBe(1);
    expect(u3.undoCount).toBe(3);

    // Undo move 1 -> hides [1,3], back to initial cell [0,3]
    const u4 = undoMove(u3).state;
    expect(u4.revealedGhosts).toEqual([]);
    expect(u4.blocks[2].cell).toEqual([0, 3]);
    expect(u4.steps).toBe(0);
    expect(u4.undoCount).toBe(4);

    // Undo on empty stack is a safe no-op
    const uEmpty = undoMove(u4);
    expect(uEmpty.undone).toBeNull();
    expect(uEmpty.state.steps).toBe(0);
    expect(uEmpty.state.undoCount).toBe(4);

    // undoCount never penalizes star rating
    expect(calculateStars(u4.steps, lvl.par)).toBe(3);
  });

  it('supports unlimited undo (>3 moves) in memory and instant resetLevel', () => {
    const lvl = makeMixedLevel();
    let s = createGameState(lvl, 1000);
    s = applyMove(s, 'b3', [1, 3]).state;
    s = applyMove(s, 'b3', [2, 3]).state;
    s = applyMove(s, 'b3', [3, 3]).state;
    s = applyMove(s, 'b3', [0, 3]).state;
    s = applyMove(s, 'b3', [1, 3]).state;
    expect(s.undoStack).toHaveLength(5);

    for (let i = 0; i < 5; i++) {
      s = undoMove(s).state;
    }
    expect(s.steps).toBe(0);
    expect(s.undoCount).toBe(5);
    expect(s.blocks[2].cell).toEqual([0, 3]);

    const sDirty = applyMove(s, 'b3', [2, 3]).state;
    const sReset = resetLevel(sDirty, 5000);
    expect(sReset.steps).toBe(0);
    expect(sReset.undoCount).toBe(0);
    expect(sReset.undoStack).toHaveLength(0);
    expect(sReset.revealedGhosts).toEqual([]);
    expect(sReset.startTimeMs).toBe(5000);
  });

  it('F04: StorageAdapter detects wx, tt, localStorage, and memory fallback cleanly', () => {
    // 1. Memory fallback
    const memBackend = detectStorageBackend({});
    memBackend.setItem('k', 'v');
    expect(memBackend.getItem('k')).toBe('v');

    // 2. wx mock
    const wxStore = new Map<string, string>();
    const wxBackend = detectStorageBackend({
      wx: {
        getStorageSync: (k) => wxStore.get(k) ?? '',
        setStorageSync: (k, v) => wxStore.set(k, v),
        removeStorageSync: (k) => wxStore.delete(k),
      },
    });
    expect(wxBackend.getItem('missing')).toBeNull();
    wxBackend.setItem('a', '1');
    expect(wxBackend.getItem('a')).toBe('1');
    wxBackend.removeItem('a');
    expect(wxBackend.getItem('a')).toBeNull();

    // 3. tt mock
    const ttStore = new Map<string, string>();
    const ttBackend = detectStorageBackend({
      tt: {
        getStorageSync: (k) => ttStore.get(k) ?? '',
        setStorageSync: (k, v) => ttStore.set(k, v),
        removeStorageSync: (k) => ttStore.delete(k),
      },
    });
    ttBackend.setItem('b', '2');
    expect(ttBackend.getItem('b')).toBe('2');

    // 4. localStorage mock
    const lsStore = new Map<string, string>();
    const lsBackend = detectStorageBackend({
      localStorage: {
        getItem: (k) => lsStore.get(k) ?? null,
        setItem: (k, v) => lsStore.set(k, v),
        removeItem: (k) => lsStore.delete(k),
      },
    });
    lsBackend.setItem('c', '3');
    expect(lsBackend.getItem('c')).toBe('3');
  });

  it('persists at most 3 undo snapshots, restores state accurately, and recovers from corrupt data', () => {
    const lvl = makeMixedLevel();
    let s = createGameState(lvl, 1000);
    s = applyMove(s, 'b3', [1, 3]).state;
    s = applyMove(s, 'b3', [2, 3]).state;
    s = applyMove(s, 'b3', [3, 3]).state;
    s = applyMove(s, 'b3', [4, 3]).state; // 4th move

    const snap = snapshotGameState(s, false, 4500);
    expect(snap.undoSnapshots).toHaveLength(3); // latest 3 moves only
    expect(snap.undoSnapshots[0].from).toEqual([1, 3]);
    expect(snap.undoSnapshots[2].to).toEqual([4, 3]);

    const storage = createMemoryStorage();
    const save = createDefaultSaveData();
    save.activeLevel = snap;
    save.levels[lvl.id] = { completed: true, bestStars: 3, bestSteps: 4 };
    save.settings.colorblindMode = true;
    expect(saveSaveData(storage, save)).toBe(true);

    const loaded = loadSaveData(storage);
    expect(loaded.settings.colorblindMode).toBe(true);
    expect(loaded.levels[lvl.id]).toEqual({
      completed: true,
      bestStars: 3,
      bestSteps: 4,
    });
    expect(loaded.activeLevel?.undoSnapshots).toHaveLength(3);

    const restored = restoreGameStateFromSnapshot(
      lvl,
      loaded.activeLevel!,
      9000
    );
    expect(restored.steps).toBe(4);
    expect(restored.blocks[2].placed).toBe(true);
    expect(restored.slots[2].filled).toBe(true);
    expect(restored.revealedGhosts).toEqual(['1,3', '2,3']);

    // Corrupt JSON recovery
    storage.setItem(SAVE_KEY, '{not-valid-json');
    expect(loadSaveData(storage)).toEqual(createDefaultSaveData());

    // Malformed activeLevel recovery
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        highestUnlockedLevel: -5,
        activeLevel: { levelId: 'L_undo', blocks: 'corrupt', slots: [] },
      })
    );
    const sanitized = loadSaveData(storage);
    expect(sanitized.highestUnlockedLevel).toBe(1);
    expect(sanitized.activeLevel).toBeNull();

    // Clear resets storage
    const wrapper = new SaveStorage(storage);
    expect(wrapper.clear()).toEqual(createDefaultSaveData());
    expect(storage.getItem(SAVE_KEY)).toBeNull();
  });

  it('F39: telemetry ring buffer records all 5 event types and bounds capacity', () => {
    const q = createTelemetryQueue(5);
    q.push({ type: 'level_start', timestamp: 1, levelId: 'L01' });
    q.push({ type: 'knot_created', timestamp: 2, levelId: 'L01', knotCount: 2 });
    q.push({ type: 'hint_click', timestamp: 3, levelId: 'L01', steps: 1 });
    q.push({
      type: 'level_quit',
      timestamp: 4,
      levelId: 'L01',
      steps: 1,
      remaining_slots: 0,
    });
    q.push({
      type: 'level_finish',
      timestamp: 5,
      levelId: 'L01',
      steps: 2,
      par: 2,
      undo_count: 0,
      duration: 1200,
    });
    expect(q.size()).toBe(5);

    // Overflow evicts oldest event
    q.push({ type: 'level_start', timestamp: 6, levelId: 'L02' });
    expect(q.size()).toBe(5);
    const events = q.getEvents();
    expect(events[0].type).toBe('knot_created');
    expect(events[4]).toEqual({
      type: 'level_start',
      timestamp: 6,
      levelId: 'L02',
    });

    q.clear();
    expect(q.size()).toBe(0);
  });

  it('saveSaveData returns false when wx/tt/localStorage write throws and detectStorageBackend survives SecurityError getter', () => {
    const wxThrowing = detectStorageBackend({
      wx: {
        getStorageSync: () => '',
        setStorageSync: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(saveSaveData(wxThrowing, createDefaultSaveData())).toBe(false);

    const ttThrowing = detectStorageBackend({
      tt: {
        getStorageSync: () => '',
        setStorageSync: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(saveSaveData(ttThrowing, createDefaultSaveData())).toBe(false);

    const lsThrowing = detectStorageBackend({
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(saveSaveData(lsThrowing, createDefaultSaveData())).toBe(false);

    const blockedEnv = {};
    Object.defineProperty(blockedEnv, 'localStorage', {
      get() {
        throw new Error('SecurityError');
      },
    });
    const fallback = detectStorageBackend(blockedEnv);
    expect(saveSaveData(fallback, createDefaultSaveData())).toBe(true);
    expect(loadSaveData(fallback).version).toBe(1);
  });

  it('createTelemetryQueue(NaN/Infinity) stays bounded at default 200 and loadSaveData rejects fractional cell tuples', () => {
    const q = createTelemetryQueue(Number.NaN);
    for (let i = 0; i < 205; i++) {
      q.push({ type: 'level_start', timestamp: i, levelId: `L${i}` });
    }
    expect(q.size()).toBe(200);
    expect(q.getEvents()[0].timestamp).toBe(5);
    expect(q.getEvents()[199].timestamp).toBe(204);

    const qInf = createTelemetryQueue(Number.POSITIVE_INFINITY);
    for (let i = 0; i < 201; i++) {
      qInf.push({ type: 'hint_click', timestamp: i, levelId: 'L01', steps: i });
    }
    expect(qInf.size()).toBe(200);

    const storage = createMemoryStorage();
    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        activeLevel: {
          levelId: 'L_undo',
          blocks: [{ id: 'b1', cell: [1.5, 0], placed: false }],
          slots: [],
        },
      })
    );
    expect(loadSaveData(storage).activeLevel).toBeNull();

    storage.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        activeLevel: {
          levelId: 'L_undo',
          blocks: [{ id: 'b1', cell: [1, 0], placed: false }],
          slots: [],
          undoSnapshots: [
            { blockId: 'b1', from: [0.5, 0], to: [1, 0] },
            { blockId: 'b1', from: [0, 0], to: [1, 0] },
          ],
        },
      })
    );
    const loaded = loadSaveData(storage);
    expect(loaded.activeLevel?.undoSnapshots).toHaveLength(1);
    expect(loaded.activeLevel?.undoSnapshots[0].from).toEqual([0, 0]);
  });
});
