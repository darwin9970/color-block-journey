import { defineTest } from '../../helpers/registry.mjs';

function makeCompletedCampaignSave(highestUnlocked) {
  const levels = {};
  for (let i = 1; i < highestUnlocked; i += 1) {
    const id = `L${String(i).padStart(2, '0')}`;
    levels[id] = { completed: true, bestStars: 3, bestSteps: 4 };
  }
  return {
    version: 1,
    hasSeenIntro: true,
    highestUnlockedLevel: highestUnlocked,
    levels,
    dailyCompletedDates: [],
    tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    settings: {
      bgmEnabled: true,
      sfxEnabled: true,
      hapticsEnabled: true,
      colorblindMode: false,
      leftHandedMode: false,
    },
    activeLevel: null,
  };
}

async function clickMainElementByText(session, patternSource, description) {
  const clicked = await session.page.evaluate((src) => {
    const re = new RegExp(src);
    const root = document.querySelector('[data-screen="main"]');
    if (!root) return false;
    const candidates = root.querySelectorAll('button, [role="button"], [data-cta], a');
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      if (re.test(el.textContent || '')) {
        el.click();
        return true;
      }
    }
    return false;
  }, patternSource);
  if (!clicked) {
    throw new Error(`Could not find visible clickable element for ${description} on main screen`);
  }
}

async function readAttr(session, selector, attr) {
  return session.page.evaluate(
    ({ sel, a }) => {
      const el = document.querySelector(sel);
      return el ? el.getAttribute(a) : null;
    },
    { sel: selector, a: attr },
  );
}

// ============================================================================
// F13: Anchor Block (anchor) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F13-01',
  tier: 1,
  features: ['F13'],
  title: 'Anchor block rejects movement with reason block_anchor and 0 steps',
  tags: ['core', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F13_01',
      chapter: 3,
      index: 1,
      name: 'anchor-immovable',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'anc', color: 'lav', cell: [2, 2], type: 'anchor' },
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    const v = core.validateMove(s0, 'anc', [2, 3]);
    ctx.assert.equal(v.valid, false);
    ctx.assert.equal(v.reason, 'block_anchor');
    ctx.assert.deepEqual(v.blockedCell, [2, 2]);

    const res = core.applyMove(s0, 'anc', [2, 3]);
    ctx.assert.equal(res.validation.valid, false);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [2, 2]);
  },
});

defineTest({
  id: 'T1-F13-02',
  tier: 1,
  features: ['F13'],
  title: 'isBlockFree and canSummonAnt always return false for anchor blocks',
  tags: ['core', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F13_02',
      chapter: 3,
      index: 1,
      name: 'anchor-no-ant',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'anc', color: 'lav', cell: [2, 2], type: 'anchor' },
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'anc'] },
      ],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    ctx.assert.equal(s0.strands.t1, 'free');
    ctx.assert.equal(core.isBlockFree(s0, 'anc'), false);
    ctx.assert.equal(core.canSummonAnt(s0, 'anc'), false);
    ctx.assert.equal(core.isBlockFree(s0, 'b1'), true);
    ctx.assert.equal(core.canSummonAnt(s0, 'b1'), true);
  },
});

defineTest({
  id: 'T1-F13-03',
  tier: 1,
  features: ['F13'],
  title: 'Anchor block blocks Bresenham movement of other blocks onto or across its cell',
  tags: ['core', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F13_03',
      chapter: 3,
      index: 1,
      name: 'anchor-blocks-path',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'anc', color: 'lav', cell: [2, 2], type: 'anchor' },
        { id: 'b1', color: 'pink', cell: [0, 2], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);

    const onto = core.validateMove(s0, 'b1', [2, 2]);
    ctx.assert.equal(onto.valid, false);
    ctx.assert.equal(onto.reason, 'block_occupied');
    ctx.assert.deepEqual(onto.blockedCell, [2, 2]);
    ctx.assert.equal(onto.blockedByBlockId, 'anc');

    const across = core.validateMove(s0, 'b1', [4, 2]);
    ctx.assert.equal(across.valid, false);
    ctx.assert.equal(across.reason, 'block_occupied');
    ctx.assert.deepEqual(across.blockedCell, [2, 2]);
    ctx.assert.equal(across.blockedByBlockId, 'anc');
  },
});

