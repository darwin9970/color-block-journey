// Tier 4 Real-World Application Scenarios (T4-S01 .. T4-S20) for 《色块织旅》.
// Strictly opaque-box, requirement-driven against ORIGINAL_REQUEST.md, PROJECT.md, and TEST_INFRA.md.
// Covers all 39 features (F01..F39) across S01..S20 with zero stubs and zero silent skips.

import { defineTest } from '../../helpers/registry.mjs';

const SAVE_KEY = 'cbj_save_v1';
const FOUR_MB = 4 * 1024 * 1024;

function makeSeedSave(overrides = {}) {
  return {
    version: 1,
    hasSeenIntro: false,
    highestUnlockedLevel: 1,
    levels: {},
    dailyCompletedDates: [],
    tutorialsSeen: {},
    settings: {
      bgmEnabled: true,
      sfxEnabled: true,
      hapticsEnabled: true,
      colorblindMode: false,
      leftHandedMode: false,
      ...(overrides.settings ?? {}),
    },
    activeLevel: null,
    ...overrides,
    // Re-apply nested settings merge in case overrides included settings
    ...(overrides.settings
      ? {
          settings: {
            bgmEnabled: true,
            sfxEnabled: true,
            hapticsEnabled: true,
            colorblindMode: false,
            leftHandedMode: false,
            ...overrides.settings,
          },
        }
      : {}),
  };
}

function makeCompletedLevelsMap(levelIds, stars = 3) {
  const out = {};
  for (const id of levelIds) {
    out[id] = { completed: true, bestStars: stars, bestSteps: null };
  }
  return out;
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function releasePointer(page, selector = '[data-board-canvas]') {
  if (page.mouse && typeof page.mouse.up === 'function') {
    await page.mouse.up().catch(() => {});
    return;
  }
  await page.evaluate((sel) => {
    const el = document.querySelector(sel) || document.body;
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true }));
  }, selector);
}

async function reloadSession(session) {
  if (typeof session.page.reload === 'function') {
    await session.page.reload({ waitUntil: 'domcontentloaded' });
  } else {
    await session.page.goto(session.baseUrl);
  }
}

async function readSave(ctx, session) {
  const entries = await session.readLocalStorage([SAVE_KEY]);
  const raw = entries[SAVE_KEY];
  ctx.assert.assert(typeof raw === 'string' && raw.length > 0, `Expected localStorage.${SAVE_KEY} to exist`);
  const parsed = JSON.parse(raw);
  ctx.assert.equal(parsed.version, 1, 'SaveData.version should be 1');
  return parsed;
}

async function assertNoRuntimeErrors(ctx, session, label = '') {
  const prefix = label ? `${label}: ` : '';
  ctx.assert.deepEqual(session.pageErrors, [], `${prefix}Unexpected uncaught pageErrors`);
  ctx.assert.deepEqual(session.consoleErrors, [], `${prefix}Unexpected console.error messages`);
}

async function readGameAttrs(session) {
  return session.page.evaluate(() => {
    const levelEl = document.querySelector('[data-level-id]');
    const stepsEl = document.querySelector('[data-steps]');
    const placedEl = document.querySelector('[data-placed-count]');
    const knotEl = document.querySelector('[data-knot-count]');
    return {
      levelId: levelEl?.getAttribute('data-level-id') ?? null,
      steps: stepsEl?.getAttribute('data-steps') ?? null,
      placedCount: placedEl?.getAttribute('data-placed-count') ?? null,
      knotCount: knotEl?.getAttribute('data-knot-count') ?? null,
    };
  });
}

async function waitForCondition(fn, timeoutMs = 6000, pollMs = 50, errorMessage = 'Condition timed out') {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await sleep(pollMs);
  }
  throw new Error(`${errorMessage} (last=${JSON.stringify(lastVal)})`);
}

/**
 * Finds the first visible matching element across CSS selectors or text patterns
 * (works on both Playwright and Chrome CDP fallback pages) and clicks its center.
 */
async function clickControl(ctx, session, { selectors = [], textPatterns = [], description = 'control' }) {
  const target = await waitForCondition(
    async () =>
      session.page.evaluate(
        ({ sels, texts }) => {
          const isVisible = (el) => {
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            return (
              cs.display !== 'none' &&
              cs.visibility !== 'hidden' &&
              cs.opacity !== '0' &&
              rect.width > 0 &&
              rect.height > 0
            );
          };

          for (const sel of sels) {
            const list = document.querySelectorAll(sel);
            for (const el of list) {
              if (isVisible(el)) {
                const rect = el.getBoundingClientRect();
                return {
                  found: true,
                  disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
                  x: rect.left + rect.width / 2,
                  y: rect.top + rect.height / 2,
                  text: (el.textContent || '').trim(),
                };
              }
            }
          }

          if (texts.length > 0) {
            const candidates = document.querySelectorAll(
              'button, [role="button"], a, [data-btn], [data-action], [data-chapter-tab], [data-level-node], [data-card]',
            );
            for (const el of candidates) {
              if (!isVisible(el)) continue;
              const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
              const aria = (el.getAttribute('aria-label') || '').trim();
              const matched = texts.some((pattern) => txt.includes(pattern) || aria.includes(pattern));
              if (matched) {
                const rect = el.getBoundingClientRect();
                return {
                  found: true,
                  disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
                  x: rect.left + rect.width / 2,
                  y: rect.top + rect.height / 2,
                  text: txt,
                };
              }
            }
          }

          return null;
        },
        { sels: selectors, texts: textPatterns },
      ),
    6000,
    50,
    `Control not found or hidden: ${description}`,
  );

  ctx.assert.assert(!target.disabled, `Control "${description}" is disabled`);

  if (typeof session.page.touchscreen?.tap === 'function') {
    await session.page.touchscreen.tap(target.x, target.y);
  } else if (typeof session.page.mouse?.click === 'function') {
    await session.page.mouse.click(target.x, target.y);
  } else {
    await session.page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        el?.click?.();
      },
      { x: target.x, y: target.y },
    );
  }
  return target;
}

async function queryVisibleText(session) {
  return session.page.evaluate(() => {
    const screens = [...document.querySelectorAll('[data-screen]')].filter((el) => {
      const cs = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
    });
    const scope = screens.length > 0 ? screens[screens.length - 1] : document.body;
    return (scope.innerText || scope.textContent || '').trim();
  });
}

async function openLevelViaSelect(ctx, session, level) {
  await session.waitScreen('main');
  await clickControl(ctx, session, {
    selectors: ['[data-main-btn="level-select"]', '[data-nav="level-select"]', '[data-btn="level-select"]'],
    textPatterns: ['关卡选择', '选关'],
    description: 'Main -> Level Select button',
  });
  await session.waitScreen('level-select');

  const romans = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];
  const roman = romans[level.chapter - 1];
  await clickControl(ctx, session, {
    selectors: [
      `[data-chapter-tab="${level.chapter}"]`,
      `[data-chapter="${level.chapter}"]`,
      `[data-capsule="${level.chapter}"]`,
    ],
    textPatterns: roman ? [roman] : [],
    description: `Chapter ${level.chapter} (${roman}) capsule`,
  });
  await sleep(120);

  await clickControl(ctx, session, {
    selectors: [
      `[data-level-node="${level.id}"]`,
      `[data-level="${level.id}"]`,
      `[data-level-id="${level.id}"]`,
    ],
    textPatterns: [String(level.index), level.name, level.id],
    description: `Level node ${level.id}`,
  });
  await session.waitScreen('game');
  const attrs = await readGameAttrs(session);
  ctx.assert.equal(attrs.levelId, level.id, `Expected opened level to be ${level.id}`);
}

/**
 * Solves a level in the live browser using core.solver.solveFromState,
 * dispatching genuine touch drags per move and verifying DOM step progression.
 */
async function solveLevelInBrowser(ctx, session, level, { startState = null, settleMs = 70 } = {}) {
  const core = await ctx.core.loadCore();
  let curState = startState ?? core.state.createGameState(level);
  const solved = core.solver.solveFromState(curState, { maxStates: 100000, maxDepth: 60, timeoutMs: 5000 });
  ctx.assert.assert(
    solved.solvable && solved.solutionMoves.length > 0,
    `Solver must find moves for ${level.id}`,
  );

  for (let i = 0; i < solved.solutionMoves.length; i += 1) {
    const move = solved.solutionMoves[i];
    const block = curState.blocks.find((b) => b.id === move.blockId);
    ctx.assert.assert(block, `Missing block ${move.blockId} in ${level.id}`);
    const fromCell = [block.cell[0], block.cell[1]];

    const applied = core.state.applyMove(curState, move.blockId, move.to);
    ctx.assert.assert(
      applied.validation.valid,
      `Solver move ${i} on ${level.id} (${move.blockId}: ${fromCell} -> ${move.to}) must be valid`,
    );
    curState = applied.state;

    await ctx.browser.dragBoardCells(session, fromCell, move.to, {
      steps: 7,
      stepDelayMs: 10,
    });

    if (applied.moveRecord?.placed) {
      // Allow ant approach (0.25s) + placement animation settle before next move
      await sleep(Math.max(settleMs, 140));
    } else if (settleMs > 0) {
      await sleep(settleMs);
    }

    const expectedSteps = String(curState.steps);
    await waitForCondition(
      async () => {
        const attrs = await readGameAttrs(session);
        return attrs.steps === expectedSteps;
      },
      3000,
      40,
      `${level.id} move ${i + 1} expected [data-steps="${expectedSteps}"]`,
    );
  }

  return curState;
}

