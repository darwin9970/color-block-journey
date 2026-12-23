import { defineTest } from '../../helpers/registry.mjs';

function makeLevel(overrides = {}) {
  return {
    id: 'T2_SYNTH',
    chapter: 4,
    index: 99,
    name: 'Synthetic',
    size: [5, 5],
    par: 3,
    blocks: [],
    threads: [],
    slots: [],
    walls: [],
    ...overrides,
  };
}

// ============================================================================
// F13: Anchor Block (anchor) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F13-01',
  tier: 2,
  features: ['F13'],
  title: 'Anchor block rejects validateMove, validateDrop, and canSummonAnt with block_anchor',
  tags: ['core', 'bva', 'negative', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [1, 1], type: 'anchor' },
        { id: 'm1', color: 'pink', cell: [0, 0], type: 'normal' },
      ],
      slots: [
        { id: 's_lav', cell: [3, 1], accepts: 'lav' },
        { id: 's_pink', cell: [4, 4], accepts: 'pink' },
      ],
    });
    const state = core.state.createGameState(level);

    ctx.assert.equal(core.rules.isBlockFree(state, 'anchor1'), false);
    ctx.assert.equal(core.rules.canSummonAnt(state, 'anchor1'), false);

    const moveRes = core.rules.validateMove(state, 'anchor1', [2, 1]);
    ctx.assert.equal(moveRes.valid, false);
    ctx.assert.equal(moveRes.reason, 'block_anchor');
    ctx.assert.deepEqual(moveRes.blockedCell, [1, 1]);

    // Even dropping onto a same-color unfilled slot is rejected with block_anchor
    const dropRes = core.rules.validateDrop(state, 'anchor1', 3.0, 1.0, 0.4);
    ctx.assert.equal(dropRes.valid, false);
    ctx.assert.equal(dropRes.reason, 'block_anchor');

    const applied = core.state.applyMove(state, 'anchor1', [2, 1]);
    ctx.assert.equal(applied.state, state, 'applyMove on anchor must return identical state ref');
    ctx.assert.equal(applied.state.steps, 0);
  },
});

defineTest({
  id: 'T2-F13-02',
  tier: 2,
  features: ['F13'],
  title: 'Anchor block participates in yarn intersection and locks/untangles paired movable strand',
  tags: ['core', 'bva', 'anchor', 'topology'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [0, 0], type: 'anchor' },
        { id: 'm1', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'm2', color: 'mint', cell: [0, 4], type: 'normal' },
        { id: 'm3', color: 'mint', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't_anchor', color: 'pink', style: 'single', through: ['anchor1', 'm1'] },
        { id: 't_mint', color: 'mint', style: 'single', through: ['m2', 'm3'] },
      ],
      slots: [
        { id: 's_pink', cell: [0, 2], accepts: 'pink' },
      ],
    });

    const state0 = core.state.createGameState(level);
    ctx.assert.equal(state0.knots.length, 1);
    ctx.assert.equal(state0.strands.t_anchor, 'locked');
    ctx.assert.equal(state0.strands.t_mint, 'locked');
    ctx.assert.equal(core.rules.isBlockFree(state0, 'm1'), false);
    ctx.assert.equal(core.rules.canSummonAnt(state0, 'm1'), false);

    // Locked movable block cannot be placed into slot while crossed with anchor strand
    const lockedSlotDrop = core.rules.validateMove(state0, 'm1', [0, 2]);
    ctx.assert.equal(lockedSlotDrop.valid, false);
    ctx.assert.equal(lockedSlotDrop.reason, 'strand_locked');

    // Untangle by sliding m1 to [0, 1] so [0,0]->[0,1] no longer crosses [0,4]->[4,0]
    const moved = core.state.applyMove(state0, 'm1', [0, 1]);
    ctx.assert.equal(moved.validation.valid, true);
    ctx.assert.equal(moved.state.knots.length, 0);
    ctx.assert.equal(moved.state.strands.t_anchor, 'free');
    ctx.assert.equal(moved.state.strands.t_mint, 'free');
    ctx.assert.equal(core.rules.isBlockFree(moved.state, 'm1'), true);
    ctx.assert.equal(core.rules.isBlockFree(moved.state, 'anchor1'), false, 'anchor never becomes movable');
  },
});