defineTest({
  id: 'T1-F13-04',
  tier: 1,
  features: ['F13'],
  title: 'Anchor block participates in yarn segments and strand intersections',
  tags: ['core', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F13_04',
      chapter: 3,
      index: 1,
      name: 'anchor-yarn-cross',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'b1', color: 'pink', cell: [1, 0], type: 'normal' },
        { id: 'anc', color: 'lav', cell: [1, 3], type: 'anchor' },
        { id: 'b2', color: 'mint', cell: [0, 1], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [2, 1], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'anc'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b2', 'b3'] },
      ],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    ctx.assert.equal(s0.knots.length, 1);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');
    ctx.assert.equal(core.isBlockFree(s0, 'b1'), false);
  },
});

defineTest({
  id: 'T1-F13-05',
  tier: 1,
  features: ['F13'],
  title: 'Thread anchored to anchor untangles to free when non-anchor endpoint moves',
  tags: ['core', 'anchor'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F13_05',
      chapter: 3,
      index: 1,
      name: 'anchor-untangle',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [1, 0], type: 'normal' },
        { id: 'anc', color: 'lav', cell: [1, 3], type: 'anchor' },
        { id: 'b2', color: 'mint', cell: [0, 1], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [2, 1], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'anc'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b2', 'b3'] },
      ],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    ctx.assert.equal(s0.strands.t1, 'locked');

    const res = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.state.knots.length, 0);
    ctx.assert.equal(res.state.strands.t1, 'free');
    ctx.assert.equal(res.state.strands.t2, 'free');
    ctx.assert.deepEqual(
      res.state.blocks.find((b) => b.id === 'anc').cell,
      [1, 3],
    );
    ctx.assert.equal(core.isBlockFree(res.state, 'b1'), true);
    ctx.assert.equal(core.isBlockFree(res.state, 'anc'), false);
    ctx.assert.equal(res.state.won, true);
  },
});

// ============================================================================
// F14: Linked Blocks (linked) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F14-01',
  tier: 1,
  features: ['F14'],
  title: 'Dragging one linked block displaces all unplaced linkGroup peers synchronously',
  tags: ['core', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F14_01',
      chapter: 4,
      index: 1,
      name: 'linked-sync',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    const res = core.applyMove(s0, 'l1', [0, 2]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.state.steps, 1);
    ctx.assert.deepEqual(res.validation.linkedMoves, [
      { blockId: 'l2', from: [1, 0], to: [1, 2] },
    ]);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [0, 2]);
    ctx.assert.deepEqual(res.state.blocks[1].cell, [1, 2]);
  },
});

defineTest({
  id: 'T1-F14-02',
  tier: 1,
  features: ['F14'],
  title: 'If a linked peer hits a wall or goes out of bounds, entire group rejects with linked_blocked',
  tags: ['core', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F14_02',
      chapter: 4,
      index: 1,
      name: 'linked-blocked',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [],
      walls: [[1, 1]],
    };
    const s0 = core.createGameState(level, 100);
    const wallBlocked = core.validateMove(s0, 'l1', [0, 2]);
    ctx.assert.equal(wallBlocked.valid, false);
    ctx.assert.equal(wallBlocked.reason, 'linked_blocked');
    ctx.assert.deepEqual(wallBlocked.blockedCell, [1, 1]);

    const oobBlocked = core.validateMove(s0, 'l1', [4, 0]);
    ctx.assert.equal(oobBlocked.valid, false);
    ctx.assert.equal(oobBlocked.reason, 'linked_blocked');
    ctx.assert.deepEqual(oobBlocked.blockedCell, [5, 0]);

    const res = core.applyMove(s0, 'l1', [0, 2]);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [0, 0]);
    ctx.assert.deepEqual(res.state.blocks[1].cell, [1, 0]);
  },
});