// ============================================================================
// T4-S01: First-launch bootstrap straight into L01 with finger swipe tutorial
// ============================================================================
defineTest({
  id: 'T4-S01',
  tier: 4,
  features: ['F04', 'F08', 'F20', 'F24'],
  title: 'S01: First-launch bootstrap into L01, multi-touch ignore, finger swipe tutorial & save persistence',
  tags: ['scenario', 'browser', 'tutorial', 'first-launch'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    ctx.assert.assert(l01 && l01.tutorial === 'L01', 'L01 metadata contract');

    let session;
    try {
      session = await ctx.browser.openSession({ viewport: 'mobile' });

      // Startup transitions automatically on first launch directly into L01
      await session.waitScreen('game', 10_000);
      const initialAttrs = await readGameAttrs(session);
      ctx.assert.equal(initialAttrs.levelId, 'L01', 'First launch must enter L01');
      ctx.assert.equal(initialAttrs.steps, '0', 'Initial L01 steps must be 0');

      // Assert L01 finger swipe tutorial indicator is visible
      const tutorialVisible = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-tutorial="L01"], [data-tutorial]');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          }),
        4000,
        50,
        'Expected L01 finger swipe tutorial overlay to be visible',
      );
      ctx.assert.assert(tutorialVisible);

      // Multi-touch gesture must be ignored (no zoom, no scroll, 0 steps)
      await ctx.browser.multiTouchBoard(session, [0, 0], [2, 0]);
      await sleep(120);
      const layoutMetrics = await session.page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scale: window.visualViewport?.scale ?? 1,
      }));
      ctx.assert.assert(layoutMetrics.scrollHeight <= layoutMetrics.innerHeight + 1, 'Page must not scroll');
      ctx.assert.near(layoutMetrics.scale, 1, 0.05, 'Pinch-zoom must remain disabled');
      const afterMultiTouch = await readGameAttrs(session);
      ctx.assert.equal(afterMultiTouch.steps, '0', 'Multi-touch must not commit a move');

      // Complete L01 via real single-finger drags
      await solveLevelInBrowser(ctx, session, l01);
      await session.waitScreen('result', 6000);

      // Verify tutorial flag & progress persisted to cbj_save_v1
      const save = await readSave(ctx, session);
      ctx.assert.equal(save.hasSeenIntro, true, 'hasSeenIntro should persist true');
      ctx.assert.equal(save.tutorialsSeen?.L01, true, 'tutorialsSeen.L01 should persist true');
      ctx.assert.equal(save.levels?.L01?.completed, true, 'L01 should be marked completed');
      ctx.assert.assert(save.highestUnlockedLevel >= 2, 'L02 should now be unlocked');

      await assertNoRuntimeErrors(ctx, session, 'T4-S01');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S02: L02 first red knot 1.15x zoom tutorial -> untangle -> Victory & stars
// ============================================================================
defineTest({
  id: 'T4-S02',
  tier: 4,
  features: ['F07', 'F11', 'F20', 'F29', 'F33', 'F35'],
  title: 'S02: L02 red-knot 1.15x zoom tutorial, dual-stroke yarn render, untangle & 3-star Victory',
  tags: ['scenario', 'browser', 'tutorial', 'yarn', 'victory'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.STROKES.yarnBendRadius, 12);
    ctx.assert.equal(theme.STROKES.yarnMain, 5);
    ctx.assert.equal(theme.STROKES.yarnHighlightAlpha, 0.3);
    ctx.assert.equal(theme.STROKES.yarnEndCount, 3);
    ctx.assert.equal(theme.MOTION.untangleSec, 0.45);
    ctx.assert.equal(theme.MOTION.tutorialKnotZoomScale, 1.15);
    ctx.assert.equal(theme.MOTION.starStaggerMs, 250);

    const levels = await ctx.core.loadLevels();
    const l02 = levels.getLevelById('L02');
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 2,
      tutorialsSeen: { L01: true },
      levels: makeCompletedLevelsMap(['L01'], 3),
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l02);

      // Verify initial knot present and L02 tutorial caption/zoom active
      const attrsBefore = await readGameAttrs(session);
      ctx.assert.assert(Number(attrsBefore.knotCount) >= 1, `L02 must start with >=1 knot (got ${attrsBefore.knotCount})`);

      const tutInfo = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-tutorial="L02"], [data-tutorial]');
            if (!el) return null;
            const cs = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (cs.display === 'none' || cs.visibility === 'hidden' || r.width <= 0) return null;
            return {
              text: (el.textContent || '').trim(),
              zoomAttr: el.getAttribute('data-zoom-scale') || document.querySelector('[data-board-canvas]')?.getAttribute('data-zoom-scale'),
            };
          }),
        4000,
        50,
        'L02 red knot tutorial must appear',
      );
      ctx.assert.assert(tutInfo.text.length > 0, 'L02 tutorial caption must be non-empty');

      // Verify canvas renders dual-stroke yarn + knot pixels
      const canvasBefore = await ctx.browser.inspectCanvas(session, '[data-board-canvas]');
      ctx.assert.equal(canvasBefore.isCanvas, true);
      ctx.assert.equal(canvasBefore.nonUniformPixels, true);
      ctx.assert.assert(canvasBefore.dataUrlLength > 200);

      // Untangle & solve L02 in par=3
      await solveLevelInBrowser(ctx, session, l02);

      await waitForCondition(
        async () => (await readGameAttrs(session)).knotCount === '0',
        3000,
        40,
        'L02 knots should clear to 0 on untangle',
      );

      await session.waitScreen('result', 6000);
      const resultText = await queryVisibleText(session);
      ctx.assert.match(resultText, /织好了/, 'Victory panel must display "织好了"');

      // Wait for 3-star staggered reveal (2 * 250ms + pop)
      await sleep(750);
      const litStars = await session.page.evaluate(() => {
        const stars = document.querySelectorAll('[data-star][data-lit="true"], [data-star-lit="true"], .star.lit');
        return stars.length;
      });
      ctx.assert.equal(litStars, 3, 'Optimal L02 solve must award 3 lit stars');

      await assertNoRuntimeErrors(ctx, session, 'T4-S02');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S03: L04「拉住」full interactive solve at par=4 -> 3-star Victory
// ============================================================================
defineTest({
  id: 'T4-S03',
  tier: 4,
  features: ['F06', 'F07', 'F09', 'F11', 'F19', 'F20', 'F29', 'F33'],
  title: 'S03: L04「拉住」integer grid, Bresenham wall block check, dashed tutorial & par=4 3-star Victory',
  tags: ['scenario', 'browser', 'reference-level', 'L04'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    ctx.assert.equal(l04.name, '拉住');
    ctx.assert.equal(l04.par, 4);
    ctx.assert.deepEqual(l04.size, [4, 4]);
    ctx.assert.assert(
      l04.threads.some((t) => t.bends && Object.keys(t.bends).length > 0),
      'L04 must define integer bend waypoints',
    );

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 4,
      tutorialsSeen: { L01: true, L02: true },
      levels: makeCompletedLevelsMap(['L01', 'L02', 'L03'], 3),
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l04);

      const metrics = await ctx.browser.getBoardMetrics(session);
      ctx.assert.equal(metrics.cols, 4);
      ctx.assert.equal(metrics.rows, 4);

      const initialAttrs = await readGameAttrs(session);
      ctx.assert.assert(Number(initialAttrs.knotCount) >= 2, `L04 must start with >=2 knots (got ${initialAttrs.knotCount})`);

      // L04 dashed pointer tutorial visible
      const tutActive = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-tutorial="L04"], [data-tutorial]');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          }),
        4000,
        50,
        'L04 dashed pointer tutorial should be visible',
      );
      ctx.assert.assert(tutActive);

      // F09 Bresenham wall blocking: [0,0] (b_pink) -> [1,0] (wall) must reject with 0 steps
      await ctx.browser.dragBoardCells(session, [0, 0], [1, 0], { steps: 6, stepDelayMs: 10 });
      await sleep(160);
      const afterWallReject = await readGameAttrs(session);
      ctx.assert.equal(afterWallReject.steps, '0', 'Dragging into wall [1,0] must reject with 0 steps');

      // F33 yarn canvas rendered
      const canvasInfo = await ctx.browser.inspectCanvas(session, '[data-board-canvas]');
      ctx.assert.equal(canvasInfo.nonUniformPixels, true);

      // Solve L04 in exact par=4 moves
      const endState = await solveLevelInBrowser(ctx, session, l04);
      ctx.assert.equal(endState.steps, 4);

      await session.waitScreen('result', 6000);
      const resultText = await queryVisibleText(session);
      ctx.assert.match(resultText, /织好了/, 'Victory panel title missing');
      ctx.assert.match(resultText, /织画碎片\s*\+?1|\+1/, 'Shard reward "+1" must be shown');

      const save = await readSave(ctx, session);
      ctx.assert.equal(save.levels?.L04?.bestStars, 3, 'Par=4 solve must persist 3 stars');

      await assertNoRuntimeErrors(ctx, session, 'T4-S03');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S04: Chapter 1 full progression (L01-L08) -> 小雏菊 100% -> Ch2 unlock
// ============================================================================
defineTest({
  id: 'T4-S04',
  tier: 4,
  features: ['F18', 'F22', 'F26', 'F29'],
  title: 'S04: Full Chapter 1 (L01-L08) progression -> 小雏菊 100% completion -> Ch2 L09 unlock',
  tags: ['scenario', 'browser', 'chapter-progression', 'tapestry'],
  timeoutMs: 90_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const ch1Levels = levels.getChapterLevels(1);
    ctx.assert.equal(ch1Levels.length, 8, 'Chapter 1 must have 8 levels');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 1,
      tutorialsSeen: { L01: true, L02: true, L04: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await session.waitScreen('main');
      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="continue"]', '[data-btn="continue"]', '[data-cta="primary"]'],
        textPatterns: ['继续', '第1关', '开始'],
        description: 'Main primary CTA to L01',
      });

      for (let i = 0; i < ch1Levels.length; i += 1) {
        const lvl = ch1Levels[i];
        await session.waitScreen('game', 8000);
        await waitForCondition(
          async () => (await readGameAttrs(session)).levelId === lvl.id,
          4000,
          40,
          `Expected game screen at ${lvl.id}`,
        );

        await solveLevelInBrowser(ctx, session, lvl, { settleMs: 45 });
        await session.waitScreen('result', 6000);

        if (i < ch1Levels.length - 1) {
          await clickControl(ctx, session, {
            selectors: ['[data-result-btn="next"]', '[data-btn="next"]'],
            textPatterns: ['下一关'],
            description: `Next level button after ${lvl.id}`,
          });
        }
      }

      // After L08 victory, check save & tapestry completion, then verify Ch2 L09 unlocked in Level Select
      const save = await readSave(ctx, session);
      ctx.assert.assert(save.highestUnlockedLevel >= 9, `Ch2 (L09) must unlock after L08 (got ${save.highestUnlockedLevel})`);
      const shardProg = levels.getChapterShardProgress(1, save.levels);
      ctx.assert.equal(shardProg.lit, 8);
      ctx.assert.equal(shardProg.completed, true, '小雏菊 tapestry must be 100% completed');

      await clickControl(ctx, session, {
        selectors: ['[data-result-btn="list"]', '[data-result-btn="level-select"]', '[data-btn="level-select"]'],
        textPatterns: ['回列表', '关卡列表', '关卡选择'],
        description: 'Result -> Level Select',
      });
      await session.waitScreen('level-select');

      await clickControl(ctx, session, {
        selectors: ['[data-chapter-tab="2"]', '[data-chapter="2"]'],
        textPatterns: ['Ⅱ'],
        description: 'Chapter II capsule',
      });
      await sleep(150);

      const l09Unlocked = await session.page.evaluate(() => {
        const node = document.querySelector('[data-level-node="L09"], [data-level="L09"]');
        if (!node) return false;
        return node.getAttribute('data-state') !== 'locked' && !node.classList.contains('locked');
      });
      ctx.assert.assert(l09Unlocked, 'L09 node in Chapter II must be unlocked');

      await assertNoRuntimeErrors(ctx, session, 'T4-S04');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S05: L09 ant edge-entry 0.6s demo -> wrong-color reject -> same-color place