defineTest({
  id: 'T2-F13-03',
  tier: 2,
  features: ['F13'],
  title: 'Anchor blocks Bresenham path at intermediate and destination cells',
  tags: ['core', 'bva', 'negative', 'anchor', 'bresenham'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [2, 1], type: 'anchor' },
        { id: 'm1', color: 'pink', cell: [0, 1], type: 'normal' },
      ],
    });
    const state = core.state.createGameState(level);

    // Intermediate obstruction
    const across = core.rules.validateMove(state, 'm1', [4, 1]);
    ctx.assert.equal(across.valid, false);
    ctx.assert.equal(across.reason, 'block_occupied');
    ctx.assert.deepEqual(across.blockedCell, [2, 1]);
    ctx.assert.equal(across.blockedByBlockId, 'anchor1');

    // Direct landing on anchor
    const onto = core.rules.validateMove(state, 'm1', [2, 1]);
    ctx.assert.equal(onto.valid, false);
    ctx.assert.equal(onto.reason, 'block_occupied');
    ctx.assert.deepEqual(onto.blockedCell, [2, 1]);
    ctx.assert.equal(onto.blockedByBlockId, 'anchor1');

    // Diagonal path stepping through [2,1]: [0,0] -> [4,2]
    const levelDiag = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [2, 1], type: 'anchor' },
        { id: 'm1', color: 'pink', cell: [0, 0], type: 'normal' },
      ],
    });
    const diagState = core.state.createGameState(levelDiag);
    const diagBlocked = core.rules.validateMove(diagState, 'm1', [4, 2]);
    ctx.assert.equal(diagBlocked.valid, false);
    ctx.assert.equal(diagBlocked.reason, 'block_occupied');
    ctx.assert.deepEqual(diagBlocked.blockedCell, [2, 1]);

    // Adjacent bypass [0,0] -> [4,0] succeeds
    const bypass = core.rules.validateMove(diagState, 'm1', [4, 0]);
    ctx.assert.equal(bypass.valid, true);
  },
});

defineTest({
  id: 'T2-F13-04',
  tier: 2,
  features: ['F13'],
  title: 'Multiple strands sharing an anchor endpoint do not produce false knots',
  tags: ['core', 'corner', 'anchor', 'topology'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [2, 2], type: 'anchor' },
        { id: 'a', color: 'pink', cell: [0, 2], type: 'normal' },
        { id: 'b', color: 'mint', cell: [4, 2], type: 'normal' },
        { id: 'c', color: 'sky', cell: [2, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['a', 'anchor1'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b', 'anchor1'] },
        { id: 't3', color: 'sky', style: 'single', through: ['c', 'anchor1'] },
      ],
    });
    const state = core.state.createGameState(level);

    ctx.assert.equal(state.knots.length, 0);
    ctx.assert.equal(state.strands.t1, 'free');
    ctx.assert.equal(state.strands.t2, 'free');
    ctx.assert.equal(state.strands.t3, 'free');
    ctx.assert.equal(core.rules.isBlockFree(state, 'a'), true);
    ctx.assert.equal(core.rules.isBlockFree(state, 'anchor1'), false);
  },
});

defineTest({
  id: 'T2-F13-05',
  tier: 2,
  features: ['F13'],
  title: 'Anchor position remains invariant across neighbor moves, linked groups, undo, and reset',
  tags: ['core', 'negative', 'anchor', 'state'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'anchor1', color: 'lav', cell: [2, 2], type: 'anchor', linkGroup: 'g1' },
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      ghosts: [[0, 1]],
      walls: [[0, 1]],
    });
    const s0 = core.state.createGameState(level);
    const m1 = core.state.applyMove(s0, 'l1', [0, 1]);
    ctx.assert.equal(m1.validation.valid, true);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'l1').cell, [0, 1]);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'l2').cell, [1, 1]);
    ctx.assert.deepEqual(
      m1.state.blocks.find((b) => b.id === 'anchor1').cell,
      [2, 2],
      'anchor must never be displaced even if tagged with matching linkGroup',
    );

    const u1 = core.state.undoMove(m1.state);
    ctx.assert.deepEqual(u1.state.blocks.find((b) => b.id === 'anchor1').cell, [2, 2]);
    const r1 = core.state.resetLevel(m1.state, 1234);
    ctx.assert.deepEqual(r1.blocks.find((b) => b.id === 'anchor1').cell, [2, 2]);
    ctx.assert.equal(r1.startTimeMs, 1234);
  },
});

// ============================================================================
// F14: Linked Blocks (linked) — 6 tests
// ============================================================================

defineTest({
  id: 'T2-F14-01',
  tier: 2,
  features: ['F14'],
  title: 'Linked blocks displace synchronously with exact linkedWith MoveRecord and single-step undo',
  tags: ['core', 'bva', 'linked', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [1, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [2, 1], type: 'linked', linkGroup: 'g1' },
      ],
    });
    const s0 = core.state.createGameState(level);
    const res = core.state.applyMove(s0, 'l1', [1, 3]);

    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.state.steps, 1);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [1, 3]);
    ctx.assert.deepEqual(res.state.blocks[1].cell, [2, 3]);
    ctx.assert.equal(res.moveRecord.linkedWith.length, 1);
    ctx.assert.deepEqual(res.moveRecord.linkedWith[0], {
      blockId: 'l2',
      from: [2, 1],
      to: [2, 3],
      placed: undefined,
    });

    const undone = core.state.undoMove(res.state);
    ctx.assert.equal(undone.state.steps, 0);
    ctx.assert.equal(undone.state.undoCount, 1);
    ctx.assert.deepEqual(undone.state.blocks[0].cell, [1, 1]);
    ctx.assert.deepEqual(undone.state.blocks[1].cell, [2, 1]);
  },
});

