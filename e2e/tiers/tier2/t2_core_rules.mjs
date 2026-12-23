// Tier 2 Boundary, Corner & Negative Tests: Core Grid, Yarn Topology, Touch, Bresenham, Ant/Slots, Win/Stars & Undo/Reset (F06-F12).

import { defineTest } from '../../helpers/registry.mjs';

function makeBaseLevel(overrides = {}) {
  return {
    id: 'T2_CORE_TEST',
    chapter: 2,
    index: 1,
    name: '核心边界测试',
    size: [5, 5],
    par: 4,
    blocks: [],
    threads: [],
    slots: [],
    walls: [],
    ...overrides,
  };
}

async function openSeededLevelSession(ctx, levelId) {
  const core = await ctx.core.loadCore();
  const levels = await ctx.core.loadLevels();
  const level = typeof levels.getLevelById === 'function'
    ? levels.getLevelById(levelId)
    : (levels.ALL_LEVELS ?? []).find((l) => l.id === levelId);
  ctx.assert.assert(level, `Level ${levelId} must exist in levels registry`);

  const state = core.state.createGameState(level, 1000);
  const snap = core.storage.snapshotGameState(state, false, 1000);
  const save = core.storage.createDefaultSaveData();
  save.hasSeenIntro = true;
  save.highestUnlockedLevel = 40;
  save.tutorialsSeen = { L01: true, L02: true, L04: true, L09: true };
  save.activeLevel = snap;

  const session = await ctx.browser.openSession({
    viewport: 'mobile',
    storageSeed: { [core.storage.SAVE_KEY]: JSON.stringify(save) },
  });

  try {
    // If preview lands on main screen with activeLevel, click continue/level entry if needed
    const onGame = await session.page.evaluate(() => {
      const el = document.querySelector('[data-screen="game"]');
      if (!el) return false;
      const cs = window.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    });
    if (!onGame) {
      const clicked = await session.page.evaluate((targetId) => {
        const cont = document.querySelector('[data-action="continue"], [data-nav="continue"], [data-continue-btn]');
        if (cont) {
          cont.click();
          return true;
        }
        const lvlBtn = document.querySelector(`[data-level-id="${targetId}"]`);
        if (lvlBtn) {
          lvlBtn.click();
          return true;
        }
        return false;
      }, levelId);
      if (clicked) {
        await session.waitScreen('game');
      } else {
        await session.waitScreen('game');
      }
    }
    return { session, level };
  } catch (err) {
    await session.close();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// F06 — Integer Grid & Entity Model (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F06-01',
  tier: 2,
  features: ['F06'],
  title: 'Degenerate 0x0 and minimal 1x1 grid boundaries enforce same_cell and out_of_bounds',
  tags: ['core', 'grid', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    const lvl0 = makeBaseLevel({
      size: [0, 0],
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
    });
    const s0 = core.state.createGameState(lvl0, 0);
    ctx.assert.equal(core.rules.validateMove(s0, 'b1', [0, 0]).reason, 'same_cell');
    ctx.assert.equal(core.rules.validateMove(s0, 'b1', [1, 0]).reason, 'out_of_bounds');

    const lvl1 = makeBaseLevel({
      size: [1, 1],
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
    });
    const s1 = core.state.createGameState(lvl1, 0);
    for (const oob of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const res = core.rules.validateMove(s1, 'b1', oob);
      ctx.assert.equal(res.valid, false);
      ctx.assert.equal(res.reason, 'out_of_bounds');
    }
  },
});

defineTest({
  id: 'T2-F06-02',
  tier: 2,
  features: ['F06'],
  title: 'Exact [0,0] and [cols-1, rows-1] corners succeed while [cols,*], [*,rows], and negatives fail',
  tags: ['core', 'grid', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 6],
      blocks: [{ id: 'b1', color: 'pink', cell: [2, 2], type: 'normal' }],
    });
    const s = core.state.createGameState(lvl, 0);

    ctx.assert.equal(core.rules.validateMove(s, 'b1', [0, 0]).valid, true);
    ctx.assert.equal(core.rules.validateMove(s, 'b1', [4, 5]).valid, true);
    ctx.assert.equal(core.rules.validateMove(s, 'b1', [4, 0]).valid, true);
    ctx.assert.equal(core.rules.validateMove(s, 'b1', [0, 5]).valid, true);

    const oobCases = [
      [[5, 2], [5, 2]],
      [[2, 6], [2, 6]],
      [[-1, 2], [-1, 2]],
      [[2, -1], [2, -1]],
    ];
    for (const [to, expectedBlocked] of oobCases) {
      const res = core.rules.validateMove(s, 'b1', to);
      ctx.assert.equal(res.valid, false);
      ctx.assert.equal(res.reason, 'out_of_bounds');
      ctx.assert.deepEqual(res.blockedCell, expectedBlocked);
    }
  },
});

defineTest({
  id: 'T2-F06-03',
  tier: 2,
  features: ['F06'],
  title: 'Thread.bends deduplicates zero-length bends and handles missing block IDs & single-node threads',
  tags: ['core', 'grid', 'threads', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [3, 0], type: 'normal', placed: false },
    ];
    const threads = [
      {
        id: 't_dup',
        color: 'pink',
        style: 'single',
        through: ['b1', 'b2'],
        bends: { 0: [[0, 0], [1, 1], [1, 1], [3, 0]] },
      },
      { id: 't_missing', color: 'sky', style: 'single', through: ['b1', 'no_such_block'] },
      { id: 't_single', color: 'lav', style: 'single', through: ['b1'] },
    ];

    const topo = core.geometry.evaluateTopology(threads, blocks);
    const dupSegs = topo.segments.filter((s) => s.strandId === 't_dup');
    // [0,0]->[1,1] and [1,1]->[3,0] only (zero-length [0,0]->[0,0], [1,1]->[1,1], [3,0]->[3,0] skipped)
    ctx.assert.equal(dupSegs.length, 2);
    ctx.assert.deepEqual(dupSegs[0].a, [0, 0]);
    ctx.assert.deepEqual(dupSegs[0].b, [1, 1]);
    ctx.assert.deepEqual(dupSegs[1].a, [1, 1]);
    ctx.assert.deepEqual(dupSegs[1].b, [3, 0]);

    ctx.assert.equal(topo.segments.filter((s) => s.strandId === 't_missing').length, 0);
    ctx.assert.equal(topo.segments.filter((s) => s.strandId === 't_single').length, 0);
    ctx.assert.equal(topo.strands.t_dup, 'free');
    ctx.assert.equal(topo.strands.t_missing, 'free');
    ctx.assert.equal(topo.strands.t_single, 'free');
  },
});

