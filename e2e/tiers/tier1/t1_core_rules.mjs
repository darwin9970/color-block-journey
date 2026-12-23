import { defineTest } from '../../helpers/registry.mjs';

function makeCrossedLevel() {
  return {
    id: 'T1-SYNTH-CROSSED',
    chapter: 1,
    index: 1,
    name: 'Synthetic Crossed',
    size: [3, 3],
    par: 1,
    blocks: [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      { id: 'b2', color: 'pink', cell: [2, 2], type: 'normal' },
      { id: 'b3', color: 'mint', cell: [0, 2], type: 'normal' },
      { id: 'b4', color: 'mint', cell: [2, 0], type: 'normal' },
    ],
    threads: [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2'] },
      { id: 't2', color: 'mint', style: 'single', through: ['b3', 'b4'] },
    ],
    slots: [],
    walls: [],
  };
}

function makeSlotDropLevel() {
  return {
    id: 'T1-SYNTH-DROP',
    chapter: 2,
    index: 10,
    name: 'Synthetic Slot Drop',
    size: [5, 5],
    par: 2,
    blocks: [
      { id: 'b1', color: 'pink', cell: [0, 3], type: 'normal' },
      { id: 'b2', color: 'mint', cell: [0, 1], type: 'normal' },
    ],
    threads: [],
    slots: [
      { id: 's1', cell: [4, 3], accepts: 'pink' },
      { id: 's2', cell: [4, 1], accepts: 'mint' },
    ],
    walls: [],
  };
}

async function pollUntil(fn, timeoutMs = 4000, intervalMs = 50) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return last;
}

async function ensureGameScreen(session, targetLevelId = null) {
  const getVisibleScreen = () =>
    session.page.evaluate(() => {
      for (const el of document.querySelectorAll('[data-screen]')) {
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' && r.width > 0 && r.height > 0) {
          return el.getAttribute('data-screen');
        }
      }
      return null;
    });

  const first = await pollUntil(getVisibleScreen, 8000);
  if (first === 'startup') {
    await pollUntil(async () => {
      const s = await getVisibleScreen();
      return s && s !== 'startup' ? s : null;
    }, 8000);
  }

  const current = await getVisibleScreen();
  if (current === 'main') {
    await session.page.evaluate(() => {
      const btn =
        document.querySelector('[data-action="continue"]') ||
        document.querySelector('[data-hud-btn="continue"]') ||
        document.querySelector('[data-nav="game"]') ||
        document.querySelector('[data-screen="main"] button');
      if (btn) btn.click();
    });
  }

  await session.waitScreen('game', 8000);

  if (targetLevelId) {
    const activeId = await session.page.evaluate(() =>
      document.querySelector('[data-level-id]')?.getAttribute('data-level-id'),
    );
    if (activeId !== targetLevelId) {
      await session.page.evaluate((lvlId) => {
        const node = document.querySelector(`[data-level-node="${lvlId}"], [data-select-level="${lvlId}"]`);
        if (node) node.click();
      }, targetLevelId);
    }
  }
}

// ============================================================================
// F06: Integer Grid & Entity Model
// ============================================================================

defineTest({
  id: 'T1-F06-01',
  tier: 1,
  features: ['F06'],
  title: 'createGameState initializes [col,row] coordinates, steps=0, undoCount=0, won=false',
  tags: ['core', 'grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F06-LVL',
      chapter: 4,
      index: 28,
      name: 'Grid Init',
      size: [5, 4],
      par: 3,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 1], type: 'anchor' },
        { id: 'b3', color: 'butter', cell: [4, 3], type: 'linked', linkGroup: 'g1' },
      ],
      threads: [],
      slots: [{ id: 's1', cell: [3, 2], accepts: 'pink' }],
      walls: [[1, 1]],
    };

    const state = core.createGameState(level, 1234);
    ctx.assert.equal(state.blocks.length, 3);
    ctx.assert.deepEqual(state.blocks[0].cell, [0, 0]);
    ctx.assert.deepEqual(state.blocks[1].cell, [2, 1]);
    ctx.assert.deepEqual(state.blocks[2].cell, [4, 3]);
    ctx.assert.equal(state.blocks[0].placed, false);
    ctx.assert.equal(state.blocks[2].linkGroup, 'g1');
    ctx.assert.equal(state.slots[0].filled, false);
    ctx.assert.equal(state.startTimeMs, 1234);
    ctx.assert.equal(state.steps, 0);
    ctx.assert.equal(state.undoCount, 0);
    ctx.assert.deepEqual(state.undoStack, []);
    ctx.assert.equal(state.won, false);
  },
});