defineTest({
  id: 'T1-F14-03',
  tier: 1,
  features: ['F14'],
  title: 'Linked group simultaneously places multiple members into matching-color slots',
  tags: ['core', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F14_03',
      chapter: 4,
      index: 1,
      name: 'linked-dual-place',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [
        { id: 's1', cell: [0, 3], accepts: 'pink' },
        { id: 's2', cell: [1, 3], accepts: 'mint' },
      ],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    const res = core.applyMove(s0, 'l1', [0, 3]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.validation.targetSlotId, 's1');
    ctx.assert.deepEqual(res.moveRecord.placed, { slotId: 's1' });
    ctx.assert.deepEqual(res.moveRecord.linkedWith[0].placed, { slotId: 's2' });
    ctx.assert.equal(res.state.blocks[0].placed, true);
    ctx.assert.equal(res.state.blocks[1].placed, true);
    ctx.assert.equal(res.state.slots[0].filled, true);
    ctx.assert.equal(res.state.slots[1].filled, true);
    ctx.assert.equal(res.state.won, true);
  },
});

defineTest({
  id: 'T1-F14-04',
  tier: 1,
  features: ['F14'],
  title: 'undoMove atomically reverts primary and all linkedWith positions and slot fills',
  tags: ['core', 'linked', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F14_04',
      chapter: 4,
      index: 1,
      name: 'linked-undo',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [
        { id: 's1', cell: [0, 3], accepts: 'pink' },
        { id: 's2', cell: [1, 3], accepts: 'mint' },
      ],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    const s1 = core.applyMove(s0, 'l1', [0, 3]).state;
    ctx.assert.equal(s1.won, true);

    const undo = core.undoMove(s1);
    ctx.assert.notEqual(undo.undone, null);
    ctx.assert.deepEqual(undo.state.blocks[0].cell, [0, 0]);
    ctx.assert.equal(undo.state.blocks[0].placed, false);
    ctx.assert.deepEqual(undo.state.blocks[1].cell, [1, 0]);
    ctx.assert.equal(undo.state.blocks[1].placed, false);
    ctx.assert.equal(undo.state.slots[0].filled, false);
    ctx.assert.equal(undo.state.slots[1].filled, false);
    ctx.assert.equal(undo.state.won, false);
    ctx.assert.equal(undo.state.steps, 0);
    ctx.assert.equal(undo.state.undoCount, 1);
  },
});

defineTest({
  id: 'T1-F14-05',
  tier: 1,
  features: ['F14'],
  title: 'Already-placed peer in same linkGroup stays stationary when remaining peer moves',
  tags: ['core', 'linked'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F14_05',
      chapter: 4,
      index: 1,
      name: 'linked-placed-peer',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'l1', color: 'pink', cell: [0, 3], type: 'linked', linkGroup: 'g1', placed: true },
        { id: 'l2', color: 'mint', cell: [2, 0], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [
        { id: 's1', cell: [0, 3], accepts: 'pink' },
        { id: 's2', cell: [2, 3], accepts: 'mint' },
      ],
      walls: [],
    };
    const s0 = core.createGameState(level, 100);
    ctx.assert.equal(s0.blocks[0].placed, true);
    ctx.assert.equal(s0.slots[0].filled, true);

    const res = core.applyMove(s0, 'l2', [2, 2]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.validation.linkedMoves, undefined);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [0, 3]);
    ctx.assert.equal(res.state.blocks[0].placed, true);
    ctx.assert.deepEqual(res.state.blocks[1].cell, [2, 2]);
    ctx.assert.equal(res.state.blocks[1].placed, false);
  },
});

// ============================================================================
// F15: One-Way Channel (oneway) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F15-01',
  tier: 1,
  features: ['F15'],
  title: 'Entering a oneway cell along its arrow direction succeeds for landing and pass-through',
  tags: ['core', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F15_01',
      chapter: 4,
      index: 1,
      name: 'oneway-forward',
      size: [5, 5],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [1, 1], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [],
      oneways: [{ cell: [2, 1], dir: 'right' }],
    };
    const s0 = core.createGameState(level, 100);
    const passThrough = core.validateMove(s0, 'b1', [3, 1]);
    ctx.assert.equal(passThrough.valid, true);

    const landing = core.validateMove(s0, 'b1', [2, 1]);
    ctx.assert.equal(landing.valid, true);
  },
});

