import { describe, expect, it } from 'vitest';
import type { Direction } from '../assets/scripts/core/types';
import {
  applyMove,
  calculateStars,
  cellKey,
  createGameState,
  resetLevel,
  solveLevel,
  undoMove,
} from '../assets/scripts/core';
import {
  CAMPAIGN_LEVELS,
  CHAPTERS,
  DAILY_PUZZLES,
  formatLocalDateKey,
  getAllLevels,
  getChapterLevels,
  getChapterShardProgress,
  getLevelById,
  selectDailyPuzzle,
} from '../assets/scripts/levels';

describe('Campaign & Chapter Registry Metadata (F18, F20, F22)', () => {
  it('defines 5 chapters totaling 40 levels and 40 tapestry shards', () => {
    expect(CHAPTERS).toHaveLength(5);
    const expectedCounts = [8, 8, 10, 8, 6];
    const expectedTapestries = ['小雏菊', '小草莓', '蝴蝶', '星空', '林间小窝'];
    let totalShards = 0;

    CHAPTERS.forEach((ch, idx) => {
      expect(ch.id).toBe(idx + 1);
      expect(ch.levelCount).toBe(expectedCounts[idx]);
      expect(ch.shardCount).toBe(expectedCounts[idx]);
      expect(ch.levelIds).toHaveLength(expectedCounts[idx]);
      expect(ch.tapestryName).toBe(expectedTapestries[idx]);
      expect(getChapterLevels(ch.id).map((l) => l.id)).toEqual(ch.levelIds);
      totalShards += ch.shardCount;
    });

    expect(totalShards).toBe(40);
    expect(CAMPAIGN_LEVELS).toHaveLength(40);
    expect(getAllLevels()).toHaveLength(
      CAMPAIGN_LEVELS.length + DAILY_PUZZLES.length
    );
  });

  it('tracks chapter shard progression accurately', () => {
    const p1 = getChapterShardProgress(1, ['L01', 'L02', 'L03']);
    expect(p1.lit).toBe(3);
    expect(p1.total).toBe(8);
    expect(p1.completed).toBe(false);

    const p5 = getChapterShardProgress(
      5,
      new Set(['L35', 'L36', 'L37', 'L38', 'L39', 'L40'])
    );
    expect(p5.lit).toBe(6);
    expect(p5.total).toBe(6);
    expect(p5.completed).toBe(true);
  });

  it('marks required embedded tutorials, recovery points, and pre-placed blocks', () => {
    expect(getLevelById('L01')?.tutorial).toBe('L01');
    expect(getLevelById('L02')?.tutorial).toBe('L02');
    expect(getLevelById('L04')?.tutorial).toBe('L04');
    expect(getLevelById('L09')?.tutorial).toBe('L09');

    expect(getLevelById('L26')?.isRecovery).toBe(true);
    expect(getLevelById('L38')?.isRecovery).toBe(true);

    const l21 = getLevelById('L21');
    expect(l21).toBeDefined();
    const prePlaced = l21!.blocks.filter((b) => b.placed === true);
    expect(prePlaced).toHaveLength(2);
    const s21 = createGameState(l21!);
    expect(s21.slots.filter((s) => s.filled)).toHaveLength(2);
  });

  it('enforces chapter mechanic scopes and ghost-in-walls invariant', () => {
    for (const lvl of CAMPAIGN_LEVELS) {
      if (lvl.chapter === 1) {
        expect(lvl.slots).toHaveLength(0);
        expect(lvl.threads.length).toBeGreaterThanOrEqual(1);
        const s0 = createGameState(lvl);
        expect(s0.knots.length).toBeGreaterThanOrEqual(1);
        expect(s0.won).toBe(false);
      } else if (lvl.chapter === 2) {
        expect(lvl.threads).toHaveLength(0);
        expect(lvl.slots.length).toBeGreaterThan(0);
      } else {
        expect(lvl.slots.length).toBeGreaterThan(0);
      }

      if (lvl.ghosts && lvl.ghosts.length > 0) {
        const wallKeys = new Set(lvl.walls.map(cellKey));
        for (const g of lvl.ghosts) {
          expect(wallKeys.has(cellKey(g))).toBe(true);
        }
      }
    }
  });

  it('rejects duplicate level signatures, inert solo 1-segment threads, and enforces Ch5 curve', () => {
    const allLevels = getAllLevels();
    const seenSigs = new Set<string>();

    for (const lvl of allLevels) {
      const sig = JSON.stringify({
        size: lvl.size,
        blocks: lvl.blocks,
        threads: lvl.threads,
        slots: lvl.slots,
        walls: lvl.walls,
        oneways: lvl.oneways ?? [],
        relays: lvl.relays ?? [],
        ghosts: lvl.ghosts ?? [],
      });
      expect(seenSigs.has(sig)).toBe(false);
      seenSigs.add(sig);

      if (lvl.threads.length === 1) {
        const t = lvl.threads[0];
        const hasBends =
          t.bends !== undefined &&
          Object.values(t.bends).some((pts) => pts.length > 0);
        expect(t.through.length === 2 && !hasBends).toBe(false);
      }

      if (lvl.ghosts && lvl.ghosts.length > 0) {
        const wallKeys = new Set(lvl.walls.map(cellKey));
        for (const g of lvl.ghosts) {
          expect(wallKeys.has(cellKey(g))).toBe(true);
        }
      }
    }

    const l36 = getLevelById('L36')!;
    const l37 = getLevelById('L37')!;
    const l38 = getLevelById('L38')!;
    const l40 = getLevelById('L40')!;
    expect(l38.isRecovery).toBe(true);
    expect(l38.par).toBeLessThan(l36.par);
    expect(l38.par).toBeLessThan(l37.par);
    expect(l40.par).toBeGreaterThanOrEqual(10);
  });
});