defineTest({
  id: 'T1-F06-02',
  tier: 1,
  features: ['F06'],
  title: 'createGameState syncs pre-placed blocks (placed: true) with overlapping slots',
  tags: ['core', 'grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F06-PREPLACED',
      chapter: 2,
      index: 12,
      name: 'Preplaced Sync',
      size: [4, 4],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [2, 2], type: 'normal', placed: true },
        { id: 'b2', color: 'mint', cell: [0, 0], type: 'normal' },
      ],
      threads: [],
      slots: [
        { id: 's1', cell: [2, 2], accepts: 'pink' },
        { id: 's2', cell: [3, 3], accepts: 'mint' },
      ],
      walls: [],
    };

    const state = core.createGameState(level, 100);
    ctx.assert.equal(state.blocks[0].placed, true);
    ctx.assert.equal(state.slots[0].filled, true);
    ctx.assert.equal(state.slots[1].filled, false);
    ctx.assert.equal(state.won, false);
  },
});

defineTest({
  id: 'T1-F06-03',
  tier: 1,
  features: ['F06'],
  title: 'expandThreadSegments expands multi-block threads and static bends',
  tags: ['core', 'grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [2, 1], type: 'normal', placed: false },
      { id: 'b3', color: 'sky', cell: [4, 2], type: 'normal', placed: false },
    ];
    const threads = [
      {
        id: 't1',
        color: 'pink',
        style: 'single',
        through: ['b1', 'b2', 'b3'],
        bends: {
          0: [[2, 0]],
          1: [[2, 2]],
        },
      },
    ];

    const segs = core.expandThreadSegments(threads, blocks);
    ctx.assert.equal(segs.length, 4);
    ctx.assert.deepEqual(segs.map((s) => s.subIdx), [0, 1, 2, 3]);
    ctx.assert.deepEqual(segs[0], { strandId: 't1', subIdx: 0, a: [0, 0], b: [2, 0] });
    ctx.assert.deepEqual(segs[1], { strandId: 't1', subIdx: 1, a: [2, 0], b: [2, 1] });
    ctx.assert.deepEqual(segs[2], { strandId: 't1', subIdx: 2, a: [2, 1], b: [2, 2] });
    ctx.assert.deepEqual(segs[3], { strandId: 't1', subIdx: 3, a: [2, 2], b: [4, 2] });
  },
});

defineTest({
  id: 'T1-F06-04',
  tier: 1,
  features: ['F06'],
  title: 'expandThreadSegments skips collapsed zero-length sub-segments',
  tags: ['core', 'grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal', placed: false },
      { id: 'b3', color: 'sky', cell: [4, 2], type: 'normal', placed: false },
    ];
    const threads = [
      {
        id: 't1',
        color: 'pink',
        style: 'single',
        through: ['b1', 'b2', 'b3'],
        bends: {
          0: [[2, 0]],
          1: [[2, 2]],
        },
      },
    ];

    const segs = core.expandThreadSegments(threads, blocks);
    ctx.assert.equal(segs.length, 3);
    ctx.assert.deepEqual(segs.map((s) => s.subIdx), [0, 1, 2]);
    ctx.assert.deepEqual(segs[0], { strandId: 't1', subIdx: 0, a: [0, 0], b: [2, 0] });
    ctx.assert.deepEqual(segs[1], { strandId: 't1', subIdx: 1, a: [2, 0], b: [2, 2] });
    ctx.assert.deepEqual(segs[2], { strandId: 't1', subIdx: 2, a: [2, 2], b: [4, 2] });
  },
});

defineTest({
  id: 'T1-F06-05',
  tier: 1,
  features: ['F06'],
  title: 'cellsEqual and cellKey produce canonical [col,row] equality and col,row keys',
  tags: ['core', 'grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(core.cellsEqual([2, 3], [2, 3]), true);
    ctx.assert.equal(core.cellsEqual([2, 3], [3, 2]), false);
    ctx.assert.equal(core.cellKey([0, 4]), '0,4');
    ctx.assert.equal(core.cellKey([12, 7]), '12,7');
  },
});

// ============================================================================
// F07: Pairwise Yarn Intersection & Strand Lock/Free
// ============================================================================

defineTest({
  id: 'T1-F07-01',
  tier: 1,
  features: ['F07'],
  title: 'Crossing segments lock both strands and compute exact KnotPoint',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const state = core.createGameState(makeCrossedLevel());

    ctx.assert.equal(state.strands.t1, 'locked');
    ctx.assert.equal(state.strands.t2, 'locked');
    ctx.assert.equal(state.knots.length, 1);
    ctx.assert.deepEqual(state.knots[0], {
      x: 1,
      y: 1,
      threadA: 't1',
      segA: 0,
      threadB: 't2',
      segB: 0,
      collinear: false,
    });
  },
});

defineTest({
  id: 'T1-F07-02',
  tier: 1,
  features: ['F07'],
  title: 'Collinear overlapping segments lock strands with collinear: true',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 1], type: 'normal', placed: false },
      { id: 'b2', color: 'pink', cell: [3, 1], type: 'normal', placed: false },
      { id: 'b3', color: 'mint', cell: [1, 1], type: 'normal', placed: false },
      { id: 'b4', color: 'mint', cell: [4, 1], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2'] },
      { id: 't2', color: 'mint', style: 'single', through: ['b3', 'b4'] },
    ];

    const topo = core.evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.t1, 'locked');
    ctx.assert.equal(topo.strands.t2, 'locked');
    ctx.assert.equal(topo.knots.length, 1);
    ctx.assert.equal(topo.knots[0].collinear, true);
    ctx.assert.equal(topo.knots[0].x, 2);
    ctx.assert.equal(topo.knots[0].y, 1);
  },
});