defineTest({
  id: 'T2-F14-02',
  tier: 2,
  features: ['F14'],
  title: 'Linked group rejects entire move with linked_blocked when partner hits OOB, wall, or obstacle',
  tags: ['core', 'bva', 'negative', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    // Case A: partner hits right grid boundary [5, 1] on 5x5
    const levelOob = makeLevel({
      size: [5, 5],
      blocks: [
        { id: 'l1', color: 'pink', cell: [1, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [4, 1], type: 'linked', linkGroup: 'g1' },
      ],
    });
    const sOob = core.state.createGameState(levelOob);
    const vOob = core.rules.validateMove(sOob, 'l1', [2, 1]);
    ctx.assert.equal(vOob.valid, false);
    ctx.assert.equal(vOob.reason, 'linked_blocked');
    ctx.assert.deepEqual(vOob.blockedCell, [5, 1]);
    const aOob = core.state.applyMove(sOob, 'l1', [2, 1]);
    ctx.assert.equal(aOob.state.steps, 0);
    ctx.assert.deepEqual(aOob.state.blocks[0].cell, [1, 1]);

    // Case B: partner hits wall along intermediate Bresenham cell
    const levelWall = makeLevel({
      size: [5, 5],
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      walls: [[1, 1]],
    });
    const sWall = core.state.createGameState(levelWall);
    const vWall = core.rules.validateMove(sWall, 'l1', [0, 2]);
    ctx.assert.equal(vWall.valid, false);
    ctx.assert.equal(vWall.reason, 'linked_blocked');
    ctx.assert.deepEqual(vWall.blockedCell, [1, 1]);

    // Case C: primary hits wall -> reason is wall_blocked (not linked_blocked)
    const levelPrimaryWall = makeLevel({
      size: [5, 5],
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      walls: [[0, 1]],
    });
    const vPrim = core.rules.validateMove(core.state.createGameState(levelPrimaryWall), 'l1', [0, 2]);
    ctx.assert.equal(vPrim.valid, false);
    ctx.assert.equal(vPrim.reason, 'wall_blocked');
    ctx.assert.deepEqual(vPrim.blockedCell, [0, 1]);
  },
});

defineTest({
  id: 'T2-F14-03',
  tier: 2,
  features: ['F14'],
  title: 'Distinct linkGroups remain isolated and colliding with another group yields linked_blocked',
  tags: ['core', 'negative', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      size: [6, 6],
      blocks: [
        { id: 'a1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'a2', color: 'mint', cell: [2, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'b1', color: 'butter', cell: [0, 3], type: 'linked', linkGroup: 'g2' },
        { id: 'b2', color: 'sky', cell: [3, 1], type: 'linked', linkGroup: 'g2' },
      ],
    });
    const s0 = core.state.createGameState(level);

    // Move g1 down by (0, 1): a1->[0,1], a2->[2,1]; g2 stays put
    const m1 = core.state.applyMove(s0, 'a1', [0, 1]);
    ctx.assert.equal(m1.validation.valid, true);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'a1').cell, [0, 1]);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'a2').cell, [2, 1]);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'b1').cell, [0, 3]);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'b2').cell, [3, 1]);

    // Move g1 right by (1, 0): a1->[1,1] clear, a2->[3,1] collides with b2 (g2)
    const blocked = core.rules.validateMove(m1.state, 'a1', [1, 1]);
    ctx.assert.equal(blocked.valid, false);
    ctx.assert.equal(blocked.reason, 'linked_blocked');
    ctx.assert.deepEqual(blocked.blockedCell, [3, 1]);
    ctx.assert.equal(blocked.blockedByBlockId, 'b2');
  },
});

defineTest({
  id: 'T2-F14-04',
  tier: 2,
  features: ['F14'],
  title: 'Adjacent linked blocks shifting into each other vacated cells succeed cleanly',
  tags: ['core', 'corner', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [1, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [2, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'l3', color: 'butter', cell: [3, 1], type: 'linked', linkGroup: 'g1' },
      ],
    });
    const s0 = core.state.createGameState(level);

    // Shift right by (1,0): l1 moves into l2's old cell, l2 into l3's old cell
    const right = core.state.applyMove(s0, 'l1', [2, 1]);
    ctx.assert.equal(right.validation.valid, true);
    ctx.assert.deepEqual(right.state.blocks.map((b) => b.cell), [[2, 1], [3, 1], [4, 1]]);

    // Shift left by (-2,0): l3 moves across l2 & l1's cells
    const left = core.state.applyMove(right.state, 'l3', [2, 1]);
    ctx.assert.equal(left.validation.valid, true);
    ctx.assert.deepEqual(left.state.blocks.map((b) => b.cell), [[0, 1], [1, 1], [2, 1]]);
  },
});

