// Tier 2 Boundary & Corner Case Tests: UI Screens (F24-F31, 40 tests).

import { defineTest } from '../../helpers/registry.mjs';

const SAVE_KEY = 'cbj_save_v1';

function makeDefaultSettings() {
  return {
    bgmEnabled: true,
    sfxEnabled: true,
    hapticsEnabled: true,
    colorblindMode: false,
    leftHandedMode: false,
  };
}

function makeReturningSave(overrides = {}) {
  return {
    version: 1,
    hasSeenIntro: true,
    highestUnlockedLevel: 1,
    levels: {},
    dailyCompletedDates: [],
    tutorialsSeen: {},
    settings: makeDefaultSettings(),
    activeLevel: null,
    ...overrides,
  };
}

function makeCompletedMap(fromIdx, toIdx, stars = 3) {
  const levels = {};
  for (let i = fromIdx; i <= toIdx; i += 1) {
    const id = `L${String(i).padStart(2, '0')}`;
    levels[id] = { completed: true, bestStars: stars, bestSteps: 4 };
  }
  return levels;
}

async function swipeHorizontal(page, startX, endX, y, steps = 8) {
  if (page.mouse && typeof page.mouse.move === 'function') {
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps });
    await page.mouse.up();
    return;
  }
  await page.evaluate(
    ({ sx, ex, py, n }) => {
      const target = document.elementFromPoint(sx, py) || document.querySelector('[data-screen="level-select"]') || document.body;
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: sx, clientY: py, pointerId: 1, isPrimary: true }));
      for (let i = 1; i <= n; i += 1) {
        const cx = sx + ((ex - sx) * i) / n;
        target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: cx, clientY: py, pointerId: 1, isPrimary: true }));
      }
      target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: ex, clientY: py, pointerId: 1, isPrimary: true }));
    },
    { sx: startX, ex: endX, py: y, n: steps },
  );
}

async function tapPoint(page, x, y) {
  if (page.mouse && typeof page.mouse.click === 'function') {
    await page.mouse.click(x, y);
    return;
  }
  await page.evaluate(({ px, py }) => {
    const target = document.elementFromPoint(px, py) || document.body;
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: px, clientY: py, pointerId: 1, isPrimary: true }));
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: px, clientY: py, pointerId: 1, isPrimary: true }));
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: px, clientY: py }));
  }, { px: x, py: y });
}

async function releasePointer(page, selector) {
  if (page.mouse && typeof page.mouse.up === 'function') {
    await page.mouse.up().catch(() => {});
    return;
  }
  await page.evaluate((sel) => {
    const el = document.querySelector(sel) || document.body;
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true }));
  }, selector);
}

async function readDomText(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? (el.textContent || '').trim() : null;
  }, selector);
}

async function clickByTextOrSelector(page, { selectors = [], textIncludes = [] }) {
  return page.evaluate(
    ({ sels, texts }) => {
      for (const sel of sels) {
        const el = document.querySelector(sel);
        if (el) {
          const style = window.getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
            el.click();
            return true;
          }
        }
      }
      const candidates = Array.from(document.querySelectorAll('button, [role="button"], [data-action], [data-nav], a'));
      for (const el of candidates) {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width <= 0 || rect.height <= 0) {
          continue;
        }
        const label = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.trim();
        if (texts.some((t) => label.includes(t))) {
          el.click();
          return true;
        }
      }
      return false;
    },
    { sels: selectors, texts: textIncludes },
  );
}

async function solveLevelInBrowser(ctx, session, levelId) {
  const levels = await ctx.core.loadLevels();
  const core = await ctx.core.loadCore();
  const level = levels.getLevelById(levelId);
  ctx.assert.assert(level, `Expected level ${levelId} to exist`);
  const solved = core.solver.solveLevel(level, { maxStates: 100_000, maxDepth: 60, timeoutMs: 5000 });
  ctx.assert.equal(solved.solvable, true, `Solver must solve ${levelId}`);

  let state = core.state.createGameState(level, 0);
  for (const move of solved.solutionMoves) {
    const block = state.blocks.find((b) => b.id === move.blockId);
    ctx.assert.assert(block, `Missing block ${move.blockId} in ${levelId}`);
    await session.dragBoardCells(block.cell, move.to, { steps: 6, stepDelayMs: 10 });
    const res = core.state.applyMove(state, move.blockId, move.to);
    ctx.assert.equal(res.validation.valid, true, `Expected solver move valid in ${levelId}`);
    state = res.state;
  }
  return { level, solved, finalState: state };
}

// ============================================================================
// F24: Startup / Loading Screen
// ============================================================================

defineTest({
  id: 'T2-F24-01',
  tier: 2,
  features: ['F24'],
  title: 'First-launch boundary (hasSeenIntro: false, empty storage) routes straight to L01',
  tags: ['ui', 'startup', 'browser', 'bva'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      const state = await session.page.evaluate(() => {
        const gameEl = document.querySelector('[data-screen="game"]');
        const mainEl = document.querySelector('[data-screen="main"]');
        const mainVisible = mainEl
          ? window.getComputedStyle(mainEl).display !== 'none' &&
            window.getComputedStyle(mainEl).visibility !== 'hidden' &&
            mainEl.getBoundingClientRect().width > 0
          : false;
        return {
          levelId: gameEl?.getAttribute('data-level-id') ?? null,
          mainVisible,
        };
      });
      ctx.assert.equal(state.levelId, 'L01', 'First launch must route straight to L01');
      ctx.assert.equal(state.mainVisible, false, 'First launch must skip Main Screen');
      ctx.assert.equal(session.consoleErrors.length, 0, `Console errors: ${session.consoleErrors.join('; ')}`);
      ctx.assert.equal(session.pageErrors.length, 0, `Page errors: ${session.pageErrors.join('; ')}`);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F24-02',
  tier: 2,
  features: ['F24'],
  title: 'Returning player (hasSeenIntro: true) routes to main screen, never L01',
  tags: ['ui', 'startup', 'browser', 'bva'],
  async run(ctx) {
    const seed = makeReturningSave({
      highestUnlockedLevel: 3,
      levels: makeCompletedMap(1, 2, 3),
      tutorialsSeen: { L01: true, L02: true },
    });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: seed },
    });
    try {
      await session.waitScreen('main', 8000);
      const gameVisible = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="game"]');
        if (!el) return false;
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
      });
      ctx.assert.equal(gameVisible, false, 'Returning player must land on main, not game');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F24-03',
  tier: 2,
  features: ['F24'],
  title: 'Negative: corrupted cbj_save_v1 JSON and wrong field types recover cleanly to default L01 boot',
  tags: ['ui', 'startup', 'negative', 'storage', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { createMemoryStorage, loadSaveData, SAVE_KEY: key } = core.storage;

    const badPayloads = [
      '{bad json',
      'null',
      '[]',
      '"string_payload"',
      JSON.stringify({
        version: 'bad',
        hasSeenIntro: 'yes',
        highestUnlockedLevel: -5,
        levels: 'invalid',
        dailyCompletedDates: [123, null],
        tutorialsSeen: { L01: 'yes' },
        settings: 'broken',
        activeLevel: { levelId: '' },
      }),
    ];

    for (const raw of badPayloads) {
      const mem = createMemoryStorage();
      mem.setItem(key, raw);
      const loaded = loadSaveData(mem);
      ctx.assert.equal(loaded.hasSeenIntro, false);
      ctx.assert.equal(loaded.highestUnlockedLevel, 1);
      ctx.assert.deepEqual(loaded.levels, {});
      ctx.assert.deepEqual(loaded.dailyCompletedDates, []);
      ctx.assert.deepEqual(loaded.tutorialsSeen, {});
      ctx.assert.equal(loaded.activeLevel, null);
      ctx.assert.equal(loaded.settings.bgmEnabled, true);
    }

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: '{bad json' },
    });
    try {
      await session.waitScreen('game', 8000);
      const levelId = await session.page.evaluate(
        () => document.querySelector('[data-screen="game"]')?.getAttribute('data-level-id') ?? null,
      );
      ctx.assert.equal(levelId, 'L01');
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F24-04',
  tier: 2,
  features: ['F24'],
  title: 'Active in-level snapshot boundary: L05 2-step restore, MAX_PERSISTED_UNDO=3 cap, and invalid/OOB fallback',
  tags: ['core', 'ui', 'startup', 'snapshot', 'bva', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    const l05 = levels.getLevelById('L05');
    ctx.assert.assert(l04 && l05, 'L04 and L05 must exist');

    const solvedL05 = core.solver.solveLevel(l05, { maxStates: 50_000, maxDepth: 40, timeoutMs: 3000 });
    ctx.assert.equal(solvedL05.solvable, true);
    ctx.assert.assert(solvedL05.solutionMoves.length >= 2, 'L05 must have >= 2 moves');

    let st5 = core.state.createGameState(l05, 1000);
    for (let i = 0; i < 2; i += 1) {
      const m = solvedL05.solutionMoves[i];
      st5 = core.state.applyMove(st5, m.blockId, m.to).state;
    }
    const snap5 = core.storage.snapshotGameState(st5, false, 6000);
    ctx.assert.equal(snap5.levelId, 'L05');
    ctx.assert.equal(snap5.steps, 2);
    ctx.assert.equal(snap5.elapsedMs, 5000);
    ctx.assert.assert(snap5.undoSnapshots.length <= core.storage.MAX_PERSISTED_UNDO);
    ctx.assert.equal(snap5.undoSnapshots.length, 2);

    const restored5 = core.storage.restoreGameStateFromSnapshot(l05, snap5, 10_000);
    ctx.assert.equal(restored5.steps, 2);
    ctx.assert.deepEqual(
      restored5.blocks.map((b) => b.cell),
      st5.blocks.map((b) => b.cell),
    );

    // Verify MAX_PERSISTED_UNDO = 3 cap on 4-move L04
    const solvedL04 = core.solver.solveLevel(l04, { maxStates: 50_000, maxDepth: 40, timeoutMs: 3000 });
    let st4 = core.state.createGameState(l04, 1000);
    for (const m of solvedL04.solutionMoves) {
      st4 = core.state.applyMove(st4, m.blockId, m.to).state;
    }
    const snap4 = core.storage.snapshotGameState(st4, false, 5000);
    ctx.assert.equal(core.storage.MAX_PERSISTED_UNDO, 3);
    ctx.assert.equal(snap4.undoSnapshots.length, 3);

    // Negative: mismatched levelId resets to fresh state
    const mismatched = core.storage.restoreGameStateFromSnapshot(l04, snap5, 2000);
    ctx.assert.equal(mismatched.steps, 0);
    ctx.assert.equal(mismatched.level.id, 'L04');

    // Negative: out-of-bounds block coordinate [-1, 0] and [cols, 0] fall back cleanly
    const oobNeg = structuredClone(snap5);
    oobNeg.blocks[0].cell = [-1, 0];
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(l05, oobNeg, 2000).steps, 0);

    const oobMax = structuredClone(snap5);
    oobMax.blocks[0].cell = [l05.size[0], 0];
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(l05, oobMax, 2000).steps, 0);

    // Negative: missing block id falls back cleanly
    const missingBlock = structuredClone(snap5);
    missingBlock.blocks.pop();
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(l05, missingBlock, 2000).steps, 0);
  },
});