defineTest({
  id: 'T1-F07-03',
  tier: 1,
  features: ['F07'],
  title: 'Shared endpoints and same-strand adjacent segments (abs(diff)===1) stay free',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(core.segIntersect([0, 0], [2, 0], [2, 0], [2, 2]), false);

    // Folding back along the same line: (0,0) -> (3,0) -> (1,0)
    // subIdx 0 and subIdx 1 are consecutive (|0-1|===1) and share endpoint (3,0)
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'pink', cell: [3, 0], type: 'normal', placed: false },
      { id: 'b3', color: 'pink', cell: [1, 0], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2', 'b3'] },
    ];

    const topo = core.evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.t1, 'free');
    ctx.assert.deepEqual(topo.knots, []);
  },
});

defineTest({
  id: 'T1-F07-04',
  tier: 1,
  features: ['F07'],
  title: 'Same-strand non-adjacent self-intersection (abs(diff)>=2) locks strand',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'pink', cell: [2, 2], type: 'normal', placed: false },
      { id: 'b3', color: 'pink', cell: [2, 0], type: 'normal', placed: false },
      { id: 'b4', color: 'pink', cell: [0, 2], type: 'normal', placed: false },
    ];
    const threads = [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2', 'b3', 'b4'] },
    ];

    const topo = core.evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.t1, 'locked');
    ctx.assert.equal(topo.knots.length, 1);
    ctx.assert.equal(topo.knots[0].threadA, 't1');
    ctx.assert.equal(topo.knots[0].threadB, 't1');
    ctx.assert.equal(topo.knots[0].x, 1);
    ctx.assert.equal(topo.knots[0].y, 1);
  },
});

defineTest({
  id: 'T1-F07-05',
  tier: 1,
  features: ['F07'],
  title: 'Moving a block to untangle crossing transitions strands from locked to free',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeCrossedLevel(), 100);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');
    ctx.assert.equal(s0.knots.length, 1);
    ctx.assert.equal(core.isBlockFree(s0, 'b1'), false);

    // Move b1 from [0,0] to [1,2]: segment [1,2]->[2,2] does not intersect [0,2]->[2,0]
    const res = core.applyMove(s0, 'b1', [1, 2]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.equal(res.state.strands.t1, 'free');
    ctx.assert.equal(res.state.strands.t2, 'free');
    ctx.assert.equal(res.state.knots.length, 0);
    ctx.assert.equal(core.isBlockFree(res.state, 'b1'), true);
  },
});

// ============================================================================
// F08: Single-Finger Touch & Drag State Machine
// ============================================================================

defineTest({
  id: 'T1-F08-01',
  tier: 1,
  features: ['F08'],
  title: 'TOUCH & MOTION tokens define single-finger 6px threshold and +8pt hit pad',
  tags: ['core', 'drag'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.MOTION.dragThresholdPx, 6);
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8);
    ctx.assert.equal(theme.MOTION.slotDropRadius, 0.4);
  },
});

defineTest({
  id: 'T1-F08-02',
  tier: 1,
  features: ['F08'],
  title: 'validateDrop rounds fractional grid drops to nearest cell & snaps within 0.4 slot radius',
  tags: ['core', 'drag'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const state = core.createGameState(makeSlotDropLevel());

    const emptyDrop = core.validateDrop(state, 'b1', 2.35, 1.85);
    ctx.assert.equal(emptyDrop.valid, true);
    ctx.assert.deepEqual(emptyDrop.targetCell, [2, 2]);
    ctx.assert.equal(emptyDrop.targetSlotId, undefined);

    // Slot s1 is at [4, 3]; drop at (3.7, 3.0) is distance 0.3 <= 0.4
    const slotDrop = core.validateDrop(state, 'b1', 3.7, 3.0);
    ctx.assert.equal(slotDrop.valid, true);
    ctx.assert.deepEqual(slotDrop.targetCell, [4, 3]);
    ctx.assert.equal(slotDrop.targetSlotId, 's1');
  },
});