defineTest({
  id: 'T2-F06-04',
  tier: 2,
  features: ['F06'],
  title: 'Pre-placed block auto-fills matching slot at createGameState and blocks further moves',
  tags: ['core', 'grid', 'entities'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [
        { id: 'b1', color: 'pink', cell: [2, 2], type: 'normal', placed: true },
        { id: 'b2', color: 'mint', cell: [0, 0], type: 'normal' },
      ],
      slots: [
        { id: 's1', cell: [2, 2], accepts: 'pink' },
        { id: 's2', cell: [4, 4], accepts: 'mint' },
      ],
    });
    const s = core.state.createGameState(lvl, 0);
    ctx.assert.equal(s.slots[0].filled, true);
    ctx.assert.equal(s.slots[1].filled, false);

    const res = core.rules.validateMove(s, 'b1', [2, 3]);
    ctx.assert.equal(res.valid, false);
    ctx.assert.equal(res.reason, 'block_placed');
    ctx.assert.deepEqual(res.blockedCell, [2, 2]);
  },
});

defineTest({
  id: 'T2-F06-05',
  tier: 2,
  features: ['F06'],
  title: 'Unknown blockId and same_cell no-op return exact rejection reasons without mutating state',
  tags: ['core', 'grid', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'b1', color: 'pink', cell: [1, 1], type: 'normal' }],
    });
    const s0 = core.state.createGameState(lvl, 0);

    const missing = core.rules.validateMove(s0, 'missing_id', [2, 2]);
    ctx.assert.equal(missing.valid, false);
    ctx.assert.equal(missing.reason, 'block_not_found');

    const same = core.rules.validateMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(same.valid, false);
    ctx.assert.equal(same.reason, 'same_cell');

    const appliedSame = core.state.applyMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(appliedSame.state, s0);
    ctx.assert.equal(appliedSame.state.steps, 0);
  },
});

// ---------------------------------------------------------------------------
// F07 — Pairwise Yarn Intersection & Strand Lock/Free (7 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F07-01',
  tier: 2,
  features: ['F07'],
  title: 'Collinear overlap (partial horizontal & full vertical containment) locks strands with collinear=true',
  tags: ['core', 'yarn', 'collinear'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { segIntersect, computeIntersectionPoint, evaluateTopology } = core.geometry;

    ctx.assert.equal(segIntersect([0, 1], [3, 1], [2, 1], [5, 1]), true);
    const ptH = computeIntersectionPoint([0, 1], [3, 1], [2, 1], [5, 1]);
    ctx.assert.equal(ptH.collinear, true);
    ctx.assert.equal(ptH.x, 2.5);
    ctx.assert.equal(ptH.y, 1);

    // Full vertical containment [2,0]->[2,4] and [2,1]->[2,3]
    const blocks = [
      { id: 'a1', color: 'pink', cell: [2, 0], type: 'normal', placed: false },
      { id: 'a2', color: 'pink', cell: [2, 4], type: 'normal', placed: false },
      { id: 'b1', color: 'mint', cell: [2, 1], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [2, 3], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 'tA', color: 'pink', style: 'single', through: ['a1', 'a2'] },
      { id: 'tB', color: 'mint', style: 'single', through: ['b1', 'b2'] },
    ];
    const topo = evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.tA, 'locked');
    ctx.assert.equal(topo.strands.tB, 'locked');
    ctx.assert.equal(topo.knots.length, 1);
    ctx.assert.equal(topo.knots[0].collinear, true);
    ctx.assert.equal(topo.knots[0].x, 2);
    ctx.assert.equal(topo.knots[0].y, 2);
  },
});

defineTest({
  id: 'T2-F07-02',
  tier: 2,
  features: ['F07'],
  title: 'Collinear disjoint and parallel 1-cell-apart segments remain free without knots',
  tags: ['core', 'yarn', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { segIntersect, evaluateTopology } = core.geometry;

    ctx.assert.equal(segIntersect([0, 1], [1, 1], [2, 1], [3, 1]), false);
    ctx.assert.equal(segIntersect([0, 0], [4, 0], [0, 1], [4, 1]), false);

    const blocks = [
      { id: 'a1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'a2', color: 'pink', cell: [4, 0], type: 'normal', placed: false },
      { id: 'b1', color: 'mint', cell: [0, 1], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [4, 1], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 'tA', color: 'pink', style: 'single', through: ['a1', 'a2'] },
      { id: 'tB', color: 'mint', style: 'single', through: ['b1', 'b2'] },
    ];
    const topo = evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.knots.length, 0);
    ctx.assert.equal(topo.strands.tA, 'free');
    ctx.assert.equal(topo.strands.tB, 'free');
  },
});

defineTest({
  id: 'T2-F07-03',
  tier: 2,
  features: ['F07'],
  title: 'Shared endpoints (including collinear continuation/foldback at shared node) do not intersect',
  tags: ['core', 'yarn', 'shared-endpoint'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { segIntersect, evaluateTopology } = core.geometry;

    // Collinear continuation sharing [2,2] and foldback sharing [2,2]
    ctx.assert.equal(segIntersect([0, 2], [2, 2], [2, 2], [4, 2]), false);
    ctx.assert.equal(segIntersect([0, 2], [2, 2], [2, 2], [1, 2]), false);
    ctx.assert.equal(segIntersect([0, 0], [2, 2], [2, 2], [4, 0]), false);

    const blocks = [
      { id: 'hub', color: 'lav', cell: [2, 2], type: 'anchor', placed: false },
      { id: 'a', color: 'pink', cell: [0, 2], type: 'normal', placed: false },
      { id: 'b', color: 'mint', cell: [4, 2], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 't1', color: 'pink', style: 'single', through: ['a', 'hub'] },
      { id: 't2', color: 'mint', style: 'single', through: ['hub', 'b'] },
    ];
    const topo = evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.knots.length, 0);
    ctx.assert.equal(topo.strands.t1, 'free');
    ctx.assert.equal(topo.strands.t2, 'free');
  },
});

