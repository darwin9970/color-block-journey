import { describe, expect, it } from 'vitest';
import {
  bresenhamLine,
  calculateStars,
  canSummonAnt,
  checkWin,
  isBlockFree,
  validateDrop,
  validateMove,
} from '../assets/scripts/core/rules';
import { applyMove, createGameState } from '../assets/scripts/core/state';
import { LevelFile } from '../assets/scripts/core/types';

function baseLevel(overrides: Partial<LevelFile> = {}): LevelFile {
  return {
    id: 'test_lvl',
    chapter: 2,
    index: 1,
    name: 'Test',
    size: [5, 5],
    par: 5,
    blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
    threads: [],
    slots: [{ id: 's1', cell: [4, 4], accepts: 'pink' }],
    walls: [],
    ...overrides,
  };
}

describe('rules: Bresenham, blocking, Option A, special mechanics, drop & stars (F05-F17, E08-E14)', () => {
  it('bresenhamLine produces exact straight grid steps excluding from and including to', () => {
    expect(bresenhamLine([1, 1], [1, 1])).toEqual([]);
    expect(bresenhamLine([0, 0], [3, 0])).toEqual([
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
    expect(bresenhamLine([0, 0], [3, 3])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    // Shallow slope (dx=4, dy=1)
    expect(bresenhamLine([0, 0], [4, 1])).toEqual([
      [1, 0],
      [2, 0],
      [3, 1],
      [4, 1],
    ]);
    // Steep slope (dx=1, dy=4)
    expect(bresenhamLine([0, 0], [1, 4])).toEqual([
      [0, 1],
      [0, 2],
      [1, 3],
      [1, 4],
    ]);
  });

  it('E08: out-of-bounds and wall cells reject move with 0 steps', () => {
    const lvl = baseLevel({
      walls: [[2, 0]],
    });
    const state = createGameState(lvl);

    const oob = validateMove(state, 'b1', [-1, 0]);
    expect(oob.valid).toBe(false);
    expect(oob.reason).toBe('out_of_bounds');

    const wall = validateMove(state, 'b1', [3, 0]);
    expect(wall.valid).toBe(false);
    expect(wall.reason).toBe('wall_blocked');
    expect(wall.blockedCell).toEqual([2, 0]);

    const res = applyMove(state, 'b1', [3, 0]);
    expect(res.state.steps).toBe(0);
    expect(res.state.blocks[0].cell).toEqual([0, 0]);
  });

  it('E09: unplaced and placed blocks block movement along path and at destination', () => {
    const lvl = baseLevel({
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [0, 2], type: 'normal', placed: true },
      ],
      slots: [
        { id: 's1', cell: [4, 4], accepts: 'pink' },
        { id: 's2', cell: [0, 2], accepts: 'butter' },
      ],
    });
    const state = createGameState(lvl);
    expect(state.slots[1].filled).toBe(true);

    const hitUnplaced = validateMove(state, 'b1', [3, 0]);
    expect(hitUnplaced.valid).toBe(false);
    expect(hitUnplaced.reason).toBe('block_occupied');
    expect(hitUnplaced.blockedByBlockId).toBe('b2');

    const hitPlaced = validateMove(state, 'b1', [0, 3]);
    expect(hitPlaced.valid).toBe(false);
    expect(hitPlaced.reason).toBe('block_occupied');
    expect(hitPlaced.blockedByBlockId).toBe('b3');
  });

  it('F13: anchor blocks are immovable, block paths, and participate in yarn knots', () => {
    const lvl = baseLevel({
      blocks: [
        { id: 'anc', color: 'pink', cell: [1, 1], type: 'anchor' },
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'b3', color: 'mint', cell: [2, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'anc'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b2', 'b3'] },
      ],
    });
    const state = createGameState(lvl);
    expect(state.strands.t1).toBe('locked'); // (0,0)-(1,1) crosses (0,2)-(2,0)? Wait: crosses at (0.5,0.5)? No, (0,2)-(2,0) has x+y=2; (0,0)-(1,1) ends at (1,1) which lies on x+y=2! T-junction!
    expect(isBlockFree(state, 'anc')).toBe(false);

    const moveAnc = validateMove(state, 'anc', [2, 1]);
    expect(moveAnc.valid).toBe(false);
    expect(moveAnc.reason).toBe('block_anchor');

    const passThroughAnc = validateMove(state, 'b1', [2, 2]);
    expect(passThroughAnc.valid).toBe(false);
    expect(passThroughAnc.reason).toBe('block_occupied');
  });

  it('F14 & E12: linked blocks displace synchronously, handle vacated cells, reject partial blockage, and detach placed members', () => {
    const lvl = baseLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [1, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [2, 1], type: 'linked', linkGroup: 'g1' },
      ],
      walls: [[4, 1]],
      slots: [
        { id: 's1', cell: [1, 3], accepts: 'pink' },
        { id: 's2', cell: [2, 3], accepts: 'mint' },
      ],
    });
    const state = createGameState(lvl);

    // Moving l1 from [1,1] -> [2,1] moves l2 synchronously from [2,1] -> [3,1] (vacated-cell chain)
    const syncRes = applyMove(state, 'l1', [2, 1]);
    expect(syncRes.validation.valid).toBe(true);
    expect(syncRes.state.blocks[0].cell).toEqual([2, 1]);
    expect(syncRes.state.blocks[1].cell).toEqual([3, 1]);

    // Moving l1 from [2,1] -> [3,1] pushes l2 into wall at [4,1] -> entire group rejected
    const blockedRes = validateMove(syncRes.state, 'l1', [3, 1]);
    expect(blockedRes.valid).toBe(false);
    expect(blockedRes.reason).toBe('linked_blocked');
    expect(blockedRes.blockedCell).toEqual([4, 1]);

    // Move back to [1,1] then down to [1,3] so BOTH land on matching slots simultaneously
    const back = applyMove(syncRes.state, 'l1', [1, 1]).state;
    const bothPlace = applyMove(back, 'l1', [1, 3]);
    expect(bothPlace.validation.valid).toBe(true);
    expect(bothPlace.state.blocks[0].placed).toBe(true);
    expect(bothPlace.state.blocks[1].placed).toBe(true);
    expect(bothPlace.state.won).toBe(true);

    // Detachment check: if only l1 gets placed, l2 can still move independently afterwards
    const splitLvl = baseLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      slots: [
        { id: 's1', cell: [0, 2], accepts: 'pink' },
        { id: 's2', cell: [4, 4], accepts: 'mint' },
      ],
    });
    const s0 = createGameState(splitLvl);
    const s1 = applyMove(s0, 'l1', [0, 2]).state;
    expect(s1.blocks[0].placed).toBe(true);
    expect(s1.blocks[1].placed).toBe(false);
    expect(s1.blocks[1].cell).toEqual([1, 2]);
    // Moving l2 does not move already-placed l1
    const s2 = applyMove(s1, 'l2', [4, 4]);
    expect(s2.validation.valid).toBe(true);
    expect(s2.state.blocks[0].cell).toEqual([0, 2]);
    expect(s2.state.won).toBe(true);
  });

  it('F15 & E13: oneway allows forward entry/exit, rejects reverse/perp entry and reverse exit, allows perp exit', () => {
    const lvl = baseLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [1, 2], type: 'normal' }],
      oneways: [{ cell: [2, 2], dir: 'right' }],
      slots: [{ id: 's1', cell: [4, 4], accepts: 'pink' }],
    });
    const state = createGameState(lvl);

    // Forward entry from [1,2] -> [2,2] (and continuing to [3,2])
    const forward = applyMove(state, 'b1', [2, 2]);
    expect(forward.validation.valid).toBe(true);

    // Perpendicular exit from [2,2] -> [2,1] is allowed (dot product = 0)
    const perpExit = validateMove(forward.state, 'b1', [2, 1]);
    expect(perpExit.valid).toBe(true);

    // Reverse exit from [2,2] -> [1,2] is rejected
    const revExit = validateMove(forward.state, 'b1', [1, 2]);
    expect(revExit.valid).toBe(false);
    expect(revExit.reason).toBe('oneway_blocked');

    // Reverse entry from [3,2] -> [2,2] is rejected
    const atRight = createGameState(
      baseLevel({
        blocks: [{ id: 'b1', color: 'pink', cell: [3, 2], type: 'normal' }],
        oneways: [{ cell: [2, 2], dir: 'right' }],
      })
    );
    expect(validateMove(atRight, 'b1', [2, 2]).reason).toBe('oneway_blocked');

    // Perpendicular entry from [2,1] -> [2,2] is rejected
    const atTop = createGameState(
      baseLevel({
        blocks: [{ id: 'b1', color: 'pink', cell: [2, 1], type: 'normal' }],
        oneways: [{ cell: [2, 2], dir: 'right' }],
      })
    );
    expect(validateMove(atTop, 'b1', [2, 2]).reason).toBe('oneway_blocked');
  });

  it('F16: relay allows color-agnostic single-block staging and rejects second occupant with relay_occupied', () => {
    const lvl = baseLevel({
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 1], type: 'normal' },
      ],
      relays: [[2, 0]],
      slots: [
        { id: 's1', cell: [4, 0], accepts: 'pink' },
        { id: 's2', cell: [4, 1], accepts: 'mint' },
      ],
    });
    const s0 = createGameState(lvl);
    const s1 = applyMove(s0, 'b1', [2, 0]).state;
    expect(s1.blocks[0].placed).toBe(false); // relay does not permanently place

    const s2 = validateMove(s1, 'b2', [2, 0]);
    expect(s2.valid).toBe(false);
    expect(s2.reason).toBe('relay_occupied');

    // b1 can leave relay freely
    const s3 = applyMove(s1, 'b1', [4, 0]);
    expect(s3.validation.valid).toBe(true);
    expect(s3.state.blocks[0].placed).toBe(true);
  });

  it('F17 & E14: ghost cell is passable even if listed in walls and records newlyRevealedGhosts once', () => {
    const lvl = baseLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      walls: [[1, 0], [2, 0]],
      ghosts: [[1, 0]], // [1,0] is ghost (passable), [2,0] is true wall
    });
    const s0 = createGameState(lvl);

    const passGhost = applyMove(s0, 'b1', [1, 0]);
    expect(passGhost.validation.valid).toBe(true);
    expect(passGhost.validation.newlyRevealedGhosts).toEqual([[1, 0]]);
    expect(passGhost.state.revealedGhosts).toEqual(['1,0']);

    // Stepping into [1,0] a second time does not re-add to newlyRevealedGhosts
    const away = applyMove(passGhost.state, 'b1', [0, 0]).state;
    const revisit = applyMove(away, 'b1', [1, 0]);
    expect(revisit.validation.valid).toBe(true);
    expect(revisit.validation.newlyRevealedGhosts).toBeUndefined();
    expect(revisit.state.revealedGhosts).toEqual(['1,0']);

    // True wall [2,0] still blocks
    expect(validateMove(passGhost.state, 'b1', [2, 0]).reason).toBe('wall_blocked');
  });

  it('Option A locked vs free: locked can slide on grid & pass over unfilled slots, cannot summon ant or land on slot', () => {
    const lvl = baseLevel({
      blocks: [
        { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'p2', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'm1', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'm2', color: 'mint', cell: [2, 0], type: 'normal' },
      ],
      threads: [
        { id: 'tp', color: 'pink', style: 'single', through: ['p1', 'p2'] },
        { id: 'tm', color: 'mint', style: 'single', through: ['m1', 'm2'] },
      ],
      slots: [
        { id: 'sp', cell: [3, 2], accepts: 'pink' },
        { id: 'sm', cell: [4, 2], accepts: 'mint' },
      ],
    });
    const s0 = createGameState(lvl);
    expect(s0.strands.tp).toBe('locked');
    expect(canSummonAnt(s0, 'p2')).toBe(false);

    // Locked p2 cannot land on slot sp ([3,2])
    const landLocked = validateMove(s0, 'p2', [3, 2]);
    expect(landLocked.valid).toBe(false);
    expect(landLocked.reason).toBe('strand_locked');

    // Locked p2 CAN slide straight across unfilled slot [3,2] to empty grid cell [4,0]? Wait: [2,2]->[3,2]->[4,2] crosses sm too, let's test [2,2]->[4,2] (Wait: landing on sm would be slot check! Let's check [2,2]->[3,2] vs sliding over [3,2] to [4,2] if sm wasn't there, or moving p1 from [0,0] -> [3,0] to untangle!)
    const slideOver = createGameState(
      baseLevel({
        blocks: [
          { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
          { id: 'p2', color: 'pink', cell: [2, 2], type: 'normal' },
          { id: 'm1', color: 'mint', cell: [0, 2], type: 'normal' },
          { id: 'm2', color: 'mint', cell: [2, 0], type: 'normal' },
        ],
        threads: [
          { id: 'tp', color: 'pink', style: 'single', through: ['p1', 'p2'] },
          { id: 'tm', color: 'mint', style: 'single', through: ['m1', 'm2'] },
        ],
        slots: [{ id: 'sp', cell: [3, 2], accepts: 'pink' }],
      })
    );
    const passOverSlot = validateMove(slideOver, 'p2', [4, 2]);
    expect(passOverSlot.valid).toBe(true);

    // Untangle by sliding locked p1 from [0,0] -> [2,1] (avoids m2 at [2,0] and moves past x+y=2)
    const untangled = applyMove(slideOver, 'p1', [2, 1]);
    expect(untangled.validation.valid).toBe(true);
    expect(untangled.state.strands.tp).toBe('free');
    expect(canSummonAnt(untangled.state, 'p2')).toBe(true);

    // Now p2 can place into sp
    const placed = applyMove(untangled.state, 'p2', [3, 2]);
    expect(placed.validation.valid).toBe(true);
    expect(placed.state.won).toBe(true);
  });

  it('F10, E10, E11: validateDrop 0.4 radius and wrong-color slot rejection', () => {
    const lvl = baseLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [
        { id: 's_pink', cell: [3, 0], accepts: 'pink' },
        { id: 's_mint', cell: [0, 3], accepts: 'mint' },
      ],
    });
    const s0 = createGameState(lvl);

    expect(validateDrop(s0, 'b1', 3.4, 0).valid).toBe(true);
    expect(validateDrop(s0, 'b1', 3.39, 0).targetSlotId).toBe('s_pink');

    const tooFar = validateDrop(s0, 'b1', 3.41, 0);
    expect(tooFar.valid).toBe(false);
    expect(tooFar.reason).toBe('drop_too_far');

    const wrongColor = validateDrop(s0, 'b1', 0, 3.1);
    expect(wrongColor.valid).toBe(false);
    expect(wrongColor.reason).toBe('slot_wrong_color');
  });

  it('validateDrop accepts exact 0.4 radius at col >= 4 (IEEE-754) and normalizes -0 to +0', () => {
    const lvl = baseLevel({
      size: [8, 8],
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's5', cell: [5, 0], accepts: 'pink' }],
    });
    const s0 = createGameState(lvl);

    const exact54 = validateDrop(s0, 'b1', 5.4, 0);
    expect(exact54.valid).toBe(true);
    expect(exact54.targetSlotId).toBe('s5');
    expect(exact54.targetCell).toEqual([5, 0]);

    const overEps = validateDrop(s0, 'b1', 5.400001, 0);
    expect(overEps.valid).toBe(false);
    expect(overEps.reason).toBe('drop_too_far');

    const negZero = validateDrop(s0, 'b1', -0.1, -0.1);
    expect(Object.is(negZero.targetCell[0], 0)).toBe(true);
    expect(Object.is(negZero.targetCell[1], 0)).toBe(true);
  });

  it('validateMove ignores non-linked blocks with accidental linkGroup and rejects extreme coordinates without large allocation', () => {
    const lvl = baseLevel({
      size: [5, 5],
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'n1', color: 'butter', cell: [0, 2], type: 'normal', linkGroup: 'g1' },
        { id: 'a1', color: 'lav', cell: [3, 3], type: 'anchor', linkGroup: 'g1' },
      ],
      slots: [{ id: 's1', cell: [4, 4], accepts: 'pink' }],
    });
    const s0 = createGameState(lvl);

    const moved = applyMove(s0, 'l1', [0, 1]);
    expect(moved.validation.valid).toBe(true);
    expect(moved.state.blocks[0].cell).toEqual([0, 1]);
    expect(moved.state.blocks[1].cell).toEqual([1, 1]);
    expect(moved.state.blocks[2].cell).toEqual([0, 2]);
    expect(moved.state.blocks[3].cell).toEqual([3, 3]);

    const extreme = validateMove(s0, 'l1', [1e8, 1e8]);
    expect(extreme.valid).toBe(false);
    expect(extreme.reason).toBe('out_of_bounds');
  });

  it('F11: Ch1 untangle win vs Ch2+ slot win and star boundaries', () => {
    const ch1 = createGameState({
      id: 'L01',
      chapter: 1,
      index: 1,
      name: 'Ch1',
      size: [4, 4],
      par: 1,
      blocks: [
        { id: 'a', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'c', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'd', color: 'mint', cell: [2, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['a', 'b'] },
        { id: 't2', color: 'mint', style: 'single', through: ['c', 'd'] },
      ],
      slots: [],
      walls: [],
    });
    expect(checkWin(ch1)).toBe(false);
    const ch1Won = applyMove(ch1, 'a', [2, 1]).state;
    expect(ch1Won.won).toBe(true);

    expect(calculateStars(5, 5)).toBe(3);
    expect(calculateStars(7, 5)).toBe(3); // par + 2
    expect(calculateStars(8, 5)).toBe(2); // ceil(5 * 1.6) = 8
    expect(calculateStars(9, 5)).toBe(1);
    expect(calculateStars(6, 4)).toBe(3); // 4 + 2
    expect(calculateStars(7, 4)).toBe(2); // ceil(4 * 1.6) = 7
    expect(calculateStars(8, 4)).toBe(1);
  });
});