defineTest({
  id: 'T1-F08-03',
  tier: 1,
  features: ['F08'],
  title: 'Single-finger dragBoardCells moves a block and increments data-steps',
  tags: ['browser', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      const beforeSteps = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
      );
      ctx.assert.equal(beforeSteps, 0);

      await session.dragBoardCells([0, 0], [1, 0]);
      const afterSteps = await pollUntil(async () => {
        const val = await session.page.evaluate(() =>
          Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
        );
        return val > beforeSteps ? val : null;
      }, 2000);

      ctx.assert.equal(afterSteps, 1);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F08-04',
  tier: 1,
  features: ['F08'],
  title: 'Sub-threshold pointer tap (<=6px) does not move block or increment steps',
  tags: ['browser', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      const metrics = await session.getBoardMetrics();
      const c = metrics.cellCenter(0, 0);

      await session.dragBoardCells(c, { x: c.x + 3, y: c.y + 2 }, { steps: 2 });

      await new Promise((r) => setTimeout(r, 150));
      const steps = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
      );
      ctx.assert.equal(steps, 0, 'Sub-threshold <=6px tap must not trigger a move');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F08-05',
  tier: 1,
  features: ['F08'],
  title: 'multiTouchBoard ignores second finger and keeps board non-zoomable',
  tags: ['browser', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      const before = await session.page.evaluate(() => ({
        w: window.innerWidth,
        h: window.innerHeight,
        scale: window.visualViewport?.scale ?? 1,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
      }));

      await session.multiTouchBoard([0, 0], [2, 0]);
      await new Promise((r) => setTimeout(r, 150));

      const after = await session.page.evaluate(() => ({
        w: window.innerWidth,
        h: window.innerHeight,
        scale: window.visualViewport?.scale ?? 1,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
      }));

      ctx.assert.deepEqual(after, before, 'Multi-touch pinch must not zoom or scroll the viewport');
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F08-06',
  tier: 1,
  features: ['F08'],
  title: 'Mid-drag interruption cleanly resets drag without queueing stale moves',
  tags: ['browser', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      const metrics = await session.getBoardMetrics();
      const startPt = metrics.cellCenter(0, 0);
      const midPt = metrics.cellCenter(1, 0);
      if (session.page.mouse) {
        await session.page.mouse.move(startPt.x, startPt.y);
        await session.page.mouse.down();
        await session.page.mouse.move(midPt.x, midPt.y, { steps: 5 });
        await session.triggerVisibilityChange(true);
        await session.page.mouse.up();
      } else {
        await session.dragBoardCells([0, 0], [1, 0], { hold: true });
        await session.triggerVisibilityChange(true);
        await session.page.evaluate(() => {
          const el = document.querySelector('[data-board-canvas]') || document;
          el.dispatchEvent(new Event('touchend', { bubbles: true }));
          window.dispatchEvent(new Event('pointerup'));
        });
      }

      const stepsAfterInterrupt = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
      );
      ctx.assert.equal(stepsAfterInterrupt, 0, 'Interrupted drag must not commit step');

      // Resume from background & pause if auto-paused
      await session.triggerVisibilityChange(false);
      await session.page.evaluate(() => {
        const resumeBtn =
          document.querySelector('[data-action="resume"]') ||
          document.querySelector('[data-hud-btn="resume"]') ||
          document.querySelector('[data-screen="pause"]');
        if (resumeBtn) resumeBtn.click();
      });
      await session.waitScreen('game', 4000);

      // Verify board remains responsive with a fresh valid drag
      await session.dragBoardCells([0, 0], [1, 0]);
      const stepsAfterResume = await pollUntil(async () => {
        const val = await session.page.evaluate(() =>
          Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? 0),
        );
        return val === 1 ? val : null;
      }, 2000);
      ctx.assert.equal(stepsAfterResume, 1);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F09: Bresenham Straight-Line Path Validation
// ============================================================================

defineTest({
  id: 'T1-F09-01',
  tier: 1,
  features: ['F09'],
  title: 'bresenhamLine computes exact integer cells for cardinal, diagonal, shallow, and steep lines',
  tags: ['core', 'path'],
  async run(ctx) {
    const { bresenhamLine } = await ctx.core.loadCore();

    ctx.assert.deepEqual(bresenhamLine([0, 0], [3, 0]), [[1, 0], [2, 0], [3, 0]]);
    ctx.assert.deepEqual(bresenhamLine([0, 0], [3, 3]), [[1, 1], [2, 2], [3, 3]]);
    ctx.assert.deepEqual(bresenhamLine([0, 0], [4, 1]), [[1, 0], [2, 0], [3, 1], [4, 1]]);
    ctx.assert.deepEqual(bresenhamLine([0, 0], [1, 4]), [[0, 1], [0, 2], [1, 3], [1, 4]]);
    ctx.assert.deepEqual(bresenhamLine([1, 1], [1, 1]), []);
  },
});

defineTest({
  id: 'T1-F09-02',
  tier: 1,
  features: ['F09'],
  title: 'validateMove approves unobstructed straight path and applyMove updates cell & steps',
  tags: ['core', 'path'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F09-OPEN',
      chapter: 1,
      index: 1,
      name: 'Open Path',
      size: [5, 4],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [],
    };
    const s0 = core.createGameState(level);
    const val = core.validateMove(s0, 'b1', [3, 1]);
    ctx.assert.equal(val.valid, true);
    ctx.assert.equal(val.reason, 'none');

    const res = core.applyMove(s0, 'b1', [3, 1]);
    ctx.assert.equal(res.validation.valid, true);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [3, 1]);
    ctx.assert.equal(res.state.steps, 1);
  },
});