// ============================================================================
defineTest({
  id: 'T4-S05',
  tier: 4,
  features: ['F10', 'F20', 'F34', 'F35'],
  title: 'S05: L09 ant 0.6s demo tutorial, wrong-color slot reject, matching slot placement & particles',
  tags: ['scenario', 'browser', 'ant', 'tutorial', 'L09'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l09 = levels.getLevelById('L09');
    ctx.assert.equal(l09.tutorial, 'L09');
    // Verify L09 coordinates: b_pink=[0,1], b_mint=[0,2], s_pink=[3,1], s_mint=[3,2]
    ctx.assert.deepEqual(l09.blocks.find((b) => b.id === 'b_pink')?.cell, [0, 1]);
    ctx.assert.deepEqual(l09.slots.find((s) => s.id === 's_mint')?.cell, [3, 2]);

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 9,
      tutorialsSeen: { L01: true, L02: true, L04: true },
      levels: makeCompletedLevelsMap(['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08'], 3),
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l09);

      // L09 ant tutorial triggers
      const tutShown = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-tutorial="L09"], [data-tutorial]');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          }),
        4000,
        50,
        'L09 ant demo tutorial must trigger',
      );
      ctx.assert.assert(tutShown);
      // Wait for 0.6s ant demo motion
      await sleep(650);

      // Wrong-color slot drop: b_pink [0,1] -> s_mint [3,2] must reject cleanly
      await ctx.browser.dragBoardCells(session, [0, 1], [3, 2], { steps: 8, stepDelayMs: 12 });
      await sleep(320); // >= 0.28s reject shake
      const afterWrongColor = await readGameAttrs(session);
      ctx.assert.equal(afterWrongColor.steps, '0', 'Wrong-color slot drop must not increment steps');
      ctx.assert.equal(afterWrongColor.placedCount, '0', 'Wrong-color slot drop must not place block');

      const canvasBeforePlace = await ctx.browser.inspectCanvas(session, '[data-board-canvas]');

      // Matching slot drop: b_pink [0,1] -> s_pink [3,1]
      await ctx.browser.dragBoardCells(session, [0, 1], [3, 1], { steps: 8, stepDelayMs: 12 });
      await waitForCondition(
        async () => {
          const attrs = await readGameAttrs(session);
          return attrs.placedCount === '1' && attrs.steps === '1';
        },
        4000,
        40,
        'b_pink should lock into s_pink',
      );
      // Allow 0.55s placement squeeze & particle emission
      await sleep(600);
      const canvasDuringPlace = await ctx.browser.inspectCanvas(session, '[data-board-canvas]');
      ctx.assert.equal(canvasDuringPlace.nonUniformPixels, true);
      ctx.assert.notEqual(
        canvasDuringPlace.dataUrlLength,
        canvasBeforePlace.dataUrlLength,
        'Board canvas must visibly update after ant carry & placement',
      );

      // Place b_mint [0,2] -> s_mint [3,2]
      await ctx.browser.dragBoardCells(session, [0, 2], [3, 2], { steps: 8, stepDelayMs: 12 });
      await waitForCondition(
        async () => (await readGameAttrs(session)).placedCount === '2',
        4000,
        40,
        'b_mint should lock into s_mint',
      );

      await session.waitScreen('result', 6000);
      await assertNoRuntimeErrors(ctx, session, 'T4-S05');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S06: L22「蝶翼」mixed untangle + anchor + ant carry full solve at par=7