defineTest({
  id: 'T2-F07-04',
  tier: 2,
  features: ['F07'],
  title: 'Same-strand adjacent segments stay free while non-adjacent (|diff|>=2) self-intersection locks',
  tags: ['core', 'yarn', 'self-intersection'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'a', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'c', color: 'pink', cell: [4, 0], type: 'normal' },
        { id: 'd', color: 'pink', cell: [0, 4], type: 'normal' },
      ],
      threads: [
        // seg 0: [0,0]->[4,4], seg 1: [4,4]->[4,0], seg 2: [4,0]->[0,4] (crosses seg 0 at (2,2))
        { id: 't1', color: 'pink', style: 'single', through: ['a', 'b', 'c', 'd'] },
      ],
    });

    const s0 = core.state.createGameState(lvl, 0);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.knots.length, 1);
    ctx.assert.equal(s0.knots[0].threadA, 't1');
    ctx.assert.equal(s0.knots[0].threadB, 't1');
    ctx.assert.equal(s0.knots[0].x, 2);
    ctx.assert.equal(s0.knots[0].y, 2);

    // Move d from [0,4] to [3,0] -> seg 2 becomes [4,0]->[3,0], no crossing with seg 0 or seg 1
    const s1 = core.state.applyMove(s0, 'd', [3, 0]).state;
    ctx.assert.equal(s1.strands.t1, 'free');
    ctx.assert.equal(s1.knots.length, 0);
  },
});

defineTest({
  id: 'T2-F07-05',
  tier: 2,
  features: ['F07'],
  title: 'Same-strand non-adjacent self-intersection via Thread.bends locks and untangles cleanly',
  tags: ['core', 'yarn', 'self-intersection', 'bends'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'a', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b', color: 'pink', cell: [0, 4], type: 'normal' },
      ],
      threads: [
        {
          id: 't1',
          color: 'pink',
          style: 'single',
          through: ['a', 'b'],
          // sub0: [0,0]->[4,4], sub1: [4,4]->[4,0], sub2: [4,0]->[0,4] (crosses sub0 at 2,2)
          bends: { 0: [[4, 4], [4, 0]] },
        },
      ],
    });

    const s0 = core.state.createGameState(lvl, 0);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.knots.length, 1);

    // Move b from [0,4] to [3,1] -> sub2 becomes [4,0]->[3,1], no longer crosses [0,0]->[4,4]
    const s1 = core.state.applyMove(s0, 'b', [3, 1]).state;
    ctx.assert.equal(s1.strands.t1, 'free');
    ctx.assert.equal(s1.knots.length, 0);
  },
});

defineTest({
  id: 'T2-F07-06',
  tier: 2,
  features: ['F07'],
  title: 'T-junction where endpoint lies strictly in interior of another segment triggers knot',
  tags: ['core', 'yarn', 't-junction'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { segIntersect, evaluateTopology } = core.geometry;

    ctx.assert.equal(segIntersect([0, 2], [4, 2], [2, 2], [2, 0]), true);

    const blocks = [
      { id: 'a1', color: 'pink', cell: [0, 2], type: 'normal', placed: false },
      { id: 'a2', color: 'pink', cell: [4, 2], type: 'normal', placed: false },
      { id: 'b1', color: 'mint', cell: [2, 2], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 't1', color: 'pink', style: 'single', through: ['a1', 'a2'] },
      { id: 't2', color: 'mint', style: 'single', through: ['b1', 'b2'] },
    ];
    const topo = evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.t1, 'locked');
    ctx.assert.equal(topo.strands.t2, 'locked');
    ctx.assert.equal(topo.knots.length, 1);
    ctx.assert.equal(topo.knots[0].x, 2);
    ctx.assert.equal(topo.knots[0].y, 2);
    ctx.assert.equal(topo.knots[0].collinear, false);
  },
});