defineTest({
  id: 'T1-F09-03',
  tier: 1,
  features: ['F09'],
  title: 'validateMove rejects wall_blocked on intermediate or destination wall cell',
  tags: ['core', 'path'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F09-WALL',
      chapter: 1,
      index: 1,
      name: 'Wall Path',
      size: [5, 3],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [[2, 0]],
    };
    const s0 = core.createGameState(level);

    const passWall = core.validateMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(passWall.valid, false);
    ctx.assert.equal(passWall.reason, 'wall_blocked');
    ctx.assert.deepEqual(passWall.blockedCell, [2, 0]);

    const landWall = core.validateMove(s0, 'b1', [2, 0]);
    ctx.assert.equal(landWall.valid, false);
    ctx.assert.equal(landWall.reason, 'wall_blocked');
    ctx.assert.deepEqual(landWall.blockedCell, [2, 0]);

    const res = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [0, 0]);
  },
});

defineTest({
  id: 'T1-F09-04',
  tier: 1,
  features: ['F09'],
  title: 'validateMove rejects block_occupied for unplaced and placed intermediate/dest blocks',
  tags: ['core', 'path'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F09-OCC',
      chapter: 2,
      index: 10,
      name: 'Occupied Path',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 0], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [0, 2], type: 'normal', placed: true },
      ],
      threads: [],
      slots: [{ id: 's3', cell: [0, 2], accepts: 'butter' }],
      walls: [],
    };
    const s0 = core.createGameState(level);

    const hitUnplaced = core.validateMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(hitUnplaced.valid, false);
    ctx.assert.equal(hitUnplaced.reason, 'block_occupied');
    ctx.assert.deepEqual(hitUnplaced.blockedCell, [2, 0]);
    ctx.assert.equal(hitUnplaced.blockedByBlockId, 'b2');

    const hitPlaced = core.validateMove(s0, 'b1', [0, 3]);
    ctx.assert.equal(hitPlaced.valid, false);
    ctx.assert.equal(hitPlaced.reason, 'block_occupied');
    ctx.assert.deepEqual(hitPlaced.blockedCell, [0, 2]);
    ctx.assert.equal(hitPlaced.blockedByBlockId, 'b3');
  },
});

defineTest({
  id: 'T1-F09-05',
  tier: 1,
  features: ['F09'],
  title: 'validateMove permits passing over an unfilled slot without stopping',
  tags: ['core', 'path'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F09-PASS-SLOT',
      chapter: 2,
      index: 10,
      name: 'Pass Over Slot',
      size: [4, 2],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [1, 0], accepts: 'mint' }],
      walls: [],
    };
    const s0 = core.createGameState(level);
    const val = core.validateMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(val.valid, true);
    ctx.assert.equal(val.reason, 'none');
    ctx.assert.equal(val.targetSlotId, undefined);

    const res = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.deepEqual(res.state.blocks[0].cell, [3, 0]);
    ctx.assert.equal(res.state.blocks[0].placed, false);
    ctx.assert.equal(res.state.slots[0].filled, false);
    ctx.assert.equal(res.state.steps, 1);
  },
});

// ============================================================================
// F10: Ant Carrying & Same/Wrong-Color Slot Placement
// ============================================================================

defineTest({
  id: 'T1-F10-01',
  tier: 1,
  features: ['F10'],
  title: 'canSummonAnt & isBlockFree return true only for unplaced, non-anchor, free blocks',
  tags: ['core', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F10-FREE',
      chapter: 3,
      index: 20,
      name: 'Free Check',
      size: [5, 5],
      par: 2,
      blocks: [
        { id: 'b_free', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b_linked', color: 'mint', cell: [4, 0], type: 'linked', linkGroup: 'g1' },
        { id: 'b_anchor', color: 'butter', cell: [2, 0], type: 'anchor' },
        { id: 'b_placed', color: 'sky', cell: [4, 4], type: 'normal', placed: true },
        { id: 'b_lock1', color: 'lav', cell: [0, 4], type: 'normal' },
        { id: 'b_lock2', color: 'lav', cell: [3, 2], type: 'normal' },
        { id: 'b_lock3', color: 'cream', cell: [0, 2], type: 'normal' },
        { id: 'b_lock4', color: 'cream', cell: [3, 4], type: 'normal' },
      ],
      threads: [
        { id: 't_free', color: 'pink', style: 'single', through: ['b_free', 'b_anchor'] },
        { id: 't_c1', color: 'lav', style: 'single', through: ['b_lock1', 'b_lock2'] },
        { id: 't_c2', color: 'cream', style: 'single', through: ['b_lock3', 'b_lock4'] },
      ],
      slots: [{ id: 's_placed', cell: [4, 4], accepts: 'sky' }],
      walls: [],
    };
    const state = core.createGameState(level);

    ctx.assert.equal(core.isBlockFree(state, 'b_free'), true);
    ctx.assert.equal(core.canSummonAnt(state, 'b_free'), true);
    ctx.assert.equal(core.canSummonAnt(state, 'b_linked'), true);
    ctx.assert.equal(core.isBlockFree(state, 'b_anchor'), false);
    ctx.assert.equal(core.canSummonAnt(state, 'b_anchor'), false);
    ctx.assert.equal(core.isBlockFree(state, 'b_placed'), false);
    ctx.assert.equal(core.canSummonAnt(state, 'b_placed'), false);
    ctx.assert.equal(core.isBlockFree(state, 'b_lock1'), false);
    ctx.assert.equal(core.canSummonAnt(state, 'b_lock1'), false);
  },
});