defineTest({
  id: 'T1-F15-02',
  tier: 1,
  features: ['F15'],
  title: 'Entering a oneway cell in reverse or perpendicular rejects with oneway_blocked',
  tags: ['core', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F15_02',
      chapter: 4,
      index: 1,
      name: 'oneway-reject-entry',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [3, 1], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      oneways: [{ cell: [2, 1], dir: 'right' }],
    };
    const s0 = core.createGameState(level, 100);

    const rev = core.validateMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(rev.valid, false);
    ctx.assert.equal(rev.reason, 'oneway_blocked');
    ctx.assert.deepEqual(rev.blockedCell, [2, 1]);

    const perp = core.validateMove(s0, 'b2', [2, 2]);
    ctx.assert.equal(perp.valid, false);
    ctx.assert.equal(perp.reason, 'oneway_blocked');
    ctx.assert.deepEqual(perp.blockedCell, [2, 1]);
  },
});

defineTest({
  id: 'T1-F15-03',
  tier: 1,
  features: ['F15'],
  title: 'Exiting a oneway cell against its arrow direction rejects with oneway_blocked',
  tags: ['core', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F15_03',
      chapter: 4,
      index: 1,
      name: 'oneway-exit',
      size: [5, 5],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [2, 1], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [],
      oneways: [{ cell: [2, 1], dir: 'right' }],
    };
    const s0 = core.createGameState(level, 100);

    const reverseExit = core.validateMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(reverseExit.valid, false);
    ctx.assert.equal(reverseExit.reason, 'oneway_blocked');
    ctx.assert.deepEqual(reverseExit.blockedCell, [2, 1]);

    const forwardExit = core.validateMove(s0, 'b1', [3, 1]);
    ctx.assert.equal(forwardExit.valid, true);
  },
});

defineTest({
  id: 'T1-F15-04',
  tier: 1,
  features: ['F15'],
  title: 'All four oneway directions up, down, left, right enforce matching entry vectors',
  tags: ['core', 'oneway'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const expectedVectors = {
      up: [0, -1],
      down: [0, 1],
      left: [-1, 0],
      right: [1, 0],
    };

    for (const [dir, [dx, dy]] of Object.entries(expectedVectors)) {
      ctx.assert.deepEqual(core.directionVector(dir), [dx, dy]);
      const level = {
        id: `T_F15_04_${dir}`,
        chapter: 4,
        index: 1,
        name: `oneway-${dir}`,
        size: [5, 5],
        par: 1,
        blocks: [
          { id: 'b_fwd', color: 'pink', cell: [2 - dx, 2 - dy], type: 'normal' },
          { id: 'b_rev', color: 'mint', cell: [2 + dx, 2 + dy], type: 'normal' },
        ],
        threads: [],
        slots: [],
        walls: [],
        oneways: [{ cell: [2, 2], dir }],
      };
      const s0 = core.createGameState(level, 100);
      const fwd = core.validateMove(s0, 'b_fwd', [2, 2]);
      ctx.assert.equal(fwd.valid, true, `Expected forward entry for ${dir} to succeed`);

      const rev = core.validateMove(s0, 'b_rev', [2, 2]);
      ctx.assert.equal(rev.valid, false, `Expected reverse entry for ${dir} to fail`);
      ctx.assert.equal(rev.reason, 'oneway_blocked');
    }
  },
});