defineTest({
  id: 'T2-F24-05',
  tier: 2,
  features: ['F24'],
  title: 'Short-screen 360x640 and 9:16 390x844 non-scrollable viewport and >=220pt board check',
  tags: ['ui', 'startup', 'viewport', 'browser', 'bva'],
  async run(ctx) {
    for (const viewport of ['short', 'mobile']) {
      const session = await ctx.browser.openSession({ viewport });
      try {
        await session.waitScreen('game', 8000);
        const layout = await session.page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          scrollHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        }));
        ctx.assert.assert(
          layout.scrollWidth <= layout.innerWidth,
          `[${viewport}] Horizontal overflow: ${layout.scrollWidth} > ${layout.innerWidth}`,
        );
        ctx.assert.assert(
          layout.scrollHeight <= layout.innerHeight,
          `[${viewport}] Vertical overflow: ${layout.scrollHeight} > ${layout.innerHeight}`,
        );
        const metrics = await session.getBoardMetrics();
        ctx.assert.assert(
          metrics.rect.width >= 220 && metrics.rect.height >= 220,
          `[${viewport}] Board rect ${metrics.rect.width}x${metrics.rect.height} < 220x220`,
        );
      } finally {
        await session.close();
      }
    }
  },
});

// ============================================================================
// F25: Main Screen (主界面)
// ============================================================================

defineTest({
  id: 'T2-F25-01',
  tier: 2,
  features: ['F25'],
  title: '5-segment chapter progress bar across 0/5, 1/5 (Ch1 done), and 5/5 (all 40 done)',
  tags: ['ui', 'main', 'browser', 'bva'],
  async run(ctx) {
    const scenarios = [
      { label: '0/5', seed: makeReturningSave({ highestUnlockedLevel: 1, levels: {} }), expectedDone: 0 },
      { label: '1/5', seed: makeReturningSave({ highestUnlockedLevel: 9, levels: makeCompletedMap(1, 8, 3) }), expectedDone: 1 },
      { label: '5/5', seed: makeReturningSave({ highestUnlockedLevel: 40, levels: makeCompletedMap(1, 40, 3) }), expectedDone: 5 },
    ];

    for (const sc of scenarios) {
      const session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: { [SAVE_KEY]: sc.seed },
      });
      try {
        await session.waitScreen('main', 8000);
        const info = await session.page.evaluate(() => {
          const mainEl = document.querySelector('[data-screen="main"]');
          const segs = Array.from(document.querySelectorAll('[data-chapter-segment]'));
          const completedCount = segs.filter(
            (el) => el.getAttribute('data-completed') === 'true' || el.classList.contains('completed'),
          ).length;
          return {
            segCount: segs.length,
            completedCount,
            text: mainEl?.textContent || '',
          };
        });
        ctx.assert.equal(info.segCount, 5, `[${sc.label}] Main screen must render 5 chapter segments`);
        ctx.assert.equal(info.completedCount, sc.expectedDone, `[${sc.label}] Completed chapter segments mismatch`);
        ctx.assert.assert(!/(?:看广告|激励视频|内购|立即购买)/.test(info.text), 'Main screen must have zero ad/IAP copy');
      } finally {
        await session.close();
      }
    }
  },
});

defineTest({
  id: 'T2-F25-02',
  tier: 2,
  features: ['F25'],
  title: 'Primary CTA boundary: highestUnlockedLevel clamping (0->1, 40->40, never 41)',
  tags: ['ui', 'main', 'bva', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const mem = core.storage.createMemoryStorage();
    mem.setItem(core.storage.SAVE_KEY, JSON.stringify({ version: 1, highestUnlockedLevel: 0 }));
    ctx.assert.equal(core.storage.loadSaveData(mem).highestUnlockedLevel, 1, 'highestUnlockedLevel < 1 must clamp to 1');

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 39, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      const mainText = await readDomText(session.page, '[data-screen="main"]');
      ctx.assert.match(mainText || '', /40/, 'Main screen CTA must display level 40 when highestUnlockedLevel=40');
      ctx.assert.assert(!/41/.test(mainText || ''), 'Main screen CTA must never overflow to level 41');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="continue"]', '[data-nav="game"]', '[data-continue-btn]'],
        textIncludes: ['继续', '第40关', '40'],
      });
      await session.waitScreen('game', 8000);
      const levelId = await session.page.evaluate(
        () => document.querySelector('[data-screen="game"]')?.getAttribute('data-level-id') ?? null,
      );
      ctx.assert.equal(levelId, 'L40', 'Primary CTA at highestUnlockedLevel=40 must launch L40');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F25-03',
  tier: 2,
  features: ['F25'],
  title: 'Daily puzzle red dot boundary across local midnight (dateMock rollover)',
  tags: ['ui', 'main', 'daily', 'browser', 'bva'],
  async run(ctx) {
    const seed = makeReturningSave({
      dailyCompletedDates: ['2026-11-27'],
    });

    // Same day -> dot hidden
    const sSame = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: '2026-11-27T12:00:00',
      storageSeed: { [SAVE_KEY]: seed },
    });
    try {
      await sSame.waitScreen('main', 8000);
      const dotVisible = await sSame.page.evaluate(() => {
        const dot = document.querySelector('[data-daily-dot]');
        if (!dot) return false;
        const cs = window.getComputedStyle(dot);
        const rect = dot.getBoundingClientRect();
        return (
          dot.getAttribute('data-visible') !== 'false' &&
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          cs.opacity !== '0' &&
          rect.width > 0 &&
          rect.height > 0
        );
      });
      ctx.assert.equal(dotVisible, false, 'Daily red dot must be hidden when today is completed');
    } finally {
      await sSame.close();
    }

    // After midnight -> dot visible
    const sNext = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: '2026-11-28T00:01:00',
      storageSeed: { [SAVE_KEY]: seed },
    });
    try {
      await sNext.waitScreen('main', 8000);
      const dotVisible = await sNext.page.evaluate(() => {
        const dot = document.querySelector('[data-daily-dot]');
        if (!dot) return false;
        const cs = window.getComputedStyle(dot);
        const rect = dot.getBoundingClientRect();
        return (
          dot.getAttribute('data-visible') !== 'false' &&
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          cs.opacity !== '0' &&
          rect.width > 0 &&
          rect.height > 0
        );
      });
      ctx.assert.equal(dotVisible, true, 'Daily red dot must reappear on new local date after midnight');
    } finally {
      await sNext.close();
    }
  },
});