defineTest({
  id: 'T2-F07-07',
  tier: 2,
  features: ['F07'],
  title: 'computeIntersectionPoint normalizes -0 to +0 and clearing 1 of 2 knots keeps strand locked',
  tags: ['core', 'yarn', 'negative-zero', 'hysteresis'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const pt = core.geometry.computeIntersectionPoint([0, 2], [-2, 2], [0, 0], [0, 4]);
    ctx.assert.equal(Object.is(pt.x, 0), true, 'x must be +0, never -0');
    ctx.assert.equal(pt.y, 2);

    // Multi-knot hysteresis: tMain crosses both tB and tC
    const lvl = makeBaseLevel({
      size: [6, 6],
      blocks: [
        { id: 'm1', color: 'pink', cell: [0, 2], type: 'normal' },
        { id: 'm2', color: 'pink', cell: [5, 2], type: 'normal' },
        { id: 'b1', color: 'mint', cell: [1, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [1, 4], type: 'normal' },
        { id: 'c1', color: 'sky', cell: [4, 0], type: 'normal' },
        { id: 'c2', color: 'sky', cell: [4, 4], type: 'normal' },
      ],
      threads: [
        { id: 'tMain', color: 'pink', style: 'single', through: ['m1', 'm2'] },
        { id: 'tB', color: 'mint', style: 'single', through: ['b1', 'b2'] },
        { id: 'tC', color: 'sky', style: 'single', through: ['c1', 'c2'] },
      ],
    });

    const s0 = core.state.createGameState(lvl, 0);
    ctx.assert.equal(s0.knots.length, 2);
    ctx.assert.equal(s0.strands.tMain, 'locked');

    // Resolve first knot (tB) while tC still crosses tMain
    const s1 = core.state.applyMove(s0, 'b2', [1, 1]).state;
    ctx.assert.equal(s1.knots.length, 1);
    ctx.assert.equal(s1.strands.tB, 'free');
    ctx.assert.equal(s1.strands.tMain, 'locked');
    ctx.assert.equal(s1.strands.tC, 'locked');

    // Resolve second knot (tC) -> tMain becomes free
    const s2 = core.state.applyMove(s1, 'c2', [4, 1]).state;
    ctx.assert.equal(s2.knots.length, 0);
    ctx.assert.equal(s2.strands.tMain, 'free');
    ctx.assert.equal(s2.strands.tC, 'free');
  },
});

// ---------------------------------------------------------------------------
// F08 — Single-Finger Touch & Drag State Machine (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F08-01',
  tier: 2,
  features: ['F08'],
  title: 'Exact 6px drag threshold ignores <=6px tap and activates drag at >=7px',
  tags: ['touch', 'threshold', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const metrics = await session.getBoardMetrics();
      const c0 = metrics.cellCenter(0, 0);
      const c1 = metrics.cellCenter(1, 0);

      const getSteps = () =>
        session.page.evaluate(() =>
          Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
        );

      // 6px touchMove (exact threshold <= 6px) must NOT transition DOWN -> DRAG
      await session.dragBoardCells(c0, { x: c0.x + 6, y: c0.y }, { steps: 2 });
      ctx.assert.equal(await getSteps(), 0, '6px jitter must not count as a drag');

      // Drag > 6px threshold from [0,0] to [1,0] activates drag and commits 1 step
      await session.dragBoardCells(c0, c1, { steps: 8 });
      ctx.assert.equal(await getSteps(), 1, 'Drag crossing >6px threshold must commit 1 step');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F08-02',
  tier: 2,
  features: ['F08'],
  title: 'Multi-touch pinch gesture does not zoom viewport or move second block',
  tags: ['touch', 'multi-touch', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.multiTouchBoard([0, 0], [2, 0]);

      const stateAfter = await session.page.evaluate(() => ({
        scale: window.visualViewport ? window.visualViewport.scale : 1,
        steps: Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      }));
      ctx.assert.near(stateAfter.scale, 1, 0.01, 'Pinch-zoom must remain disabled (scale === 1)');
      ctx.assert.assert(stateAfter.steps <= 1, 'Second finger must not trigger independent move');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F08-03',
  tier: 2,
  features: ['F08'],
  title: 'Touch on empty cell, placed block, or anchor block initiates no drag',
  tags: ['touch', 'negative', 'browser'],
  async run(ctx) {
    // 1. Empty cell on L01 ([1,1] is empty)
    const sL01 = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await sL01.waitScreen('game');
      await sL01.dragBoardCells([1, 1], [1, 2]);
      const stepsL01 = await sL01.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      );
      ctx.assert.equal(stepsL01, 0, 'Dragging empty cell must do nothing');
    } finally {
      await sL01.close();
    }

    // 2. Placed block on L09 (b_pink [0,1]->[3,1], then try dragging placed b_pink at [3,1])
    const { session: sL09 } = await openSeededLevelSession(ctx, 'L09');
    try {
      await sL09.dragBoardCells([0, 1], [3, 1]);
      const placed1 = await sL09.page.evaluate(() =>
        Number(document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count') ?? 0),
      );
      ctx.assert.equal(placed1, 1);

      await sL09.dragBoardCells([3, 1], [2, 1]);
      const stepsAfterPlacedDrag = await sL09.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
      );
      ctx.assert.equal(stepsAfterPlacedDrag, 1, 'Placed block must be permanently non-draggable');
    } finally {
      await sL09.close();
    }

    // 3. Anchor block on L22 (b_anchor at [2,2])
    const { session: sL22 } = await openSeededLevelSession(ctx, 'L22');
    try {
      await sL22.dragBoardCells([2, 2], [2, 1]);
      const stepsAfterAnchorDrag = await sL22.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
      );
      ctx.assert.equal(stepsAfterAnchorDrag, 0, 'Anchor block must not be draggable');
    } finally {
      await sL22.close();
    }
  },
});

defineTest({
  id: 'T2-F08-04',
  tier: 2,
  features: ['F08'],
  title: 'visibilitychange mid-drag cleanly cancels drag, opens pause overlay, and keeps steps at 0',
  tags: ['touch', 'auto-pause', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const metrics = await session.getBoardMetrics();
      const c0 = metrics.cellCenter(0, 0);
      const c1 = metrics.cellCenter(1, 0);
      await session.dragBoardCells(c0, { x: (c0.x + c1.x) / 2, y: c0.y }, { hold: true });

      await session.triggerVisibilityChange(true);
      await session.waitScreen('pause');

      const steps = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      );
      ctx.assert.equal(steps, 0, 'Aborted mid-drag on background hide must not commit step');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F08-05',
  tier: 2,
  features: ['F08'],
  title: 'Rapid consecutive drags without waiting for tween settle register cleanly',
  tags: ['touch', 'interruption', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.dragBoardCells([0, 0], [1, 0], { steps: 3, stepDelayMs: 0 });
      await session.dragBoardCells([1, 0], [1, 1], { steps: 3, stepDelayMs: 0 });

      const steps = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      );
      ctx.assert.equal(steps, 2, 'Rapid non-queueing drags must both commit');
    } finally {
      await session.close();
    }
  },
});

// ---------------------------------------------------------------------------
// F09 — Bresenham Straight-Line Path Validation (6 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F09-01',
  tier: 2,
  features: ['F09'],
  title: 'bresenhamLine handles zero-length, orthogonal, 45deg diagonal, steep/shallow, and negative deltas',
  tags: ['core', 'bresenham', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { bresenhamLine } = core.rules;

    ctx.assert.deepEqual(bresenhamLine([2, 2], [2, 2]), []);
    ctx.assert.deepEqual(bresenhamLine([0, 0], [3, 0]), [[1, 0], [2, 0], [3, 0]]);
    ctx.assert.deepEqual(bresenhamLine([0, 0], [3, 3]), [[1, 1], [2, 2], [3, 3]]);

    const shallow = bresenhamLine([0, 0], [3, 1]);
    ctx.assert.equal(shallow.length, 3);
    ctx.assert.deepEqual(shallow[shallow.length - 1], [3, 1]);

    const steep = bresenhamLine([0, 0], [1, 3]);
    ctx.assert.equal(steep.length, 3);
    ctx.assert.deepEqual(steep[steep.length - 1], [1, 3]);

    const neg = bresenhamLine([3, 3], [0, 1]);
    ctx.assert.equal(neg.length, 3);
    ctx.assert.deepEqual(neg[neg.length - 1], [0, 1]);
    // Every consecutive step differs by at most 1 in x and y (8-connected)
    let prev = [3, 3];
    for (const cell of neg) {
      ctx.assert.assert(Math.abs(cell[0] - prev[0]) <= 1 && Math.abs(cell[1] - prev[1]) <= 1);
      prev = cell;
    }
  },
});