defineTest({
  id: 'T2-F14-05',
  tier: 2,
  features: ['F14'],
  title: 'Linked simultaneous dual slot placement vs partial wrong-color or locked strand rejection',
  tags: ['core', 'bva', 'negative', 'linked', 'slots'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    // Wrong-color partner slot rejects entire move
    const levelBad = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      slots: [
        { id: 's_pink', cell: [0, 2], accepts: 'pink' },
        { id: 's_lav', cell: [1, 2], accepts: 'lav' },
      ],
    });
    const sBad = core.state.createGameState(levelBad);
    const vBad = core.rules.validateMove(sBad, 'l1', [0, 2]);
    ctx.assert.equal(vBad.valid, false);
    ctx.assert.equal(vBad.reason, 'linked_blocked');
    ctx.assert.deepEqual(vBad.blockedCell, [1, 2]);

    // Locked partner strand rejects dual placement with linked_blocked
    const levelLockedPartner = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'c1', color: 'sky', cell: [0, 4], type: 'normal' },
        { id: 'c2', color: 'sky', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't_l2', color: 'mint', style: 'single', through: ['l2', 'c1'] },
        { id: 't_cross', color: 'sky', style: 'single', through: ['c2', 'c1'], bends: { 0: [[0, 1]] } },
      ],
      slots: [
        { id: 's_pink', cell: [0, 2], accepts: 'pink' },
        { id: 's_mint', cell: [1, 2], accepts: 'mint' },
      ],
    });
    const sLock = core.state.createGameState(levelLockedPartner);
    ctx.assert.assert(sLock.knots.length > 0, 'Expected crossing threads on levelLockedPartner');
    ctx.assert.equal(sLock.strands.t_l2, 'locked');
    const vLock = core.rules.validateMove(sLock, 'l1', [0, 2]);
    ctx.assert.equal(vLock.valid, false);
    ctx.assert.equal(vLock.reason, 'linked_blocked');

    // Matching dual slot placement succeeds, wins, and undo un-places both
    const levelGood = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      slots: [
        { id: 's_pink', cell: [0, 2], accepts: 'pink' },
        { id: 's_mint', cell: [1, 2], accepts: 'mint' },
      ],
    });
    const sGood0 = core.state.createGameState(levelGood);
    const mWin = core.state.applyMove(sGood0, 'l1', [0, 2]);
    ctx.assert.equal(mWin.validation.valid, true);
    ctx.assert.equal(mWin.state.won, true);
    ctx.assert.equal(mWin.state.blocks.every((b) => b.placed === true), true);
    ctx.assert.equal(mWin.state.slots.every((s) => s.filled === true), true);
    ctx.assert.equal(mWin.moveRecord.placed.slotId, 's_pink');
    ctx.assert.deepEqual(mWin.moveRecord.linkedWith[0].placed, { slotId: 's_mint' });

    const undone = core.state.undoMove(mWin.state);
    ctx.assert.equal(undone.state.won, false);
    ctx.assert.equal(undone.state.blocks.every((b) => b.placed === false), true);
    ctx.assert.equal(undone.state.slots.every((s) => s.filled === false), true);
  },
});

defineTest({
  id: 'T2-F14-06',
  tier: 2,
  features: ['F14'],
  title: 'Already-placed member of linkGroup stays fixed and acts as static obstacle for partner',
  tags: ['core', 'corner', 'negative', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [2, 2], type: 'linked', linkGroup: 'g1', placed: true },
        { id: 'l2', color: 'mint', cell: [0, 2], type: 'linked', linkGroup: 'g1' },
      ],
      slots: [
        { id: 's_pink', cell: [2, 2], accepts: 'pink' },
        { id: 's_mint', cell: [4, 4], accepts: 'mint' },
      ],
    });
    const s0 = core.state.createGameState(level);
    ctx.assert.equal(s0.slots[0].filled, true);

    // Moving l2 onto [0, 4] moves ONLY l2 (l1 is placed and excluded from movingBlocks)
    const m1 = core.state.applyMove(s0, 'l2', [0, 4]);
    ctx.assert.equal(m1.validation.valid, true);
    ctx.assert.equal(m1.validation.linkedMoves, undefined);
    ctx.assert.equal(m1.moveRecord.linkedWith, undefined);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'l1').cell, [2, 2]);
    ctx.assert.deepEqual(m1.state.blocks.find((b) => b.id === 'l2').cell, [0, 4]);

    // Sliding l2 through l1's cell [2, 2] is blocked by staticOccupied
    const blocked = core.rules.validateMove(s0, 'l2', [4, 2]);
    ctx.assert.equal(blocked.valid, false);
    ctx.assert.equal(blocked.reason, 'block_occupied');
    ctx.assert.deepEqual(blocked.blockedCell, [2, 2]);
    ctx.assert.equal(blocked.blockedByBlockId, 'l1');
  },
});