defineTest({
  id: 'T2-F25-04',
  tier: 2,
  features: ['F25'],
  title: 'Footer counters at 0 stars / 0 tapestries min and 120 stars / 5 tapestries max',
  tags: ['ui', 'main', 'bva', 'browser'],
  async run(ctx) {
    const levelsMod = await ctx.core.loadLevels();
    const totalLevels = levelsMod.CHAPTERS.reduce((acc, ch) => acc + ch.levelCount, 0);
    ctx.assert.equal(totalLevels * 3, 120);

    const sMin = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await sMin.waitScreen('main', 8000);
      const txtMin = await readDomText(sMin.page, '[data-screen="main"]');
      ctx.assert.match(txtMin || '', /0\s*(?:\/|★|星|幅)/);
    } finally {
      await sMin.close();
    }

    const sMax = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 40, 3),
        }),
      },
    });
    try {
      await sMax.waitScreen('main', 8000);
      const txtMax = await readDomText(sMax.page, '[data-screen="main"]');
      ctx.assert.match(txtMax || '', /120/);
      ctx.assert.match(txtMax || '', /5\s*\/\s*5|5幅|已织\s*5/);
    } finally {
      await sMax.close();
    }
  },
});

defineTest({
  id: 'T2-F25-05',
  tier: 2,
  features: ['F25', 'F03'],
  title: 'Negative: corrupted/negative bestStars (-1, 99, NaN) sanitized on load and zero ad/IAP present',
  tags: ['core', 'inspector', 'ui', 'main', 'negative', 'storage', 'no-ads'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const mem = core.storage.createMemoryStorage();
    mem.setItem(
      core.storage.SAVE_KEY,
      JSON.stringify({
        version: 1,
        hasSeenIntro: true,
        highestUnlockedLevel: 0,
        levels: {
          L01: { completed: true, bestStars: -1, bestSteps: -10 },
          L02: { completed: true, bestStars: 99, bestSteps: 3 },
          L03: { completed: false, bestStars: null, bestSteps: 'bad' },
          L04: { completed: true, bestStars: 2.9, bestSteps: 4.8 },
          L05: { completed: true, bestStars: 3.1, bestSteps: 5 },
        },
        dailyCompletedDates: [],
        tutorialsSeen: {},
        settings: makeDefaultSettings(),
        activeLevel: null,
      }),
    );

    const loaded = core.storage.loadSaveData(mem);
    ctx.assert.equal(loaded.highestUnlockedLevel, 1, 'highestUnlockedLevel < 1 must clamp to 1');
    ctx.assert.equal(loaded.levels.L01.bestStars, 0);
    ctx.assert.equal(loaded.levels.L01.bestSteps, null);
    ctx.assert.equal(loaded.levels.L02.bestStars, 0, 'bestStars > 3 must clamp to 0');
    ctx.assert.equal(loaded.levels.L02.bestSteps, 3);
    ctx.assert.equal(loaded.levels.L03.bestStars, 0);
    ctx.assert.equal(loaded.levels.L03.bestSteps, null);
    ctx.assert.equal(loaded.levels.L04.bestStars, 2, 'Fractional stars <= 3 must floor safely');
    ctx.assert.equal(loaded.levels.L04.bestSteps, 4);
    ctx.assert.equal(loaded.levels.L05.bestStars, 0, 'Fractional stars > 3 must sanitize to 0');
    const totalStars = Object.values(loaded.levels).reduce((acc, r) => acc + r.bestStars, 0);
    ctx.assert.equal(totalStars, 2);

    const noAds = ctx.inspector.scanNoAdsOrIap();
    ctx.assert.equal(noAds.ok, true, `No-ads scan failed: ${noAds.errors.join('; ')}`);
  },
});

// ============================================================================
// F26: Level Select (关卡选择)
// ============================================================================

defineTest({
  id: 'T2-F26-01',
  tier: 2,
  features: ['F26'],
  title: 'Dynamic grid count per chapter matches [8, 8, 10, 8, 6] across capsules I-V',
  tags: ['ui', 'level-select', 'browser', 'bva'],
  async run(ctx) {
    const levelsMod = await ctx.core.loadLevels();
    const expectedCounts = levelsMod.CHAPTERS.map((c) => c.levelCount);
    ctx.assert.deepEqual(expectedCounts, [8, 8, 10, 8, 6]);

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 39, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]', '[data-action="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡', '全部关卡'],
      });
      await session.waitScreen('level-select', 8000);

      const romans = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];
      for (let i = 0; i < romans.length; i += 1) {
        const ch = i + 1;
        await clickByTextOrSelector(session.page, {
          selectors: [`[data-chapter-capsule="${ch}"]`],
          textIncludes: [romans[i]],
        });
        const nodeCount = await session.page.evaluate(() => {
          return document.querySelectorAll('[data-screen="level-select"] [data-level-node]').length;
        });
        ctx.assert.equal(nodeCount, expectedCounts[i], `Chapter ${ch} node count mismatch`);
      }
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F26-02',
  tier: 2,
  features: ['F26'],
  title: 'Unlock boundary: highestUnlockedLevel=8 locks Ch2/L09 while 9 unlocks Ch2/L09',
  tags: ['ui', 'level-select', 'browser', 'bva'],
  async run(ctx) {
    const sLocked = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 8,
          levels: makeCompletedMap(1, 7, 3),
        }),
      },
    });
    try {
      await sLocked.waitScreen('main', 8000);
      await clickByTextOrSelector(sLocked.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await sLocked.waitScreen('level-select', 8000);
      await clickByTextOrSelector(sLocked.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(sLocked.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      const stillOnSelect = await sLocked.page.evaluate(() => {
        const sel = document.querySelector('[data-screen="level-select"]');
        return Boolean(sel && window.getComputedStyle(sel).display !== 'none');
      });
      ctx.assert.equal(stillOnSelect, true, 'Locked Ch2/L09 must not enter game');
    } finally {
      await sLocked.close();
    }

    const sUnlocked = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 9,
          levels: makeCompletedMap(1, 8, 3),
        }),
      },
    });
    try {
      await sUnlocked.waitScreen('main', 8000);
      await clickByTextOrSelector(sUnlocked.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await sUnlocked.waitScreen('level-select', 8000);
      await clickByTextOrSelector(sUnlocked.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(sUnlocked.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      await sUnlocked.waitScreen('game', 8000);
      const levelId = await sUnlocked.page.evaluate(
        () => document.querySelector('[data-screen="game"]')?.getAttribute('data-level-id') ?? null,
      );
      ctx.assert.equal(levelId, 'L09');
    } finally {
      await sUnlocked.close();
    }
  },
});