defineTest({
  id: 'T2-F09-02',
  tier: 2,
  features: ['F09'],
  title: 'Wall on intermediate orthogonal or diagonal Bresenham cell returns wall_blocked with exact cell',
  tags: ['core', 'bresenham', 'walls'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const diagCells = core.rules.bresenhamLine([0, 0], [2, 1]);
    const intermediateDiag = diagCells[0];

    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 1], type: 'normal' }],
      walls: [[2, 1], intermediateDiag],
    });
    const s = core.state.createGameState(lvl, 0);

    const orthoHit = core.rules.validateMove(s, 'b1', [4, 1]);
    ctx.assert.equal(orthoHit.valid, false);
    ctx.assert.equal(orthoHit.reason, 'wall_blocked');
    ctx.assert.deepEqual(orthoHit.blockedCell, [2, 1]);

    // Move b1 to [0,0] first? Instead create fresh state at [0,0]
    const sDiag = core.state.createGameState(
      makeBaseLevel({
        size: [5, 5],
        blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
        walls: [intermediateDiag],
      }),
      0,
    );
    const diagHit = core.rules.validateMove(sDiag, 'b1', [2, 1]);
    ctx.assert.equal(diagHit.valid, false);
    ctx.assert.equal(diagHit.reason, 'wall_blocked');
    ctx.assert.deepEqual(diagHit.blockedCell, intermediateDiag);
  },
});

defineTest({
  id: 'T2-F09-03',
  tier: 2,
  features: ['F09'],
  title: 'Movable, anchor, and placed blocks block intermediate and destination cells with block_occupied',
  tags: ['core', 'bresenham', 'collision'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal' },
        { id: 'b3', color: 'lav', cell: [0, 2], type: 'anchor' },
      ],
    });
    const s = core.state.createGameState(lvl, 0);

    const midHit = core.rules.validateMove(s, 'b1', [4, 0]);
    ctx.assert.equal(midHit.valid, false);
    ctx.assert.equal(midHit.reason, 'block_occupied');
    ctx.assert.deepEqual(midHit.blockedCell, [2, 0]);
    ctx.assert.equal(midHit.blockedByBlockId, 'b2');

    const destHit = core.rules.validateMove(s, 'b1', [2, 0]);
    ctx.assert.equal(destHit.valid, false);
    ctx.assert.equal(destHit.reason, 'block_occupied');
    ctx.assert.equal(destHit.blockedByBlockId, 'b2');

    const anchorHit = core.rules.validateMove(s, 'b1', [0, 4]);
    ctx.assert.equal(anchorHit.valid, false);
    ctx.assert.equal(anchorHit.reason, 'block_occupied');
    ctx.assert.deepEqual(anchorHit.blockedCell, [0, 2]);
    ctx.assert.equal(anchorHit.blockedByBlockId, 'b3');
  },
});

defineTest({
  id: 'T2-F09-04',
  tier: 2,
  features: ['F09'],
  title: 'Passing through an unfilled slot (even wrong-color or while locked) is allowed',
  tags: ['core', 'bresenham', 'slots'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'p2', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'm1', color: 'mint', cell: [0, 4], type: 'normal' },
        { id: 'm2', color: 'mint', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['p1', 'p2'] },
        { id: 't2', color: 'mint', style: 'single', through: ['m1', 'm2'] },
      ],
      slots: [
        { id: 's_sky', cell: [1, 0], accepts: 'sky' },
      ],
    });
    const s = core.state.createGameState(lvl, 0);
    ctx.assert.equal(s.strands.t1, 'locked');

    const res = core.rules.validateMove(s, 'p1', [2, 0]);
    ctx.assert.equal(res.valid, true);
    ctx.assert.equal(res.reason, 'none');

    const next = core.state.applyMove(s, 'p1', [2, 0]).state;
    ctx.assert.equal(next.slots[0].filled, false);
  },
});

defineTest({
  id: 'T2-F09-05',
  tier: 2,
  features: ['F09'],
  title: 'Passing through a filled slot occupied by a placed block is rejected as block_occupied',
  tags: ['core', 'bresenham', 'slots', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'bA', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'bB', color: 'mint', cell: [1, 2], type: 'normal' },
      ],
      slots: [
        { id: 'sB', cell: [1, 0], accepts: 'mint' },
      ],
    });
    const s0 = core.state.createGameState(lvl, 0);
    const s1 = core.state.applyMove(s0, 'bB', [1, 0]).state;
    ctx.assert.equal(s1.slots[0].filled, true);
    ctx.assert.equal(s1.blocks[1].placed, true);

    const passThrough = core.rules.validateMove(s1, 'bA', [3, 0]);
    ctx.assert.equal(passThrough.valid, false);
    ctx.assert.equal(passThrough.reason, 'block_occupied');
    ctx.assert.deepEqual(passThrough.blockedCell, [1, 0]);
    ctx.assert.equal(passThrough.blockedByBlockId, 'bB');
  },
});

defineTest({
  id: 'T2-F09-06',
  tier: 2,
  features: ['F09'],
  title: 'Excessive delta guard (|dx|>1000 or |dy|>1000 or non-integer) rejects with out_of_bounds',
  tags: ['core', 'bresenham', 'guard', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s = core.state.createGameState(
      makeBaseLevel({ blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }] }),
      0,
    );

    for (const badTo of [[1001, 0], [0, -1001], [1.2, 0], [2, 3.5]]) {
      const res = core.rules.validateMove(s, 'b1', badTo);
      ctx.assert.equal(res.valid, false);
      ctx.assert.equal(res.reason, 'out_of_bounds');
    }
  },
});