// ============================================================================
// F15: One-Way Channel (oneway) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F15-01',
  tier: 2,
  features: ['F15'],
  title: 'One-way entry allows only exact arrow vector; reverse, perpendicular, and diagonal fail',
  tags: ['core', 'bva', 'negative', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'b_left', color: 'pink', cell: [1, 2], type: 'normal' },
        { id: 'b_right', color: 'mint', cell: [3, 2], type: 'normal' },
        { id: 'b_top', color: 'butter', cell: [2, 1], type: 'normal' },
        { id: 'b_bot', color: 'lav', cell: [2, 3], type: 'normal' },
        { id: 'b_diag', color: 'sky', cell: [1, 1], type: 'normal' },
      ],
      oneways: [{ cell: [2, 2], dir: 'right' }],
    });
    const s0 = core.state.createGameState(level);

    // Forward entry [1,2] -> [2,2] succeeds
    const ok = core.rules.validateMove(s0, 'b_left', [2, 2]);
    ctx.assert.equal(ok.valid, true);

    // Reverse, perpendicular top, perpendicular bottom, diagonal all fail with oneway_blocked at [2,2]
    for (const id of ['b_right', 'b_top', 'b_bot', 'b_diag']) {
      const res = core.rules.validateMove(s0, id, [2, 2]);
      ctx.assert.equal(res.valid, false, `Expected ${id} entry into right-oneway to fail`);
      ctx.assert.equal(res.reason, 'oneway_blocked');
      ctx.assert.deepEqual(res.blockedCell, [2, 2]);
    }
  },
});

defineTest({
  id: 'T2-F15-02',
  tier: 2,
  features: ['F15'],
  title: 'One-way exit rejects reverse dot < 0 while allowing forward and perpendicular exit',
  tags: ['core', 'bva', 'negative', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [2, 2], type: 'normal' }],
      oneways: [{ cell: [2, 2], dir: 'right' }],
    });
    const s0 = core.state.createGameState(level);

    // Reverse exit [2,2] -> [1,2] (dot = -1 < 0) blocked at [2,2]
    const revExit = core.rules.validateMove(s0, 'b1', [1, 2]);
    ctx.assert.equal(revExit.valid, false);
    ctx.assert.equal(revExit.reason, 'oneway_blocked');
    ctx.assert.deepEqual(revExit.blockedCell, [2, 2]);

    // Reverse-diagonal exit [2,2] -> [1,1] (stepDx=-1, vec=[1,0], dot=-1 < 0) blocked
    const revDiagExit = core.rules.validateMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(revDiagExit.valid, false);
    ctx.assert.equal(revDiagExit.reason, 'oneway_blocked');
    ctx.assert.deepEqual(revDiagExit.blockedCell, [2, 2]);

    // Forward exit [2,2] -> [3,2] (dot = +1) allowed
    const fwdExit = core.rules.validateMove(s0, 'b1', [3, 2]);
    ctx.assert.equal(fwdExit.valid, true);

    // Perpendicular exit [2,2] -> [2,1] (dot = 0) allowed
    const perpExit = core.rules.validateMove(s0, 'b1', [2, 1]);
    ctx.assert.equal(perpExit.valid, true);
  },
});

defineTest({
  id: 'T2-F15-03',
  tier: 2,
  features: ['F15'],
  title: 'Multi-cell slide passing through oneway succeeds along arrow and rejects reverse or cross',
  tags: ['core', 'bva', 'negative', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'b_top', color: 'pink', cell: [1, 0], type: 'normal' },
        { id: 'b_bot', color: 'mint', cell: [1, 4], type: 'normal' },
        { id: 'b_side', color: 'butter', cell: [0, 2], type: 'normal' },
      ],
      oneways: [{ cell: [1, 2], dir: 'down' }],
    });
    const s0 = core.state.createGameState(level);

    // Passing along down arrow [1,0] -> [1,3] allowed
    const along = core.rules.validateMove(s0, 'b_top', [1, 3]);
    ctx.assert.equal(along.valid, true);

    // Passing against down arrow [1,4] -> [1,1] blocked at [1,2]
    const reverse = core.rules.validateMove(s0, 'b_bot', [1, 1]);
    ctx.assert.equal(reverse.valid, false);
    ctx.assert.equal(reverse.reason, 'oneway_blocked');
    ctx.assert.deepEqual(reverse.blockedCell, [1, 2]);

    // Crossing perpendicularly [0,2] -> [3,2] blocked at [1,2]
    const cross = core.rules.validateMove(s0, 'b_side', [3, 2]);
    ctx.assert.equal(cross.valid, false);
    ctx.assert.equal(cross.reason, 'oneway_blocked');
    ctx.assert.deepEqual(cross.blockedCell, [1, 2]);
  },
});