defineTest({
  id: 'T1-F15-05',
  tier: 1,
  features: ['F15'],
  title: 'Reverse push against oneway arrow in preview rejects move and keeps step count 0',
  tags: ['browser', 'oneway'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeCompletedCampaignSave(31) },
    });
    try {
      await session.waitScreen('main');
      await clickMainElementByText(session, '继续|第\\s*31\\s*关', 'primary CTA for L31');
      await session.waitScreen('game');

      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L31');

      // In L31, b_butter is at [1,4] and [1,2] is a downward one-way cell; pushing up rejects
      await session.dragBoardCells([1, 4], [1, 2]);
      const stepsAfterReject = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(stepsAfterReject, '0');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F16: Transfer Station (relay) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F16-01',
  tier: 1,
  features: ['F16'],
  title: 'Empty relay accepts any color block temporarily without setting placed=true',
  tags: ['core', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F16_01',
      chapter: 4,
      index: 1,
      name: 'relay-stage',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 2], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 0], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [2, 4], type: 'normal' },
        { id: 'b4', color: 'sky', cell: [0, 4], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b3'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b2', 'b4'] },
      ],
      slots: [],
      walls: [],
      relays: [[2, 2]],
    };
    const s0 = core.createGameState(level, 100);
    ctx.assert.equal(core.isBlockFree(s0, 'b1'), false);

    const res = core.applyMove(s0, 'b1', [2, 2]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.validation.targetSlotId, undefined);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [2, 2]);
    ctx.assert.equal(res.state.blocks[0].placed, false);
  },
});

defineTest({
  id: 'T1-F16-02',
  tier: 1,
  features: ['F16'],
  title: 'Occupied relay rejects second block landing on it with relay_occupied',
  tags: ['core', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F16_02',
      chapter: 4,
      index: 1,
      name: 'relay-occupied',
      size: [5, 5],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 2], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      relays: [[2, 2]],
    };
    const s0 = core.createGameState(level, 100);
    const v = core.validateMove(s0, 'b2', [2, 2]);
    ctx.assert.equal(v.valid, false);
    ctx.assert.equal(v.reason, 'relay_occupied');
    ctx.assert.deepEqual(v.blockedCell, [2, 2]);
    ctx.assert.equal(v.blockedByBlockId, 'b1');

    const pass = core.validateMove(s0, 'b2', [4, 2]);
    ctx.assert.equal(pass.valid, false);
    ctx.assert.equal(pass.reason, 'block_occupied');
    ctx.assert.equal(pass.blockedByBlockId, 'b1');
  },
});

defineTest({
  id: 'T1-F16-03',
  tier: 1,
  features: ['F16'],
  title: 'Block staged on relay can move off to free the relay for another block',
  tags: ['core', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F16_03',
      chapter: 4,
      index: 1,
      name: 'relay-vacate',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'b1', color: 'pink', cell: [2, 2], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 2], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      relays: [[2, 2]],
    };
    const s0 = core.createGameState(level, 100);
    const r1 = core.applyMove(s0, 'b1', [3, 2]);
    ctx.assert.equal(r1.validation.valid, true);

    const r2 = core.applyMove(r1.state, 'b2', [2, 2]);
    ctx.assert.equal(r2.validation.valid, true);
    ctx.assert.equal(r2.state.steps, 2);
    ctx.assert.deepEqual(r2.state.blocks[1].cell, [2, 2]);
  },
});