defineTest({
  id: 'T2-F26-03',
  tier: 2,
  features: ['F26'],
  title: '4 node states rendered distinctly (completed w/ stars, current, locked, recovery L26/L38)',
  tags: ['ui', 'level-select', 'browser', 'bva'],
  async run(ctx) {
    const levels = makeCompletedMap(1, 26, 3);
    levels.L26 = { completed: true, bestStars: 2, bestSteps: 7 };
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 27,
          levels,
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);

      const l01State = await session.page.evaluate(() => {
        const el = document.querySelector('[data-level-node="L01"]');
        return el ? { state: el.getAttribute('data-state'), stars: el.getAttribute('data-stars') } : null;
      });
      ctx.assert.equal(l01State?.state, 'completed');
      ctx.assert.equal(l01State?.stars, '3');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="3"]'],
        textIncludes: ['Ⅲ'],
      });
      const l26Info = await session.page.evaluate(() => {
        const el = document.querySelector('[data-level-node="L26"]');
        return el
          ? {
              state: el.getAttribute('data-state'),
              stars: el.getAttribute('data-stars'),
              recovery: el.getAttribute('data-recovery'),
            }
          : null;
      });
      ctx.assert.equal(l26Info?.state, 'completed');
      ctx.assert.equal(l26Info?.stars, '2');
      ctx.assert.equal(l26Info?.recovery, 'true');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="4"]'],
        textIncludes: ['Ⅳ'],
      });
      const ch4States = await session.page.evaluate(() => {
        const cur = document.querySelector('[data-level-node="L27"]')?.getAttribute('data-state');
        const locked = document.querySelector('[data-level-node="L28"]')?.getAttribute('data-state');
        return { cur, locked };
      });
      ctx.assert.equal(ch4States.cur, 'current');
      ctx.assert.equal(ch4States.locked, 'locked');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F26-04',
  tier: 2,
  features: ['F26'],
  title: 'Negative: clicking locked level node and swiping past capsule I or V clamps safely',
  tags: ['ui', 'level-select', 'negative', 'browser'],
  async run(ctx) {
    // Part 1: locked level node click + swipe past capsule I
    const s1 = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 2,
          levels: makeCompletedMap(1, 1, 3),
        }),
      },
    });
    try {
      await s1.waitScreen('main', 8000);
      await clickByTextOrSelector(s1.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await s1.waitScreen('level-select', 8000);

      // Click genuinely locked node L05 (highestUnlockedLevel === 2)
      const lockedState = await s1.page.evaluate(() => {
        const node = document.querySelector('[data-level-node="L05"]');
        if (!node) return null;
        const state = node.getAttribute('data-state') || (node.disabled ? 'locked' : 'unlocked');
        node.click();
        return state;
      });
      ctx.assert.equal(lockedState, 'locked', 'L05 must be locked when highestUnlockedLevel=2');
      await new Promise((r) => setTimeout(r, 150));

      const afterLockedClick = await s1.page.evaluate(() => {
        const isVis = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
        };
        return { selectVisible: isVis('[data-screen="level-select"]'), gameVisible: isVis('[data-screen="game"]') };
      });
      ctx.assert.equal(afterLockedClick.selectVisible, true, 'Locked node click must remain on level-select');
      ctx.assert.equal(afterLockedClick.gameVisible, false, 'Locked node click must never enter game');

      // Swipe right on Ch1 (attempting to go before capsule I)
      await swipeHorizontal(s1.page, 60, 320, 400);
      await new Promise((r) => setTimeout(r, 150));
      const ch1Visible = await s1.page.evaluate(() => {
        const isVis = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
        };
        return { l01: isVis('[data-level-node="L01"]'), l09: isVis('[data-level-node="L09"]') };
      });
      ctx.assert.equal(ch1Visible.l01, true, 'Swiping past capsule I must keep L01 visible in Ch1');
      ctx.assert.equal(ch1Visible.l09, false, 'Swiping past capsule I must not expose Ch2');
      ctx.assert.equal(s1.consoleErrors.length, 0);
      ctx.assert.equal(s1.pageErrors.length, 0);
    } finally {
      await s1.close();
    }

    // Part 2: swipe past capsule V when all 5 chapters are unlocked
    const s2 = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 39, 3),
        }),
      },
    });
    try {
      await s2.waitScreen('main', 8000);
      await clickByTextOrSelector(s2.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await s2.waitScreen('level-select', 8000);
      await clickByTextOrSelector(s2.page, {
        selectors: ['[data-chapter-capsule="5"]'],
        textIncludes: ['Ⅴ'],
      });
      await swipeHorizontal(s2.page, 320, 60, 400);
      await new Promise((r) => setTimeout(r, 150));

      const ch5Visible = await s2.page.evaluate(() => {
        const isVis = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
        };
        return { l40: isVis('[data-level-node="L40"]'), l01: isVis('[data-level-node="L01"]') };
      });
      ctx.assert.equal(ch5Visible.l40, true, 'Swiping past capsule V must keep L40 visible in Ch5');
      ctx.assert.equal(ch5Visible.l01, false, 'Swiping past capsule V must not wrap back to Ch1');
      ctx.assert.equal(s2.consoleErrors.length, 0);
      ctx.assert.equal(s2.pageErrors.length, 0);
    } finally {
      await s2.close();
    }
  },
});