defineTest({
  id: 'T2-F15-04',
  tier: 2,
  features: ['F15'],
  title: 'Linked group rejects entire move with linked_blocked when partner violates oneway',
  tags: ['core', 'negative', 'oneway', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [3, 2], type: 'linked', linkGroup: 'g1' },
      ],
      oneways: [{ cell: [2, 2], dir: 'right' }],
    });
    const s0 = core.state.createGameState(level);

    // Move l1 [1,0]->[0,0] pushes l2 [3,2]->[2,2] (reverse into right-oneway)
    const res = core.rules.validateMove(s0, 'l1', [0, 0]);
    ctx.assert.equal(res.valid, false);
    ctx.assert.equal(res.reason, 'linked_blocked');
    ctx.assert.deepEqual(res.blockedCell, [2, 2]);

    const applied = core.state.applyMove(s0, 'l1', [0, 0]);
    ctx.assert.equal(applied.state.steps, 0);
    ctx.assert.deepEqual(applied.state.blocks[0].cell, [1, 0]);
    ctx.assert.deepEqual(applied.state.blocks[1].cell, [3, 2]);
  },
});

defineTest({
  id: 'T2-F15-05',
  tier: 2,
  features: ['F15'],
  title: 'All 4 oneway orientations (up, down, left, right) match directionVector and enforce forward/reverse',
  tags: ['core', 'bva', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const expectedVectors = {
      up: [0, -1],
      down: [0, 1],
      left: [-1, 0],
      right: [1, 0],
    };

    for (const [dir, vec] of Object.entries(expectedVectors)) {
      ctx.assert.deepEqual(core.rules.directionVector(dir), vec);
      const owCell = [2, 2];
      const forwardFrom = [owCell[0] - vec[0], owCell[1] - vec[1]];
      const reverseFrom = [owCell[0] + vec[0], owCell[1] + vec[1]];

      const level = makeLevel({
        blocks: [
          { id: 'b_fwd', color: 'pink', cell: forwardFrom, type: 'normal' },
          { id: 'b_rev', color: 'mint', cell: reverseFrom, type: 'normal' },
        ],
        oneways: [{ cell: owCell, dir }],
      });
      const state = core.state.createGameState(level);

      const fwd = core.rules.validateMove(state, 'b_fwd', owCell);
      ctx.assert.equal(fwd.valid, true, `Forward entry for dir=${dir} should succeed`);

      const rev = core.rules.validateMove(state, 'b_rev', owCell);
      ctx.assert.equal(rev.valid, false, `Reverse entry for dir=${dir} should fail`);
      ctx.assert.equal(rev.reason, 'oneway_blocked');
      ctx.assert.deepEqual(rev.blockedCell, owCell);
    }
  },
});

// ============================================================================
// F16: Transfer Station (relay) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F16-01',
  tier: 2,
  features: ['F16'],
  title: 'Relay accepts any block color without locking or marking placed',
  tags: ['core', 'bva', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const colors = ['pink', 'mint', 'butter', 'lav', 'sky', 'cream'];

    for (let i = 0; i < colors.length; i++) {
      const color = colors[i];
      const level = makeLevel({
        blocks: [{ id: 'b1', color, cell: [0, 2], type: 'normal' }],
        relays: [[2, 2]],
      });
      const s0 = core.state.createGameState(level);
      const mIn = core.state.applyMove(s0, 'b1', [2, 2]);
      ctx.assert.equal(mIn.validation.valid, true, `Color ${color} must enter relay`);
      ctx.assert.equal(mIn.validation.targetSlotId, undefined);
      ctx.assert.equal(mIn.state.blocks[0].placed, false, `Relay must not set placed=true for ${color}`);
      ctx.assert.equal(mIn.state.steps, 1);
      ctx.assert.equal(core.rules.isBlockFree(mIn.state, 'b1'), true);

      const mOut = core.state.applyMove(mIn.state, 'b1', [4, 2]);
      ctx.assert.equal(mOut.validation.valid, true);
      ctx.assert.equal(mOut.state.steps, 2);
    }
  },
});

defineTest({
  id: 'T2-F16-02',
  tier: 2,
  features: ['F16'],
  title: 'Relay enforces capacity=1 and rejects second occupant with relay_occupied',
  tags: ['core', 'bva', 'negative', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'A', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'B', color: 'mint', cell: [0, 2], type: 'normal' },
      ],
      relays: [[2, 2]],
    });
    const s0 = core.state.createGameState(level);

    const res = core.rules.validateMove(s0, 'B', [2, 2]);
    ctx.assert.equal(res.valid, false);
    ctx.assert.equal(res.reason, 'relay_occupied');
    ctx.assert.deepEqual(res.blockedCell, [2, 2]);
    ctx.assert.equal(res.blockedByBlockId, 'A');

    // validateDrop near occupied relay also reports relay_occupied
    const drop = core.rules.validateDrop(s0, 'B', 2.1, 2.0, 0.4);
    ctx.assert.equal(drop.valid, false);
    ctx.assert.equal(drop.reason, 'relay_occupied');
  },
});