defineTest({
  id: 'T1-F10-02',
  tier: 1,
  features: ['F10'],
  title: 'Dropping free block within 0.4 units of matching slot locks placed=true & filled=true',
  tags: ['core', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeSlotDropLevel());

    const drop = core.validateDrop(s0, 'b1', 3.7, 3.2); // dist to [4,3] is ~0.36 <= 0.4
    ctx.assert.equal(drop.valid, true);
    ctx.assert.equal(drop.targetSlotId, 's1');
    ctx.assert.deepEqual(drop.targetCell, [4, 3]);

    const res = core.applyMove(s0, 'b1', drop.targetCell);
    ctx.assert.equal(res.state.blocks[0].placed, true);
    ctx.assert.equal(res.state.slots[0].filled, true);
    ctx.assert.deepEqual(res.moveRecord.placed, { slotId: 's1' });
  },
});

defineTest({
  id: 'T1-F10-03',
  tier: 1,
  features: ['F10'],
  title: 'Dropping free block onto wrong-color slot rejects with slot_wrong_color',
  tags: ['core', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeSlotDropLevel());

    // b1 is pink, s2 at [4,1] accepts mint
    const val = core.validateMove(s0, 'b1', [4, 1]);
    ctx.assert.equal(val.valid, false);
    ctx.assert.equal(val.reason, 'slot_wrong_color');
    ctx.assert.deepEqual(val.blockedCell, [4, 1]);

    const res = core.applyMove(s0, 'b1', [4, 1]);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.equal(res.state.blocks[0].placed, false);
  },
});

defineTest({
  id: 'T1-F10-04',
  tier: 1,
  features: ['F10'],
  title: 'Dropping locked block onto matching-color slot rejects with strand_locked',
  tags: ['core', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      ...makeCrossedLevel(),
      chapter: 3,
      slots: [{ id: 's1', cell: [1, 0], accepts: 'pink' }],
    };
    const s0 = core.createGameState(level);
    ctx.assert.equal(s0.strands.t1, 'locked');

    const val = core.validateMove(s0, 'b1', [1, 0]);
    ctx.assert.equal(val.valid, false);
    ctx.assert.equal(val.reason, 'strand_locked');
    ctx.assert.deepEqual(val.blockedCell, [1, 0]);

    const res = core.applyMove(s0, 'b1', [1, 0]);
    ctx.assert.equal(res.state.steps, 0);
    ctx.assert.equal(res.state.blocks[0].placed, false);
  },
});

defineTest({
  id: 'T1-F10-05',
  tier: 1,
  features: ['F10'],
  title: 'Dropping at > 0.4 units from unfilled slot center rejects with drop_too_far',
  tags: ['core', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeSlotDropLevel());

    // [4, 3] is nearest rounded cell for (3.55, 3.0), dist = 0.45 > 0.4
    const drop = core.validateDrop(s0, 'b1', 3.55, 3.0);
    ctx.assert.equal(drop.valid, false);
    ctx.assert.equal(drop.reason, 'drop_too_far');
    ctx.assert.deepEqual(drop.targetCell, [4, 3]);
  },
});