defineTest({
  id: 'T2-F26-05',
  tier: 2,
  features: ['F26'],
  title: 'Level Select touch target >=44pt, non-scrollable on short screen, and single-screen isolation',
  tags: ['ui', 'level-select', 'a11y', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'short',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 39, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);

      const layout = await session.page.evaluate(() => {
        const isVis = (el) => {
          if (!el) return false;
          const cs = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
        };
        const nodes = Array.from(document.querySelectorAll('[data-screen="level-select"] [data-level-node]')).map(
          (el) => {
            const r = el.getBoundingClientRect();
            return { w: r.width, h: r.height };
          },
        );
        return {
          mainVisible: isVis(document.querySelector('[data-screen="main"]')),
          scrollHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
          nodes,
        };
      });
      ctx.assert.equal(layout.mainVisible, false, 'Navigating to level-select must deactivate main screen');
      ctx.assert.assert(layout.scrollHeight <= layout.innerHeight, 'Level select must not scroll on 360x640');
      ctx.assert.equal(layout.nodes.length, 6, 'Opening from home should show the six levels of the current chapter');
      for (const n of layout.nodes) {
        ctx.assert.assert(n.w >= 44 && n.h >= 44, `Level node touch target ${n.w}x${n.h} < 44x44`);
      }
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F27: In-Game HUD & Idle/Stuck Hint Bubble
// ============================================================================

defineTest({
  id: 'T2-F27-01',
  tier: 2,
  features: ['F27'],
  title: 'Minimum 44x44pt toolbar buttons, >=8pt gap, and >=220pt board on 360x640 short screen',
  tags: ['ui', 'hud', 'viewport', 'browser', 'bva'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'short' });
    try {
      await session.waitScreen('game', 8000);
      const hud = await session.page.evaluate(() => {
        const btns = ['undo', 'hint', 'reset', 'pause'].map((name) => {
          const el = document.querySelector(`[data-hud-btn="${name}"]`);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { name, x: r.left, y: r.top, right: r.right, width: r.width, height: r.height };
        });
        return btns;
      });

      for (const b of hud) {
        ctx.assert.assert(b !== null, 'Missing HUD button');
        ctx.assert.assert(b.width >= 44 && b.height >= 44, `HUD button ${b.name} ${b.width}x${b.height} < 44x44`);
      }

      const bottomBtns = hud.slice(0, 3).sort((a, b) => a.x - b.x);
      for (let i = 0; i < bottomBtns.length - 1; i += 1) {
        const gap = bottomBtns[i + 1].x - bottomBtns[i].right;
        ctx.assert.assert(gap >= 8, `Toolbar button gap ${gap}px < 8px`);
      }

      const metrics = await session.getBoardMetrics();
      ctx.assert.assert(metrics.rect.width >= 220 && metrics.rect.height >= 220);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F27-02',
  tier: 2,
  features: ['F27'],
  title: 'Hint 0.4s cooldown boundary (<400ms double-click ignored vs >=450ms accepted)',
  tags: ['ui', 'hud', 'hint', 'bva', 'browser'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.MOTION.hintCooldownSec, 0.4);

    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);

      const readHintState = () =>
        session.page.evaluate(() => {
          const btn = document.querySelector('[data-hud-btn="hint"]');
          const c = document.querySelector('[data-board-canvas]');
          const canvasEl = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
          let canvasUrl = '';
          try {
            canvasUrl = canvasEl ? canvasEl.toDataURL() : '';
          } catch {
            canvasUrl = '';
          }
          const q = window.__cbjTelemetry;
          let telemetryHints = -1;
          const events = Array.isArray(q)
            ? q
            : q && typeof q.getEvents === 'function'
              ? q.getEvents()
              : null;
          if (Array.isArray(events)) {
            telemetryHints = events.filter((e) => e && e.type === 'hint_click').length;
          }
          const rawAttr = document.querySelector('[data-hint-count]')?.getAttribute('data-hint-count');
          const hintCount = rawAttr !== null && rawAttr !== undefined ? Number(rawAttr) : -1;
          const btnCooldown = Boolean(
            btn &&
              (btn.disabled ||
                btn.getAttribute('aria-disabled') === 'true' ||
                btn.getAttribute('data-cooldown') === 'true'),
          );
          const hintActive = Boolean(
            document.querySelector('[data-hint-active="true"], .hint-active, [data-hint-target], [data-hint-cell]'),
          );
          const steps = document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? null;
          return { canvasUrl, telemetryHints, hintCount, btnCooldown, hintActive, steps };
        });

      const baseline = await readHintState();
      await session.clickHud('hint');
      await new Promise((r) => setTimeout(r, 50));
      const afterFirst = await readHintState();

      const feedbackVisible =
        afterFirst.hintActive ||
        (baseline.canvasUrl && afterFirst.canvasUrl && afterFirst.canvasUrl !== baseline.canvasUrl);
      ctx.assert.equal(feedbackVisible, true, 'First hint click must produce visible hint feedback');
      ctx.assert.equal(afterFirst.steps, '0', 'Hint must not increment steps');

      // Second click well inside 0.4s cooldown window
      await session.page.evaluate(() => document.querySelector('[data-hud-btn="hint"]')?.click());
      const duringCooldown = await readHintState();
      ctx.assert.equal(duringCooldown.steps, '0');

      const hasTelemetry = afterFirst.telemetryHints >= 1;
      const hasHintAttr = afterFirst.hintCount >= 1;
      const hasBtnCooldown = afterFirst.btnCooldown;
      ctx.assert.assert(
        hasTelemetry || hasHintAttr || hasBtnCooldown,
        'Preview must enforce and expose 0.4s hint cooldown via disabled/data-cooldown, __cbjTelemetry, or [data-hint-count]',
      );

      if (hasTelemetry) {
        ctx.assert.equal(duringCooldown.telemetryHints, afterFirst.telemetryHints, 'Click inside 0.4s cooldown must not record hint_click');
      }
      if (hasHintAttr) {
        ctx.assert.equal(duringCooldown.hintCount, afterFirst.hintCount, 'Click inside 0.4s cooldown must be ignored');
      }

      // Wait past 0.4s cooldown (>= 450ms) and verify hint works again
      await new Promise((r) => setTimeout(r, 480));
      const beforeThird = await readHintState();
      if (hasBtnCooldown) {
        ctx.assert.equal(beforeThird.btnCooldown, false, 'Hint button must re-enable after 0.4s cooldown');
      }
      await session.clickHud('hint');
      await new Promise((r) => setTimeout(r, 50));
      const afterThird = await readHintState();
      ctx.assert.equal(afterThird.steps, '0');
      if (hasTelemetry) {
        ctx.assert.equal(afterThird.telemetryHints, afterFirst.telemetryHints + 1, 'Click after 0.4s cooldown must record hint_click');
      }
      if (hasHintAttr) {
        ctx.assert.equal(afterThird.hintCount, afterFirst.hintCount + 1, 'Click after 0.4s cooldown must succeed');
      }
      if (hasBtnCooldown) {
        ctx.assert.equal(afterThird.btnCooldown, true, 'Third hint click must re-enter 0.4s cooldown');
      }

      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F27-03',
  tier: 2,
  features: ['F27'],
  title: 'Idle 40s hint bubble and 5min (300s) stuck bubble upgrade via virtual clock',
  tags: ['ui', 'hud', 'idle', 'bva', 'browser'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.MOTION.idleHintSec, 40);
    ctx.assert.equal(theme.MOTION.stuckHintSec, 300);

    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      ctx.assert.assert(
        session.page.clock && typeof session.page.clock.install === 'function',
        'T2-F27-03 requires deterministic virtual clock control (page.clock)',
      );

      await session.page.clock.install();
      await session.page.goto(session.baseUrl, { waitUntil: 'domcontentloaded' });
      await session.waitScreen('game', 8000);

      const isBubbleVisible = () =>
        session.page.evaluate(() => {
          const b = document.querySelector('[data-idle-bubble], [data-idle-hint], [data-hint-bubble]');
          if (!b) return null;
          const cs = window.getComputedStyle(b);
          const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && b.getBoundingClientRect().width > 0;
          return { visible, text: (b.textContent || '').trim() };
        });

      await session.page.clock.runFor(39_000);
      const at39 = await isBubbleVisible();
      ctx.assert.equal(Boolean(at39?.visible), false, 'Idle bubble must not appear before 40s');

      await session.page.clock.runFor(1_500);
      const at40 = await isBubbleVisible();
      ctx.assert.equal(Boolean(at40?.visible), true, 'Idle bubble must appear at >= 40s');

      await session.page.clock.runFor(261_000);
      const at300 = await isBubbleVisible();
      ctx.assert.equal(Boolean(at300?.visible), true, 'Stuck bubble must be visible at >= 300s');
      ctx.assert.match(at300?.text || '', /要看提示吗/, 'At 300s bubble must upgrade to "要看提示吗？"');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F27-04',
  tier: 2,
  features: ['F27', 'F32'],
  title: 'Negative: undo at steps=0 is safe no-op and DOM computed colors match #F7F2EA paper & #FAF7F2 +2% board',
  tags: ['ui', 'hud', 'theme', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      const initialSteps = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(initialSteps, '0');

      await session.page.evaluate(() => {
        const undoBtn = document.querySelector('[data-hud-btn="undo"]');
        undoBtn?.click();
      });

      const afterSteps = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(afterSteps, '0', 'Undo at 0 steps must remain 0');

      const colors = await session.page.evaluate(() => {
        const bodyBg = window.getComputedStyle(document.body).backgroundColor;
        const gameScreen = document.querySelector('[data-screen="game"]');
        const gameBg = gameScreen ? window.getComputedStyle(gameScreen).backgroundColor : '';
        const board = document.querySelector('[data-board-canvas]');
        const boardParent = board?.parentElement;
        return {
          bodyBg,
          gameBg,
          boardBg: board ? window.getComputedStyle(board).backgroundColor : '',
          boardWrapBg: boardParent ? window.getComputedStyle(boardParent).backgroundColor : '',
        };
      });

      const paperRgb = 'rgb(247, 242, 234)';
      const boardRgb = 'rgb(250, 247, 242)';
      ctx.assert.assert(
        colors.bodyBg === paperRgb || colors.gameBg === paperRgb,
        `Expected paper background ${paperRgb}, got body=${colors.bodyBg}, game=${colors.gameBg}`,
      );
      ctx.assert.assert(
        colors.boardBg === boardRgb || colors.boardWrapBg === boardRgb,
        `Expected +2% board surface ${boardRgb}, got board=${colors.boardBg}, wrap=${colors.boardWrapBg}`,
      );
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F27-05',
  tier: 2,
  features: ['F27'],
  title: 'Placement progress squares boundary: L01 (0 slots) vs L09 (2 slots -> 1 placed)',
  tags: ['ui', 'hud', 'browser', 'bva'],
  async run(ctx) {
    const s1 = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await s1.waitScreen('game', 8000);
      const l01Placed = await s1.page.evaluate(() => ({
        placedCount: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
        squares: document.querySelectorAll('[data-placement-square]').length,
      }));
      ctx.assert.equal(l01Placed.placedCount, '0');
      ctx.assert.equal(l01Placed.squares, 0, 'Ch1 untangle-only L01 must have 0 placement squares');
    } finally {
      await s1.close();
    }

    const s2 = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 9,
          levels: makeCompletedMap(1, 8, 3),
        }),
      },
    });
    try {
      await s2.waitScreen('main', 8000);
      await clickByTextOrSelector(s2.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await s2.waitScreen('level-select', 8000);
      await clickByTextOrSelector(s2.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(s2.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      await s2.waitScreen('game', 8000);

      await s2.dragBoardCells([0, 1], [3, 1], { steps: 8, stepDelayMs: 12 });
      const l09Placed = await s2.page.evaluate(() => ({
        placedCount: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
        squares: document.querySelectorAll('[data-placement-square]').length,
      }));
      ctx.assert.equal(l09Placed.placedCount, '1');
      ctx.assert.equal(l09Placed.squares, 2);
    } finally {
      await s2.close();
    }
  },
});

// ============================================================================
// F28: Pause Overlay & Background Auto-Pause
// ============================================================================