defineTest({
  id: 'T2-F16-03',
  tier: 2,
  features: ['F16'],
  title: 'Passing through occupied relay returns block_occupied; vacating relay frees capacity',
  tags: ['core', 'bva', 'negative', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'A', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'B', color: 'mint', cell: [0, 2], type: 'normal' },
      ],
      relays: [[2, 2]],
    });
    const s0 = core.state.createGameState(level);

    // Passing across occupied relay [2,2] to [4,2] returns block_occupied (not relay_occupied)
    const passThrough = core.rules.validateMove(s0, 'B', [4, 2]);
    ctx.assert.equal(passThrough.valid, false);
    ctx.assert.equal(passThrough.reason, 'block_occupied');
    ctx.assert.deepEqual(passThrough.blockedCell, [2, 2]);
    ctx.assert.equal(passThrough.blockedByBlockId, 'A');

    // Vacate relay
    const sVacated = core.state.applyMove(s0, 'A', [2, 3]);
    ctx.assert.equal(sVacated.validation.valid, true);

    // B can now stage on relay
    const sEntered = core.state.applyMove(sVacated.state, 'B', [2, 2]);
    ctx.assert.equal(sEntered.validation.valid, true);
    ctx.assert.equal(sEntered.state.blocks[1].placed, false);
  },
});

defineTest({
  id: 'T2-F16-04',
  tier: 2,
  features: ['F16'],
  title: 'Locked strand block can stage on relay for untangling while matching slot rejects with strand_locked',
  tags: ['core', 'corner', 'relay', 'locked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'p2', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'm1', color: 'mint', cell: [0, 4], type: 'normal' },
        { id: 'm2', color: 'mint', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't_pink', color: 'pink', style: 'single', through: ['p1', 'p2'] },
        { id: 't_mint', color: 'mint', style: 'single', through: ['m1', 'm2'] },
      ],
      relays: [[0, 2]],
      slots: [{ id: 's_pink', cell: [0, 3], accepts: 'pink' }],
    });
    const s0 = core.state.createGameState(level);
    ctx.assert.equal(s0.strands.t_pink, 'locked');

    // Slot rejects locked block
    const toSlot = core.rules.validateMove(s0, 'p1', [0, 3]);
    ctx.assert.equal(toSlot.valid, false);
    ctx.assert.equal(toSlot.reason, 'strand_locked');

    // Relay accepts locked block
    const toRelay = core.state.applyMove(s0, 'p1', [0, 2]);
    ctx.assert.equal(toRelay.validation.valid, true);
    ctx.assert.deepEqual(toRelay.state.blocks[0].cell, [0, 2]);
    ctx.assert.equal(toRelay.state.blocks[0].placed, false);
  },
});

defineTest({
  id: 'T2-F16-05',
  tier: 2,
  features: ['F16'],
  title: 'Undo cleanly restores relay occupancy and re-enforces relay_occupied',
  tags: ['core', 'bva', 'relay', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'A', color: 'pink', cell: [0, 2], type: 'normal' },
        { id: 'B', color: 'mint', cell: [4, 2], type: 'normal' },
      ],
      relays: [[2, 2]],
    });
    const s0 = core.state.createGameState(level);
    const s1 = core.state.applyMove(s0, 'A', [2, 2]).state;
    const s2 = core.state.applyMove(s1, 'A', [2, 4]).state;

    // Relay currently empty -> B can enter
    ctx.assert.equal(core.rules.validateMove(s2, 'B', [2, 2]).valid, true);

    // Undo A leaving relay -> A is back on relay -> B blocked with relay_occupied
    const u1 = core.state.undoMove(s2).state;
    ctx.assert.deepEqual(u1.blocks[0].cell, [2, 2]);
    const blocked = core.rules.validateMove(u1, 'B', [2, 2]);
    ctx.assert.equal(blocked.valid, false);
    ctx.assert.equal(blocked.reason, 'relay_occupied');
    ctx.assert.equal(blocked.blockedByBlockId, 'A');
  },
});

// ============================================================================
// F17: Transparent Cell (ghost) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F17-01',
  tier: 2,
  features: ['F17'],
  title: 'Unrevealed ghost overrides wall in Bresenham check and records newlyRevealedGhosts',
  tags: ['core', 'bva', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 1], type: 'normal' }],
      walls: [[2, 1], [2, 2]],
      ghosts: [[2, 1]],
    });
    const s0 = core.state.createGameState(level);
    ctx.assert.deepEqual(s0.revealedGhosts, []);

    // Adjacent regular wall [2, 2] still blocks
    const wallRes = core.rules.validateMove(s0, 'b1', [2, 2]);
    ctx.assert.equal(wallRes.valid, false);
    ctx.assert.equal(wallRes.reason, 'wall_blocked');

    // Ghost [2, 1] (also listed in walls) is passable and revealed on slide [0,1]->[3,1]
    const applied = core.state.applyMove(s0, 'b1', [3, 1]);
    ctx.assert.equal(applied.validation.valid, true);
    ctx.assert.deepEqual(applied.validation.newlyRevealedGhosts, [[2, 1]]);
    ctx.assert.deepEqual(applied.moveRecord.revealedGhosts, [[2, 1]]);
    ctx.assert.deepEqual(applied.state.revealedGhosts, ['2,1']);
  },
});