defineTest({
  id: 'T1-F10-06',
  tier: 1,
  features: ['F10'],
  title: 'Playing L09 in preview carries free block into matching slot and increments data-placed-count',
  tags: ['browser', 'ant'],
  async run(ctx) {
    const l09Seed = {
      cbj_save_v1: {
        version: 1,
        hasSeenIntro: true,
        highestUnlockedLevel: 9,
        levels: {},
        dailyCompletedDates: [],
        tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
        settings: {
          bgmEnabled: true,
          sfxEnabled: true,
          hapticsEnabled: true,
          colorblindMode: false,
          leftHandedMode: false,
        },
        activeLevel: {
          levelId: 'L09',
          blocks: [
            { id: 'b_pink', cell: [0, 1], placed: false },
            { id: 'b_mint', cell: [0, 2], placed: false },
          ],
          slots: [
            { id: 's_pink', filled: false },
            { id: 's_mint', filled: false },
          ],
          revealedGhosts: [],
          steps: 0,
          undoCount: 0,
          undoSnapshots: [],
          elapsedMs: 0,
        },
      },
    };

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: l09Seed,
    });
    try {
      await ensureGameScreen(session, 'L09');

      // Drag b_pink [0,1] -> s_pink [3,1]
      await session.dragBoardCells([0, 1], [3, 1]);
      const placedAfterOne = await pollUntil(async () => {
        const count = await session.page.evaluate(() =>
          Number(document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count') ?? 0),
        );
        return count >= 1 ? count : null;
      }, 3000);
      ctx.assert.equal(placedAfterOne, 1);

      // Drag b_mint [0,2] -> s_mint [3,2]
      await session.dragBoardCells([0, 2], [3, 2]);
      const finished = await pollUntil(async () => {
        return session.page.evaluate(() => {
          const count = Number(document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count') ?? 0);
          const resultEl = document.querySelector('[data-screen="result"]');
          const resultVisible = resultEl && window.getComputedStyle(resultEl).display !== 'none';
          return count >= 2 || resultVisible ? { count, resultVisible: Boolean(resultVisible) } : null;
        });
      }, 4000);
      ctx.assert.assert(finished !== null, 'Expected L09 second slot placement to complete or reach result');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F11: Win Detection, Steps & Star Calculation
// ============================================================================

defineTest({
  id: 'T1-F11-01',
  tier: 1,
  features: ['F11'],
  title: 'Ch1 untangle-only level (slots=[]) wins iff all threads become free',
  tags: ['core', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeCrossedLevel());
    ctx.assert.equal(s0.won, false);
    ctx.assert.equal(core.checkWin(s0), false);

    const res = core.applyMove(s0, 'b1', [1, 2]);
    ctx.assert.equal(res.state.won, true);
    ctx.assert.equal(core.checkWin(res.state), true);
  },
});

defineTest({
  id: 'T1-F11-02',
  tier: 1,
  features: ['F11'],
  title: 'Ch2-5 slot level wins only when every slot is filled',
  tags: ['core', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeSlotDropLevel());
    ctx.assert.equal(s0.won, false);

    const m1 = core.applyMove(s0, 'b1', [4, 3]);
    ctx.assert.equal(m1.validation.valid, true);
    ctx.assert.equal(m1.state.won, false);
    ctx.assert.equal(core.checkWin(m1.state), false);

    const m2 = core.applyMove(m1.state, 'b2', [4, 1]);
    ctx.assert.equal(m2.validation.valid, true);
    ctx.assert.equal(m2.state.won, true);
    ctx.assert.equal(core.checkWin(m2.state), true);
  },
});

defineTest({
  id: 'T1-F11-03',
  tier: 1,
  features: ['F11'],
  title: 'Valid moves increment steps by 1 while invalid moves add 0 steps',
  tags: ['core', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F11-STEPS',
      chapter: 1,
      index: 1,
      name: 'Step Counter',
      size: [4, 3],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [[2, 0]],
    };
    const s0 = core.createGameState(level);
    const bad = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(bad.validation.valid, false);
    ctx.assert.equal(bad.state.steps, 0);

    const good1 = core.applyMove(bad.state, 'b1', [1, 0]);
    ctx.assert.equal(good1.validation.valid, true);
    ctx.assert.equal(good1.state.steps, 1);

    const good2 = core.applyMove(good1.state, 'b1', [1, 1]);
    ctx.assert.equal(good2.validation.valid, true);
    ctx.assert.equal(good2.state.steps, 2);
  },
});

defineTest({
  id: 'T1-F11-04',
  tier: 1,
  features: ['F11'],
  title: 'calculateStars matches 3* <= par+2, 2* <= ceil(par*1.6), 1* otherwise',
  tags: ['core', 'win'],
  async run(ctx) {
    const { calculateStars } = await ctx.core.loadCore();

    // par = 5 -> 3* <= 7, 2* <= 8, 1* >= 9
    ctx.assert.equal(calculateStars(1, 5), 3);
    ctx.assert.equal(calculateStars(7, 5), 3);
    ctx.assert.equal(calculateStars(8, 5), 2);
    ctx.assert.equal(calculateStars(9, 5), 1);
    ctx.assert.equal(calculateStars(999, 5), 1);

    // par = 4 -> 3* <= 6, 2* <= ceil(6.4) = 7, 1* >= 8
    ctx.assert.equal(calculateStars(6, 4), 3);
    ctx.assert.equal(calculateStars(7, 4), 2);
    ctx.assert.equal(calculateStars(8, 4), 1);
  },
});

defineTest({
  id: 'T1-F11-05',
  tier: 1,
  features: ['F11'],
  title: 'checkWin returns false when both slots and threads are empty',
  tags: ['core', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const emptyLevel = {
      id: 'T1-F11-EMPTY',
      chapter: 1,
      index: 1,
      name: 'Empty',
      size: [3, 3],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [],
      walls: [],
    };
    const s = core.createGameState(emptyLevel);
    ctx.assert.equal(core.checkWin(s), false);
    ctx.assert.equal(s.won, false);
  },
});

// ============================================================================
// F12: Unlimited Undo (MoveRecord Diff) & Reset
// ============================================================================

defineTest({
  id: 'T1-F12-01',
  tier: 1,
  features: ['F12'],
  title: 'undoMove reverts basic move, decrements steps, increments undoCount',
  tags: ['core', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeSlotDropLevel());
    const m1 = core.applyMove(s0, 'b1', [2, 3]);
    ctx.assert.equal(m1.state.steps, 1);

    const u1 = core.undoMove(m1.state);
    ctx.assert.assert(u1.undone !== null);
    ctx.assert.deepEqual(u1.undone.from, [0, 3]);
    ctx.assert.deepEqual(u1.undone.to, [2, 3]);
    ctx.assert.deepEqual(u1.state.blocks[0].cell, [0, 3]);
    ctx.assert.equal(u1.state.steps, 0);
    ctx.assert.equal(u1.state.undoCount, 1);
  },
});