defineTest({
  id: 'T1-F16-04',
  tier: 1,
  features: ['F16'],
  title: 'Relay accepts different colors sequentially with zero color restriction',
  tags: ['core', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F16_04',
      chapter: 4,
      index: 1,
      name: 'relay-any-color',
      size: [5, 5],
      par: 5,
      blocks: [
        { id: 'b_mint', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'b_butter', color: 'butter', cell: [2, 0], type: 'normal' },
        { id: 'b_cream', color: 'cream', cell: [4, 2], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      relays: [[2, 2]],
    };
    let s = core.createGameState(level, 100);
    s = core.applyMove(s, 'b_mint', [2, 2]).state;
    s = core.applyMove(s, 'b_mint', [2, 3]).state;
    s = core.applyMove(s, 'b_butter', [2, 2]).state;
    s = core.applyMove(s, 'b_butter', [2, 1]).state;
    const finalRes = core.applyMove(s, 'b_cream', [2, 2]);
    ctx.assert.equal(finalRes.validation.valid, true);
    ctx.assert.equal(finalRes.state.steps, 5);
    ctx.assert.deepEqual(finalRes.state.blocks[2].cell, [2, 2]);
  },
});

defineTest({
  id: 'T1-F16-05',
  tier: 1,
  features: ['F16'],
  title: 'undoMove restores relay occupancy cleanly for prior occupant',
  tags: ['core', 'relay', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F16_05',
      chapter: 4,
      index: 1,
      name: 'relay-undo',
      size: [5, 5],
      par: 3,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 2], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [0, 0], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      relays: [[2, 2]],
    };
    const s0 = core.createGameState(level, 100);
    const s1 = core.applyMove(s0, 'b1', [2, 2]).state;
    const s2 = core.applyMove(s1, 'b1', [3, 2]).state;
    const s3 = core.applyMove(s2, 'b2', [2, 2]).state;

    const u1 = core.undoMove(s3).state;
    ctx.assert.deepEqual(u1.blocks[1].cell, [0, 0]);
    ctx.assert.equal(core.validateMove(u1, 'b2', [2, 2]).valid, true);

    const u2 = core.undoMove(u1).state;
    ctx.assert.deepEqual(u2.blocks[0].cell, [2, 2]);
    ctx.assert.equal(core.validateMove(u2, 'b2', [2, 2]).reason, 'relay_occupied');
  },
});

// ============================================================================
// F17: Transparent Cell (ghost) — 6 tests
// ============================================================================

defineTest({
  id: 'T1-F17-01',
  tier: 1,
  features: ['F17'],
  title: 'Ghost cell listed in walls is passable in validateMove and reports newlyRevealedGhosts',
  tags: ['core', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F17_01',
      chapter: 5,
      index: 1,
      name: 'ghost-passable',
      size: [5, 5],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [[2, 0]],
      ghosts: [[2, 0]],
    };
    const s0 = core.createGameState(level, 100);
    const v = core.validateMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(v.valid, true);
    ctx.assert.deepEqual(v.newlyRevealedGhosts, [[2, 0]]);
  },
});

defineTest({
  id: 'T1-F17-02',
  tier: 1,
  features: ['F17'],
  title: 'Crossing or landing on unrevealed ghost permanently records cell key in revealedGhosts',
  tags: ['core', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F17_02',
      chapter: 5,
      index: 1,
      name: 'ghost-reveal',
      size: [5, 5],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [
        [2, 0],
        [3, 2],
      ],
      ghosts: [
        [2, 0],
        [3, 2],
      ],
    };
    const s0 = core.createGameState(level, 100);
    const r1 = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(r1.validation.valid, true);
    ctx.assert.deepEqual(r1.moveRecord.revealedGhosts, [[2, 0]]);
    ctx.assert.deepEqual(r1.state.revealedGhosts, ['2,0']);

    const r2 = core.applyMove(r1.state, 'b1', [3, 2]);
    ctx.assert.equal(r2.validation.valid, true);
    ctx.assert.deepEqual(r2.moveRecord.revealedGhosts, [[3, 2]]);
    ctx.assert.deepEqual(r2.state.revealedGhosts, ['2,0', '3,2']);
  },
});

defineTest({
  id: 'T1-F17-03',
  tier: 1,
  features: ['F17'],
  title: 'Re-traversing an already-revealed ghost does not duplicate revealedGhosts entries',
  tags: ['core', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F17_03',
      chapter: 5,
      index: 1,
      name: 'ghost-no-dup',
      size: [5, 5],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [[2, 0]],
      ghosts: [[2, 0]],
    };
    const s0 = core.createGameState(level, 100);
    const s1 = core.applyMove(s0, 'b1', [3, 0]).state;
    ctx.assert.deepEqual(s1.revealedGhosts, ['2,0']);

    const v2 = core.validateMove(s1, 'b1', [1, 0]);
    ctx.assert.equal(v2.valid, true);
    ctx.assert.equal(v2.newlyRevealedGhosts, undefined);

    const r2 = core.applyMove(s1, 'b1', [1, 0]);
    ctx.assert.equal(r2.moveRecord.revealedGhosts, undefined);
    ctx.assert.deepEqual(r2.state.revealedGhosts, ['2,0']);
  },
});

