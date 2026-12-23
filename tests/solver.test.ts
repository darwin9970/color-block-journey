import { describe, expect, it } from 'vitest';
import { solveLevel } from '../assets/scripts/core/solver';
import { applyMove, createGameState } from '../assets/scripts/core/state';
import { LevelFile, SolverResult } from '../assets/scripts/core/types';

function replayAndVerify(level: LevelFile, res: SolverResult): void {
  expect(res.solvable).toBe(true);
  expect(res.initialDeadlocked).toBe(false);
  expect(res.optimalSteps).toBe(res.solutionMoves.length);
  if (res.solutionMoves.length > 0) {
    expect(res.nextHintMove).toEqual(res.solutionMoves[0]);
  }

  let state = createGameState(level);
  for (const m of res.solutionMoves) {
    const step = applyMove(state, m.blockId, m.to);
    expect(step.validation.valid).toBe(true);
    state = step.state;
  }
  expect(state.won).toBe(true);
}

describe('solver: A* optimality, mechanics compliance, deadlocks & bounds (F23)', () => {
  it('solves Ch1 untangle-only level with bends and replays to won === true', () => {
    const lvl: LevelFile = {
      id: 'L_ch1',
      chapter: 1,
      index: 1,
      name: 'BendUntangle',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'a1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'a2', color: 'pink', cell: [3, 3], type: 'normal' },
        { id: 'b1', color: 'mint', cell: [0, 3], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [3, 0], type: 'normal' },
      ],
      threads: [
        {
          id: 'ta',
          color: 'pink',
          style: 'single',
          through: ['a1', 'a2'],
          bends: { 0: [[1, 1]] },
        },
        { id: 'tb', color: 'mint', style: 'single', through: ['b1', 'b2'] },
      ],
      slots: [],
      walls: [],
    };

    const res = solveLevel(lvl);
    expect(res.optimalSteps).toBe(1);
    replayAndVerify(lvl, res);
  });

  it('solves Ch2 corridor-blocking placement level with optimal move ordering', () => {
    // 4x2 board with walls at [0,1], [2,1], [3,1]:
    // pink at [0,0], mint at [1,0]; pink slot at [3,0], mint slot at [1,1].
    // Pink cannot reach [3,0] until mint moves down into [1,1] first!
    const lvl: LevelFile = {
      id: 'L_ch2',
      chapter: 2,
      index: 1,
      name: 'CorridorOrder',
      size: [4, 2],
      par: 2,
      blocks: [
        { id: 'p', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'm', color: 'mint', cell: [1, 0], type: 'normal' },
      ],
      threads: [],
      slots: [
        { id: 'sm', cell: [1, 1], accepts: 'mint' },
        { id: 'sp', cell: [3, 0], accepts: 'pink' },
      ],
      walls: [
        [0, 1],
        [2, 1],
        [3, 1],
      ],
    };

    const res = solveLevel(lvl);
    expect(res.optimalSteps).toBe(2);
    expect(res.nextHintMove?.blockId).toBe('m');
    replayAndVerify(lvl, res);
  });

  it('solves Ch3 mixed untangle + anchor + slot level respecting Option A', () => {
    // Anchor at [2,2], pink b1 at [0,0] connected to anchor -> crosses mint [0,2]-[2,0]
    // Slots: pink at [0,3], mint at [3,0]. Both locked initially until b1 or mint untangles!
    const lvl: LevelFile = {
      id: 'L_ch3',
      chapter: 3,
      index: 1,
      name: 'AnchorUntangle',
      size: [4, 4],
      par: 3,
      blocks: [
        { id: 'anc', color: 'butter', cell: [2, 2], type: 'anchor' },
        { id: 'p', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'm', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'm_end', color: 'mint', cell: [2, 0], type: 'anchor' },
      ],
      threads: [
        { id: 'tp', color: 'pink', style: 'single', through: ['p', 'anc'] },
        { id: 'tm', color: 'mint', style: 'single', through: ['m', 'm_end'] },
      ],
      slots: [
        { id: 'sp', cell: [0, 3], accepts: 'pink' },
        { id: 'sm', cell: [3, 3], accepts: 'mint' },
      ],
      walls: [],
    };

    const res = solveLevel(lvl);
    expect(res.solvable).toBe(true);
    // p cannot enter sp in 1 step while locked? Wait: if m moves to [3,3] directly? Wait: if m moves from [0,2]->[3,3], m is LOCKED initially so m CANNOT land on sm!
    // So first move must untangle (e.g., p -> [3,2] or [1,3] or m -> non-slot), then place both -> 3 steps optimal!
    expect(res.optimalSteps).toBe(3);
    replayAndVerify(lvl, res);
  });

  it('solves Ch4/5 level exercising linked, oneway, relay, and ghost mechanics', () => {
    // 5x3 board:
    // l1 (pink) at [0,0], l2 (mint) at [0,1] linked; oneway at [1,0] dir='right'
    // ghost at [2,0] (also in walls, so passable); true wall at [1,2]
    // relay at [3,0]; pink slot at [4,0], mint slot at [4,2]
    const cleanSolvable: LevelFile = {
      id: 'L_ch5',
      chapter: 5,
      index: 1,
      name: 'CombinedMechanics',
      size: [5, 3],
      par: 4,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g' },
        { id: 'l2', color: 'mint', cell: [0, 1], type: 'linked', linkGroup: 'g' },
      ],
      threads: [],
      slots: [
        { id: 'sp', cell: [4, 0], accepts: 'pink' },
        { id: 'sm', cell: [4, 2], accepts: 'mint' },
      ],
      walls: [
        [2, 0], // ghost!
        [1, 2],
      ],
      ghosts: [[2, 0]],
      oneways: [{ cell: [1, 0], dir: 'right' }],
      relays: [[3, 0]],
    };
    const res = solveLevel(cleanSolvable);
    replayAndVerify(cleanSolvable, res);
  });

  it('detects initialDeadlocked === true and unsolvable-but-not-deadlocked levels', () => {
    const deadlocked: LevelFile = {
      id: 'L_dead',
      chapter: 2,
      index: 1,
      name: 'Deadlocked',
      size: [3, 3],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
      walls: [
        [1, 0],
        [0, 1],
        [1, 1],
      ],
    };
    const resDead = solveLevel(deadlocked);
    expect(resDead.solvable).toBe(false);
    expect(resDead.initialDeadlocked).toBe(true);
    expect(resDead.optimalSteps).toBeNull();

    // Unsolvable (slot unreachable behind wall box), yet block can still move on [0,0] <-> [1,0]
    const unsolvable: LevelFile = {
      ...deadlocked,
      walls: [
        [1, 1],
        [2, 1],
        [1, 2],
      ],
    };
    const resUnsolvable = solveLevel(unsolvable);
    expect(resUnsolvable.solvable).toBe(false);
    expect(resUnsolvable.initialDeadlocked).toBe(false);
    expect(resUnsolvable.timedOut).toBe(false);
  });

  it('respects bounded maxStates and timeoutMs cleanly without hanging', () => {
    const bigBoard: LevelFile = {
      id: 'L_bound',
      chapter: 5,
      index: 9,
      name: 'BoundTest',
      size: [8, 8],
      par: 10,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [7, 0], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [0, 7], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2'] },
      ],
      slots: [
        { id: 's1', cell: [7, 7], accepts: 'pink' },
        { id: 's2', cell: [6, 7], accepts: 'mint' },
        { id: 's3', cell: [5, 7], accepts: 'butter' },
      ],
      walls: [],
    };

    const res = solveLevel(bigBoard, { maxStates: 3 });
    expect(res.solvable).toBe(false);
    expect(res.timedOut).toBe(true);
    expect(res.exploredStates).toBeLessThanOrEqual(3);
  });
});