defineTest({
  id: 'T2-F28-01',
  tier: 2,
  features: ['F28'],
  title: 'Short-screen (360x640) Pause mask 28% #2B2724: tapping inside pause card keeps overlay open, blank backdrop resumes with steps intact',
  tags: ['ui', 'pause', 'browser', 'bva', 'negative'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'short' });
    try {
      await session.waitScreen('game', 8000);
      await session.dragBoardCells([0, 0], [1, 0], { steps: 6, stepDelayMs: 8 });

      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);

      const pauseInfo = await session.page.evaluate(() => {
        const mask = document.querySelector('[data-screen="pause"]');
        const card = document.querySelector('[data-pause-card]');
        const sub = document.querySelector('[data-pause-subtitle]');
        const maskCs = window.getComputedStyle(mask);
        const cardRect = card.getBoundingClientRect();
        const subRect = sub.getBoundingClientRect();
        return {
          maskBg: maskCs.backgroundColor,
          subtitleText: (sub.textContent || '').trim(),
          cardRect: { left: cardRect.left, right: cardRect.right, top: cardRect.top, bottom: cardRect.bottom },
          subCenter: { x: subRect.left + subRect.width / 2, y: subRect.top + subRect.height / 2 },
        };
      });
      ctx.assert.match(
        pauseInfo.maskBg,
        /rgba\(\s*43,\s*39,\s*36,\s*0\.28\d*\)/,
        `Pause mask must be 28% #2B2724, got ${pauseInfo.maskBg}`,
      );
      ctx.assert.match(pauseInfo.subtitleText, /步数\s*1/);
      ctx.assert.assert(
        pauseInfo.cardRect.left > 16 && pauseInfo.cardRect.right < 344 && pauseInfo.cardRect.top > 16,
        `Pause card must leave blank backdrop margin on 360x640: ${JSON.stringify(pauseInfo.cardRect)}`,
      );

      // Negative boundary: tapping inside [data-pause-card] (subtitle) must NOT dismiss pause overlay
      await tapPoint(session.page, pauseInfo.subCenter.x, pauseInfo.subCenter.y);
      await new Promise((r) => setTimeout(r, 150));

      const stillPaused = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="pause"]');
        if (!el) return false;
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      ctx.assert.equal(stillPaused, true, 'Tapping inside pause card must not dismiss pause overlay');

      // Tap blank backdrop corner outside card to resume game and verify step count remains 1
      await tapPoint(session.page, 8, 8);
      await session.waitScreen('game', 8000);
      const stepsAfter = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(stepsAfter, '1');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F28-02',
  tier: 2,
  features: ['F28'],
  title: 'Background visibilitychange mid-drag cancels drag cleanly without dirty steps or position',
  tags: ['ui', 'pause', 'lifecycle', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      await session.dragBoardCells([0, 0], [1, 0], { hold: true, steps: 6, stepDelayMs: 12 });
      await session.triggerVisibilityChange(true);
      await session.waitScreen('pause', 8000);

      await releasePointer(session.page, '[data-board-canvas]');
      await session.triggerVisibilityChange(false);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="resume"]'],
        textIncludes: ['继续游戏', '继续'],
      });
      await session.waitScreen('game', 8000);

      const steps = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(steps, '0', 'Interrupted mid-drag must not increment steps');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F28-03',
  tier: 2,
  features: ['F28'],
  title: 'Negative: visibilitychange(true) when on main or settings screen does not open pause overlay',
  tags: ['ui', 'pause', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await session.triggerVisibilityChange(true);
      await new Promise((r) => setTimeout(r, 120));
      const pauseVisibleOnMain = await session.page.evaluate(() => {
        const p = document.querySelector('[data-screen="pause"]');
        if (!p) return false;
        const cs = window.getComputedStyle(p);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && p.getBoundingClientRect().width > 0;
      });
      ctx.assert.equal(pauseVisibleOnMain, false, 'visibilitychange on main screen must never open pause');
      await session.waitScreen('main', 4000);

      await session.triggerVisibilityChange(false);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);
      await session.triggerVisibilityChange(true);
      await new Promise((r) => setTimeout(r, 120));
      const pauseVisibleOnSettings = await session.page.evaluate(() => {
        const p = document.querySelector('[data-screen="pause"]');
        if (!p) return false;
        const cs = window.getComputedStyle(p);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && p.getBoundingClientRect().width > 0;
      });
      ctx.assert.equal(pauseVisibleOnSettings, false, 'visibilitychange on settings screen must never open pause');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F28-04',
  tier: 2,
  features: ['F28'],
  title: 'Pause Restart resets steps=0 and placed=0 immediately with zero confirmation modal',
  tags: ['ui', 'pause', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      // L01 valid move: b_pink [0,0] -> [1,0]
      await session.dragBoardCells([0, 0], [1, 0], { steps: 8, stepDelayMs: 12 });
      const stepsBefore = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(stepsBefore, '1');

      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="restart"]'],
        textIncludes: ['重新开始', '重来'],
      });
      await session.waitScreen('game', 8000);

      const after = await session.page.evaluate(() => ({
        steps: document.querySelector('[data-steps]')?.getAttribute('data-steps'),
        placed: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
      }));
      ctx.assert.equal(after.steps, '0');
      ctx.assert.equal(after.placed, '0');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F28-05',
  tier: 2,
  features: ['F28'],
  title: 'Repeated visibilitychange(true) keeps single pause overlay and resume restores game steps cleanly',
  tags: ['ui', 'pause', 'lifecycle', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      await session.dragBoardCells([0, 0], [1, 0], { steps: 6, stepDelayMs: 10 });
      ctx.assert.equal(
        await session.page.evaluate(() => document.querySelector('[data-steps]')?.getAttribute('data-steps')),
        '1',
      );

      // Trigger background hide twice consecutively while in game -> single pause modal
      await session.triggerVisibilityChange(true);
      await session.waitScreen('pause', 8000);
      await session.triggerVisibilityChange(true);
      await new Promise((r) => setTimeout(r, 80));

      const pauseCount = await session.page.evaluate(() => {
        return Array.from(document.querySelectorAll('[data-screen="pause"]')).filter((el) => {
          const cs = window.getComputedStyle(el);
          return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
        }).length;
      });
      ctx.assert.equal(pauseCount, 1, 'Repeated hide events must not stack duplicate pause overlays');

      await session.triggerVisibilityChange(false);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="resume"]'],
        textIncludes: ['继续游戏', '继续'],
      });
      await session.waitScreen('game', 8000);
      ctx.assert.equal(
        await session.page.evaluate(() => document.querySelector('[data-steps]')?.getAttribute('data-steps')),
        '1',
        'Resuming from pause must preserve prior steps=1',
      );
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F29: Victory Panel (结算面板) & Share Card
// ============================================================================