// ---------------------------------------------------------------------------
// F10 — Ant Carrying & Same/Wrong-Color Slot Placement (6 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F10-01',
  tier: 2,
  features: ['F10'],
  title: 'validateDrop enforces exact 0.4 slot radius (0.39 & 0.40 accept vs 0.41 drop_too_far)',
  tags: ['core', 'slot', 'radius', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 2], type: 'normal' }],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
    });
    const s = core.state.createGameState(lvl, 0);

    const r39 = core.rules.validateDrop(s, 'p1', 2.39, 2.0, 0.4);
    ctx.assert.equal(r39.valid, true);
    ctx.assert.equal(r39.targetSlotId, 's1');

    const r40 = core.rules.validateDrop(s, 'p1', 2.4, 2.0, 0.4);
    ctx.assert.equal(r40.valid, true);
    ctx.assert.equal(r40.targetSlotId, 's1');

    const r41 = core.rules.validateDrop(s, 'p1', 2.41, 2.0, 0.4);
    ctx.assert.equal(r41.valid, false);
    ctx.assert.equal(r41.reason, 'drop_too_far');
    ctx.assert.deepEqual(r41.blockedCell, [2, 2]);
  },
});

defineTest({
  id: 'T2-F10-02',
  tier: 2,
  features: ['F10'],
  title: 'validateDrop diagonal Euclidean distance inside (0.28,0.28) vs outside (0.29,0.29) 0.4 circle',
  tags: ['core', 'slot', 'radius', 'euclidean'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 2], type: 'normal' }],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
    });
    const s = core.state.createGameState(lvl, 0);

    // hypot(0.28, 0.28) ~= 0.39598 <= 0.4
    const inside = core.rules.validateDrop(s, 'p1', 2.28, 2.28, 0.4);
    ctx.assert.equal(inside.valid, true);
    ctx.assert.equal(inside.targetSlotId, 's1');

    // hypot(0.29, 0.29) ~= 0.41012 > 0.4 (even though Chebyshev 0.29 < 0.4!)
    const outside = core.rules.validateDrop(s, 'p1', 2.29, 2.29, 0.4);
    ctx.assert.equal(outside.valid, false);
    ctx.assert.equal(outside.reason, 'drop_too_far');
  },
});

defineTest({
  id: 'T2-F10-03',
  tier: 2,
  features: ['F10'],
  title: 'Wrong-color slot drop rejects with slot_wrong_color and preserves steps=0 & slot.filled=false',
  tags: ['core', 'slot', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'm1', color: 'mint', cell: [0, 2], type: 'normal' }],
      slots: [{ id: 's_pink', cell: [2, 2], accepts: 'pink' }],
    });
    const s0 = core.state.createGameState(lvl, 0);

    const dropRes = core.rules.validateDrop(s0, 'm1', 2.0, 2.0, 0.4);
    ctx.assert.equal(dropRes.valid, false);
    ctx.assert.equal(dropRes.reason, 'slot_wrong_color');

    const applied = core.state.applyMove(s0, 'm1', [2, 2]);
    ctx.assert.equal(applied.validation.valid, false);
    ctx.assert.equal(applied.state.steps, 0);
    ctx.assert.equal(applied.state.slots[0].filled, false);
    ctx.assert.equal(applied.state.blocks[0].placed, false);
  },
});

defineTest({
  id: 'T2-F10-04',
  tier: 2,
  features: ['F10'],
  title: 'Locked strand block forbids ant summon & slot placement (strand_locked) while allowing untangle slide',
  tags: ['core', 'ant', 'locked', 'slot'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [
        { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'p2', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'm1', color: 'mint', cell: [0, 4], type: 'normal' },
        { id: 'm2', color: 'mint', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['p1', 'p2'] },
        { id: 't2', color: 'mint', style: 'single', through: ['m1', 'm2'] },
      ],
      slots: [{ id: 's_pink', cell: [2, 0], accepts: 'pink' }],
    });
    const s0 = core.state.createGameState(lvl, 0);

    ctx.assert.equal(core.rules.isBlockFree(s0, 'p1'), false);
    ctx.assert.equal(core.rules.canSummonAnt(s0, 'p1'), false);

    // Dropping locked block onto matching slot rejects with strand_locked
    const dropLocked = core.rules.validateMove(s0, 'p1', [2, 0]);
    ctx.assert.equal(dropLocked.valid, false);
    ctx.assert.equal(dropLocked.reason, 'strand_locked');

    // Sliding locked block to empty cell [0,1] for untangling is allowed
    const slideRes = core.rules.validateMove(s0, 'p1', [0, 1]);
    ctx.assert.equal(slideRes.valid, true);
  },
});

defineTest({
  id: 'T2-F10-05',
  tier: 2,
  features: ['F10'],
  title: 'Already-filled slot rejects with slot_already_filled / block_occupied and placed block returns block_placed',
  tags: ['core', 'slot', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvlPreFilled = makeBaseLevel({
      blocks: [{ id: 'p2', color: 'pink', cell: [0, 2], type: 'normal' }],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink', filled: true }],
    });
    const sPre = core.state.createGameState(lvlPreFilled, 0);
    const hitPreFilled = core.rules.validateMove(sPre, 'p2', [2, 2]);
    ctx.assert.equal(hitPreFilled.valid, false);
    ctx.assert.equal(hitPreFilled.reason, 'slot_already_filled');

    // Real double-placement scenario: p1 places into s1, then p1 cannot move & p2 cannot enter s1
    const lvlReal = makeBaseLevel({
      blocks: [
        { id: 'p1', color: 'pink', cell: [1, 2], type: 'normal' },
        { id: 'p2', color: 'pink', cell: [0, 2], type: 'normal' },
      ],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
    });
    const s0 = core.state.createGameState(lvlReal, 0);
    const s1 = core.state.applyMove(s0, 'p1', [2, 2]).state;

    ctx.assert.equal(core.rules.validateMove(s1, 'p1', [3, 2]).reason, 'block_placed');
    ctx.assert.equal(core.rules.validateMove(s1, 'p2', [2, 2]).reason, 'block_occupied');
  },
});