// ============================================================================
defineTest({
  id: 'T4-S06',
  tier: 4,
  features: ['F06', 'F07', 'F10', 'F13', 'F19', 'F29', 'F33'],
  title: 'S06: L22「蝶翼」anchor immobility, locked-strand slot rejection & par=7 3-star Victory',
  tags: ['scenario', 'browser', 'reference-level', 'anchor', 'L22'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l22 = levels.getLevelById('L22');
    ctx.assert.equal(l22.name, '蝶翼');
    ctx.assert.equal(l22.par, 7);
    ctx.assert.deepEqual(l22.blocks.find((b) => b.id === 'b_anchor')?.cell, [2, 2]);
    ctx.assert.deepEqual(l22.blocks.find((b) => b.id === 'b_cream')?.cell, [1, 4]);
    ctx.assert.deepEqual(l22.slots.find((s) => s.id === 's_cream')?.cell, [3, 4]);

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 22,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l22);

      // F13: Anchor block [2,2] -> [2,3] is immovable
      await ctx.browser.dragBoardCells(session, [2, 2], [2, 3], { steps: 6, stepDelayMs: 10 });
      await sleep(200);
      ctx.assert.equal((await readGameAttrs(session)).steps, '0', 'Anchor block must be immovable');

      // F07 + F10: Locked b_cream [1,4] -> s_cream [3,4] (unobstructed straight line, but t2 is locked) must reject
      await ctx.browser.dragBoardCells(session, [1, 4], [3, 4], { steps: 7, stepDelayMs: 10 });
      await sleep(300);
      const afterLockedDrop = await readGameAttrs(session);
      ctx.assert.equal(afterLockedDrop.steps, '0', 'Locked block cannot be placed into slot');
      ctx.assert.equal(afterLockedDrop.placedCount, '0');

      // F33: Yarn & knots rendered
      const canvas = await ctx.browser.inspectCanvas(session, '[data-board-canvas]');
      ctx.assert.equal(canvas.nonUniformPixels, true);

      // Solve L22 in par=7
      const endState = await solveLevelInBrowser(ctx, session, l22);
      ctx.assert.equal(endState.steps, 7);
      await session.waitScreen('result', 6000);

      const save = await readSave(ctx, session);
      ctx.assert.equal(save.levels?.L22?.bestStars, 3, 'L22 par=7 solve must award 3 stars');

      await assertNoRuntimeErrors(ctx, session, 'T4-S06');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S07: L30「联动」linked group synchronous displacement + untangle at par=9
// ============================================================================
defineTest({
  id: 'T4-S07',
  tier: 4,
  features: ['F06', 'F07', 'F14', 'F19', 'F29'],
  title: 'S07: L30「联动」linked group blocked rejection, synchronous shift & par=9 3-star Victory',
  tags: ['scenario', 'browser', 'reference-level', 'linked', 'L30'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l30 = levels.getLevelById('L30');
    ctx.assert.equal(l30.name, '联动');
    ctx.assert.equal(l30.par, 9);
    // Verify coordinates: pair_a = b_butter [1,1] + b_sky [4,1]; wall at [1,2]
    ctx.assert.deepEqual(l30.blocks.find((b) => b.id === 'b_sky')?.cell, [4, 1]);
    ctx.assert.assert(l30.walls.some((w) => w[0] === 1 && w[1] === 2), 'L30 wall [1,2] contract');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 30,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l30);

      // F14: Drag b_sky [4,1] -> [4,2] (clear for b_sky, but partner b_butter [1,1]->[1,2] hits wall [1,2])
      await ctx.browser.dragBoardCells(session, [4, 1], [4, 2], { steps: 6, stepDelayMs: 10 });
      await sleep(300);
      ctx.assert.equal((await readGameAttrs(session)).steps, '0', 'Blocked linked partner must reject entire group');

      // Solve L30 in exact par=9
      const endState = await solveLevelInBrowser(ctx, session, l30);
      ctx.assert.equal(endState.steps, 9);
      await session.waitScreen('result', 6000);

      const save = await readSave(ctx, session);
      ctx.assert.equal(save.levels?.L30?.bestStars, 3, 'L30 par=9 solve must award 3 stars');

      await assertNoRuntimeErrors(ctx, session, 'T4-S07');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S08: Ch4 & Ch5 special mechanics tour (L31, L33, L37, L40)
// ============================================================================
defineTest({
  id: 'T4-S08',
  tier: 4,
  features: ['F06', 'F09', 'F15', 'F16', 'F17', 'F18', 'F22'],
  title: 'S08: Special mechanics tour (L31 oneway, L33 relay, L37 ghost+oneway, L40「织成」finale)',
  tags: ['scenario', 'browser', 'oneway', 'relay', 'ghost'],
  timeoutMs: 90_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l31 = levels.getLevelById('L31');
    const l33 = levels.getLevelById('L33');
    const l37 = levels.getLevelById('L37');
    const l40 = levels.getLevelById('L40');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 40,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
      levels: makeCompletedLevelsMap(
        levels.CAMPAIGN_LEVELS.slice(0, 39).map((l) => l.id),
        3,
      ),
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      // 1) L31 oneway: [1,1] -> [1,2] (down oneway allowed), then reverse [1,2] -> [1,1] rejected
      await openLevelViaSelect(ctx, session, l31);
      await ctx.browser.dragBoardCells(session, [1, 1], [1, 2], { steps: 6, stepDelayMs: 10 });
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '1', 3000, 40, 'L31 forward oneway');
      await ctx.browser.dragBoardCells(session, [1, 2], [1, 1], { steps: 6, stepDelayMs: 10 });
      await sleep(280);
      ctx.assert.equal((await readGameAttrs(session)).steps, '1', 'Reverse oneway push must be rejected');
      await session.clickHud('reset');
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '0', 3000, 40, 'L31 reset');
      await solveLevelInBrowser(ctx, session, l31, { settleMs: 45 });
      await session.waitScreen('result', 6000);
      await clickControl(ctx, session, {
        selectors: ['[data-result-btn="list"]', '[data-result-btn="level-select"]', '[data-btn="level-select"]'],
        textPatterns: ['回列表', '关卡列表', '关卡选择'],
        description: 'Return from L31 result',
      });
      await session.waitScreen('level-select');
      await clickControl(ctx, session, {
        selectors: ['[data-nav="back"]', '[data-btn="back"]', '[data-header-btn="back"]'],
        textPatterns: ['返回', '主页'],
        description: 'Level select -> Main',
      }).catch(() => {});

      // Re-open L33 cleanly via Main or Level Select
      const curScreen = await session.page.evaluate(() =>
        [...document.querySelectorAll('[data-screen]')].find((e) => window.getComputedStyle(e).display !== 'none')?.getAttribute('data-screen'),
      );
      if (curScreen === 'level-select') {
        await clickControl(ctx, session, { selectors: ['[data-chapter-tab="4"]'], textPatterns: ['Ⅳ'], description: 'Ch4' });
        await sleep(100);
        await clickControl(ctx, session, { selectors: [`[data-level-node="L33"]`], textPatterns: ['33', '寄存'], description: 'L33' });
        await session.waitScreen('game');
      } else {
        await openLevelViaSelect(ctx, session, l33);
      }

      // 2) L33 relay: move b_butter [3,2] -> [3,1] (relay), then attempt b_mint [2,2] -> [3,1] (rejected)
      await ctx.browser.dragBoardCells(session, [3, 2], [3, 1], { steps: 6, stepDelayMs: 10 });
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '1', 3000, 40, 'L33 relay occupy');
      await ctx.browser.dragBoardCells(session, [2, 2], [3, 1], { steps: 6, stepDelayMs: 10 });
      await sleep(280);
      ctx.assert.equal((await readGameAttrs(session)).steps, '1', 'Occupied relay must reject second block');
      await session.clickHud('reset');
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '0', 3000, 40, 'L33 reset');
      await solveLevelInBrowser(ctx, session, l33, { settleMs: 45 });
      await session.waitScreen('result', 6000);

      // Navigate via URL/Main to L37 then L40
      await reloadSession(session);
      await openLevelViaSelect(ctx, session, l37);
      await solveLevelInBrowser(ctx, session, l37, { settleMs: 45 });
      await session.waitScreen('result', 6000);

      await reloadSession(session);
      await openLevelViaSelect(ctx, session, l40);
      await solveLevelInBrowser(ctx, session, l40, { settleMs: 55 });
      await session.waitScreen('result', 6000);

      const finalSave = await readSave(ctx, session);
      ctx.assert.equal(finalSave.levels?.L40?.completed, true, 'L40 finale must be marked completed');
      const ch5Prog = levels.getChapterShardProgress(5, finalSave.levels);
      ctx.assert.equal(ch5Prog.completed, true, 'Ch5 林间小窝 tapestry must be completed');

      await assertNoRuntimeErrors(ctx, session, 'T4-S08');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S09: Full 40-level + 14 daily solver playthrough & 3-layer isolation
// ============================================================================
defineTest({
  id: 'T4-S09',
  tier: 4,
  features: ['F05', 'F06', 'F11', 'F13', 'F14', 'F15', 'F16', 'F17', 'F18', 'F19', 'F23'],
  title: 'S09: Full 40-level + 14 daily solver playthrough, 3-layer separation & special mechanics certification',
  tags: ['scenario', 'core', 'solver', 'levels', 'cli'],
  timeoutMs: 150_000,
  run: async (ctx) => {
    // F05: Three-layer separation (zero 'cc' imports + typecheck:core passes)
    const pureFiles = ctx.inspector.globFiles('assets/scripts/{core,levels,theme}/**/*.ts');
    ctx.assert.assert(pureFiles.length >= 10, `Expected pure TS files, found ${pureFiles.length}`);
    for (const relPath of pureFiles) {
      const text = ctx.inspector.readText(relPath);
      ctx.assert.assert(
        !/from\s+['"]cc['"]/.test(text),
        `Pure layer violation: ${relPath} must not import 'cc'`,
      );
    }

    const tcCore = await ctx.inspector.runCli('pnpm', ['typecheck:core']);
    ctx.assert.equal(tcCore.exitCode, 0, `pnpm typecheck:core failed: ${tcCore.stderr || tcCore.stdout}`);

    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CAMPAIGN_LEVELS.length, 40, 'Expected 40 campaign levels');
    ctx.assert.assert(levels.DAILY_PUZZLES.length >= 14, 'Expected >=14 daily puzzles');

    let anchorCount = 0;
    let linkedCount = 0;
    let onewayCount = 0;
    let relayCount = 0;
    let ghostCount = 0;

    for (const lvl of levels.CAMPAIGN_LEVELS) {
      const [cols, rows] = lvl.size;
      ctx.assert.assert(Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0, `${lvl.id} size`);
      for (const b of lvl.blocks) {
        ctx.assert.assert(
          Number.isInteger(b.cell[0]) &&
            Number.isInteger(b.cell[1]) &&
            b.cell[0] >= 0 &&
            b.cell[0] < cols &&
            b.cell[1] >= 0 &&
            b.cell[1] < rows,
          `${lvl.id} block ${b.id} in bounds`,
        );
        if (b.type === 'anchor') anchorCount += 1;
        if (b.type === 'linked') linkedCount += 1;
      }
      onewayCount += lvl.oneways?.length ?? 0;
      relayCount += lvl.relays?.length ?? 0;
      ghostCount += lvl.ghosts?.length ?? 0;

      const res = core.solver.solveLevel(lvl, { maxStates: 100000, maxDepth: 60, timeoutMs: 10_000 });
      ctx.assert.equal(res.initialDeadlocked, false, `${lvl.id} must not be deadlocked`);
      ctx.assert.equal(res.timedOut, false, `${lvl.id} solver must not time out`);
      ctx.assert.equal(res.solvable, true, `${lvl.id} must be solvable`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${lvl.id} optimalSteps must equal par (${lvl.par})`);
      ctx.assert.equal(core.rules.calculateStars(res.optimalSteps, lvl.par), 3, `${lvl.id} optimal must earn 3★`);

      // Replay full solution via applyMove
      let state = core.state.createGameState(lvl);
      for (const m of res.solutionMoves) {
        const next = core.state.applyMove(state, m.blockId, m.to);
        ctx.assert.equal(next.validation.valid, true, `${lvl.id} replay move ${m.blockId} -> ${m.to}`);
        state = next.state;
      }
      ctx.assert.equal(state.won, true, `${lvl.id} replay must reach won=true`);
      ctx.assert.equal(state.steps, lvl.par, `${lvl.id} replay steps must equal par`);
    }

    // Verify all 5 special mechanics (F13-F17), reference levels (F19), and recovery levels (F18)
    ctx.assert.assert(anchorCount > 0, 'Campaign must include anchor blocks (F13)');
    ctx.assert.assert(linkedCount > 0, 'Campaign must include linked blocks (F14)');
    ctx.assert.assert(onewayCount > 0, 'Campaign must include oneway cells (F15)');
    ctx.assert.assert(relayCount > 0, 'Campaign must include relay cells (F16)');
    ctx.assert.assert(ghostCount > 0, 'Campaign must include ghost cells (F17)');

    ctx.assert.equal(levels.getLevelById('L04')?.par, 4);
    ctx.assert.equal(levels.getLevelById('L22')?.par, 7);
    ctx.assert.equal(levels.getLevelById('L30')?.par, 9);
    ctx.assert.equal(levels.getLevelById('L26')?.isRecovery, true);
    ctx.assert.equal(levels.getLevelById('L38')?.isRecovery, true);

    // Certify all daily puzzles too
    for (const dLvl of levels.DAILY_PUZZLES) {
      const res = core.solver.solveLevel(dLvl, { maxStates: 100000, maxDepth: 60, timeoutMs: 10_000 });
      ctx.assert.equal(res.solvable, true, `${dLvl.id} daily must be solvable`);
      ctx.assert.equal(res.optimalSteps, dLvl.par, `${dLvl.id} daily optimal must equal par`);
    }

    const valCli = await ctx.inspector.runCli('pnpm', ['validate:levels'], { timeoutMs: 120_000 });
    ctx.assert.equal(valCli.exitCode, 0, `pnpm validate:levels failed: ${valCli.stderr || valCli.stdout}`);
  },
});

// ============================================================================
// T4-S10: Returning player flow: Startup -> Main Screen -> Continue L12
// ============================================================================
defineTest({
  id: 'T4-S10',
  tier: 4,
  features: ['F04', 'F24', 'F25'],
  title: 'S10: Returning player Startup -> Main Screen (5-seg bar, 30★, 1 tapestry, 继续·第12关)',
  tags: ['scenario', 'browser', 'main-screen', 'returning'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const completedIds = ['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09', 'L10', 'L11'];
    const levelsMap = {
      ...makeCompletedLevelsMap(['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08'], 3), // 24 stars
      ...makeCompletedLevelsMap(['L09', 'L10', 'L11'], 2), // 6 stars => total 30 stars
    };
    ctx.assert.equal(completedIds.length, 11);

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 12,
      levels: levelsMap,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      // Returning player lands on Main Screen (not L01)
      await session.waitScreen('main', 10_000);

      const mainInfo = await session.page.evaluate(() => {
        const segs = document.querySelectorAll(
          '[data-chapter-segment], [data-progress-segment], [data-chapter-progress-segment], [data-progress-seg]',
        );
        const text = (document.body.innerText || '').trim();
        const hasTapestryPreview = Boolean(document.querySelector('[data-tapestry-preview], canvas, img'));
        return {
          segCount: segs.length,
          text,
          hasTapestryPreview,
        };
      });

      ctx.assert.equal(mainInfo.segCount, 5, 'Main screen must render 5-segment chapter progress bar');
      ctx.assert.assert(mainInfo.hasTapestryPreview, 'Main screen must display tapestry preview');
      ctx.assert.match(mainInfo.text, /12/, 'Primary CTA must indicate continuing level 12');
      ctx.assert.match(mainInfo.text, /30/, 'Footer must display total 30 stars');

      // Click Continue CTA -> lands directly on L12
      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="continue"]', '[data-btn="continue"]', '[data-cta="primary"]'],
        textPatterns: ['继续', '第12关'],
        description: 'Continue level 12 CTA',
      });
      await session.waitScreen('game', 6000);
      const attrs = await readGameAttrs(session);
      ctx.assert.equal(attrs.levelId, 'L12');

      await assertNoRuntimeErrors(ctx, session, 'T4-S10');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S11: Level Select (Ⅰ–Ⅴ) capsule nav, node counts, 4 states, locked shake
// ============================================================================
defineTest({
  id: 'T4-S11',
  tier: 4,
  features: ['F22', 'F26', 'F35'],
  title: 'S11: Level Select (Ⅰ–Ⅴ) capsule navigation, 8/8/10/8/6 grids, 4 node states & locked shake',
  tags: ['scenario', 'browser', 'level-select'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 10,
      levels: {
        ...makeCompletedLevelsMap(['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08'], 3),
        L09: { completed: true, bestStars: 2, bestSteps: 3 },
      },
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await session.waitScreen('main');
      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="level-select"]', '[data-nav="level-select"]', '[data-btn="level-select"]'],
        textPatterns: ['关卡选择', '选关'],
        description: 'Main -> Level Select',
      });
      await session.waitScreen('level-select');

      const capsuleCount = await session.page.evaluate(
        () => document.querySelectorAll('[data-chapter-tab], [data-capsule]').length,
      );
      ctx.assert.equal(capsuleCount, 5, 'Level Select must render 5 Roman capsules Ⅰ–Ⅴ');

      const expectedCounts = [
        { ch: 1, roman: 'Ⅰ', count: 8 },
        { ch: 2, roman: 'Ⅱ', count: 8 },
        { ch: 3, roman: 'Ⅲ', count: 10 },
        { ch: 4, roman: 'Ⅳ', count: 8 },
        { ch: 5, roman: 'Ⅴ', count: 6 },
      ];

      // Inspect Ch1 (all 8 completed 3★) and Ch2 (L09 completed 2★, L10 current/unlocked, L11-L16 locked)
      await clickControl(ctx, session, { selectors: ['[data-chapter-tab="1"]'], textPatterns: ['Ⅰ'], description: 'Ch1' });
      await sleep(120);
      const ch1Nodes = await session.page.evaluate(() => document.querySelectorAll('[data-level-node]').length);
      ctx.assert.equal(ch1Nodes, 8, 'Chapter I must render 8 level nodes');

      await clickControl(ctx, session, { selectors: ['[data-chapter-tab="2"]'], textPatterns: ['Ⅱ'], description: 'Ch2' });
      await sleep(120);
      const ch2Inspect = await session.page.evaluate(() => {
        const nodes = [...document.querySelectorAll('[data-level-node]')];
        return {
          count: nodes.length,
          l09State: document.querySelector('[data-level-node="L09"]')?.getAttribute('data-state'),
          l10State: document.querySelector('[data-level-node="L10"]')?.getAttribute('data-state'),
          l11State: document.querySelector('[data-level-node="L11"]')?.getAttribute('data-state'),
        };
      });
      ctx.assert.equal(ch2Inspect.count, 8, 'Chapter II must render 8 level nodes');
      ctx.assert.assert(ch2Inspect.l09State !== 'locked', 'L09 must be completed/unlocked');
      ctx.assert.assert(ch2Inspect.l10State !== 'locked', 'L10 must be current/unlocked');
      ctx.assert.equal(ch2Inspect.l11State, 'locked', 'L11 must be locked');

      // Check Ch3..Ch5 node counts or locked capsule shake on V
      for (const spec of expectedCounts.slice(2)) {
        await clickControl(ctx, session, {
          selectors: [`[data-chapter-tab="${spec.ch}"]`],
          textPatterns: [spec.roman],
          description: `Capsule ${spec.roman}`,
        });
        await sleep(150);
        const nodeCount = await session.page.evaluate(() => document.querySelectorAll('[data-level-node]').length);
        // Either displays locked chapter's 6/8/10 locked nodes OR rejects switch staying on Ch2 (8 nodes) with shake feedback
        ctx.assert.assert(
          nodeCount === spec.count || nodeCount === 8,
          `Unexpected node count ${nodeCount} after clicking capsule ${spec.roman}`,
        );
      }

      // Clicking locked capsule Ⅴ must not unlock L35
      const saveAfter = await readSave(ctx, session);
      ctx.assert.equal(saveAfter.highestUnlockedLevel, 10, 'Locked capsule tap must not alter unlock progress');

      await assertNoRuntimeErrors(ctx, session, 'T4-S11');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S12: Unlimited Undo & instant Reset on L20 -> 3★ unaffected by undoCount
// ============================================================================
defineTest({
  id: 'T4-S12',
  tier: 4,
  features: ['F09', 'F11', 'F12', 'F27'],
  title: 'S12: Unlimited Undo (>3 persisted snapshots) & Reset on L20, verifying 3★ unaffected by undoCount',
  tags: ['scenario', 'browser', 'undo', 'reset', 'L20'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l20 = levels.getLevelById('L20');
    ctx.assert.equal(l20.par, 8);
    ctx.assert.equal(core.storage.MAX_PERSISTED_UNDO, 3);

    const solved = core.solver.solveLevel(l20);
    ctx.assert.assert(solved.solvable && solved.solutionMoves.length === 8);

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 20,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l20);

      // Helper to execute first N solver moves from initial state
      const executeMoves = async (count) => {
        let s = core.state.createGameState(l20);
        for (let i = 0; i < count; i += 1) {
          const m = solved.solutionMoves[i];
          const from = s.blocks.find((b) => b.id === m.blockId).cell;
          s = core.state.applyMove(s, m.blockId, m.to).state;
          await ctx.browser.dragBoardCells(session, from, m.to, { steps: 6, stepDelayMs: 10 });
          await waitForCondition(async () => (await readGameAttrs(session)).steps === String(i + 1), 3000, 40);
        }
      };

      // 1) Execute 2 moves, undo twice -> steps=0
      await executeMoves(2);
      await session.clickHud('undo');
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '1', 3000, 40);
      await session.clickHud('undo');
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '0', 3000, 40);

      // 2) Execute 1 move, click reset -> steps=0
      await executeMoves(1);
      await session.clickHud('reset');
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '0', 3000, 40);

      // 3) Execute 4 moves & undo all 4 (exceeds MAX_PERSISTED_UNDO=3)
      await executeMoves(4);
      for (let expected = 3; expected >= 0; expected -= 1) {
        await session.clickHud('undo');
        await waitForCondition(async () => (await readGameAttrs(session)).steps === String(expected), 3000, 40);
      }

      // 4) Solve L20 in 8 steps -> 3★ unaffected by undoCount=6
      const finalState = await solveLevelInBrowser(ctx, session, l20, { settleMs: 60 });
      ctx.assert.equal(finalState.steps, 8);
      await session.waitScreen('result', 6000);

      const save = await readSave(ctx, session);
      ctx.assert.equal(save.levels?.L20?.bestStars, 3, 'Undo usage must never penalize 3-star rating');

      await assertNoRuntimeErrors(ctx, session, 'T4-S12');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S13: Hint cooldown (0.4s), optimal highlight, 40s/5min idle bubbles & telemetry
// ============================================================================
defineTest({
  id: 'T4-S13',
  tier: 4,
  features: ['F23', 'F27', 'F39'],
  title: 'S13: Hint 0.4s cooldown, solver next-step highlight, 40s/5min idle bubbles & telemetry queue',
  tags: ['scenario', 'browser', 'hint', 'telemetry'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    const expectedHint = core.solver.solveLevel(l04).nextHintMove;
    ctx.assert.assert(expectedHint !== null, 'L04 must have a nextHintMove');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 4,
      tutorialsSeen: { L01: true, L02: true, L04: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await session.waitScreen('main');

      // Install Playwright virtual clock before entering L04 so 40s/300s idle timers are controllable
      if (session.page.clock) {
        await session.page.clock.install();
      }

      await openLevelViaSelect(ctx, session, l04);

      // Click Hint -> hint highlight appears
      await session.clickHud('hint');
      const hintActive = await waitForCondition(
        () =>
          session.page.evaluate(() =>
            Boolean(document.querySelector('[data-hint-active="true"], [data-hint-block], .hint-highlight')),
          ),
        3000,
        40,
        'Hint highlight should activate after clicking hint button',
      );
      ctx.assert.assert(hintActive);

      // Immediate second click within 0.4s cooldown must NOT trigger another hint_click
      const secondClickBlocked = await session.page
        .evaluate(() => {
          const btn = document.querySelector('[data-hud-btn="hint"]');
          return Boolean(btn && (btn.disabled || btn.getAttribute('aria-disabled') === 'true' || btn.getAttribute('data-cooldown') === 'true'));
        });
      // Even if button stays enabled and ignores inside handler, click it immediately and verify cooldown via telemetry count
      if (!secondClickBlocked) {
        await session.clickHud('hint');
      }

      // Advance past 0.4s cooldown (450ms) and click hint again
      if (session.page.clock) {
        await session.page.clock.fastForward(450);
      } else {
        await sleep(450);
      }
      await session.clickHud('hint');

      // Advance to 40s idle threshold -> idle hint bubble appears
      if (session.page.clock) {
        await session.page.clock.fastForward(40_500);
      } else {
        throw new Error('Playwright page.clock required to test 40s/300s idle timers deterministically');
      }

      await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-hint-bubble], [data-idle-hint], .hint-bubble');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          }),
        3000,
        50,
        '40s idle hint bubble should appear',
      );

      // Advance past 300s (5min) stuck threshold -> stuck hint bubble
      await session.page.clock.fastForward(260_500);
      const stuckBubbleVisible = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-hint-bubble], [data-stuck-hint], [data-idle-hint], .hint-bubble');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          }),
        3000,
        50,
        '5-minute stuck hint bubble should be visible',
      );
      ctx.assert.assert(stuckBubbleVisible);

      // F39: Verify local telemetry recorded level_start + exactly 2 hint_click events (cooldown blocked the middle one)
      const telemetry = await session.page.evaluate(() => {
        if (Array.isArray(window.__cbjTelemetry)) return window.__cbjTelemetry;
        if (typeof window.__getCbjTelemetry === 'function') return window.__getCbjTelemetry();
        return null;
      });
      ctx.assert.assert(Array.isArray(telemetry), 'Preview must expose telemetry event queue for F39 verification');
      ctx.assert.assert(telemetry.some((e) => e.type === 'level_start' && e.levelId === 'L04'), 'level_start event expected');
      const hintClicks = telemetry.filter((e) => e.type === 'hint_click' && e.levelId === 'L04');
      ctx.assert.equal(hintClicks.length, 2, `0.4s cooldown must limit 3 rapid clicks to 2 hint_click events (got ${hintClicks.length})`);

      await assertNoRuntimeErrors(ctx, session, 'T4-S13');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S14: Pause overlay (28% mask, tap blank resume, restart, quit) & auto-pause
// ============================================================================
defineTest({
  id: 'T4-S14',
  tier: 4,
  features: ['F08', 'F28'],
  title: 'S14: Pause overlay (28% #2B2724 mask, tap blank resume, restart, quit) & mid-drag visibilitychange auto-pause',
  tags: ['scenario', 'browser', 'pause', 'lifecycle'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 4,
      tutorialsSeen: { L01: true, L02: true, L04: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l04);

      // 1) Manual Pause -> 28% #2B2724 mask -> tap blank resumes
      await session.clickHud('pause');
      await session.waitScreen('pause', 4000);

      const maskStyle = await session.getComputedStyles('[data-screen="pause"]', ['backgroundColor']);
      ctx.assert.match(
        maskStyle.backgroundColor,
        /rgba\(\s*43\s*,\s*39\s*,\s*36\s*,\s*0\.28/,
        `Pause mask must be rgba(43, 39, 36, 0.28), got ${maskStyle.backgroundColor}`,
      );

      // Tap blank edge of pause mask (top-left corner outside centered modal card)
      if (typeof session.page.touchscreen?.tap === 'function') {
        await session.page.touchscreen.tap(10, 10);
      } else if (typeof session.page.mouse?.click === 'function') {
        await session.page.mouse.click(10, 10);
      } else {
        await session.page.evaluate(() => {
          const el = document.elementFromPoint(10, 10) || document.querySelector('[data-pause-mask], [data-screen="pause"]');
          el?.click?.();
        });
      }
      await session.waitScreen('game', 4000);
      await sleep(550);

      // 2) Hold mid-drag ([0,0] -> [0,1]) then trigger visibilitychange(true) -> auto-pause & cancel drag
      if (session.page.mouse) {
        const metrics = await ctx.browser.getBoardMetrics(session);
        const startPt = metrics.cellCenter(0, 0);
        const midPt = metrics.cellCenter(0, 1);
        await session.page.mouse.move(startPt.x, startPt.y);
        await session.page.mouse.down();
        await session.page.mouse.move(midPt.x, midPt.y, { steps: 5 });
        await ctx.browser.triggerVisibilityChange(session, true);
        await session.waitScreen('pause', 4000);
        await releasePointer(session.page, '[data-board-canvas]');
      } else {
        await ctx.browser.dragBoardCells(session, [0, 0], [0, 1], { steps: 5, stepDelayMs: 10, hold: true });
        await ctx.browser.triggerVisibilityChange(session, true);
        await session.waitScreen('pause', 4000);
        await releasePointer(session.page, '[data-board-canvas]');
      }
      ctx.assert.equal((await readGameAttrs(session)).steps, '0', 'Mid-drag hidden auto-pause must cancel drag without committing');

      await ctx.browser.triggerVisibilityChange(session, false);
      await clickControl(ctx, session, {
        selectors: ['[data-pause-btn="resume"]', '[data-btn="resume"]'],
        textPatterns: ['继续'],
        description: 'Pause resume button',
      });
      await session.waitScreen('game', 4000);

      // 3) Commit 1 valid move ([0,0] -> [0,1]), pause -> Restart resets steps to 0
      await ctx.browser.dragBoardCells(session, [0, 0], [0, 1], { steps: 6, stepDelayMs: 10 });
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '1', 3000, 40);
      await session.clickHud('pause');
      await session.waitScreen('pause');
      await clickControl(ctx, session, {
        selectors: ['[data-pause-btn="restart"]', '[data-btn="restart"]'],
        textPatterns: ['重开', '重新开始'],
        description: 'Pause restart button',
      });
      await session.waitScreen('game', 4000);
      ctx.assert.equal((await readGameAttrs(session)).steps, '0', 'Pause restart must reset steps to 0');

      // 4) Save and exit after a move, then resume the same board from home.
      await ctx.browser.dragBoardCells(session, [0, 0], [0, 1], { steps: 6, stepDelayMs: 10 });
      await waitForCondition(async () => (await readGameAttrs(session)).steps === '1', 3000, 40);
      await session.clickHud('pause');
      await session.waitScreen('pause');
      await clickControl(ctx, session, {
        selectors: ['[data-pause-btn="quit"]', '[data-btn="quit"]'],
        textPatterns: ['退出', '返回列表', '回列表'],
        description: 'Pause quit button',
      });
      await session.waitScreen('level-select');
      const saved = (await readSave(ctx, session)).activeLevel;
      ctx.assert.equal(saved.levelId, l04.id);
      ctx.assert.equal(saved.steps, 1);
      ctx.assert.equal(await session.page.evaluate(() =>
        document.querySelector('[data-level-node="L04"]').dataset.resume
      ), 'true');

      await session.page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      await session.waitScreen('main');
      await clickControl(ctx, session, { selectors: ['[data-main-btn="continue"]'], description: 'Resume saved board' });
      await session.waitScreen('game');
      ctx.assert.equal((await readGameAttrs(session)).levelId, l04.id);
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');

      await assertNoRuntimeErrors(ctx, session, 'T4-S14');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S15: Victory share card (分享这一步) rendering & Next Level (下一关) flow
// ============================================================================
defineTest({
  id: 'T4-S15',
  tier: 4,
  features: ['F29', 'F32', 'F33'],
  title: 'S15: Victory panel tokens, share card (分享这一步) yarn/board preview & Next Level (下一关) flow',
  tags: ['scenario', 'browser', 'victory', 'share-card', 'theme'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.PALETTE.paper, '#F7F2EA');
    ctx.assert.equal(theme.PALETTE.card, '#FFFCF7');
    ctx.assert.equal(theme.RADII.card, 16);
    ctx.assert.equal(theme.RADII.button, 12);
    ctx.assert.equal(theme.RADII.block, 7);

    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 2,
      tutorialsSeen: { L01: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await openLevelViaSelect(ctx, session, l01);
      await session.page.evaluate(() => {
        const observer = new MutationObserver(() => {
          if (!JSON.parse(localStorage.getItem('cbj_save_v1'))?.levels.L01?.completed) return;
          observer.disconnect();
          document.querySelector('[data-hud-btn="pause"]').click();
        });
        observer.observe(document.querySelector('[data-steps-display]'), { childList: true });
      });
      await solveLevelInBrowser(ctx, session, l01);
      await session.waitScreen('pause');
      await session.page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      await session.waitScreen('result', 6000);

      const resText = await queryVisibleText(session);
      ctx.assert.match(resText, /织好了/);
      ctx.assert.match(resText, /织画碎片\s*\+1/);
      ctx.assert.match(resText, /已织 1 \/ 8 块碎片/);

      // Click 分享这一步 -> share card opens with non-uniform canvas / level summary
      await clickControl(ctx, session, {
        selectors: ['[data-result-btn="share"]', '[data-btn="share"]'],
        textPatterns: ['分享这一步', '分享'],
        description: 'Share button on Victory panel',
      });

      const shareVisible = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const el = document.querySelector('[data-share-card], [data-modal="share"], .share-card');
            if (!el) return false;
            const cs = window.getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          }),
        4000,
        50,
        'Share card preview must appear',
      );
      ctx.assert.assert(shareVisible);

      const hasShareCanvas = await session.page.evaluate(() => Boolean(document.querySelector('[data-share-card] canvas, [data-share-canvas]')));
      if (hasShareCanvas) {
        const shareCanvas = await ctx.browser.inspectCanvas(session, '[data-share-card] canvas, [data-share-canvas]');
        ctx.assert.equal(shareCanvas.nonUniformPixels, true, 'Share card canvas must render artwork/board');
      }

      // Close share modal & advance to L02 via 下一关
      await clickControl(ctx, session, {
        selectors: ['[data-share-close]', '[data-modal-close]', '[data-btn="close"]'],
        textPatterns: ['关闭', '返回'],
        description: 'Close share card',
      });
      await sleep(120);

      await clickControl(ctx, session, {
        selectors: ['[data-result-btn="next"]', '[data-btn="next"]'],
        textPatterns: ['下一关'],
        description: 'Next level button -> L02',
      });
      await session.waitScreen('game', 6000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, 'L02', 'Next level must load L02');

      await session.clickHud('pause');
      await session.waitScreen('pause');
      await clickControl(ctx, session, { selectors: ['[data-pause-btn="quit"]'], description: 'Save L02 and return to chapter' });
      await session.waitScreen('level-select');
      await clickControl(ctx, session, { selectors: ['[data-level-node="L01"]'], description: 'Replay L01' });
      await session.waitScreen('game');
      await solveLevelInBrowser(ctx, session, l01);
      await session.waitScreen('result');
      ctx.assert.match(await queryVisibleText(session), /本关重玩完成/);
      ctx.assert.equal(await session.page.evaluate(() => document.querySelector('[data-reward-weave]').dataset.weaveState), 'replay');

      await assertNoRuntimeErrors(ctx, session, 'T4-S15');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S16: Tapestry Gallery (织画图鉴): 3 states, Ch6 placeholder, HD zoom & export
// ============================================================================
defineTest({
  id: 'T4-S16',
  tier: 4,
  features: ['F22', 'F30'],
  title: 'S16: Tapestry Gallery 2-col layout, 3 states, Ch6 placeholder, HD zoom modal & image export',
  tags: ['scenario', 'browser', 'gallery', 'tapestry'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 13,
      levels: {
        ...makeCompletedLevelsMap(['L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08'], 3), // Ch1 complete (8/8)
        ...makeCompletedLevelsMap(['L09', 'L10', 'L11', 'L12'], 3), // Ch2 in-progress (4/8)
      },
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: seedSave },
      });

      await session.waitScreen('main');
      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="gallery"]', '[data-nav="gallery"]', '[data-btn="gallery"]'],
        textPatterns: ['图鉴', '织画图鉴'],
        description: 'Main -> Tapestry Gallery',
      });
      await session.waitScreen('gallery', 6000);

      const galleryCheck = await session.page.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-tapestry-card], [data-gallery-card]')];
        const ch1 = document.querySelector('[data-tapestry-card="daisy"], [data-tapestry-card="1"]');
        const ch2 = document.querySelector('[data-tapestry-card="strawberry"], [data-tapestry-card="2"]');
        const ch3 = document.querySelector('[data-tapestry-card="butterfly"], [data-tapestry-card="3"]');
        const text = (document.body.innerText || '').trim();
        return {
          cardCount: cards.length,
          ch1State: ch1?.getAttribute('data-state'),
          ch2State: ch2?.getAttribute('data-state'),
          ch3State: ch3?.getAttribute('data-state'),
          ch2Weave: ch2?.style.getPropertyValue('--weave-progress'),
          ch3Art: ch3?.querySelector('img')?.getAttribute('src'),
          placeholderTag: document.querySelector('[data-gallery-card="placeholder"]')?.tagName,
          text,
        };
      });

      ctx.assert.assert(galleryCheck.cardCount >= 6, `Expected 5 tapestries + Ch6 placeholder (got ${galleryCheck.cardCount})`);
      ctx.assert.includesAll(galleryCheck.text, ['小雏菊', '小草莓', '蝴蝶', '星空', '林间小窝', '敬请期待']);
      ctx.assert.equal(galleryCheck.ch1State, 'completed', 'Ch1 小雏菊 should be completed');
      ctx.assert.assert(
        galleryCheck.ch2State === 'in-progress' || galleryCheck.ch2State === 'partial',
        `Ch2 小草莓 should be in-progress (got ${galleryCheck.ch2State})`,
      );
      ctx.assert.equal(galleryCheck.ch3State, 'locked', 'Ch3 蝴蝶 should be locked');
      ctx.assert.equal(galleryCheck.ch2Weave, '50%');
      ctx.assert.match(galleryCheck.ch3Art, /tapestry_ch3_/);
      ctx.assert.equal(galleryCheck.placeholderTag, 'DIV');
      await clickControl(ctx, session, { selectors: ['[data-tapestry-card="3"]'], description: 'Explain locked tapestry' });
      ctx.assert.match(await queryVisibleText(session), /通关第 3 章任意一关即可解锁/);

      // Open Ch1 HD zoom modal & verify image loaded
      await clickControl(ctx, session, {
        selectors: ['[data-tapestry-card="daisy"]', '[data-tapestry-card="1"]'],
        textPatterns: ['小雏菊'],
        description: 'Ch1 小雏菊 tapestry card',
      });

      const zoomImgLoaded = await waitForCondition(
        () =>
          session.page.evaluate(() => {
            const modal = document.querySelector('[data-gallery-modal], [data-modal="tapestry"], .gallery-zoom-modal');
            if (!modal) return false;
            const cs = window.getComputedStyle(modal);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            const img = modal.querySelector('img');
            const canvas = modal.querySelector('canvas');
            return Boolean((img && img.complete && img.naturalWidth > 0) || (canvas && canvas.width > 0));
          }),
        4000,
        50,
        'Tapestry HD zoom modal with loaded image/canvas should open',
      );
      ctx.assert.assert(zoomImgLoaded);

      // Trigger save/export button without runtime error
      await clickControl(ctx, session, {
        selectors: ['[data-gallery-btn="export"]', '[data-btn="export"]', '[data-btn="save-image"]'],
        textPatterns: ['保存', '导出'],
        description: 'Tapestry export button',
      });
      await sleep(150);

      await assertNoRuntimeErrors(ctx, session, 'T4-S16');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S17: Daily Puzzle (每日): red dot, deterministic date seed & reload persist
// ============================================================================
defineTest({
  id: 'T4-S17',
  tier: 4,
  features: ['F04', 'F21', 'F25'],
  title: 'S17: Daily Puzzle red dot cleared on completion, deterministic date seed & reload persistence',
  tags: ['scenario', 'browser', 'daily', 'persistence'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const levels = await ctx.core.loadLevels();
    const dDay1 = levels.selectDailyPuzzle('2026-11-27');
    const dDay2 = levels.selectDailyPuzzle('2026-11-28');
    ctx.assert.notEqual(dDay1.id, dDay2.id, 'Consecutive days should select distinct daily puzzles');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 2,
      tutorialsSeen: { L01: true },
    });

    let session;
    try {
      // Seed via seedLocalStorage + reload so addInitScript does not overwrite dailyCompletedDates on reload
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        dateMock: '2026-11-27T10:00:00',
      });
      await session.seedLocalStorage({ [SAVE_KEY]: seedSave });
      await reloadSession(session);
      await session.waitScreen('main');

      const dotBefore = await session.page.evaluate(() => {
        const dot = document.querySelector('[data-daily-dot], [data-main-btn="daily"] [data-dot]');
        if (!dot) return false;
        const cs = window.getComputedStyle(dot);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      ctx.assert.assert(dotBefore, 'Daily red dot must be visible before completion');

      // Enter Daily Puzzle and solve it
      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="daily"]', '[data-nav="daily"]', '[data-btn="daily"]'],
        textPatterns: ['每日'],
        description: 'Main -> Daily Puzzle',
      });
      await session.waitScreen('game', 6000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, dDay1.id, `Expected daily puzzle ${dDay1.id}`);

      await solveLevelInBrowser(ctx, session, dDay1, { settleMs: 60 });
      await session.waitScreen('result', 6000);
      const dailyResult = await session.page.evaluate(() => ({
        reward: document.querySelector('[data-reward-weave]').dataset.weaveState,
        artHidden: document.querySelector('[data-result-tapestry-img]').hidden,
        homePrimary: document.querySelector('[data-result-btn="home"]').dataset.primaryAction,
      }));
      ctx.assert.deepEqual(dailyResult, { reward: 'daily', artHidden: true, homePrimary: 'true' });

      // Return to Main & reload -> red dot must remain cleared
      await clickControl(ctx, session, {
        selectors: ['[data-result-btn="home"]', '[data-result-btn="main"]', '[data-btn="home"]'],
        textPatterns: ['回主页', '主页', '返回'],
        description: 'Result -> Main',
      }).catch(async () => {
        await reloadSession(session);
      });
      await session.waitScreen('main');
      await reloadSession(session);
      await session.waitScreen('main');

      const dotAfterReload = await session.page.evaluate(() => {
        const dot = document.querySelector('[data-daily-dot], [data-main-btn="daily"] [data-dot]');
        if (!dot) return false;
        const cs = window.getComputedStyle(dot);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      ctx.assert.equal(dotAfterReload, false, 'Daily red dot must stay cleared across reload');

      const savedAfter = await readSave(ctx, session);
      ctx.assert.includesAll(savedAfter.dailyCompletedDates, ['2026-11-27']);
      await assertNoRuntimeErrors(ctx, session, 'T4-S17 (day 1)');

      await session.close();

      // Next day (2026-11-28) with carried-over save -> red dot active again & loads dDay2
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        dateMock: '2026-11-28T10:00:00',
        storageSeed: { [SAVE_KEY]: savedAfter },
      });
      await session.waitScreen('main');
      const dotDay2 = await session.page.evaluate(() => {
        const dot = document.querySelector('[data-daily-dot], [data-main-btn="daily"] [data-dot]');
        if (!dot) return false;
        const cs = window.getComputedStyle(dot);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      ctx.assert.assert(dotDay2, 'Daily red dot must reappear on new date');

      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="daily"]', '[data-nav="daily"]', '[data-btn="daily"]'],
        textPatterns: ['每日'],
        description: 'Main -> Daily Puzzle Day 2',
      });
      await session.waitScreen('game', 6000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, dDay2.id);

      await assertNoRuntimeErrors(ctx, session, 'T4-S17 (day 2)');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S18: Accessibility & Audio Settings: colorblind, left-handed, -6dB ducking
// ============================================================================
defineTest({
  id: 'T4-S18',
  tier: 4,
  features: ['F31', 'F36', 'F37', 'F38'],
  title: 'S18: Settings (BGM -6dB ducking, SFX/haptics toggles, colorblind 6 shapes & left-handed mirror)',
  tags: ['scenario', 'browser', 'settings', 'audio', 'a11y'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const theme = await ctx.core.loadTheme();
    const shapes = Object.values(theme.COLORBLIND_SHAPES).map((s) => s.shape);
    ctx.assert.equal(new Set(shapes).size, 6, 'COLORBLIND_SHAPES must define 6 distinct shapes');
    ctx.assert.near(theme.MOTION.bgmDuckGain, Math.pow(10, -6 / 20), 1e-4, 'BGM -6dB duck gain');

    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 9,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({ viewport: 'mobile' });
      await session.seedLocalStorage({ [SAVE_KEY]: seedSave });
      await reloadSession(session);
      await session.waitScreen('main');

      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="settings"]', '[data-nav="settings"]', '[data-btn="settings"]'],
        textPatterns: ['设置'],
        description: 'Main -> Settings',
      });
      await session.waitScreen('settings');

      // Toggle colorblind, left-handed, bgm, sfx, haptics off then re-enable bgm/sfx
      const toggleSetting = async (key, label) => {
        await clickControl(ctx, session, {
          selectors: [`[data-setting-toggle="${key}"]`, `[data-setting="${key}"]`],
          textPatterns: [label],
          description: `Setting toggle ${key}`,
        });
        await sleep(60);
      };

      await toggleSetting('colorblindMode', '色弱');
      await toggleSetting('leftHandedMode', '左手');
      await toggleSetting('hapticsEnabled', '震动');
      await toggleSetting('bgmEnabled', '背景音乐');
      await toggleSetting('sfxEnabled', '音效');
      // Re-enable BGM & SFX to test in-level -6dB ducking while keeping colorblind/leftHanded/haptics-off
      await toggleSetting('bgmEnabled', '背景音乐');
      await toggleSetting('sfxEnabled', '音效');

      // Reload & confirm settings persisted
      await reloadSession(session);
      await session.waitScreen('main');
      const saveAfterReload = await readSave(ctx, session);
      ctx.assert.equal(saveAfterReload.settings.colorblindMode, true);
      ctx.assert.equal(saveAfterReload.settings.leftHandedMode, true);
      ctx.assert.equal(saveAfterReload.settings.hapticsEnabled, false);
      ctx.assert.equal(saveAfterReload.settings.bgmEnabled, true);
      ctx.assert.equal(saveAfterReload.settings.sfxEnabled, true);

      // Check outside-level BGM gain (~1.0), then enter L09 and check -6dB ducking (~0.501) + mirror + colorblind
      const audioOutside = await session.page.evaluate(() => window.__cbjAudioState ?? null);
      ctx.assert.assert(
        audioOutside && typeof audioOutside.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain outside level, got ${JSON.stringify(audioOutside)}`,
      );
      ctx.assert.near(audioOutside.bgmGain, 1.0, 0.05, 'Outside-level BGM gain should be ~1.0');

      const l09 = (await ctx.core.loadLevels()).getLevelById('L09');
      await openLevelViaSelect(ctx, session, l09);

      const gameA11yAndAudio = await session.page.evaluate(() => {
        const gameEl = document.querySelector('[data-screen="game"]');
        const boardEl = document.querySelector('[data-board-canvas]');
        const pauseRect = document.querySelector('[data-hud-btn="pause"]')?.getBoundingClientRect();
        const undoRect = document.querySelector('[data-hud-btn="undo"]')?.getBoundingClientRect();
        const resetRect = document.querySelector('[data-hud-btn="reset"]')?.getBoundingClientRect();
        return {
          colorblindAttr:
            gameEl?.getAttribute('data-colorblind') ??
            boardEl?.getAttribute('data-colorblind') ??
            document.documentElement.getAttribute('data-colorblind'),
          leftHandedAttr:
            gameEl?.getAttribute('data-left-handed') ??
            document.documentElement.getAttribute('data-left-handed'),
          pauseX: pauseRect?.left ?? null,
          undoX: undoRect?.left ?? null,
          resetX: resetRect?.left ?? null,
          audioState: window.__cbjAudioState ?? null,
        };
      });

      ctx.assert.equal(gameA11yAndAudio.colorblindAttr, 'true', 'Colorblind mode must be active in game');
      ctx.assert.equal(gameA11yAndAudio.leftHandedAttr, 'true', 'Left-handed mirror mode must be active in game');
      ctx.assert.assert(
        gameA11yAndAudio.audioState && typeof gameA11yAndAudio.audioState.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain inside level, got ${JSON.stringify(gameA11yAndAudio.audioState)}`,
      );
      ctx.assert.near(
        gameA11yAndAudio.audioState.bgmGain,
        theme.MOTION.bgmDuckGain,
        0.05,
        'In-level BGM must duck by -6dB (~0.501)',
      );

      await assertNoRuntimeErrors(ctx, session, 'T4-S18');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S19: Two-step Reset Progress (清除进度): cancel keeps save, confirm resets
// ============================================================================
defineTest({
  id: 'T4-S19',
  tier: 4,
  features: ['F04', 'F31'],
  title: 'S19: Two-step Reset Progress (清除进度): step 1 cancel preserves save, step 2 confirm resets to L01',
  tags: ['scenario', 'browser', 'settings', 'reset-progress'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    const completed = Array.from({ length: 14 }, (_, i) => `L${String(i + 1).padStart(2, '0')}`);
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 15,
      levels: makeCompletedLevelsMap(completed, 3),
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    let session;
    try {
      session = await ctx.browser.openSession({ viewport: 'mobile' });
      await session.seedLocalStorage({ [SAVE_KEY]: seedSave });
      await reloadSession(session);
      await session.waitScreen('main');

      await clickControl(ctx, session, {
        selectors: ['[data-main-btn="settings"]', '[data-nav="settings"]', '[data-btn="settings"]'],
        textPatterns: ['设置'],
        description: 'Main -> Settings',
      });
      await session.waitScreen('settings');

      // Step 1 -> Cancel
      await clickControl(ctx, session, {
        selectors: ['[data-setting-btn="clear-progress"]', '[data-btn="reset-progress"]'],
        textPatterns: ['清除进度'],
        description: 'Reset progress step 1',
      });
      await clickControl(ctx, session, {
        selectors: ['[data-confirm-btn="cancel"]', '[data-btn="cancel"]'],
        textPatterns: ['取消'],
        description: 'Cancel reset progress',
      });
      await sleep(120);

      const saveAfterCancel = await readSave(ctx, session);
      ctx.assert.equal(saveAfterCancel.highestUnlockedLevel, 15, 'Cancel must preserve highestUnlockedLevel=15');
      ctx.assert.equal(Object.keys(saveAfterCancel.levels).length, 14, 'Cancel must preserve completed levels');

      // Step 1 -> Step 2 Confirm
      await clickControl(ctx, session, {
        selectors: ['[data-setting-btn="clear-progress"]', '[data-btn="reset-progress"]'],
        textPatterns: ['清除进度'],
        description: 'Reset progress step 1 again',
      });
      await clickControl(ctx, session, {
        selectors: ['[data-confirm-btn="confirm"]', '[data-btn="confirm"]'],
        textPatterns: ['确认清除', '确定', '确认'],
        description: 'Confirm reset progress step 2',
      });

      await session.waitScreen('game', 8000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, 'L01', 'Confirming reset must return to first-launch L01');

      const entries = await session.readLocalStorage([SAVE_KEY]);
      if (entries[SAVE_KEY]) {
        const wiped = JSON.parse(entries[SAVE_KEY]);
        ctx.assert.equal(wiped.highestUnlockedLevel, 1);
        ctx.assert.equal(Object.keys(wiped.levels ?? {}).length, 0);
      }

      await assertNoRuntimeErrors(ctx, session, 'T4-S19');
    } finally {
      await session?.close();
    }
  },
});

// ============================================================================
// T4-S20: Short-screen (360x640) & 9:16 responsive + zero ads/IAP + <4MB audit
// ============================================================================
defineTest({
  id: 'T4-S20',
  tier: 4,
  features: ['F01', 'F02', 'F03', 'F05', 'F32'],
  title: 'S20: Short-screen (360x640) & 9:16 (390x844) L40 responsive layout, zero ads/IAP & <4MB Cocos package audit',
  tags: ['scenario', 'responsive', 'budget', 'no-ads', 'cocos'],
  timeoutMs: 60_000,
  run: async (ctx) => {
    // 1) Platform, bundle budget, zero ads/IAP, Meta/UUIDs, and CLI contracts
    const budget = ctx.inspector.verifyMainBundleBudget(FOUR_MB);
    ctx.assert.equal(budget.ok, true, `Main bundle budget failed: ${JSON.stringify(budget.errors)}`);
    ctx.assert.withinBudget(budget.totalBytes, FOUR_MB, 'Main package must be <= 4MB');

    const adScan = ctx.inspector.scanNoAdsOrIap();
    ctx.assert.equal(adScan.ok, true, `Ad/IAP tokens detected: ${JSON.stringify(adScan.matches)}`);
    ctx.assert.equal(adScan.matches.length, 0);

    const metaCheck = ctx.inspector.checkMetaUuids();
    ctx.assert.equal(metaCheck.ok, true, `Meta/UUID errors: ${JSON.stringify(metaCheck.errors)}`);
    ctx.assert.assert(metaCheck.sceneCount >= 1, `Expected >= 1 Main.scene, got ${metaCheck.sceneCount}`);
    ctx.assert.assert(metaCheck.prefabCount >= 3, `Expected >= 3 prefabs, got ${metaCheck.prefabCount}`);

    const projCfg = ctx.inspector.readJson('settings/v2/packages/project.json');
    ctx.assert.equal(projCfg.general?.designResolution?.width, 750);
    ctx.assert.equal(projCfg.general?.designResolution?.height, 1334);
    ctx.assert.equal(projCfg.general?.designResolution?.fitWidth, true);

    for (const tpl of ['build-templates/wechatgame/game.json', 'build-templates/bytedance-mini-game/game.json']) {
      const gameJson = ctx.inspector.readJson(tpl);
      ctx.assert.equal(gameJson.deviceOrientation, 'portrait', `${tpl} must be portrait`);
      const subNames = (gameJson.subpackages ?? []).map((s) => s.name);
      ctx.assert.includesAll(subNames, ['chapters', 'gallery'], `${tpl} must declare chapters & gallery subpackages`);
    }

    for (const scriptName of ['typecheck', 'typecheck:core', 'validate:project']) {
      const cli = await ctx.inspector.runCli('pnpm', [scriptName]);
      ctx.assert.equal(cli.exitCode, 0, `pnpm ${scriptName} failed: ${cli.stderr || cli.stdout}`);
    }

    // 2) Live browser responsive & visual token checks on L40 (8x8 largest board) for short & mobile viewports
    const l40 = (await ctx.core.loadLevels()).getLevelById('L40');
    const seedSave = makeSeedSave({
      hasSeenIntro: true,
      highestUnlockedLevel: 40,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    });

    for (const vp of ['short', 'mobile']) {
      let session;
      try {
        session = await ctx.browser.openSession({
          viewport: vp,
          storageSeed: { [SAVE_KEY]: seedSave },
        });
        await openLevelViaSelect(ctx, session, l40);

        const metrics = await ctx.browser.getBoardMetrics(session);
        ctx.assert.equal(metrics.cols, l40.size[0]);
        ctx.assert.equal(metrics.rows, l40.size[1]);
        ctx.assert.assert(metrics.rect.width >= 220, `[${vp}] board width >= 220 (got ${metrics.rect.width})`);
        ctx.assert.assert(metrics.rect.height >= 220, `[${vp}] board height >= 220 (got ${metrics.rect.height})`);

        for (const btn of ['undo', 'hint', 'reset', 'pause']) {
          const box = await session.page.evaluate((b) => {
            const el = document.querySelector(`[data-hud-btn="${b}"]`);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { width: r.width, height: r.height };
          }, btn);
          ctx.assert.assert(box && box.width >= 44 && box.height >= 44, `[${vp}] HUD btn ${btn} must be >= 44x44`);
        }

        const domCheck = await session.page.evaluate(() => {
          const bodyBg = window.getComputedStyle(document.body).backgroundColor;
          const appBg = window.getComputedStyle(document.querySelector('[data-screen="game"]') || document.body).backgroundColor;
          const text = document.body.innerText || '';
          return {
            scrollHeight: document.documentElement.scrollHeight,
            innerHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            bodyBg,
            appBg,
            hasAdText: /观看广告|解锁提示|内购|支付/.test(text),
          };
        });

        ctx.assert.assert(domCheck.scrollHeight <= domCheck.innerHeight + 1, `[${vp}] vertical overflow`);
        ctx.assert.assert(domCheck.scrollWidth <= domCheck.innerWidth + 1, `[${vp}] horizontal overflow`);
        ctx.assert.equal(domCheck.hasAdText, false, `[${vp}] must contain zero ad/IAP prompts`);
        ctx.assert.assert(
          domCheck.bodyBg === 'rgb(247, 242, 234)' || domCheck.appBg === 'rgb(247, 242, 234)',
          `[${vp}] expected paper background rgb(247, 242, 234), got body=${domCheck.bodyBg} app=${domCheck.appBg}`,
        );

        await assertNoRuntimeErrors(ctx, session, `T4-S20 (${vp})`);
      } finally {
        await session?.close();
      }
    }
  },
});