defineTest({
  id: 'T2-F17-02',
  tier: 2,
  features: ['F17'],
  title: 'Ghost reveal is idempotent on re-entry (no duplicate revealedGhosts or MoveRecord noise)',
  tags: ['core', 'bva', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 1], type: 'normal' }],
      walls: [[2, 1]],
      ghosts: [[2, 1]],
    });
    const s0 = core.state.createGameState(level);
    const m1 = core.state.applyMove(s0, 'b1', [3, 1]);
    ctx.assert.deepEqual(m1.state.revealedGhosts, ['2,1']);

    // Move back onto/across the already-revealed ghost
    const m2 = core.state.applyMove(m1.state, 'b1', [1, 1]);
    ctx.assert.equal(m2.validation.valid, true);
    ctx.assert.equal(m2.validation.newlyRevealedGhosts, undefined);
    ctx.assert.equal(m2.moveRecord.revealedGhosts, undefined);
    ctx.assert.deepEqual(m2.state.revealedGhosts, ['2,1']);
    ctx.assert.equal(m2.state.revealedGhosts.length, 1);
  },
});

defineTest({
  id: 'T2-F17-03',
  tier: 2,
  features: ['F17'],
  title: 'Undo boundary on ghost reveal: only the first-revealing move hides the ghost again',
  tags: ['core', 'bva', 'ghost', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 1], type: 'normal' }],
      walls: [[2, 1]],
      ghosts: [[2, 1]],
    });
    const s0 = core.state.createGameState(level);
    const s1 = core.state.applyMove(s0, 'b1', [3, 1]).state;
    const s2 = core.state.applyMove(s1, 'b1', [1, 1]).state;

    // Undo move 2: ghost was already revealed before move 2, so it remains revealed
    const u2 = core.state.undoMove(s2).state;
    ctx.assert.deepEqual(u2.revealedGhosts, ['2,1']);

    // Undo move 1: ghost was first revealed by move 1, so it reverts to hidden
    const u1 = core.state.undoMove(u2).state;
    ctx.assert.deepEqual(u1.revealedGhosts, []);
  },
});

defineTest({
  id: 'T2-F17-04',
  tier: 2,
  features: ['F17'],
  title: 'Multi-ghost single slide and linked group crossing distinct ghosts reveal and undo together',
  tags: ['core', 'corner', 'ghost', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [0, 3], type: 'linked', linkGroup: 'g1' },
      ],
      walls: [[1, 0], [2, 0], [2, 3]],
      ghosts: [[1, 0], [2, 0], [2, 3]],
    });
    const s0 = core.state.createGameState(level);
    const m1 = core.state.applyMove(s0, 'l1', [3, 0]);

    ctx.assert.equal(m1.validation.valid, true);
    ctx.assert.equal(m1.validation.newlyRevealedGhosts.length, 3);
    ctx.assert.includesAll(m1.state.revealedGhosts, ['1,0', '2,0', '2,3']);

    const u1 = core.state.undoMove(m1.state).state;
    ctx.assert.deepEqual(u1.revealedGhosts, []);
  },
});

defineTest({
  id: 'T2-F17-05',
  tier: 2,
  features: ['F17'],
  title: 'Ghost reveal state persists in snapshotGameState/storage roundtrip and clears on resetLevel',
  tags: ['core', 'bva', 'ghost', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 1], type: 'normal' }],
      walls: [[2, 1]],
      ghosts: [[2, 1]],
    });
    const s0 = core.state.createGameState(level, 1000);
    const s1 = core.state.applyMove(s0, 'b1', [3, 1]).state;

    const mem = core.storage.createMemoryStorage();
    const saveData = core.storage.createDefaultSaveData();
    saveData.activeLevel = core.storage.snapshotGameState(s1, false, 2500);
    ctx.assert.equal(core.storage.saveSaveData(mem, saveData), true);

    const loaded = core.storage.loadSaveData(mem);
    const restored = core.storage.restoreGameStateFromSnapshot(level, loaded.activeLevel, 5000);
    ctx.assert.deepEqual(restored.revealedGhosts, ['2,1']);
    ctx.assert.deepEqual(restored.blocks[0].cell, [3, 1]);
    ctx.assert.equal(restored.steps, 1);

    const reset = core.state.resetLevel(restored, 9000);
    ctx.assert.deepEqual(reset.revealedGhosts, []);
    ctx.assert.equal(reset.steps, 0);
    ctx.assert.equal(reset.startTimeMs, 9000);
  },
});