defineTest({
  id: 'T2-F10-06',
  tier: 2,
  features: ['F10'],
  title: 'Browser fast ant-carry interrupts approach and places matching block while rejecting wrong-color slot',
  tags: ['ant', 'slot', 'browser'],
  async run(ctx) {
    const { session } = await openSeededLevelSession(ctx, 'L09');
    try {
      // L09: b_pink=[0,1], b_mint=[0,2], s_pink=[3,1], s_mint=[3,2]
      // 1. Wrong-color drop: drag b_mint [0,2] onto s_pink [3,1] -> rejected, 0 steps, 0 placed
      await session.dragBoardCells([0, 2], [3, 1]);
      const afterWrong = await session.page.evaluate(() => ({
        steps: Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
        placed: Number(document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count') ?? 0),
      }));
      ctx.assert.equal(afterWrong.steps, 0);
      ctx.assert.equal(afterWrong.placed, 0);

      // 2. Fast drag (<0.25s ant approach) of b_pink [0,1] into s_pink [3,1] -> succeeds
      await session.dragBoardCells([0, 1], [3, 1], { steps: 3, stepDelayMs: 5 });
      const afterGood = await session.page.evaluate(() => ({
        steps: Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
        placed: Number(document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count') ?? 0),
      }));
      ctx.assert.equal(afterGood.steps, 1);
      ctx.assert.equal(afterGood.placed, 1);
    } finally {
      await session.close();
    }
  },
});

// ---------------------------------------------------------------------------
// F11 — Win Detection, Steps & Star Calculation (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F11-01',
  tier: 2,
  features: ['F11'],
  title: 'calculateStars hits exact par+2 and ceil(par*1.6) thresholds across par=3,4,5',
  tags: ['core', 'stars', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { calculateStars } = core.rules;

    // par = 5 -> 3★ <= 7, 2★ <= 8, 1★ >= 9
    ctx.assert.equal(calculateStars(7, 5), 3);
    ctx.assert.equal(calculateStars(8, 5), 2);
    ctx.assert.equal(calculateStars(9, 5), 1);

    // par = 4 -> 3★ <= 6, 2★ <= ceil(6.4)=7, 1★ >= 8
    ctx.assert.equal(calculateStars(6, 4), 3);
    ctx.assert.equal(calculateStars(7, 4), 2);
    ctx.assert.equal(calculateStars(8, 4), 1);

    // par = 3 -> ceil(4.8)=5 === 3+2, so 5->3★, 6->1★
    ctx.assert.equal(calculateStars(5, 3), 3);
    ctx.assert.equal(calculateStars(6, 3), 1);
  },
});

defineTest({
  id: 'T2-F11-02',
  tier: 2,
  features: ['F11'],
  title: 'Extreme step counts (0 and 10000) never return 0 stars and 200+ moves never trigger a fail state',
  tags: ['core', 'stars', 'no-fail', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(core.rules.calculateStars(0, 4), 3);
    ctx.assert.equal(core.rules.calculateStars(10000, 4), 1);

    const lvl = makeBaseLevel({
      size: [4, 4],
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's1', cell: [3, 3], accepts: 'pink' }],
    });
    let state = core.state.createGameState(lvl, 0);
    for (let i = 0; i < 200; i++) {
      const target = i % 2 === 0 ? [1, 0] : [0, 0];
      state = core.state.applyMove(state, 'b1', target).state;
    }
    ctx.assert.equal(state.steps, 200);
    ctx.assert.equal(state.won, false);
    const winRes = core.state.applyMove(state, 'b1', [3, 3]);
    ctx.assert.equal(winRes.state.won, true);
    ctx.assert.equal(core.rules.calculateStars(winRes.state.steps, lvl.par), 1);
  },
});

defineTest({
  id: 'T2-F11-03',
  tier: 2,
  features: ['F11'],
  title: 'Ch1 (0 slots) returns false for empty threads and wins iff all threads are free',
  tags: ['core', 'win', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    const emptyLvl = makeBaseLevel({ blocks: [], threads: [], slots: [] });
    const sEmpty = core.state.createGameState(emptyLvl, 0);
    ctx.assert.equal(core.rules.checkWin(sEmpty), false);
    ctx.assert.equal(sEmpty.won, false);

    const ch1Lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'a1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'a2', color: 'pink', cell: [4, 4], type: 'normal' },
        { id: 'b1', color: 'mint', cell: [0, 4], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['a1', 'a2'] },
        { id: 't2', color: 'mint', style: 'single', through: ['b1', 'b2'] },
      ],
      slots: [],
    });
    const s0 = core.state.createGameState(ch1Lvl, 0);
    ctx.assert.equal(s0.won, false);

    const s1 = core.state.applyMove(s0, 'b2', [0, 1]).state;
    ctx.assert.equal(s1.strands.t1, 'free');
    ctx.assert.equal(s1.strands.t2, 'free');
    ctx.assert.equal(s1.won, true);
  },
});

defineTest({
  id: 'T2-F11-04',
  tier: 2,
  features: ['F11'],
  title: 'Multi-slot level stays won=false at N-1 filled slots and flips won=true at Nth slot',
  tags: ['core', 'win', 'slots'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [
        { id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'm1', color: 'mint', cell: [0, 1], type: 'normal' },
      ],
      slots: [
        { id: 's1', cell: [3, 0], accepts: 'pink' },
        { id: 's2', cell: [3, 1], accepts: 'mint' },
      ],
    });
    const s0 = core.state.createGameState(lvl, 0);
    const s1 = core.state.applyMove(s0, 'p1', [3, 0]).state;
    ctx.assert.equal(s1.slots[0].filled, true);
    ctx.assert.equal(s1.slots[1].filled, false);
    ctx.assert.equal(s1.won, false);

    const s2 = core.state.applyMove(s1, 'm1', [3, 1]).state;
    ctx.assert.equal(s2.slots[1].filled, true);
    ctx.assert.equal(s2.won, true);
    ctx.assert.equal(s2.steps, 2);
  },
});

defineTest({
  id: 'T2-F11-05',
  tier: 2,
  features: ['F11'],
  title: 'Invalid move one step from victory never increments steps and never triggers won',
  tags: ['core', 'win', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's1', cell: [3, 0], accepts: 'pink' }],
      walls: [[1, 0]],
    });
    const s0 = core.state.createGameState(lvl, 0);
    const bad = core.state.applyMove(s0, 'p1', [3, 0]);
    ctx.assert.equal(bad.validation.valid, false);
    ctx.assert.equal(bad.validation.reason, 'wall_blocked');
    ctx.assert.equal(bad.state.steps, 0);
    ctx.assert.equal(bad.state.won, false);
  },
});