defineTest({
  id: 'T1-F12-02',
  tier: 1,
  features: ['F12'],
  title: 'undoMove unplaces block, unfills slot, and reverts won from true to false',
  tags: ['core', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F12-WIN-UNDO',
      chapter: 2,
      index: 10,
      name: 'Win Undo',
      size: [4, 2],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [3, 0], accepts: 'pink' }],
      walls: [],
    };
    const s0 = core.createGameState(level);
    const m1 = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(m1.state.won, true);
    ctx.assert.equal(m1.state.blocks[0].placed, true);
    ctx.assert.equal(m1.state.slots[0].filled, true);

    const u1 = core.undoMove(m1.state);
    ctx.assert.equal(u1.state.won, false);
    ctx.assert.equal(u1.state.blocks[0].placed, false);
    ctx.assert.equal(u1.state.slots[0].filled, false);
    ctx.assert.deepEqual(u1.state.blocks[0].cell, [0, 0]);
    ctx.assert.equal(u1.state.steps, 0);
    ctx.assert.equal(u1.state.undoCount, 1);
  },
});

defineTest({
  id: 'T1-F12-03',
  tier: 1,
  features: ['F12'],
  title: 'Unlimited in-level undo reverses 12-move chain & leaves stars unaffected',
  tags: ['core', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeCrossedLevel(); // par = 1
    let s = core.createGameState(level);

    for (let i = 0; i < 12; i += 1) {
      const target = i % 2 === 0 ? [1, 0] : [0, 0];
      const m = core.applyMove(s, 'b1', target);
      ctx.assert.equal(m.validation.valid, true);
      s = m.state;
    }
    ctx.assert.equal(s.steps, 12);

    for (let i = 0; i < 12; i += 1) {
      const u = core.undoMove(s);
      ctx.assert.assert(u.undone !== null);
      s = u.state;
    }
    ctx.assert.equal(s.steps, 0);
    ctx.assert.equal(s.undoCount, 12);
    ctx.assert.deepEqual(s.blocks[0].cell, [0, 0]);

    const solved = core.applyMove(s, 'b1', [1, 2]);
    ctx.assert.equal(solved.state.won, true);
    ctx.assert.equal(solved.state.steps, 1);
    ctx.assert.equal(core.calculateStars(solved.state.steps, level.par), 3);
  },
});

defineTest({
  id: 'T1-F12-04',
  tier: 1,
  features: ['F12'],
  title: 'undoMove on empty undoStack is a safe no-op returning undone: null',
  tags: ['core', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.createGameState(makeCrossedLevel());
    const u0 = core.undoMove(s0);
    ctx.assert.equal(u0.undone, null);
    ctx.assert.equal(u0.state, s0);
    ctx.assert.equal(u0.state.steps, 0);
    ctx.assert.equal(u0.state.undoCount, 0);
  },
});

defineTest({
  id: 'T1-F12-05',
  tier: 1,
  features: ['F12'],
  title: 'resetLevel restores initial positions, clears steps, undoCount, undoStack, revealedGhosts',
  tags: ['core', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'T1-F12-RESET',
      chapter: 5,
      index: 40,
      name: 'Reset Full',
      size: [5, 3],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [4, 0], accepts: 'pink' }],
      walls: [[2, 0]],
      ghosts: [[2, 0]],
    };
    const s0 = core.createGameState(level, 100);
    const m1 = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.deepEqual(m1.state.revealedGhosts, ['2,0']);
    const u1 = core.undoMove(m1.state);
    const m2 = core.applyMove(u1.state, 'b1', [4, 0]);
    ctx.assert.equal(m2.state.won, true);

    const reset = core.resetLevel(m2.state, 5000);
    ctx.assert.equal(reset.steps, 0);
    ctx.assert.equal(reset.undoCount, 0);
    ctx.assert.deepEqual(reset.undoStack, []);
    ctx.assert.deepEqual(reset.revealedGhosts, []);
    ctx.assert.equal(reset.startTimeMs, 5000);
    ctx.assert.equal(reset.won, false);
    ctx.assert.deepEqual(reset.blocks[0].cell, [0, 0]);
    ctx.assert.equal(reset.blocks[0].placed, false);
    ctx.assert.equal(reset.slots[0].filled, false);
  },
});