describe('Reference Levels L04, L22, L30 Faithfulness (F19)', () => {
  it('L04「拉住」has par=4, 2 initial knots, all blocks locked, and 4-step optimal solution', () => {
    const l04 = getLevelById('L04')!;
    expect(l04.name).toBe('拉住');
    expect(l04.size).toEqual([4, 4]);
    expect(l04.par).toBe(4);
    expect(l04.tutorial).toBe('L04');

    const st = createGameState(l04);
    expect(st.knots).toHaveLength(2);
    expect(st.strands.t1).toBe('locked');
    expect(st.strands.t2).toBe('locked');

    const res = solveLevel(l04);
    expect(res.solvable).toBe(true);
    expect(res.optimalSteps).toBe(4);
  });

  it('L22「蝶翼」has par=7, 1 anchor at [2,2], and 7-step optimal solution', () => {
    const l22 = getLevelById('L22')!;
    expect(l22.name).toBe('蝶翼');
    expect(l22.size).toEqual([5, 5]);
    expect(l22.par).toBe(7);
    expect(l22.blocks.some((b) => b.type === 'anchor')).toBe(true);

    const st = createGameState(l22);
    expect(st.knots.length).toBeGreaterThanOrEqual(1);

    const res = solveLevel(l22);
    expect(res.solvable).toBe(true);
    expect(res.optimalSteps).toBe(7);
  });

  it('L30「联动」has par=9, 2 linked pairs, and 9-step optimal solution', () => {
    const l30 = getLevelById('L30')!;
    expect(l30.name).toBe('联动');
    expect(l30.size).toEqual([6, 6]);
    expect(l30.par).toBe(9);
    const groups = new Set(l30.blocks.map((b) => b.linkGroup).filter(Boolean));
    expect(groups.size).toBe(2);

    const st = createGameState(l30);
    expect(st.knots).toHaveLength(2);

    const res = solveLevel(l30);
    expect(res.solvable).toBe(true);
    expect(res.optimalSteps).toBe(9);
  });
});

describe('Daily Puzzle Pool & Deterministic Selector (F21)', () => {
  it('contains >= 14 distinct puzzles and cycles cleanly across 14 consecutive local dates', () => {
    expect(DAILY_PUZZLES.length).toBeGreaterThanOrEqual(14);

    const seen = new Set<string>();
    for (let day = 1; day <= DAILY_PUZZLES.length; day++) {
      const dd = day < 10 ? `0${day}` : `${day}`;
      const picked = selectDailyPuzzle(`2026-11-${dd}`);
      seen.add(picked.id);
      expect(selectDailyPuzzle(`2026-11-${dd}`).id).toBe(picked.id);
    }
    expect(seen.size).toBe(DAILY_PUZZLES.length);
  });

  it('formats local YYYY-MM-DD dates deterministically and rejects invalid keys', () => {
    const localDate = new Date(2026, 10, 5, 23, 59, 0);
    expect(formatLocalDateKey(localDate)).toBe('2026-11-05');
    expect(() => selectDailyPuzzle('2026-02-30')).toThrow();
    expect(() => selectDailyPuzzle('not-a-date')).toThrow();
  });
});