// ---------------------------------------------------------------------------
// F12 — Unlimited Undo (MoveRecord Diff) & Reset (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F12-01',
  tier: 2,
  features: ['F12'],
  title: 'undoMove on empty stack returns undone=null without incrementing undoCount',
  tags: ['core', 'undo', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.state.createGameState(
      makeBaseLevel({ blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }] }),
      0,
    );
    const res = core.state.undoMove(s0);
    ctx.assert.equal(res.undone, null);
    ctx.assert.equal(res.state, s0);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.equal(res.state.undoCount, 0);
  },
});

defineTest({
  id: 'T2-F12-02',
  tier: 2,
  features: ['F12'],
  title: 'undoMove from won=true un-places block, empties slot, and restores won=false',
  tags: ['core', 'undo', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's1', cell: [2, 0], accepts: 'pink' }],
    });
    const s0 = core.state.createGameState(lvl, 0);
    const sWon = core.state.applyMove(s0, 'p1', [2, 0]).state;
    ctx.assert.equal(sWon.won, true);
    ctx.assert.equal(sWon.blocks[0].placed, true);
    ctx.assert.equal(sWon.slots[0].filled, true);

    const { state: sUndone, undone } = core.state.undoMove(sWon);
    ctx.assert.assert(undone !== null);
    ctx.assert.equal(sUndone.won, false);
    ctx.assert.equal(sUndone.blocks[0].placed, false);
    ctx.assert.deepEqual(sUndone.blocks[0].cell, [0, 0]);
    ctx.assert.equal(sUndone.slots[0].filled, false);
    ctx.assert.equal(sUndone.steps, 0);
    ctx.assert.equal(sUndone.undoCount, 1);
  },
});

defineTest({
  id: 'T2-F12-03',
  tier: 2,
  features: ['F12'],
  title: 'In-level undo stack supports 30+ deep moves (> MAX_PERSISTED_UNDO=3) and rolls back cleanly',
  tags: ['core', 'undo', 'deep-stack'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      size: [5, 5],
      blocks: [
        { id: 'a', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b', color: 'mint', cell: [4, 4], type: 'normal' },
        { id: 'c', color: 'sky', cell: [0, 4], type: 'normal' },
        { id: 'd', color: 'butter', cell: [4, 0], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['a', 'b'] },
        { id: 't2', color: 'sky', style: 'single', through: ['c', 'd'] },
      ],
    });

    const initial = core.state.createGameState(lvl, 0);
    let cur = initial;
    for (let i = 0; i < 30; i++) {
      const target = [1 + (i % 3), Math.floor(i / 10)];
      if (target[0] === cur.blocks[0].cell[0] && target[1] === cur.blocks[0].cell[1]) {
        target[0] = (target[0] % 3) + 1;
      }
      const next = core.state.applyMove(cur, 'a', target);
      ctx.assert.equal(next.validation.valid, true);
      cur = next.state;
    }
    ctx.assert.equal(cur.steps, 30);
    ctx.assert.equal(cur.undoStack.length, 30);

    for (let i = 0; i < 30; i++) {
      const u = core.state.undoMove(cur);
      ctx.assert.assert(u.undone !== null);
      cur = u.state;
    }
    ctx.assert.equal(cur.steps, 0);
    ctx.assert.equal(cur.undoCount, 30);
    ctx.assert.equal(cur.undoStack.length, 0);
    ctx.assert.deepEqual(cur.blocks, initial.blocks);
    ctx.assert.deepEqual(cur.strands, initial.strands);
    ctx.assert.deepEqual(cur.knots, initial.knots);

    const extra = core.state.undoMove(cur);
    ctx.assert.equal(extra.undone, null);
  },
});

defineTest({
  id: 'T2-F12-04',
  tier: 2,
  features: ['F12'],
  title: 'Unlimited undo does not penalize 3-star rating when final steps <= par+2',
  tags: ['core', 'undo', 'stars'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      par: 4,
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's1', cell: [4, 0], accepts: 'pink' }],
    });

    let cur = core.state.createGameState(lvl, 0);
    for (let i = 1; i <= 10; i++) {
      cur = core.state.applyMove(cur, 'p1', [i % 2 === 1 ? 1 : 0, 0]).state;
    }
    for (let i = 0; i < 8; i++) {
      cur = core.state.undoMove(cur).state;
    }
    ctx.assert.equal(cur.steps, 2);
    ctx.assert.equal(cur.undoCount, 8);

    cur = core.state.applyMove(cur, 'p1', [2, 0]).state;
    cur = core.state.applyMove(cur, 'p1', [4, 0]).state;
    ctx.assert.equal(cur.won, true);
    ctx.assert.equal(cur.steps, 4);
    ctx.assert.equal(cur.undoCount, 8);
    ctx.assert.equal(core.rules.calculateStars(cur.steps, lvl.par), 3);
  },
});

defineTest({
  id: 'T2-F12-05',
  tier: 2,
  features: ['F12'],
  title: 'resetLevel clears steps, undoCount, undoStack, revealedGhosts, won, and resets startTimeMs',
  tags: ['core', 'reset', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const lvl = makeBaseLevel({
      blocks: [{ id: 'p1', color: 'pink', cell: [0, 0], type: 'normal' }],
      slots: [{ id: 's1', cell: [3, 0], accepts: 'pink' }],
      ghosts: [[1, 0]],
      walls: [[1, 0]],
    });
    let cur = core.state.createGameState(lvl, 100);
    cur = core.state.applyMove(cur, 'p1', [2, 0]).state;
    cur = core.state.undoMove(cur).state;
    cur = core.state.applyMove(cur, 'p1', [3, 0]).state;
    ctx.assert.equal(cur.won, true);
    ctx.assert.equal(cur.revealedGhosts.length, 1);
    ctx.assert.equal(cur.undoCount, 1);

    const reset = core.state.resetLevel(cur, 9999);
    ctx.assert.equal(reset.steps, 0);
    ctx.assert.equal(reset.undoCount, 0);
    ctx.assert.equal(reset.undoStack.length, 0);
    ctx.assert.deepEqual(reset.revealedGhosts, []);
    ctx.assert.equal(reset.won, false);
    ctx.assert.equal(reset.slots[0].filled, false);
    ctx.assert.equal(reset.blocks[0].placed, false);
    ctx.assert.deepEqual(reset.blocks[0].cell, [0, 0]);
    ctx.assert.equal(reset.startTimeMs, 9999);
  },
});