defineTest({
  id: 'T1-F17-04',
  tier: 1,
  features: ['F17'],
  title: 'undoMove selectively un-reveals ghosts revealed on that step while keeping earlier ones',
  tags: ['core', 'ghost', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F17_04',
      chapter: 5,
      index: 1,
      name: 'ghost-undo',
      size: [5, 5],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 3], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [
        [1, 3],
        [2, 3],
      ],
      ghosts: [
        [1, 3],
        [2, 3],
      ],
    };
    const s0 = core.createGameState(level, 100);
    const s1 = core.applyMove(s0, 'b1', [1, 3]).state;
    ctx.assert.deepEqual(s1.revealedGhosts, ['1,3']);

    const s2 = core.applyMove(s1, 'b1', [3, 3]).state;
    ctx.assert.deepEqual(s2.revealedGhosts, ['1,3', '2,3']);

    const u1 = core.undoMove(s2).state;
    ctx.assert.deepEqual(u1.revealedGhosts, ['1,3']);

    const u2 = core.undoMove(u1).state;
    ctx.assert.deepEqual(u2.revealedGhosts, []);
  },
});

defineTest({
  id: 'T1-F17-05',
  tier: 1,
  features: ['F17'],
  title: 'snapshotGameState and restoreGameStateFromSnapshot persist revealedGhosts',
  tags: ['core', 'ghost', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T_F17_05',
      chapter: 5,
      index: 1,
      name: 'ghost-snapshot',
      size: [5, 5],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [[2, 0]],
      ghosts: [[2, 0]],
    };
    const s0 = core.createGameState(level, 100);
    const s1 = core.applyMove(s0, 'b1', [3, 0]).state;
    const snap = core.snapshotGameState(s1, false, 1500);
    ctx.assert.deepEqual(snap.revealedGhosts, ['2,0']);

    const restored = core.restoreGameStateFromSnapshot(level, snap, 2000);
    ctx.assert.deepEqual(restored.revealedGhosts, ['2,0']);
    ctx.assert.deepEqual(restored.blocks[0].cell, [3, 0]);
  },
});

defineTest({
  id: 'T1-F17-06',
  tier: 1,
  features: ['F17'],
  title: 'Entering a ghost cell in preview updates board canvas and increments steps',
  tags: ['browser', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l40 = levels.getLevelById('L40');
    const solved = core.solveLevel(l40);
    ctx.assert.equal(solved.solvable, true, 'L40 must be solvable');

    let simState = core.createGameState(l40, 100);
    const replayUntilGhost = [];
    for (const move of solved.solutionMoves) {
      const fromCell = [...simState.blocks.find((b) => b.id === move.blockId).cell];
      const stepRes = core.applyMove(simState, move.blockId, move.to);
      ctx.assert.equal(stepRes.validation.valid, true);
      replayUntilGhost.push({ from: fromCell, to: [...move.to] });
      simState = stepRes.state;
      if (simState.revealedGhosts.length > 0) {
        break;
      }
    }
    ctx.assert.assert(simState.revealedGhosts.length > 0, 'L40 solution must reveal at least one ghost cell');

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeCompletedCampaignSave(40) },
    });
    try {
      await session.waitScreen('main');
      await clickMainElementByText(session, '继续|第\\s*40\\s*关', 'primary CTA for L40');
      await session.waitScreen('game');

      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L40');

      for (const mv of replayUntilGhost) {
        await session.dragBoardCells(mv.from, mv.to);
      }
      const steps = Number(await readAttr(session, '[data-steps]', 'data-steps'));
      ctx.assert.equal(steps, replayUntilGhost.length);

      const canvasInfo = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(canvasInfo.found, true);
      ctx.assert.equal(canvasInfo.nonUniformPixels, true);
    } finally {
      await session.close();
    }
  },
});