defineTest({
  id: 'T2-F29-01',
  tier: 2,
  features: ['F29'],
  title: 'Victory panel "织好了", star thresholds (3★<=par+2, 2★<=ceil(par*1.6), 1★ above) and shard +1',
  tags: ['ui', 'result', 'bva', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(core.rules.calculateStars(4, 4), 3);
    ctx.assert.equal(core.rules.calculateStars(6, 4), 3);
    ctx.assert.equal(core.rules.calculateStars(7, 4), 2);
    ctx.assert.equal(core.rules.calculateStars(8, 4), 1);

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 4,
          levels: makeCompletedMap(1, 3, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L04"]'],
        textIncludes: ['L04', '04'],
      });
      await session.waitScreen('game', 8000);

      // Extra 2 moves + undo? No, 2 extra moves (b_pink [0,0]->[1,0] wait: L04 [1,0] is wall! Move b_pink [0,0]->[0,1]->[0,0])
      await session.dragBoardCells([0, 0], [0, 1], { steps: 6, stepDelayMs: 10 });
      await session.dragBoardCells([0, 1], [0, 0], { steps: 6, stepDelayMs: 10 });
      await solveLevelInBrowser(ctx, session, 'L04');

      await session.waitScreen('result', 8000);
      await new Promise((r) => setTimeout(r, 900));
      const resultText = await readDomText(session.page, '[data-screen="result"]');
      ctx.assert.match(resultText || '', /织好了/);
      ctx.assert.match(resultText || '', /织画碎片\s*\+1/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F29-02',
  tier: 2,
  features: ['F29'],
  title: 'Unlimited undo preserves 3 stars even when undoCount >= 5',
  tags: ['ui', 'result', 'undo', 'bva', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 4,
          levels: makeCompletedMap(1, 3, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L04"]'],
        textIncludes: ['L04', '04'],
      });
      await session.waitScreen('game', 8000);

      for (let i = 0; i < 5; i += 1) {
        await session.dragBoardCells([0, 0], [0, 1], { steps: 5, stepDelayMs: 10 });
        await session.clickHud('undo');
      }
      await solveLevelInBrowser(ctx, session, 'L04');
      await session.waitScreen('result', 8000);
      await new Promise((r) => setTimeout(r, 900));

      const info = await session.page.evaluate(() => {
        const res = document.querySelector('[data-screen="result"]');
        return {
          stars: res?.getAttribute('data-stars') ?? null,
          litStars: document.querySelectorAll('[data-screen="result"] [data-star-lit="true"]').length,
          text: res?.textContent || '',
        };
      });
      ctx.assert.assert(info.stars === '3' || info.litStars === 3, 'Undo must not penalize 3-star rating');
      ctx.assert.match(info.text, /5/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F29-03',
  tier: 2,
  features: ['F29'],
  title: 'L40 final-level victory boundary does not crash or overflow into nonexistent L41',
  tags: ['ui', 'result', 'bva', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 40,
          levels: makeCompletedMap(1, 39, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="5"]'],
        textIncludes: ['Ⅴ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L40"]'],
        textIncludes: ['L40', '40'],
      });
      await session.waitScreen('game', 8000);

      await solveLevelInBrowser(ctx, session, 'L40');
      await session.waitScreen('result', 8000);

      const rawSave = await session.readLocalStorage([SAVE_KEY]);
      const parsed = JSON.parse(rawSave[SAVE_KEY]);
      ctx.assert.equal(parsed.highestUnlockedLevel, 40, 'highestUnlockedLevel must remain 40 after L40 win');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F29-04',
  tier: 2,
  features: ['F29', 'F03'],
  title: 'Share card ("分享这一步") renders non-blank art + stats with zero ad/IAP copy',
  tags: ['ui', 'result', 'share', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game', 8000);
      await solveLevelInBrowser(ctx, session, 'L01');
      await session.waitScreen('result', 8000);

      const clicked = await clickByTextOrSelector(session.page, {
        selectors: ['[data-result-btn="share"]'],
        textIncludes: ['分享这一步', '分享'],
      });
      ctx.assert.equal(clicked, true, 'Share button must exist on Victory panel');

      const shareCheck = await session.page.evaluate(() => {
        const card = document.querySelector('[data-share-card]');
        const img = card?.querySelector('img');
        const canvas = card?.querySelector('canvas');
        const text = (card?.textContent || '').trim();
        return {
          found: Boolean(card),
          text,
          hasMedia: Boolean((img && img.naturalWidth > 0) || (canvas && canvas.width > 0)),
        };
      });
      ctx.assert.equal(shareCheck.found, true, 'Share card modal/container must render');
      ctx.assert.assert(shareCheck.hasMedia || shareCheck.text.length > 0, 'Share card must not be blank');
      ctx.assert.assert(!/(?:看广告|激励视频|内购|立即购买)/.test(shareCheck.text), 'Share card must contain zero ad/IAP copy');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F29-05',
  tier: 2,
  features: ['F29'],
  title: 'Victory persistence keeps bestStars & bestSteps monotonic (worse replay never regresses)',
  tags: ['ui', 'result', 'storage', 'bva', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 2,
          levels: {
            L01: { completed: true, bestStars: 3, bestSteps: 2 },
          },
          tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L01"]'],
        textIncludes: ['L01', '01'],
      });
      await session.waitScreen('game', 8000);

      // Perform 6 extra round-trip moves on L01 before solving (total 8 steps -> 1★, worse than 3★/2 steps)
      for (let i = 0; i < 3; i += 1) {
        await session.dragBoardCells([0, 0], [1, 0], { steps: 5, stepDelayMs: 10 });
        await session.dragBoardCells([1, 0], [0, 0], { steps: 5, stepDelayMs: 10 });
      }
      await solveLevelInBrowser(ctx, session, 'L01');
      await session.waitScreen('result', 8000);

      const saved = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.deepEqual(saved.levels.L01, {
        completed: true,
        bestStars: 3,
        bestSteps: 2,
      });
      ctx.assert.equal(saved.activeLevel, null, 'Completing level must clear activeLevel snapshot');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F30: Tapestry Gallery (织画图鉴)
// ============================================================================

defineTest({
  id: 'T2-F30-01',
  tier: 2,
  features: ['F30'],
  title: 'Tapestry gallery renders 2-column layout with 5 tapestries + Ch6 "敬请期待" placeholder',
  tags: ['ui', 'gallery', 'browser', 'bva'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);

      const info = await session.page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('[data-screen="gallery"] [data-tapestry-card]'));
        const text = document.querySelector('[data-screen="gallery"]')?.textContent || '';
        return {
          cardCount: cards.length,
          text,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      ctx.assert.assert(info.cardCount >= 5, `Expected >=5 tapestry cards, got ${info.cardCount}`);
      ctx.assert.match(info.text, /敬请期待/, 'Gallery must include Ch6 "敬请期待" placeholder');
      ctx.assert.assert(info.scrollWidth <= info.innerWidth, 'Gallery must not overflow horizontally');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F30-02',
  tier: 2,
  features: ['F30'],
  title: '3 card visual states: 0/10 locked, 3/8 in-progress, and 8/8 completed full-color',
  tags: ['ui', 'gallery', 'browser', 'bva'],
  async run(ctx) {
    const levels = {
      ...makeCompletedMap(1, 8, 3), // Ch1: 8/8
      ...makeCompletedMap(9, 11, 3), // Ch2: 3/8
    };
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({ highestUnlockedLevel: 12, levels }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);

      const states = await session.page.evaluate(() => {
        const readCard = (ch) => {
          const el = document.querySelector(`[data-tapestry-card="${ch}"]`);
          return el
            ? { state: el.getAttribute('data-state'), text: (el.textContent || '').trim() }
            : null;
        };
        return { ch1: readCard(1), ch2: readCard(2), ch3: readCard(3) };
      });
      ctx.assert.equal(states.ch1?.state, 'completed');
      ctx.assert.equal(states.ch2?.state, 'in-progress');
      ctx.assert.equal(states.ch3?.state, 'locked');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F30-03',
  tier: 2,
  features: ['F30'],
  title: 'Negative: clicking locked tapestry card (0/10) or Ch6 placeholder does not open HD zoom modal',
  tags: ['ui', 'gallery', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-tapestry-card="3"]'],
        textIncludes: ['蝴蝶'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-tapestry-card="6"]'],
        textIncludes: ['敬请期待'],
      });

      const zoomOpen = await session.page.evaluate(() => {
        const z = document.querySelector('[data-tapestry-zoom]');
        if (!z) return false;
        const cs = window.getComputedStyle(z);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && z.getBoundingClientRect().width > 0;
      });
      ctx.assert.equal(zoomOpen, false, 'Locked tapestry or Ch6 placeholder must not open HD zoom modal');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F30-04',
  tier: 2,
  features: ['F30'],
  title: 'Clicking completed Ch1 tapestry opens HD zoom modal with 512x512 artwork and save/export trigger',
  tags: ['ui', 'gallery', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 9,
          levels: makeCompletedMap(1, 8, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-tapestry-card="1"]'],
        textIncludes: ['小雏菊'],
      });

      const zoomInfo = await session.page.evaluate(() => {
        const z = document.querySelector('[data-tapestry-zoom]');
        const img = z?.querySelector('img');
        return {
          open: Boolean(z && window.getComputedStyle(z).display !== 'none'),
          naturalWidth: img?.naturalWidth ?? 0,
          naturalHeight: img?.naturalHeight ?? 0,
        };
      });
      ctx.assert.equal(zoomInfo.open, true, 'Completed Ch1 card must open HD zoom modal');
      ctx.assert.equal(zoomInfo.naturalWidth, 512);
      ctx.assert.equal(zoomInfo.naturalHeight, 512);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-tapestry-save]'],
        textIncludes: ['保存', '导出'],
      });
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F30-05',
  tier: 2,
  features: ['F30', 'F36'],
  title: 'Gallery ambient audio subpackage asset & live browser gallery audio transition succeed cleanly',
  tags: ['ui', 'gallery', 'audio', 'subpackage', 'browser'],
  async run(ctx) {
    ctx.assert.equal(ctx.inspector.fileExists('assets/gallery/audio/bgm_gallery.m4a', { type: 'file' }), true);
    ctx.assert.equal(ctx.inspector.fileExists('assets/gallery/audio/bgm_gallery.m4a.meta', { type: 'file' }), true);

    const galleryMeta = ctx.inspector.readJson('assets/gallery.meta');
    ctx.assert.equal(galleryMeta.userData?.isBundle, true);
    ctx.assert.equal(galleryMeta.userData?.bundleName, 'gallery');
    ctx.assert.equal(galleryMeta.userData?.compressionType?.wechatgame, 'subpackage');
    ctx.assert.equal(galleryMeta.userData?.compressionType?.['bytedance-mini-game'], 'subpackage');

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    const audioRequests = [];
    const failedAudio = [];
    try {
      if (typeof session.page.on === 'function') {
        session.page.on('response', (resp) => {
          const url = resp.url();
          if (/\.m4a(?:\?|$)/i.test(url)) {
            if (resp.status() >= 400) {
              failedAudio.push(`${resp.status()} ${url}`);
            } else {
              audioRequests.push(url);
            }
          }
        });
      }

      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);
      await new Promise((r) => setTimeout(r, 200));

      const hasGalleryBgm =
        audioRequests.some((u) => /bgm_gallery\.m4a/i.test(u)) ||
        (await session.page.evaluate(() =>
          Array.from(document.querySelectorAll('audio')).some((a) => /bgm_gallery/i.test(a.src || a.currentSrc || '')),
        ));
      ctx.assert.equal(failedAudio.length, 0, `Failed gallery audio requests: ${failedAudio.join(', ')}`);
      ctx.assert.equal(hasGalleryBgm, true, 'Entering gallery must load bgm_gallery.m4a');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F31: Settings Screen (设置)
// ============================================================================

defineTest({
  id: 'T2-F31-01',
  tier: 2,
  features: ['F31'],
  title: 'Default settings values (bgm=true, sfx=true, haptics=true, colorblind=false, leftHanded=false)',
  tags: ['ui', 'settings', 'bva', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.deepEqual(core.storage.createDefaultSettings(), makeDefaultSettings());

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      const toggles = await session.page.evaluate(() => {
        const readToggle = (k) => {
          const el = document.querySelector(`[data-setting-toggle="${k}"]`);
          if (!el) return null;
          if (el instanceof HTMLInputElement && el.type === 'checkbox') return el.checked;
          const attr = el.getAttribute('aria-checked') ?? el.getAttribute('data-checked');
          return attr === 'true';
        };
        return {
          bgmEnabled: readToggle('bgmEnabled'),
          sfxEnabled: readToggle('sfxEnabled'),
          hapticsEnabled: readToggle('hapticsEnabled'),
          colorblindMode: readToggle('colorblindMode'),
          leftHandedMode: readToggle('leftHandedMode'),
        };
      });
      ctx.assert.deepEqual(toggles, makeDefaultSettings());
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F31-02',
  tier: 2,
  features: ['F31'],
  title: 'Settings toggles persist in cbj_save_v1 across full browser page reload',
  tags: ['ui', 'settings', 'persistence', 'browser'],
  async run(ctx) {
    // Seed via seedLocalStorage + reload instead of storageSeed (addInitScript) so reload tests real mutated persistence
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.seedLocalStorage({ [SAVE_KEY]: makeReturningSave() });
      if (typeof session.page.reload === 'function') {
        await session.page.reload({ waitUntil: 'domcontentloaded' });
      } else {
        await session.page.goto(session.baseUrl);
      }
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      for (const k of ['bgmEnabled', 'colorblindMode', 'leftHandedMode']) {
        await session.page.evaluate((key) => {
          const el = document.querySelector(`[data-setting-toggle="${key}"]`);
          el?.click();
        }, k);
      }

      const savedBefore = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(savedBefore.settings.bgmEnabled, false);
      ctx.assert.equal(savedBefore.settings.colorblindMode, true);
      ctx.assert.equal(savedBefore.settings.leftHandedMode, true);

      if (typeof session.page.reload === 'function') {
        await session.page.reload({ waitUntil: 'domcontentloaded' });
      } else {
        await session.page.goto(session.baseUrl);
      }
      await session.waitScreen('main', 8000);
      const savedAfter = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(savedAfter.settings.bgmEnabled, false);
      ctx.assert.equal(savedAfter.settings.colorblindMode, true);
      ctx.assert.equal(savedAfter.settings.leftHandedMode, true);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F31-03',
  tier: 2,
  features: ['F31'],
  title: '2-step Reset Progress: step 1 Cancel preserves all progress without premature wipe',
  tags: ['ui', 'settings', 'reset', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 3,
          levels: makeCompletedMap(1, 2, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="reset-progress"]'],
        textIncludes: ['清除进度'],
      });

      // Step 1 alone must NOT wipe progress yet
      const savedBeforeCancel = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(savedBeforeCancel.highestUnlockedLevel, 3, 'Step 1 reset prompt must not wipe progress before confirmation');
      ctx.assert.equal(savedBeforeCancel.levels.L01.completed, true);

      const cancelled = await clickByTextOrSelector(session.page, {
        selectors: ['[data-reset-cancel]'],
        textIncludes: ['取消'],
      });
      ctx.assert.equal(cancelled, true, '2-step reset confirmation must render Cancel button');

      const saved = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(saved.highestUnlockedLevel, 3);
      ctx.assert.equal(saved.levels.L01.completed, true);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F31-04',
  tier: 2,
  features: ['F31'],
  title: '2-step Reset Progress: step 2 Confirm wipes progress while preserving settings and resets to L01',
  tags: ['ui', 'settings', 'reset', 'browser'],
  async run(ctx) {
    // Seed via seedLocalStorage + reload instead of storageSeed (addInitScript) so reset survives reload
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.seedLocalStorage({
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 5,
          levels: makeCompletedMap(1, 4, 3),
          dailyCompletedDates: ['2026-11-27'],
          tutorialsSeen: { L01: true, L02: true },
          settings: { ...makeDefaultSettings(), colorblindMode: true, leftHandedMode: true },
        }),
      });
      if (typeof session.page.reload === 'function') {
        await session.page.reload({ waitUntil: 'domcontentloaded' });
      } else {
        await session.page.goto(session.baseUrl);
      }
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="reset-progress"]'],
        textIncludes: ['清除进度'],
      });
      const confirmed = await clickByTextOrSelector(session.page, {
        selectors: ['[data-reset-confirm]'],
        textIncludes: ['确认清除', '确定清除', '确认'],
      });
      ctx.assert.equal(confirmed, true, '2-step reset confirmation must render Confirm button');

      const saved = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(saved.hasSeenIntro, false);
      ctx.assert.equal(saved.highestUnlockedLevel, 1);
      ctx.assert.deepEqual(saved.levels, {});
      ctx.assert.deepEqual(saved.dailyCompletedDates, []);
      ctx.assert.deepEqual(saved.tutorialsSeen, {});
      ctx.assert.equal(saved.activeLevel, null);
      ctx.assert.equal(saved.settings.colorblindMode, true, 'Reset progress must preserve colorblindMode');
      ctx.assert.equal(saved.settings.leftHandedMode, true, 'Reset progress must preserve leftHandedMode');

      if (typeof session.page.reload === 'function') {
        await session.page.reload({ waitUntil: 'domcontentloaded' });
      } else {
        await session.page.goto(session.baseUrl);
      }
      await session.waitScreen('game', 8000);
      const levelId = await session.page.evaluate(
        () => document.querySelector('[data-screen="game"]')?.getAttribute('data-level-id'),
      );
      ctx.assert.equal(levelId, 'L01', 'Reload after progress reset must route to first-launch L01');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F31-05',
  tier: 2,
  features: ['F31'],
  title: 'Partial settings toggle isolates sibling settings and applies live in game without reload',
  tags: ['ui', 'settings', 'state', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      // Toggle only sfxEnabled off -> other 4 fields remain unchanged
      await session.page.evaluate(() => {
        document.querySelector('[data-setting-toggle="sfxEnabled"]')?.click();
      });
      const afterSfx = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.deepEqual(afterSfx.settings, {
        bgmEnabled: true,
        sfxEnabled: false,
        hapticsEnabled: true,
        colorblindMode: false,
        leftHandedMode: false,
      });

      // Toggle colorblindMode on -> sfxEnabled stays false
      await session.page.evaluate(() => {
        document.querySelector('[data-setting-toggle="colorblindMode"]')?.click();
      });
      const afterCb = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.deepEqual(afterCb.settings, {
        bgmEnabled: true,
        sfxEnabled: false,
        hapticsEnabled: true,
        colorblindMode: true,
        leftHandedMode: false,
      });

      // Navigate back -> continue to game -> colorblindMode is active immediately
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]', '[data-action="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="continue"]', '[data-nav="game"]', '[data-continue-btn]'],
        textIncludes: ['继续', '第1关', 'L01'],
      });
      await session.waitScreen('game', 8000);
      const cbAttr = await session.page.evaluate(
        () => document.querySelector('[data-screen="game"]')?.getAttribute('data-colorblind'),
      );
      ctx.assert.equal(cbAttr, 'true', 'Updated colorblindMode must apply immediately on entering game');
    } finally {
      await session.close();
    }
  },
});