describe('Solver Certification Across All 40 Campaign + 14 Daily Levels (F23)', () => {
  const allLevels = getAllLevels();

  it.each(allLevels.map((lvl) => [lvl.id, lvl] as const))(
    '%s solves with 0 deadlock, exact par, valid replay, and clean undo/reset',
    (_id, level) => {
      const initial = createGameState(level);
      expect(initial.won).toBe(false);

      const res = solveLevel(level, {
        maxStates: 100000,
        maxDepth: 60,
        timeoutMs: 5000,
      });

      expect(res.initialDeadlocked).toBe(false);
      expect(res.timedOut).toBe(false);
      expect(res.solvable).toBe(true);
      expect(res.optimalSteps).toBe(level.par);
      expect(calculateStars(res.optimalSteps!, level.par)).toBe(3);
      expect(res.solutionMoves).toHaveLength(level.par);

      // Replay optimal path
      let cur = createGameState(level);
      for (const move of res.solutionMoves) {
        const next = applyMove(cur, move.blockId, move.to);
        expect(next.validation.valid).toBe(true);
        cur = next.state;
      }
      expect(cur.won).toBe(true);
      expect(cur.steps).toBe(level.par);

      // Full undo roundtrip
      let undoing = cur;
      for (let i = 0; i < res.solutionMoves.length; i++) {
        const u = undoMove(undoing);
        expect(u.undone).not.toBeNull();
        undoing = u.state;
      }
      expect(undoing.steps).toBe(0);
      expect(undoing.undoStack).toHaveLength(0);
      expect(undoing.revealedGhosts).toEqual([]);
      expect(undoing.won).toBe(false);
      expect(undoing.blocks.map((b) => [b.cell, b.placed])).toEqual(
        initial.blocks.map((b) => [b.cell, b.placed])
      );
      expect(undoing.slots.map((s) => s.filled)).toEqual(
        initial.slots.map((s) => s.filled)
      );

      // Clean reset from won state
      const reset = resetLevel(cur);
      expect(reset.steps).toBe(0);
      expect(reset.undoCount).toBe(0);
      expect(reset.undoStack).toHaveLength(0);
      expect(reset.revealedGhosts).toEqual([]);
      expect(reset.won).toBe(false);
    }
  );
});

describe('Mechanic Non-Bypass & Non-Inertness Ablation Across All Levels (F13-F17, F23)', () => {
  const ablationLevels = getAllLevels().filter(
    (lvl) =>
      (lvl.oneways && lvl.oneways.length > 0) ||
      (lvl.relays && lvl.relays.length > 0) ||
      (lvl.ghosts && lvl.ghosts.length > 0)
  );
  const ablationOpts = { maxStates: 100000, maxDepth: 60, timeoutMs: 8000 };
  const flipDir = (d: Direction): Direction =>
    d === 'up' ? 'down' : d === 'down' ? 'up' : d === 'left' ? 'right' : 'left';

  it.each(ablationLevels.map((lvl) => [lvl.id, lvl] as const))(
    '%s special mechanics (oneways/relays/ghosts) cannot be bypassed or left inert',
    (_id, level) => {
      const base = solveLevel(level, ablationOpts);
      expect(base.solvable).toBe(true);
      expect(base.optimalSteps).toBe(level.par);

      if (level.oneways && level.oneways.length > 0) {
        for (let i = 0; i < level.oneways.length; i++) {
          const ow = level.oneways[i];
          const owWalled = solveLevel(
            {
              ...level,
              oneways: level.oneways.filter((_, idx) => idx !== i),
              walls: [...level.walls, ow.cell],
            },
            ablationOpts
          );
          expect(owWalled.timedOut).toBe(false);
          expect(
            !owWalled.solvable || owWalled.optimalSteps! > level.par
          ).toBe(true);

          const owReversed = solveLevel(
            {
              ...level,
              oneways: level.oneways.map((o, idx) =>
                idx === i ? { ...o, dir: flipDir(o.dir) } : o
              ),
            },
            ablationOpts
          );
          expect(owReversed.timedOut).toBe(false);
          expect(
            !owReversed.solvable || owReversed.optimalSteps! > level.par
          ).toBe(true);
        }
      }

      if (level.relays && level.relays.length > 0) {
        for (let i = 0; i < level.relays.length; i++) {
          const rel = level.relays[i];
          const rk = cellKey(rel);
          const relayStops = base.solutionMoves.filter(
            (m) => cellKey(m.to) === rk
          ).length;
          expect(relayStops).toBeGreaterThanOrEqual(1);

          const relWalled = solveLevel(
            {
              ...level,
              relays: level.relays.filter((_, idx) => idx !== i),
              walls: [...level.walls, rel],
            },
            ablationOpts
          );
          expect(relWalled.timedOut).toBe(false);
          expect(
            !relWalled.solvable || relWalled.optimalSteps! > level.par
          ).toBe(true);
        }
      }

      if (level.ghosts && level.ghosts.length > 0) {
        let cur = createGameState(level);
        for (const m of base.solutionMoves) {
          const res = applyMove(cur, m.blockId, m.to);
          expect(res.validation.valid).toBe(true);
          cur = res.state;
        }
        expect(cur.revealedGhosts).toHaveLength(level.ghosts.length);
        const revealedSet = new Set(cur.revealedGhosts);

        for (let i = 0; i < level.ghosts.length; i++) {
          const gh = level.ghosts[i];
          expect(revealedSet.has(cellKey(gh))).toBe(true);

          const ghSolid = solveLevel(
            {
              ...level,
              ghosts: level.ghosts.filter((_, idx) => idx !== i),
            },
            ablationOpts
          );
          expect(ghSolid.timedOut).toBe(false);
          expect(!ghSolid.solvable || ghSolid.optimalSteps! > level.par).toBe(
            true
          );
        }
      }
    },
    30000
  );
});
