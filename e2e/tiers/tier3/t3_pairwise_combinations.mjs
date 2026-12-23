// Tier 3 Pairwise Combinatorial E2E Tests (T3-PW-01 .. T3-PW-48)
// Covers all 39 features (F01..F39) via cross-feature shared state, data flow, and control flow.
// Part A (T3-PW-01 .. T3-PW-28): Non-preview CLI, project inspector, core/levels/theme bridge checks.
// Part B (T3-PW-29 .. T3-PW-48): Real browser/preview DOM, Canvas & pointer-gesture pairwise checks.

import { defineTest } from '../../helpers/registry.mjs';

function makeSeedSave(overrides = {}) {
  return {
    version: 1,
    hasSeenIntro: true,
    highestUnlockedLevel: 1,
    levels: {},
    dailyCompletedDates: [],
    tutorialsSeen: {},
    activeLevel: null,
    ...overrides,
    settings: {
      bgmEnabled: true,
      sfxEnabled: true,
      hapticsEnabled: true,
      colorblindMode: false,
      leftHandedMode: false,
      ...(overrides.settings || {}),
    },
  };
}

function assertNoRuntimeErrors(ctx, session, label = '') {
  const prefix = label ? `${label}: ` : '';
  ctx.assert.deepEqual(session.pageErrors, [], `${prefix}Expected zero uncaught page errors`);
  ctx.assert.deepEqual(session.consoleErrors, [], `${prefix}Expected zero console errors`);
}

async function reloadSession(session) {
  if (typeof session.page.reload === 'function') {
    await session.page.reload({ waitUntil: 'domcontentloaded' });
  } else {
    await session.page.goto(session.baseUrl);
  }
}

async function readSaveFromSession(ctx, session) {
  const raw = await session.readLocalStorage(['cbj_save_v1']);
  const text = raw?.cbj_save_v1;
  ctx.assert.assert(typeof text === 'string' && text.length > 0, 'Expected cbj_save_v1 in localStorage');
  return JSON.parse(text);
}

async function readGameAttrs(session) {
  return session.page.evaluate(() => {
    const readAttr = (attr) => {
      const el = document.querySelector(`[${attr}]`);
      if (!el) return null;
      return el.getAttribute(attr);
    };
    return {
      levelId: readAttr('data-level-id'),
      steps: readAttr('data-steps'),
      placedCount: readAttr('data-placed-count'),
      knotCount: readAttr('data-knot-count'),
    };
  });
}

async function clickFirstMatch(ctx, session, selectors, textPatterns = [], description = 'element') {
  const clicked = await session.page.evaluate(({ sels, texts }) => {
    const isVisible = (el) => {
      if (!el) return false;
      const cs = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && rect.width > 0 && rect.height > 0;
    };

    for (const sel of sels) {
      const candidates = document.querySelectorAll(sel);
      for (const el of candidates) {
        if (isVisible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
          el.click();
          return { matched: true, via: sel };
        }
      }
    }

    if (texts.length > 0) {
      const clickables = document.querySelectorAll('button, [role="button"], a, [data-action], [data-nav], [data-level-node], [data-chapter-tab]');
      for (const el of clickables) {
        if (!isVisible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        const txt = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').trim();
        for (const pattern of texts) {
          if (txt.includes(pattern) || aria.includes(pattern)) {
            el.click();
            return { matched: true, via: `text:${pattern}` };
          }
        }
      }
    }

    return { matched: false };
  }, { sels: selectors, texts: textPatterns });

  ctx.assert.assert(clicked?.matched === true, `Expected clickable ${description} (selectors=${JSON.stringify(selectors)})`);
  return clicked;
}

async function openLevelFromMain(ctx, session, level) {
  await session.waitScreen('main');
  await clickFirstMatch(
    ctx,
    session,
    ['[data-nav="level-select"]', '[data-main-btn="level-select"]', '[data-action="level-select"]'],
    ['关卡选择', '选关'],
    'Level Select button on Main screen',
  );
  await session.waitScreen('level-select');

  const romanByChapter = { 1: 'Ⅰ', 2: 'Ⅱ', 3: 'Ⅲ', 4: 'Ⅳ', 5: 'Ⅴ' };
  const roman = romanByChapter[level.chapter];
  await clickFirstMatch(
    ctx,
    session,
    [
      `[data-chapter-tab="${level.chapter}"]`,
      `[data-chapter="${level.chapter}"]`,
    ],
    roman ? [roman] : [],
    `Chapter ${level.chapter} tab`,
  );

  await clickFirstMatch(
    ctx,
    session,
    [
      `[data-level-node="${level.id}"]`,
      `[data-level="${level.id}"]`,
    ],
    [level.name, level.id, String(level.index)],
    `Level node ${level.id}`,
  );
  await session.waitScreen('game');
}

async function solveLevelInBrowser(ctx, session, level, { startState = null, stepDelayMs = 12 } = {}) {
  const core = await ctx.core.loadCore();
  const initial = startState ?? core.state.createGameState(level);
  const solved = core.solver.solveFromState(initial, { timeoutMs: 10_000 });
  ctx.assert.equal(solved.solvable, true, `Solver must find solution for ${level.id}`);

  let curState = initial;
  for (let i = 0; i < solved.solutionMoves.length; i++) {
    const move = solved.solutionMoves[i];
    const block = curState.blocks.find((b) => b.id === move.blockId);
    ctx.assert.assert(Boolean(block), `Block ${move.blockId} must exist in state for ${level.id}`);

    await session.dragBoardCells(block.cell, move.to, { steps: 8, stepDelayMs });
    const next = core.state.applyMove(curState, move.blockId, move.to);
    ctx.assert.equal(next.validation.valid, true, `Solver move ${i} on ${level.id} must be valid`);
    curState = next.state;

    const attrs = await readGameAttrs(session);
    ctx.assert.equal(
      attrs.steps,
      String(curState.steps),
      `Browser [data-steps] must match state.steps after move ${i + 1} on ${level.id}`,
    );
  }
  return { solved, finalState: curState };
}

function computeBoardMetricsModel(availableWidth, availableHeight, cols, rows, touchTokens) {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(1, rows);
  const usableW = Math.max(touchTokens.minBoardSizePt, availableWidth - touchTokens.boardMarginPt * 2);
  const usableH = Math.max(touchTokens.minBoardSizePt, availableHeight - touchTokens.boardMarginPt * 2);
  const cellSize = Math.floor(Math.min(usableW / safeCols, usableH / safeRows));
  const clampedCell = Math.max(
    Math.ceil(touchTokens.minBoardSizePt / Math.max(safeCols, safeRows)),
    cellSize,
  );
  return {
    cols: safeCols,
    rows: safeRows,
    cellSize: clampedCell,
    boardWidth: clampedCell * safeCols,
    boardHeight: clampedCell * safeRows,
  };
}

// ============================================================================
// PART A: Non-Preview Pairwise Combinatorial Tests (T3-PW-01 .. T3-PW-28)
// ============================================================================

defineTest({
  id: 'T3-PW-01',
  tier: 3,
  features: ['F01', 'F02', 'F03'],
  title: 'Portrait 9:16 build configs, subpackages, <=4MB main bundle & zero-ads/IAP invariant',
  tags: ['platform', 'build', 'budget', 'no-ads'],
  async run(ctx) {
    const projectJson = ctx.inspector.readJson('settings/v2/packages/project.json');
    ctx.assert.equal(projectJson.general.designResolution.width, 750);
    ctx.assert.equal(projectJson.general.designResolution.height, 1334);
    ctx.assert.equal(projectJson.general.designResolution.fitWidth, true);
    ctx.assert.equal(projectJson.general.designResolution.fitHeight, false);

    const engineJson = ctx.inspector.readJson('settings/v2/packages/engine.json');
    ctx.assert.equal(engineJson.modules.noDeprecatedFeatures.value, true);
    ctx.assert.includesAll(engineJson.modules.includeModules, ['base', '2d', 'ui', 'graphics', 'audio', 'tween']);

    const builderJson = ctx.inspector.readJson('settings/v2/packages/builder.json');
    const wxTask = builderJson.BuildTaskManager.taskMap['wechatgame-release'].options;
    const ttTask = builderJson.BuildTaskManager.taskMap['bytedance-mini-game-release'].options;
    ctx.assert.equal(wxTask.packages.wechatgame.orientation, 'portrait');
    ctx.assert.equal(ttTask.packages['bytedance-mini-game'].orientation, 'portrait');
    ctx.assert.includesAll(wxTask.packages.wechatgame.subpackages.map((s) => s.name), ['chapters', 'gallery']);
    ctx.assert.includesAll(ttTask.packages['bytedance-mini-game'].subpackages.map((s) => s.name), ['chapters', 'gallery']);

    const wxGameJson = ctx.inspector.readJson('build-templates/wechatgame/game.json');
    const ttGameJson = ctx.inspector.readJson('build-templates/bytedance-mini-game/game.json');
    ctx.assert.equal(wxGameJson.deviceOrientation, 'portrait');
    ctx.assert.equal(ttGameJson.deviceOrientation, 'portrait');
    ctx.assert.includesAll(wxGameJson.subpackages.map((s) => s.name), ['chapters', 'gallery']);
    ctx.assert.includesAll(ttGameJson.subpackages.map((s) => s.name), ['chapters', 'gallery']);

    const budget = ctx.inspector.verifyMainBundleBudget(4 * 1024 * 1024);
    ctx.assert.equal(budget.ok, true, `Main bundle budget errors: ${budget.errors.join('; ')}`);
    ctx.assert.withinBudget(budget.totalBytes, 4 * 1024 * 1024);

    const noAds = ctx.inspector.scanNoAdsOrIap();
    ctx.assert.equal(noAds.ok, true, `Ad/IAP hits found: ${noAds.errors.join('; ')}`);
    ctx.assert.equal(noAds.matches.length, 0);

    const meta = ctx.inspector.checkMetaUuids();
    ctx.assert.equal(meta.ok, true, `Meta UUID errors: ${meta.errors.join('; ')}`);
  },
});

defineTest({
  id: 'T3-PW-02',
  tier: 3,
  features: ['F02', 'F18', 'F22'],
  title: 'Subpackage bundle partitioning matches chapter & tapestry registry',
  tags: ['platform', 'levels', 'tapestries'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CHAPTERS.length, 5);
    ctx.assert.equal(levels.CHAPTERS[0].bundle, 'boot');
    ctx.assert.equal(levels.CHAPTERS[0].levelIds.length, 8);

    for (const id of levels.CHAPTERS[0].levelIds) {
      ctx.assert.equal(
        ctx.inspector.fileExists(`assets/boot/levels/${id}.json`, { type: 'file' }),
        true,
        `Ch1 level ${id} must reside in main boot bundle`,
      );
    }
    ctx.assert.equal(ctx.inspector.fileExists('assets/boot/audio/bgm_morning.m4a', { type: 'file' }), true);

    for (let chIdx = 1; chIdx < levels.CHAPTERS.length; chIdx++) {
      const ch = levels.CHAPTERS[chIdx];
      ctx.assert.equal(ch.bundle, 'chapters', `Chapter ${ch.id} must be partitioned into chapters subpackage`);
      for (const id of ch.levelIds) {
        ctx.assert.equal(
          ctx.inspector.fileExists(`assets/chapters/levels/${id}.json`, { type: 'file' }),
          true,
          `Level ${id} must reside in chapters subpackage`,
        );
      }
    }
    ctx.assert.equal(ctx.inspector.fileExists('assets/chapters/audio/bgm_night.m4a', { type: 'file' }), true);
    ctx.assert.equal(ctx.inspector.fileExists('assets/gallery/audio/bgm_gallery.m4a', { type: 'file' }), true);

    const expectedTapestries = [
      'assets/gallery/tapestries/tapestry_ch1_daisy.png',
      'assets/gallery/tapestries/tapestry_ch2_strawberry.png',
      'assets/gallery/tapestries/tapestry_ch3_butterfly.png',
      'assets/gallery/tapestries/tapestry_ch4_starry.png',
      'assets/gallery/tapestries/tapestry_ch5_forest_nest.png',
    ];
    for (const p of expectedTapestries) {
      ctx.assert.equal(ctx.inspector.fileExists(p, { type: 'file' }), true, `Missing tapestry asset ${p}`);
    }
    ctx.assert.assert(ctx.inspector.measureDirBytes('assets/chapters') > 0);
    ctx.assert.assert(ctx.inspector.measureDirBytes('assets/gallery') > 0);
  },
});

defineTest({
  id: 'T3-PW-03',
  tier: 3,
  features: ['F05', 'F06', 'F32'],
  title: 'Three-layer isolation (core/levels/theme zero cc imports) & color token completeness',
  tags: ['architecture', 'grid', 'theme'],
  async run(ctx) {
    const pureTsFiles = ctx.inspector.globFiles('assets/scripts/{core,levels,theme}/**/*.ts');
    ctx.assert.assert(pureTsFiles.length >= 10, 'Expected core, levels, and theme TS files');
    for (const rel of pureTsFiles) {
      const src = ctx.inspector.readText(rel);
      ctx.assert.equal(/\bfrom\s+['"]cc['"]/.test(src), false, `Pure module ${rel} must not import 'cc'`);
      ctx.assert.equal(/\brequire\s*\(\s*['"]cc['"]\s*\)/.test(src), false, `Pure module ${rel} must not require 'cc'`);
    }

    const tc = await ctx.inspector.runCli('pnpm', ['typecheck:core']);
    ctx.assert.equal(tc.ok, true, `pnpm typecheck:core failed:\n${tc.stdout}\n${tc.stderr}`);

    const levels = await ctx.core.loadLevels();
    const theme = await ctx.core.loadTheme();
    const colorSet = new Set(theme.COLOR_KEYS);
    ctx.assert.equal(colorSet.size, 6);
    for (const key of theme.COLOR_KEYS) {
      const swatch = theme.PALETTE.colors[key];
      ctx.assert.isHexColor(swatch.main);
      ctx.assert.isHexColor(swatch.light);
      ctx.assert.isHexColor(swatch.dark);
    }

    for (const lvl of levels.getAllLevels()) {
      for (const b of lvl.blocks) {
        ctx.assert.assert(colorSet.has(b.color), `${lvl.id} block ${b.id} unknown color ${b.color}`);
      }
      for (const s of lvl.slots) {
        ctx.assert.assert(colorSet.has(s.accepts), `${lvl.id} slot ${s.id} unknown color ${s.accepts}`);
      }
      for (const t of lvl.threads) {
        ctx.assert.assert(colorSet.has(t.color), `${lvl.id} thread ${t.id} unknown color ${t.color}`);
      }
    }
  },
});

defineTest({
  id: 'T3-PW-04',
  tier: 3,
  features: ['F01', 'F05', 'F08', 'F32'],
  title: 'Board layout metrics, 9:16 configs & touch hit targets satisfy >=220pt / >=44pt constraints across L01..L40 + Daily',
  tags: ['layout', 'touch', 'theme'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    const levels = await ctx.core.loadLevels();

    // 1. Theme visual & touch-target tokens
    ctx.assert.equal(theme.TOUCH.minBoardSizePt, 220);
    ctx.assert.equal(theme.TOUCH.minTouchTargetPt, 44);
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8);
    ctx.assert.equal(theme.TOUCH.minElementGapPt, 8);
    ctx.assert.equal(theme.TOUCH.boardMarginPt, 12);
    ctx.assert.equal(theme.RADII.button, 12);
    ctx.assert.equal(theme.RADII.card, 16);
    ctx.assert.equal(theme.RADII.block, 7);
    ctx.assert.equal(theme.STROKES.blockOutline, 2);
    ctx.assert.equal(theme.MOTION.dragThresholdPx, 6);
    ctx.assert.equal(theme.MOTION.slotDropRadius, 0.4);

    // 2. Opaque-box 9:16 portrait configs & pure theme-layer isolation
    const projectJson = ctx.inspector.readJson('settings/v2/packages/project.json');
    ctx.assert.equal(projectJson.general?.designResolution?.width, 750);
    ctx.assert.equal(projectJson.general?.designResolution?.height, 1334);
    ctx.assert.equal(projectJson.general?.designResolution?.fitWidth, true);
    ctx.assert.equal(projectJson.general?.designResolution?.fitHeight, false);

    const wxGameJson = ctx.inspector.readJson('build-templates/wechatgame/game.json');
    const ttGameJson = ctx.inspector.readJson('build-templates/bytedance-mini-game/game.json');
    ctx.assert.equal(wxGameJson.deviceOrientation, 'portrait');
    ctx.assert.equal(ttGameJson.deviceOrientation, 'portrait');

    const testTsConfig = ctx.inspector.readJson('tsconfig.test.json');
    ctx.assert.deepEqual(testTsConfig.compilerOptions?.types, []);
    const themeFiles = ctx.inspector.globFiles('assets/scripts/theme/**/*.ts');
    ctx.assert.assert(themeFiles.length >= 2, 'Expected pure TS theme files');
    for (const rel of themeFiles) {
      const src = ctx.inspector.readText(rel);
      ctx.assert.equal(/\bfrom\s+['"]cc['"]/.test(src), false, `${rel} must not import 'cc'`);
    }

    // 3. Layout & padded touch hit targets across all 40 campaign + 14 daily levels at 360px/390px/750px
    const viewports = [
      { w: 360, h: 420 },
      { w: 390, h: 520 },
      { w: 750, h: 900 },
    ];
    for (const lvl of levels.getAllLevels()) {
      for (const vp of viewports) {
        const m = computeBoardMetricsModel(vp.w, vp.h, lvl.size[0], lvl.size[1], theme.TOUCH);
        ctx.assert.assert(m.boardWidth >= theme.TOUCH.minBoardSizePt, `${lvl.id} boardWidth=${m.boardWidth} < 220 at ${vp.w}`);
        ctx.assert.assert(m.boardHeight >= theme.TOUCH.minBoardSizePt, `${lvl.id} boardHeight=${m.boardHeight} < 220 at ${vp.w}`);
        ctx.assert.assert(m.boardWidth + theme.TOUCH.boardMarginPt * 2 <= vp.w, `${lvl.id} boardWidth=${m.boardWidth} overflows ${vp.w}`);
        const paddedHitPt = m.cellSize + theme.TOUCH.dragHitPadPt * 2;
        ctx.assert.assert(
          paddedHitPt >= theme.TOUCH.minTouchTargetPt,
          `${lvl.id} padded touch target ${paddedHitPt}pt < ${theme.TOUCH.minTouchTargetPt}pt at ${vp.w}`,
        );
      }
    }
  },
});

defineTest({
  id: 'T3-PW-05',
  tier: 3,
  features: ['F03', 'F04', 'F12'],
  title: 'Unlimited in-level undo vs 3-snapshot local persistence without monetization gates',
  tags: ['save', 'undo', 'offline'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l20 = levels.getLevelById('L20');
    const solved = core.solver.solveLevel(l20);
    ctx.assert.equal(solved.solvable, true);
    ctx.assert.assert(solved.solutionMoves.length >= 5);

    let state = core.state.createGameState(l20, 1000);
    for (let i = 0; i < 5; i++) {
      const m = solved.solutionMoves[i];
      const res = core.state.applyMove(state, m.blockId, m.to);
      ctx.assert.equal(res.validation.valid, true);
      state = res.state;
    }
    ctx.assert.equal(state.steps, 5);
    ctx.assert.equal(state.undoStack.length, 5);

    const mem = core.storage.createMemoryStorage();
    const store = new core.storage.SaveStorage(mem);
    const save = core.storage.createDefaultSaveData();
    save.activeLevel = core.storage.snapshotGameState(state, false, 6000);
    ctx.assert.equal(core.storage.MAX_PERSISTED_UNDO, 3);
    ctx.assert.equal(save.activeLevel.undoSnapshots.length, 3);
    ctx.assert.equal(store.save(save), true);

    const reloaded = store.load();
    const restored = core.storage.restoreGameStateFromSnapshot(l20, reloaded.activeLevel, 7000);
    ctx.assert.equal(restored.steps, 5);
    ctx.assert.equal(restored.undoStack.length, 3);

    // Live state supports unlimited (>3) undos with zero paywall/ad gate
    let live = state;
    for (let i = 0; i < 5; i++) {
      const u = core.state.undoMove(live);
      ctx.assert.assert(u.undone !== null);
      live = u.state;
    }
    ctx.assert.equal(live.steps, 0);
    ctx.assert.equal(live.undoCount, 5);
    ctx.assert.equal(live.undoStack.length, 0);
    ctx.assert.equal(ctx.inspector.scanNoAdsOrIap().ok, true);
  },
});

defineTest({
  id: 'T3-PW-06',
  tier: 3,
  features: ['F04', 'F11', 'F21'],
  title: 'Daily puzzle deterministic selection, solver completion & save persistence',
  tags: ['daily', 'save', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const dateKey = '2026-11-27';
    const daily = levels.selectDailyPuzzle(dateKey);
    ctx.assert.equal(daily.chapter, 0);

    const solved = core.solver.solveLevel(daily);
    ctx.assert.equal(solved.solvable, true);
    ctx.assert.equal(solved.optimalSteps, daily.par);

    let st = core.state.createGameState(daily);
    for (const m of solved.solutionMoves) {
      const res = core.state.applyMove(st, m.blockId, m.to);
      ctx.assert.equal(res.validation.valid, true);
      st = res.state;
    }
    ctx.assert.equal(st.won, true);
    ctx.assert.equal(core.rules.checkWin(st), true);
    const stars = core.rules.calculateStars(st.steps, daily.par);
    ctx.assert.equal(stars, 3);

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const data = core.storage.createDefaultSaveData();
    data.dailyCompletedDates.push(dateKey);
    data.levels[daily.id] = { completed: true, bestStars: stars, bestSteps: st.steps };
    store.save(data);

    const reloaded = store.load();
    ctx.assert.includesAll(reloaded.dailyCompletedDates, [dateKey]);
    ctx.assert.deepEqual(reloaded.levels[daily.id], { completed: true, bestStars: 3, bestSteps: st.steps });
  },
});

defineTest({
  id: 'T3-PW-07',
  tier: 3,
  features: ['F06', 'F07', 'F09'],
  title: 'Bend waypoint expansion + Bresenham wall check untangles L04 knots',
  tags: ['geometry', 'bresenham', 'L04'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');

    let st = core.state.createGameState(l04);
    const segments = core.geometry.expandThreadSegments(l04.threads, st.blocks);
    // t1 has 1 bend -> 2 segments; t2 has 2 bends -> 3 segments
    ctx.assert.equal(segments.length, 5);
    ctx.assert.assert(st.knots.length >= 2, `Expected >= 2 initial knots in L04, got ${st.knots.length}`);
    ctx.assert.equal(st.strands.t1, 'locked');
    ctx.assert.equal(st.strands.t2, 'locked');

    // [1,0] is a wall in L04
    const wallCheck = core.rules.validateMove(st, 'b_pink', [2, 0]);
    ctx.assert.equal(wallCheck.valid, false);
    ctx.assert.equal(wallCheck.reason, 'wall_blocked');
    ctx.assert.deepEqual(wallCheck.blockedCell, [1, 0]);

    const solved = core.solver.solveLevel(l04);
    ctx.assert.equal(solved.optimalSteps, 4);
    for (const m of solved.solutionMoves) {
      const r = core.state.applyMove(st, m.blockId, m.to);
      ctx.assert.equal(r.validation.valid, true);
      st = r.state;
    }
    ctx.assert.equal(st.knots.length, 0);
    ctx.assert.equal(st.strands.t1, 'free');
    ctx.assert.equal(st.strands.t2, 'free');
    ctx.assert.equal(st.won, true);
  },
});

defineTest({
  id: 'T3-PW-08',
  tier: 3,
  features: ['F07', 'F09', 'F10'],
  title: 'Locked-strand block slides on grid (even over unfilled slot) but rejects ant & slot placement',
  tags: ['locked', 'ant', 'slot', 'bresenham'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const synthetic = {
      id: 'SYN-PW-08',
      chapter: 3,
      index: 99,
      name: 'LockedSlide',
      size: [5, 6],
      par: 2,
      blocks: [
        { id: 'b_pink', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b_mint', color: 'mint', cell: [3, 3], type: 'normal' },
        { id: 'b_butter', color: 'butter', cell: [3, 0], type: 'normal' },
        { id: 'b_lav', color: 'lav', cell: [1, 4], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'pink', style: 'single', through: ['b_pink', 'b_mint'] },
        { id: 't2', color: 'butter', style: 'single', through: ['b_butter', 'b_lav'] },
      ],
      slots: [
        { id: 's_pink', cell: [0, 1], accepts: 'pink' },
      ],
      walls: [],
    };

    const s0 = core.state.createGameState(synthetic);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(core.rules.isBlockFree(s0, 'b_pink'), false);
    ctx.assert.equal(core.rules.canSummonAnt(s0, 'b_pink'), false);

    const directSlot = core.rules.validateMove(s0, 'b_pink', [0, 1]);
    ctx.assert.equal(directSlot.valid, false);
    ctx.assert.equal(directSlot.reason, 'strand_locked');

    const dropSlot = core.rules.validateDrop(s0, 'b_pink', 0.1, 1.1, 0.4);
    ctx.assert.equal(dropSlot.valid, false);
    ctx.assert.equal(dropSlot.reason, 'strand_locked');

    // Slide [0,0] -> [0,5] passing over unfilled s_pink [0,1] to untangle t1/t2
    const slideRes = core.state.applyMove(s0, 'b_pink', [0, 5]);
    ctx.assert.equal(slideRes.validation.valid, true);
    ctx.assert.equal(slideRes.validation.targetSlotId, undefined);
    const s1 = slideRes.state;
    ctx.assert.equal(s1.knots.length, 0);
    ctx.assert.equal(s1.strands.t1, 'free');
    ctx.assert.equal(core.rules.canSummonAnt(s1, 'b_pink'), true);

    const dropFree = core.rules.validateDrop(s1, 'b_pink', 0.15, 1.15, 0.4);
    ctx.assert.equal(dropFree.valid, true);
    ctx.assert.equal(dropFree.targetSlotId, 's_pink');

    const placeRes = core.state.applyMove(s1, 'b_pink', dropFree.targetCell);
    ctx.assert.equal(placeRes.validation.valid, true);
    ctx.assert.equal(placeRes.state.blocks.find((b) => b.id === 'b_pink').placed, true);
    ctx.assert.equal(placeRes.state.slots[0].filled, true);
    ctx.assert.equal(placeRes.state.won, true);
  },
});

defineTest({
  id: 'T3-PW-09',
  tier: 3,
  features: ['F07', 'F12', 'F39'],
  title: 'Self-intersection/collinear lock + undo topology restore + telemetry ring buffer FIFO',
  tags: ['topology', 'undo', 'telemetry'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    // Non-adjacent self-intersection locks strand; adjacent segments do not
    const selfCrossLevel = {
      id: 'SYN-PW-09',
      chapter: 1,
      index: 99,
      name: 'SelfCross',
      size: [4, 4],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b2', color: 'mint', cell: [2, 2], type: 'normal' },
        { id: 'b3', color: 'butter', cell: [2, 0], type: 'normal' },
        { id: 'b4', color: 'sky', cell: [0, 2], type: 'normal' },
      ],
      threads: [
        { id: 't_self', color: 'pink', style: 'single', through: ['b1', 'b2', 'b3', 'b4'] },
      ],
      slots: [],
      walls: [],
    };
    const s0 = core.state.createGameState(selfCrossLevel, 1000);
    ctx.assert.equal(s0.strands.t_self, 'locked');
    ctx.assert.equal(s0.knots.length, 1);

    // Couple F39 telemetry directly to this GameState's knot & undo lifecycle
    const queue = core.state.createTelemetryQueue(200);
    queue.push({ type: 'level_start', timestamp: 1000, levelId: s0.level.id });
    if (s0.knots.length > 0) {
      queue.push({ type: 'knot_created', timestamp: 1001, levelId: s0.level.id, knotCount: s0.knots.length });
    }

    // Move b4 to [3,3] -> untangles self-intersection, then undo restores knot
    const moved = core.state.applyMove(s0, 'b4', [3, 3]);
    ctx.assert.equal(moved.validation.valid, true);
    ctx.assert.equal(moved.state.knots.length, 0);
    ctx.assert.equal(moved.state.strands.t_self, 'free');

    const undone = core.state.undoMove(moved.state);
    ctx.assert.equal(undone.state.knots.length, 1);
    ctx.assert.equal(undone.state.strands.t_self, 'locked');
    if (undone.state.knots.length > 0) {
      queue.push({ type: 'knot_created', timestamp: 1002, levelId: undone.state.level.id, knotCount: undone.state.knots.length });
    }

    // Collinear overlap
    const collinearTopo = core.geometry.evaluateTopology(
      [
        { id: 'ta', color: 'pink', style: 'single', through: ['a1', 'a2'] },
        { id: 'tb', color: 'mint', style: 'single', through: ['b1', 'b2'] },
      ],
      [
        { id: 'a1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
        { id: 'a2', color: 'pink', cell: [3, 0], type: 'normal', placed: false },
        { id: 'b1', color: 'mint', cell: [1, 0], type: 'normal', placed: false },
        { id: 'b2', color: 'mint', cell: [4, 0], type: 'normal', placed: false },
      ],
    );
    ctx.assert.equal(collinearTopo.knots.length, 1);
    ctx.assert.equal(collinearTopo.knots[0].collinear, true);

    ctx.assert.equal(queue.size(), 3);
    ctx.assert.equal(queue.getEvents()[1].type, 'knot_created');
    ctx.assert.equal(queue.getEvents()[2].knotCount, 1);

    // Fill telemetry ring buffer beyond capacity 200 to verify FIFO eviction of earliest GameState events
    for (let i = 0; i < 202; i++) {
      queue.push({ type: 'hint_click', timestamp: 2000 + i, levelId: s0.level.id, steps: i });
    }
    ctx.assert.equal(queue.size(), 200);
    const events = queue.getEvents();
    ctx.assert.equal(events[0].type, 'hint_click');
    ctx.assert.equal(events[0].steps, 2);
    ctx.assert.equal(events[199].steps, 201);
  },
});

defineTest({
  id: 'T3-PW-10',
  tier: 3,
  features: ['F09', 'F10', 'F11'],
  title: 'validateDrop 0.4u radius, wrong/filled slot rejection, slot pass-over & star thresholds',
  tags: ['drop', 'slot', 'stars'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'SYN-PW-10',
      chapter: 2,
      index: 99,
      name: 'DropAndStars',
      size: [5, 3],
      par: 5,
      blocks: [
        { id: 'b_pink', color: 'pink', cell: [0, 1], type: 'normal' },
        { id: 'b_mint', color: 'mint', cell: [0, 2], type: 'normal' },
        { id: 'b_pre', color: 'sky', cell: [4, 0], type: 'normal', placed: true },
      ],
      threads: [],
      slots: [
        { id: 's_pink', cell: [3, 1], accepts: 'pink' },
        { id: 's_mint', cell: [1, 1], accepts: 'mint' },
        { id: 's_sky', cell: [4, 0], accepts: 'sky' },
        { id: 's_pre_filled', cell: [4, 2], accepts: 'pink', filled: true },
      ],
      walls: [],
    };
    const s0 = core.state.createGameState(level);

    // 0.39 <= 0.4 -> valid drop onto s_pink [3,1] (also passes over unfilled s_mint [1,1])
    const okDrop = core.rules.validateDrop(s0, 'b_pink', 3.39, 1.0, 0.4);
    ctx.assert.equal(okDrop.valid, true);
    ctx.assert.equal(okDrop.targetSlotId, 's_pink');

    // 0.41 > 0.4 -> drop_too_far
    const farDrop = core.rules.validateDrop(s0, 'b_pink', 3.41, 1.0, 0.4);
    ctx.assert.equal(farDrop.valid, false);
    ctx.assert.equal(farDrop.reason, 'drop_too_far');

    // Wrong color slot s_mint [1,1]
    const wrongColor = core.rules.validateDrop(s0, 'b_pink', 1.0, 1.0, 0.4);
    ctx.assert.equal(wrongColor.valid, false);
    ctx.assert.equal(wrongColor.reason, 'slot_wrong_color');

    // Occupied placed block on filled slot s_sky [4,0] -> block_occupied; pre-filled slot [4,2] -> slot_already_filled
    const occupiedSlot = core.rules.validateMove(s0, 'b_pink', [4, 0]);
    ctx.assert.equal(occupiedSlot.valid, false);
    ctx.assert.equal(occupiedSlot.reason, 'block_occupied');
    const filledDrop = core.rules.validateMove(s0, 'b_pink', [4, 2]);
    ctx.assert.equal(filledDrop.valid, false);
    ctx.assert.equal(filledDrop.reason, 'slot_already_filled');

    // Passing OVER unfilled s_mint [1,1] to [2,1]
    const passOver = core.rules.validateMove(s0, 'b_pink', [2, 1]);
    ctx.assert.equal(passOver.valid, true);
    ctx.assert.equal(passOver.targetSlotId, undefined);

    // Complete this exact GameState via validateDrop + applyMove and compute stars on the solved state
    const s1 = core.state.applyMove(s0, 'b_pink', [2, 1]).state;
    ctx.assert.equal(s1.won, false);

    const mintDrop = core.rules.validateDrop(s1, 'b_mint', 1.2, 1.0, 0.4);
    ctx.assert.equal(mintDrop.valid, true);
    ctx.assert.equal(mintDrop.targetSlotId, 's_mint');
    const s2 = core.state.applyMove(s1, 'b_mint', mintDrop.targetCell).state;
    ctx.assert.equal(s2.won, false);

    const pinkDrop = core.rules.validateDrop(s2, 'b_pink', 3.39, 1.0, 0.4);
    ctx.assert.equal(pinkDrop.valid, true);
    ctx.assert.equal(pinkDrop.targetSlotId, 's_pink');
    const s3 = core.state.applyMove(s2, 'b_pink', pinkDrop.targetCell).state;
    ctx.assert.equal(s3.won, true);
    ctx.assert.equal(s3.steps, 3);
    ctx.assert.equal(core.rules.calculateStars(s3.steps, level.par), 3);

    // Star threshold boundaries around level.par=5: 3* <= par+2, 2* <= ceil(par*1.6), 1* > ceil(par*1.6)
    ctx.assert.equal(core.rules.calculateStars(level.par + 2, level.par), 3);
    ctx.assert.equal(core.rules.calculateStars(level.par + 3, level.par), 2);
    ctx.assert.equal(core.rules.calculateStars(Math.ceil(level.par * 1.6) + 1, level.par), 1);
  },
});

defineTest({
  id: 'T3-PW-11',
  tier: 3,
  features: ['F07', 'F10', 'F13'],
  title: 'Anchor block immobility, path blocking & thread participation on L22',
  tags: ['anchor', 'L22', 'ant'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l22 = levels.getLevelById('L22');

    const s0 = core.state.createGameState(l22);
    ctx.assert.equal(core.rules.validateMove(s0, 'b_anchor', [2, 3]).reason, 'block_anchor');
    ctx.assert.equal(core.rules.isBlockFree(s0, 'b_anchor'), false);

    // Move b_pink [0,0] -> [2,0] then verify b_anchor [2,2] blocks [2,0] -> [2,3]
    const m1 = core.state.applyMove(s0, 'b_pink', [2, 0]);
    ctx.assert.equal(m1.validation.valid, true);
    const blocked = core.rules.validateMove(m1.state, 'b_pink', [2, 3]);
    ctx.assert.equal(blocked.valid, false);
    ctx.assert.equal(blocked.reason, 'block_occupied');
    ctx.assert.equal(blocked.blockedByBlockId, 'b_anchor');

    const solved = core.solver.solveLevel(l22);
    ctx.assert.equal(solved.optimalSteps, 7);
    let st = s0;
    let sawAllFree = false;
    for (const mv of solved.solutionMoves) {
      st = core.state.applyMove(st, mv.blockId, mv.to).state;
      if (st.strands.t1 === 'free' && st.strands.t2 === 'free' && st.knots.length === 0) {
        sawAllFree = true;
      }
    }
    ctx.assert.equal(sawAllFree, true, 'L22 strands t1/t2 must untangle to free during solve to allow placement');
    ctx.assert.equal(st.won, true);
    ctx.assert.equal(st.blocks.filter((b) => b.id !== 'b_anchor').every((b) => b.placed), true);
    ctx.assert.equal(st.blocks.find((b) => b.id === 'b_anchor').placed, false);
    ctx.assert.deepEqual(st.blocks.find((b) => b.id === 'b_anchor').cell, [2, 2]);
  },
});

defineTest({
  id: 'T3-PW-12',
  tier: 3,
  features: ['F07', 'F14', 'F19'],
  title: 'Linked group synchronous displacement, partner wall block & L30 par=9 solve',
  tags: ['linked', 'L30'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l30 = levels.getLevelById('L30');
    ctx.assert.equal(l30.par, 9);

    const s0 = core.state.createGameState(l30);
    // Move pair_a left: b_butter [1,1]->[0,1], b_sky [4,1]->[3,1]
    const mLeft = core.state.applyMove(s0, 'b_butter', [0, 1]);
    ctx.assert.equal(mLeft.validation.valid, true);
    ctx.assert.equal(mLeft.moveRecord.linkedWith.length, 1);
    ctx.assert.equal(mLeft.moveRecord.linkedWith[0].blockId, 'b_sky');
    ctx.assert.deepEqual(mLeft.moveRecord.linkedWith[0].to, [3, 1]);

    // Now moving b_butter [0,1]->[0,2] is clear for b_butter, but b_sky hits wall [3,2]
    const partnerBlocked = core.rules.validateMove(mLeft.state, 'b_butter', [0, 2]);
    ctx.assert.equal(partnerBlocked.valid, false);
    ctx.assert.equal(partnerBlocked.reason, 'linked_blocked');
    ctx.assert.deepEqual(partnerBlocked.blockedCell, [3, 2]);

    const solved = core.solver.solveLevel(l30);
    ctx.assert.equal(solved.solvable, true);
    ctx.assert.equal(solved.optimalSteps, 9);
    let st = s0;
    for (const mv of solved.solutionMoves) {
      st = core.state.applyMove(st, mv.blockId, mv.to).state;
    }
    ctx.assert.equal(st.won, true);
    ctx.assert.equal(core.rules.calculateStars(st.steps, l30.par), 3);
  },
});

defineTest({
  id: 'T3-PW-13',
  tier: 3,
  features: ['F09', 'F14', 'F15'],
  title: 'Linked block group vs one-way channel entry & reverse-exit guard',
  tags: ['linked', 'oneway', 'bresenham'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'SYN-PW-13',
      chapter: 4,
      index: 99,
      name: 'LinkedOneway',
      size: [6, 3],
      par: 1,
      blocks: [
        { id: 'b1', color: 'pink', cell: [0, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'b2', color: 'mint', cell: [2, 1], type: 'linked', linkGroup: 'g1' },
        { id: 'b_solo', color: 'sky', cell: [4, 1], type: 'normal' },
      ],
      threads: [],
      slots: [],
      walls: [],
      oneways: [{ cell: [3, 1], dir: 'right' }],
    };

    const s0 = core.state.createGameState(level);
    // Primary [0,1]->[1,1] shifts secondary b2 [2,1]->[3,1] along dir='right'
    const enterOk = core.state.applyMove(s0, 'b1', [1, 1]);
    ctx.assert.equal(enterOk.validation.valid, true);

    // Reverse exit from oneway [3,1] -> [2,1] via b1 [1,1]->[0,1] must reject as linked_blocked
    const exitBad = core.rules.validateMove(enterOk.state, 'b1', [0, 1]);
    ctx.assert.equal(exitBad.valid, false);
    ctx.assert.equal(exitBad.reason, 'linked_blocked');
    ctx.assert.deepEqual(exitBad.blockedCell, [3, 1]);

    // Primary solo reverse entry [4,1]->[3,1] against 'right' fails with oneway_blocked
    const soloBad = core.rules.validateMove(s0, 'b_solo', [3, 1]);
    ctx.assert.equal(soloBad.valid, false);
    ctx.assert.equal(soloBad.reason, 'oneway_blocked');
  },
});

defineTest({
  id: 'T3-PW-14',
  tier: 3,
  features: ['F09', 'F15', 'F17'],
  title: 'One-way directional gate + ghost wall passability & undo reveal rollback on L37',
  tags: ['oneway', 'ghost', 'L37'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l37 = levels.getLevelById('L37');

    const s0 = core.state.createGameState(l37);
    // One-way [1,2] has dir: 'down'
    const enterDown = core.state.applyMove(s0, 'b_pink', [1, 2]);
    ctx.assert.equal(enterDown.validation.valid, true);
    const reverseUp = core.rules.validateMove(enterDown.state, 'b_pink', [1, 1]);
    ctx.assert.equal(reverseUp.valid, false);
    ctx.assert.equal(reverseUp.reason, 'oneway_blocked');

    // Slide b_butter [1,4] -> [4,4] across ghost [3,4]
    const acrossGhost = core.state.applyMove(s0, 'b_butter', [4, 4]);
    ctx.assert.equal(acrossGhost.validation.valid, true);
    ctx.assert.deepEqual(acrossGhost.validation.newlyRevealedGhosts, [[3, 4]]);
    ctx.assert.includesAll(acrossGhost.state.revealedGhosts, ['3,4']);
    ctx.assert.deepEqual(acrossGhost.moveRecord.revealedGhosts, [[3, 4]]);

    const undone = core.state.undoMove(acrossGhost.state);
    ctx.assert.equal(undone.state.revealedGhosts.includes('3,4'), false);

    // Re-applying reveals ghost again
    const reapplied = core.state.applyMove(undone.state, 'b_butter', [4, 4]);
    ctx.assert.includesAll(reapplied.state.revealedGhosts, ['3,4']);
  },
});

defineTest({
  id: 'T3-PW-15',
  tier: 3,
  features: ['F09', 'F16', 'F12'],
  title: 'Relay staging occupancy, capacity-1 rejection & undo release on L33',
  tags: ['relay', 'undo', 'L33'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l33 = levels.getLevelById('L33');

    const s0 = core.state.createGameState(l33);
    const m1 = core.state.applyMove(s0, 'b_butter', [3, 1]);
    ctx.assert.equal(m1.validation.valid, true);

    const occupied = core.rules.validateMove(m1.state, 'b_mint', [3, 1]);
    ctx.assert.equal(occupied.valid, false);
    ctx.assert.equal(occupied.reason, 'relay_occupied');
    ctx.assert.equal(occupied.blockedByBlockId, 'b_butter');

    const undone = core.state.undoMove(m1.state);
    const nowFree = core.rules.validateMove(undone.state, 'b_mint', [3, 1]);
    ctx.assert.equal(nowFree.valid, true);
  },
});

defineTest({
  id: 'T3-PW-16',
  tier: 3,
  features: ['F10', 'F14', 'F16'],
  title: 'Linked group simultaneous dual-slot placement + relay staging & undo rollback',
  tags: ['linked', 'slot', 'relay'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = {
      id: 'SYN-PW-16',
      chapter: 4,
      index: 99,
      name: 'LinkedDualPlace',
      size: [5, 3],
      par: 2,
      blocks: [
        { id: 'b_pink', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'pair_a' },
        { id: 'b_mint', color: 'mint', cell: [2, 0], type: 'linked', linkGroup: 'pair_a' },
        { id: 'b_extra', color: 'butter', cell: [4, 1], type: 'normal' },
      ],
      threads: [],
      slots: [
        { id: 's_pink', cell: [0, 2], accepts: 'pink' },
        { id: 's_mint', cell: [2, 2], accepts: 'mint' },
      ],
      walls: [],
      relays: [[4, 0]],
    };

    const s0 = core.state.createGameState(level);
    const stageRes = core.state.applyMove(s0, 'b_extra', [4, 0]);
    ctx.assert.equal(stageRes.validation.valid, true);

    const dualPlace = core.state.applyMove(stageRes.state, 'b_pink', [0, 2]);
    ctx.assert.equal(dualPlace.validation.valid, true);
    ctx.assert.deepEqual(dualPlace.moveRecord.placed, { slotId: 's_pink' });
    ctx.assert.deepEqual(dualPlace.moveRecord.linkedWith[0].placed, { slotId: 's_mint' });
    ctx.assert.equal(dualPlace.state.blocks.find((b) => b.id === 'b_pink').placed, true);
    ctx.assert.equal(dualPlace.state.blocks.find((b) => b.id === 'b_mint').placed, true);
    ctx.assert.equal(dualPlace.state.slots.every((s) => s.filled), true);
    ctx.assert.equal(dualPlace.state.won, true);

    const undone = core.state.undoMove(dualPlace.state);
    ctx.assert.equal(undone.state.blocks.find((b) => b.id === 'b_pink').placed, false);
    ctx.assert.equal(undone.state.blocks.find((b) => b.id === 'b_mint').placed, false);
    ctx.assert.equal(undone.state.slots.every((s) => !s.filled), true);
    ctx.assert.equal(undone.state.won, false);
  },
});

defineTest({
  id: 'T3-PW-17',
  tier: 3,
  features: ['F06', 'F17', 'F04'],
  title: 'Ghost reveal state round-trip through save snapshot & restore on L38',
  tags: ['ghost', 'save', 'L38'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l38 = levels.getLevelById('L38');
    const targetLevel = (l38.ghosts && l38.ghosts.length > 0) ? l38 : levels.getLevelById('L37');

    const solved = core.solver.solveLevel(targetLevel, { timeoutMs: 10_000 });
    ctx.assert.equal(solved.solvable, true, `${targetLevel.id} must be solvable`);

    let cur = core.state.createGameState(targetLevel);
    let ghostMoveRes = null;
    for (const mv of solved.solutionMoves) {
      const res = core.state.applyMove(cur, mv.blockId, mv.to);
      ctx.assert.equal(res.validation.valid, true, `${targetLevel.id} solver move must be valid`);
      cur = res.state;
      if (res.moveRecord?.revealedGhosts && res.moveRecord.revealedGhosts.length > 0) {
        ghostMoveRes = res;
        break;
      }
    }
    ctx.assert.assert(ghostMoveRes !== null, `${targetLevel.id} solution must reveal at least one ghost cell`);
    const revealedKeys = ghostMoveRes.moveRecord.revealedGhosts.map((c) => core.geometry.cellKey(c));
    ctx.assert.includesAll(ghostMoveRes.state.revealedGhosts, revealedKeys);

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const save = core.storage.createDefaultSaveData();
    save.activeLevel = core.storage.snapshotGameState(ghostMoveRes.state, false, Date.now());
    store.save(save);

    const loaded = store.load();
    const restored = core.storage.restoreGameStateFromSnapshot(targetLevel, loaded.activeLevel);
    ctx.assert.includesAll(restored.revealedGhosts, revealedKeys);

    const undone = core.state.undoMove(restored);
    for (const key of revealedKeys) {
      ctx.assert.equal(undone.state.revealedGhosts.includes(key), false, `Undo must clear revealed ghost ${key}`);
    }
  },
});

defineTest({
  id: 'T3-PW-18',
  tier: 3,
  features: ['F12', 'F13', 'F23'],
  title: 'Solver nextHintMove monotonicity, undo & reset across recovery and finale levels',
  tags: ['solver', 'hint', 'undo', 'reset'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const targets = ['L04', 'L22', 'L26', 'L30', 'L38', 'L40'];

    for (const id of targets) {
      const lvl = levels.getLevelById(id);
      const s0 = core.state.createGameState(lvl, 1000);
      const r0 = core.solver.solveFromState(s0);
      ctx.assert.equal(r0.solvable, true, `${id} must be solvable`);
      ctx.assert.assert(r0.nextHintMove !== null, `${id} must have nextHintMove`);

      const step1 = core.state.applyMove(s0, r0.nextHintMove.blockId, r0.nextHintMove.to);
      ctx.assert.equal(step1.validation.valid, true);
      const r1 = core.solver.solveFromState(step1.state);
      ctx.assert.equal(r1.optimalSteps, r0.optimalSteps - 1, `${id} optimalSteps must decrease by 1 after hint move`);

      const undone = core.state.undoMove(step1.state);
      const rUndone = core.solver.solveFromState(undone.state);
      ctx.assert.equal(rUndone.optimalSteps, r0.optimalSteps, `${id} optimalSteps must restore after undo`);

      const reset = core.state.resetLevel(step1.state, 2000);
      ctx.assert.equal(reset.steps, 0);
      ctx.assert.equal(reset.undoCount, 0);
      ctx.assert.equal(reset.won, false);
      ctx.assert.equal(reset.undoStack.length, 0);
    }
  },
});

defineTest({
  id: 'T3-PW-19',
  tier: 3,
  features: ['F18', 'F19', 'F23'],
  title: '40-level campaign certification, reference pars (L04/L22/L30), recovery & pre-placed L21',
  tags: ['levels', 'solver', 'reference'],
  timeoutMs: 120_000,
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CAMPAIGN_LEVELS.length, 40);

    const l04 = levels.getLevelById('L04');
    const l21 = levels.getLevelById('L21');
    const l22 = levels.getLevelById('L22');
    const l26 = levels.getLevelById('L26');
    const l30 = levels.getLevelById('L30');
    const l38 = levels.getLevelById('L38');

    ctx.assert.equal(l04.par, 4);
    ctx.assert.equal(l22.par, 7);
    ctx.assert.equal(l30.par, 9);
    ctx.assert.equal(l26.isRecovery, true);
    ctx.assert.equal(l38.isRecovery, true);

    const s21 = core.state.createGameState(l21);
    ctx.assert.equal(s21.blocks.filter((b) => b.placed).length, 2);
    ctx.assert.equal(s21.slots.filter((s) => s.filled).length, 2);

    for (const lvl of [l04, l21, l22, l26, l30, l38]) {
      const res = core.solver.solveLevel(lvl);
      ctx.assert.equal(res.solvable, true, `${lvl.id} must be solvable`);
      ctx.assert.equal(res.initialDeadlocked, false, `${lvl.id} must have 0 initial deadlocks`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${lvl.id} optimalSteps must equal par=${lvl.par}`);
    }

    const cliRes = await ctx.inspector.runCli('pnpm', ['validate:levels'], { timeoutMs: 120_000 });
    ctx.assert.equal(cliRes.ok, true, `pnpm validate:levels failed:\n${cliRes.stdout}\n${cliRes.stderr}`);
  },
});

defineTest({
  id: 'T3-PW-20',
  tier: 3,
  features: ['F18', 'F20', 'F23'],
  title: 'Tutorial levels (L01, L02, L04, L09) initial knot/slot geometry & solver optimality',
  tags: ['tutorial', 'levels', 'solver'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const ids = ['L01', 'L02', 'L04', 'L09'];

    for (const id of ids) {
      const lvl = levels.getLevelById(id);
      ctx.assert.equal(lvl.tutorial, id);
      const s0 = core.state.createGameState(lvl);
      if (id === 'L09') {
        ctx.assert.equal(s0.knots.length, 0);
        ctx.assert.assert(s0.slots.length > 0);
      } else {
        ctx.assert.assert(s0.knots.length >= 1, `${id} should start with >=1 knot`);
        ctx.assert.equal(s0.slots.length, 0);
      }
      const solved = core.solver.solveLevel(lvl);
      ctx.assert.equal(solved.solvable, true);
      ctx.assert.equal(solved.optimalSteps, lvl.par);
    }
  },
});

defineTest({
  id: 'T3-PW-21',
  tier: 3,
  features: ['F18', 'F22', 'F04'],
  title: 'Chapter shard counts (8,8,10,8,6) & tapestry progress synchronized with SaveData',
  tags: ['chapters', 'tapestries', 'save'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    ctx.assert.deepEqual(
      levels.CHAPTERS.map((c) => c.shardCount),
      [8, 8, 10, 8, 6],
    );

    const save = core.storage.createDefaultSaveData();
    for (let i = 1; i <= 8; i++) {
      const id = `L${String(i).padStart(2, '0')}`;
      save.levels[id] = { completed: true, bestStars: 3, bestSteps: 2 };
    }
    for (let i = 17; i <= 21; i++) {
      const id = `L${String(i).padStart(2, '0')}`;
      save.levels[id] = { completed: true, bestStars: 3, bestSteps: 5 };
    }

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    store.save(save);
    const loaded = store.load();

    const ch1 = levels.getChapterShardProgress(1, loaded.levels);
    ctx.assert.deepEqual(ch1, {
      chapterId: 1,
      tapestryId: 'daisy',
      tapestryName: '小雏菊',
      lit: 8,
      total: 8,
      ratio: 1,
      completed: true,
    });

    const ch3 = levels.getChapterShardProgress(3, loaded.levels);
    ctx.assert.deepEqual(ch3, {
      chapterId: 3,
      tapestryId: 'butterfly',
      tapestryName: '蝴蝶',
      lit: 5,
      total: 10,
      ratio: 0.5,
      completed: false,
    });

    const tapestryFiles = [
      'assets/gallery/tapestries/tapestry_ch1_daisy.png',
      'assets/gallery/tapestries/tapestry_ch2_strawberry.png',
      'assets/gallery/tapestries/tapestry_ch3_butterfly.png',
      'assets/gallery/tapestries/tapestry_ch4_starry.png',
      'assets/gallery/tapestries/tapestry_ch5_forest_nest.png',
    ];
    for (const f of tapestryFiles) {
      ctx.assert.equal(ctx.inspector.fileExists(f, { type: 'file' }), true);
    }
  },
});

defineTest({
  id: 'T3-PW-22',
  tier: 3,
  features: ['F21', 'F23', 'F11'],
  title: 'All 14 daily puzzles (D01..D14) date-seed determinism, wraparound & 3-star solvability',
  tags: ['daily', 'solver', 'stars'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.DAILY_PUZZLES.length, 14);

    const seenIds = new Set();
    for (let day = 1; day <= 14; day++) {
      const dateKey = `2026-11-${String(day).padStart(2, '0')}`;
      const p1 = levels.selectDailyPuzzle(dateKey);
      const p2 = levels.selectDailyPuzzle(dateKey);
      ctx.assert.equal(p1.id, p2.id);
      ctx.assert.equal(p1.chapter, 0);
      ctx.assert.assert(p1.slots.length > 0, `${p1.id} daily puzzle should have slots`);
      seenIds.add(p1.id);

      const solved = core.solver.solveLevel(p1);
      ctx.assert.equal(solved.solvable, true, `${p1.id} must be solvable`);
      ctx.assert.equal(solved.optimalSteps, p1.par, `${p1.id} optimalSteps must match par`);
      ctx.assert.equal(core.rules.calculateStars(solved.optimalSteps, p1.par), 3);
    }
    ctx.assert.equal(seenIds.size, 14);

    const day1 = levels.selectDailyPuzzle('2026-11-01');
    const day15 = levels.selectDailyPuzzle('2026-11-15');
    ctx.assert.equal(day15.id, day1.id);
  },
});

defineTest({
  id: 'T3-PW-23',
  tier: 3,
  features: ['F32', 'F33', 'F07'],
  title: 'Dual-stroke yarn strokes, deterministic seeded whiskers & knot palette tokens',
  tags: ['theme', 'yarn', 'knots'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const theme = await ctx.core.loadTheme();

    ctx.assert.equal(theme.STROKES.yarnMain, 5);
    ctx.assert.equal(theme.STROKES.yarnDoubleMain, 7);
    ctx.assert.equal(theme.STROKES.yarnHighlight, 2);
    ctx.assert.equal(theme.STROKES.yarnHighlightAlpha, 0.3);
    ctx.assert.equal(theme.STROKES.yarnHighlightOffset, -1);
    ctx.assert.equal(theme.STROKES.yarnBendRadius, 12);
    ctx.assert.equal(theme.STROKES.yarnEndCount, 3);
    ctx.assert.equal(theme.PALETTE.knotStroke, '#C9525F');
    ctx.assert.equal(theme.PALETTE.knotFill, '#FFFCF7');

    const w1 = theme.generateSeededYarnEnds('L04:b_pink');
    const w2 = theme.generateSeededYarnEnds('L04:b_pink');
    ctx.assert.equal(w1.length, 3);
    ctx.assert.deepEqual(w1, w2);
    for (const w of w1) {
      ctx.assert.assert(w.lengthPx >= 6 && w.lengthPx <= 9, `Whisker lengthPx=${w.lengthPx} out of [6,9]`);
    }

    const l04 = levels.getLevelById('L04');
    const st = core.state.createGameState(l04);
    ctx.assert.assert(st.knots.length >= 2);
  },
});

defineTest({
  id: 'T3-PW-24',
  tier: 3,
  features: ['F32', 'F34', 'F35'],
  title: 'Motion curve tokens & ant/particle/paper texture asset inventory',
  tags: ['theme', 'motion', 'textures'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    const m = theme.MOTION;
    ctx.assert.equal(m.untangleSec, 0.45);
    ctx.assert.equal(m.placeSec, 0.55);
    ctx.assert.equal(m.rejectShakeSec, 0.28);
    ctx.assert.equal(m.weaveSec, 1.2);
    ctx.assert.equal(m.pageSwitchSec, 0.3);
    ctx.assert.equal(m.antApproachSec, 0.25);
    ctx.assert.equal(m.dragLag, 0.08);
    ctx.assert.equal(m.yarnSpringStiffness, 0.35);
    ctx.assert.equal(m.slotDropRadius, 0.4);

    const textures = [
      'assets/boot/textures/ant_spritesheet.png',
      'assets/boot/textures/paper_grain.png',
      'assets/boot/textures/felt_tile.png',
      'assets/boot/textures/finger_hint.png',
      'assets/boot/textures/particle_dust.png',
      'assets/boot/textures/particle_star.png',
      'assets/boot/textures/particle_thread.png',
    ];
    for (const tex of textures) {
      ctx.assert.equal(ctx.inspector.fileExists(tex, { type: 'file' }), true, `Missing texture ${tex}`);
      ctx.assert.assert(ctx.inspector.measureDirBytes(tex) > 0, `Empty texture ${tex}`);
    }
  },
});

defineTest({
  id: 'T3-PW-25',
  tier: 3,
  features: ['F36', 'F22', 'F30', 'F37'],
  title: 'Chapter & gallery BGM routing, -6dB ducking gain & all tactile SFX assets on disk',
  tags: ['audio', 'bgm', 'sfx'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const theme = await ctx.core.loadTheme();

    ctx.assert.equal(levels.CHAPTERS[0].bgmKey, 'bgm_morning');
    ctx.assert.equal(levels.CHAPTERS[1].bgmKey, 'bgm_morning');
    ctx.assert.equal(levels.CHAPTERS[2].bgmKey, 'bgm_night');
    ctx.assert.equal(levels.CHAPTERS[3].bgmKey, 'bgm_night');
    ctx.assert.equal(levels.CHAPTERS[4].bgmKey, 'bgm_night');

    ctx.assert.near(theme.MOTION.bgmDuckGain, Math.pow(10, -6 / 20), 1e-4);

    const audioFiles = [
      'assets/boot/audio/bgm_morning.m4a',
      'assets/chapters/audio/bgm_night.m4a',
      'assets/gallery/audio/bgm_gallery.m4a',
      'assets/boot/audio/sfx_pickup.m4a',
      'assets/boot/audio/sfx_drag_rustle.m4a',
      'assets/boot/audio/sfx_knot.m4a',
      'assets/boot/audio/sfx_untangle.m4a',
      'assets/boot/audio/sfx_place.m4a',
      'assets/boot/audio/sfx_reject.m4a',
      'assets/boot/audio/sfx_win.m4a',
      'assets/boot/audio/sfx_star.m4a',
      'assets/boot/audio/sfx_star_1.m4a',
      'assets/boot/audio/sfx_star_2.m4a',
      'assets/boot/audio/sfx_star_3.m4a',
      'assets/boot/audio/sfx_ui_click.m4a',
    ];
    for (const file of audioFiles) {
      ctx.assert.equal(ctx.inspector.fileExists(file, { type: 'file' }), true, `Missing audio ${file}`);
      ctx.assert.assert(ctx.inspector.measureDirBytes(file) > 0, `Empty audio ${file}`);
    }
  },
});

defineTest({
  id: 'T3-PW-26',
  tier: 3,
  features: ['F32', 'F38', 'F06'],
  title: 'Colorblind 6-shape token mapping + settings persistence for colorblind & left-handed mode',
  tags: ['a11y', 'theme', 'save'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const theme = await ctx.core.loadTheme();

    const shapes = new Set();
    const symbols = new Set();
    for (const key of theme.COLOR_KEYS) {
      const spec = theme.COLORBLIND_SHAPES[key];
      ctx.assert.equal(spec.color, key);
      shapes.add(spec.shape);
      symbols.add(spec.symbol);
    }
    ctx.assert.deepEqual([...shapes], ['circle', 'triangle', 'square', 'diamond', 'star', 'cross']);
    ctx.assert.equal(symbols.size, 6);

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const data = core.storage.createDefaultSaveData();
    data.settings.colorblindMode = true;
    data.settings.leftHandedMode = true;
    store.save(data);

    const reloaded = store.load();
    ctx.assert.equal(reloaded.settings.colorblindMode, true);
    ctx.assert.equal(reloaded.settings.leftHandedMode, true);
  },
});

defineTest({
  id: 'T3-PW-27',
  tier: 3,
  features: ['F04', 'F39', 'F11'],
  title: 'Telemetry event schema across start/knot/hint/finish/quit paired with SaveStorage progress',
  tags: ['telemetry', 'save', 'win'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    const l09 = levels.getLevelById('L09');

    const queue = core.state.createTelemetryQueue(200);
    const s0 = core.state.createGameState(l01, 10_000);
    queue.push({ type: 'level_start', timestamp: 10_000, levelId: 'L01' });
    queue.push({ type: 'knot_created', timestamp: 10_500, levelId: 'L01', knotCount: s0.knots.length });
    queue.push({ type: 'hint_click', timestamp: 11_000, levelId: 'L01', steps: s0.steps });

    const solved = core.solver.solveLevel(l01);
    let st = s0;
    for (const mv of solved.solutionMoves) {
      st = core.state.applyMove(st, mv.blockId, mv.to).state;
    }
    ctx.assert.equal(st.won, true);
    const stars = core.rules.calculateStars(st.steps, l01.par);
    queue.push({
      type: 'level_finish',
      timestamp: 15_000,
      levelId: 'L01',
      steps: st.steps,
      par: l01.par,
      undo_count: st.undoCount,
      duration: 5000,
    });

    const s09 = core.state.createGameState(l09, 20_000);
    queue.push({
      type: 'level_quit',
      timestamp: 22_000,
      levelId: 'L09',
      steps: s09.steps,
      remaining_slots: s09.slots.filter((s) => !s.filled).length,
    });

    const events = queue.getEvents();
    ctx.assert.deepEqual(
      events.map((e) => e.type),
      ['level_start', 'knot_created', 'hint_click', 'level_finish', 'level_quit'],
    );
    ctx.assert.equal(events[4].remaining_slots, 2);

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const save = core.storage.createDefaultSaveData();
    save.levels.L01 = { completed: true, bestStars: stars, bestSteps: st.steps };
    store.save(save);
    ctx.assert.deepEqual(store.load().levels.L01, { completed: true, bestStars: 3, bestSteps: l01.par });
  },
});

defineTest({
  id: 'T3-PW-28',
  tier: 3,
  features: ['F05', 'F08', 'F36', 'F37'],
  title: 'Cocos TS build, project validation, slot-drop radius & BGM/SFX/haptic contracts',
  tags: ['cocos', 'typecheck', 'touch', 'audio', 'haptics'],
  async run(ctx) {
    // 1. Genuine Cocos Creator TS compilation, core layer typecheck & project integrity check
    const tc = await ctx.inspector.runCli('pnpm', ['typecheck'], { timeoutMs: 60_000 });
    ctx.assert.equal(tc.ok, true, `pnpm typecheck failed:\n${tc.stdout}\n${tc.stderr}`);

    const tcCore = await ctx.inspector.runCli('pnpm', ['typecheck:core'], { timeoutMs: 60_000 });
    ctx.assert.equal(tcCore.ok, true, `pnpm typecheck:core failed:\n${tcCore.stdout}\n${tcCore.stderr}`);

    const proj = await ctx.inspector.runCli('pnpm', ['validate:project'], { timeoutMs: 60_000 });
    ctx.assert.equal(proj.ok, true, `pnpm validate:project failed:\n${proj.stdout}\n${proj.stderr}`);
    const jsonStart = proj.stdout.indexOf('{');
    ctx.assert.assert(jsonStart >= 0, `Expected JSON report from validate:project, got:\n${proj.stdout}`);
    const projReport = JSON.parse(proj.stdout.slice(jsonStart));
    ctx.assert.equal(projReport.ok, true);
    ctx.assert.equal(projReport.metaAndUuids?.ok, true);
    ctx.assert.equal(projReport.scenesAndPrefabs?.ok, true);
    ctx.assert.equal(projReport.bundleBudget?.ok, true);
    ctx.assert.withinBudget(projReport.bundleBudget?.mainBundleBytes, 4 * 1024 * 1024);

    // 2. Drag/drop, BGM ducking & haptic contracts over theme + core + levels APIs
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const theme = await ctx.core.loadTheme();

    ctx.assert.equal(theme.MOTION.dragThresholdPx, 6);
    ctx.assert.near(theme.MOTION.dragLag, 0.08, 1e-6);
    ctx.assert.near(theme.MOTION.slotDropRadius, 0.4, 1e-6);
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8);
    ctx.assert.equal(theme.MOTION.bgmDuckDb, -6);
    ctx.assert.near(theme.MOTION.bgmDuckGain, Math.pow(10, -6 / 20), 1e-4);
    ctx.assert.equal(theme.MOTION.hapticLightMs, 20);

    // Exercise fractional slotDropRadius (<= 0.4) vs out-of-radius & wrong-color rejection on L09
    const l09 = levels.getLevelById('L09');
    const st09 = core.state.createGameState(l09);
    const pinkBlock = st09.blocks.find((b) => b.color === 'pink');
    const pinkSlot = st09.slots.find((s) => s.accepts === 'pink');
    const otherSlot = st09.slots.find((s) => s.accepts !== 'pink');
    ctx.assert.assert(Boolean(pinkBlock && pinkSlot && otherSlot), 'Expected pink block/slot and other-color slot in L09');

    const withinRadiusDrop = core.rules.validateDrop(
      st09,
      pinkBlock.id,
      pinkSlot.cell[0] - 0.35,
      pinkSlot.cell[1] + 0.1,
      theme.MOTION.slotDropRadius,
    );
    ctx.assert.equal(withinRadiusDrop.valid, true);
    ctx.assert.equal(withinRadiusDrop.targetSlotId, pinkSlot.id);

    const outsideRadiusDrop = core.rules.validateDrop(
      st09,
      pinkBlock.id,
      pinkSlot.cell[0] - 0.55,
      pinkSlot.cell[1],
      theme.MOTION.slotDropRadius,
    );
    ctx.assert.equal(outsideRadiusDrop.valid, true);
    ctx.assert.equal(outsideRadiusDrop.targetSlotId, undefined);

    const wrongColorDrop = core.rules.validateDrop(
      st09,
      pinkBlock.id,
      otherSlot.cell[0] - 0.2,
      otherSlot.cell[1],
      theme.MOTION.slotDropRadius,
    );
    ctx.assert.equal(wrongColorDrop.valid, false);
    ctx.assert.equal(wrongColorDrop.reason, 'slot_wrong_color');

    // 3. Chapter BGM routing, settings persistence & .m4a + .meta audio assets on disk
    ctx.assert.deepEqual(
      levels.CHAPTERS.map((c) => c.bgmKey),
      ['bgm_morning', 'bgm_morning', 'bgm_night', 'bgm_night', 'bgm_night'],
    );
    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const save = core.storage.createDefaultSaveData();
    save.settings.bgmEnabled = false;
    save.settings.sfxEnabled = false;
    save.settings.hapticsEnabled = false;
    ctx.assert.equal(store.save(save), true);
    const reloaded = store.load();
    ctx.assert.equal(reloaded.settings.bgmEnabled, false);
    ctx.assert.equal(reloaded.settings.sfxEnabled, false);
    ctx.assert.equal(reloaded.settings.hapticsEnabled, false);

    const requiredAudioAssets = [
      'assets/boot/audio/bgm_morning.m4a',
      'assets/chapters/audio/bgm_night.m4a',
      'assets/gallery/audio/bgm_gallery.m4a',
      'assets/boot/audio/sfx_pickup.m4a',
      'assets/boot/audio/sfx_drag_rustle.m4a',
      'assets/boot/audio/sfx_knot.m4a',
      'assets/boot/audio/sfx_untangle.m4a',
      'assets/boot/audio/sfx_place.m4a',
      'assets/boot/audio/sfx_reject.m4a',
      'assets/boot/audio/sfx_win.m4a',
      'assets/boot/audio/sfx_star.m4a',
      'assets/boot/audio/sfx_star_1.m4a',
      'assets/boot/audio/sfx_star_2.m4a',
      'assets/boot/audio/sfx_star_3.m4a',
      'assets/boot/audio/sfx_ui_click.m4a',
    ];
    for (const rel of requiredAudioAssets) {
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.assert(ctx.inspector.measureDirBytes(rel) > 0, `Empty audio asset ${rel}`);
      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.equal(meta.importer, 'audio-clip', `${rel}.meta must use audio-clip importer`);
    }
  },
});

// ============================================================================
// PART B: Browser / Preview Interactive Pairwise Tests (T3-PW-29 .. T3-PW-48)
// ============================================================================

defineTest({
  id: 'T3-PW-29',
  tier: 3,
  features: ['F01', 'F08', 'F24'],
  title: 'First-launch 9:16 & short-screen (360x640) bootstrap into L01 without scrolling',
  tags: ['browser', 'responsive', 'startup'],
  async run(ctx) {
    for (const vp of ['mobile', 'short']) {
      let session;
      try {
        session = await ctx.browser.openSession({ viewport: vp });
        await session.waitScreen('game', 10_000);

        const attrs = await readGameAttrs(session);
        ctx.assert.equal(attrs.levelId, 'L01');

        const scrollInfo = await session.page.evaluate(() => ({
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          scrollH: document.documentElement.scrollHeight,
          innerH: window.innerHeight,
        }));
        ctx.assert.assert(scrollInfo.scrollW <= scrollInfo.innerW, `${vp} must not scroll horizontally`);
        ctx.assert.assert(scrollInfo.scrollH <= scrollInfo.innerH, `${vp} must not scroll vertically`);

        const metrics = await session.getBoardMetrics();
        ctx.assert.assert(metrics.rect.width >= 220 && metrics.rect.height >= 220, `${vp} board < 220pt`);

        const canvas = await session.inspectCanvas('[data-board-canvas]');
        ctx.assert.equal(canvas.isCanvas, true);
        ctx.assert.equal(canvas.nonUniformPixels, true);
        assertNoRuntimeErrors(ctx, session, `viewport=${vp}`);
      } finally {
        await session?.close();
      }
    }
  },
});

defineTest({
  id: 'T3-PW-30',
  tier: 3,
  features: ['F08', 'F20', 'F34'],
  title: 'L01 finger swipe tutorial, multi-touch pinch rejection & single-finger untangle solve',
  tags: ['browser', 'tutorial', 'touch'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    let session;
    try {
      session = await ctx.browser.openSession({ viewport: 'mobile' });
      await session.waitScreen('game', 10_000);

      const hasTut = await session.page.evaluate(() => {
        const el = document.querySelector('[data-tutorial="L01"], [data-tutorial], .tutorial-overlay');
        return Boolean(el);
      });
      ctx.assert.equal(hasTut, true, 'Expected L01 tutorial overlay on first launch');

      await session.multiTouchBoard([0, 0], [2, 0]);
      const afterMulti = await readGameAttrs(session);
      ctx.assert.equal(afterMulti.steps, '0', 'Multi-touch must be ignored');

      const zoomScale = await session.page.evaluate(() => window.visualViewport?.scale ?? 1);
      ctx.assert.equal(zoomScale, 1, 'Pinch-zoom must remain disabled');

      await solveLevelInBrowser(ctx, session, l01);
      await session.waitScreen('result', 10_000);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-30');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-31',
  tier: 3,
  features: ['F07', 'F20', 'F35'],
  title: 'L02 red knot zoom tutorial -> untangle clears knots -> Victory',
  tags: ['browser', 'tutorial', 'knots', 'L02'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l02 = levels.getLevelById('L02');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 2,
            levels: { L01: { completed: true, bestStars: 3, bestSteps: 2 } },
          }),
        },
      });
      await openLevelFromMain(ctx, session, l02);

      const initialAttrs = await readGameAttrs(session);
      ctx.assert.equal(initialAttrs.levelId, 'L02');
      ctx.assert.assert(Number(initialAttrs.knotCount) >= 1, 'L02 must start with >= 1 red knot');

      const hasKnotTut = await session.page.evaluate(() => {
        const el = document.querySelector('[data-tutorial="L02"], [data-tutorial], .tutorial-overlay');
        return Boolean(el);
      });
      ctx.assert.equal(hasKnotTut, true, 'Expected L02 red-knot tutorial active');

      await solveLevelInBrowser(ctx, session, l02);
      const afterAttrs = await readGameAttrs(session);
      ctx.assert.equal(afterAttrs.knotCount, '0', 'L02 knots must clear to 0 on solve');
      await session.waitScreen('result', 10_000);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-31');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-32',
  tier: 3,
  features: ['F04', 'F24', 'F25'],
  title: 'Returning player Startup -> Main Screen (5-segment progress, continue L05 & footer stats)',
  tags: ['browser', 'startup', 'main', 'save'],
  async run(ctx) {
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 5,
            levels: {
              L01: { completed: true, bestStars: 3, bestSteps: 2 },
              L02: { completed: true, bestStars: 3, bestSteps: 3 },
              L03: { completed: true, bestStars: 3, bestSteps: 3 },
              L04: { completed: true, bestStars: 3, bestSteps: 4 },
            },
          }),
        },
      });
      await session.waitScreen('main', 10_000);

      const mainInfo = await session.page.evaluate(() => {
        const mainEl = document.querySelector('[data-screen="main"]');
        const segments = document.querySelectorAll('[data-chapter-segment], [data-progress-segment]');
        const text = (mainEl?.textContent || '').trim();
        return { segmentCount: segments.length, text };
      });

      ctx.assert.equal(mainInfo.segmentCount, 5, 'Main screen must render 5 chapter progress segments');
      ctx.assert.includesAll(mainInfo.text, ['12']);

      await clickFirstMatch(
        ctx,
        session,
        ['[data-main-btn="continue"]', '[data-action="continue"]', '[data-cta="continue"]'],
        ['继续'],
        'Continue primary CTA',
      );
      await session.waitScreen('game', 10_000);
      const attrs = await readGameAttrs(session);
      ctx.assert.equal(attrs.levelId, 'L05');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-32');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-33',
  tier: 3,
  features: ['F22', 'F25', 'F26'],
  title: 'Main -> Level Select (I-V capsules, dynamic 8-node Ch1 grid, locked capsule guard)',
  tags: ['browser', 'level-select', 'tapestries'],
  async run(ctx) {
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 4,
            levels: {
              L01: { completed: true, bestStars: 3, bestSteps: 2 },
              L02: { completed: true, bestStars: 3, bestSteps: 3 },
              L03: { completed: true, bestStars: 3, bestSteps: 3 },
            },
          }),
        },
      });
      await session.waitScreen('main', 10_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="level-select"]', '[data-main-btn="level-select"]', '[data-action="level-select"]'],
        ['关卡选择', '选关'],
        'Level Select button',
      );
      await session.waitScreen('level-select', 10_000);

      const info = await session.page.evaluate(() => {
        const tabs = [...document.querySelectorAll('[data-chapter-tab], [data-chapter]')];
        const nodes = [...document.querySelectorAll('[data-level-node], [data-level]')];
        const text = (document.querySelector('[data-screen="level-select"]')?.textContent || '').trim();
        return {
          tabCount: tabs.length,
          nodeCount: nodes.length,
          text,
        };
      });
      ctx.assert.equal(info.tabCount, 5, 'Expected 5 Roman capsules I-V');
      ctx.assert.equal(info.nodeCount, 8, 'Ch1 must render 8 level nodes');
      ctx.assert.includesAll(info.text, ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ']);

      // Clicking locked Ch5 capsule must not load L35
      await session.page.evaluate(() => {
        const ch5 = document.querySelector('[data-chapter-tab="5"], [data-chapter="5"]');
        if (ch5) ch5.click();
      });
      await session.waitScreen('level-select', 5_000);
      const stillOnLs = await session.page.evaluate(() =>
        Boolean(document.querySelector('[data-level-node="L01"], [data-level="L01"]')),
      );
      ctx.assert.equal(stillOnLs, true, 'Locked chapter click must keep Ch1 active');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-33');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-34',
  tier: 3,
  features: ['F18', 'F26', 'F27'],
  title: 'Level Select -> L04 In-Game HUD geometry, >=44pt touch targets & board brightness token',
  tags: ['browser', 'hud', 'L04'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 4,
            levels: {
              L01: { completed: true, bestStars: 3, bestSteps: 2 },
              L02: { completed: true, bestStars: 3, bestSteps: 3 },
              L03: { completed: true, bestStars: 3, bestSteps: 3 },
            },
          }),
        },
      });
      await openLevelFromMain(ctx, session, l04);

      const attrs = await readGameAttrs(session);
      ctx.assert.equal(attrs.levelId, 'L04');
      ctx.assert.equal(attrs.steps, '0');
      ctx.assert.assert(Number(attrs.knotCount) >= 2, 'L04 must start with >= 2 knots');

      const hudRects = await session.page.evaluate(() => {
        const btns = ['undo', 'hint', 'reset', 'pause'];
        return btns.map((name) => {
          const el = document.querySelector(`[data-hud-btn="${name}"]`);
          if (!el) return { name, found: false };
          const r = el.getBoundingClientRect();
          return { name, found: true, width: r.width, height: r.height };
        });
      });
      for (const b of hudRects) {
        ctx.assert.equal(b.found, true, `HUD button ${b.name} missing`);
        ctx.assert.assert(b.width >= 44 && b.height >= 44, `HUD ${b.name} ${b.width}x${b.height} < 44pt`);
      }

      const boardStyles = await session.getComputedStyles('[data-board-canvas]', ['backgroundColor']);
      ctx.assert.assert(
        typeof boardStyles.backgroundColor === 'string' && boardStyles.backgroundColor.length > 0,
        'Board canvas must have computed backgroundColor',
      );
      assertNoRuntimeErrors(ctx, session, 'T3-PW-34');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-35',
  tier: 3,
  features: ['F09', 'F12', 'F27'],
  title: 'In-Game HUD undo & reset buttons synchronize data-steps and data-knot-count on L04',
  tags: ['browser', 'hud', 'undo', 'reset'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    const solved = core.solver.solveLevel(l04);
    const s0 = core.state.createGameState(l04);

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 4 }),
        },
      });
      await openLevelFromMain(ctx, session, l04);

      const m0 = solved.solutionMoves[0];
      const b0 = s0.blocks.find((b) => b.id === m0.blockId);
      await session.dragBoardCells(b0.cell, m0.to, { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');

      await session.clickHud('undo');
      ctx.assert.equal((await readGameAttrs(session)).steps, '0');

      const s1 = core.state.applyMove(s0, m0.blockId, m0.to).state;
      const m1 = solved.solutionMoves[1];
      const b1 = s1.blocks.find((b) => b.id === m1.blockId);
      await session.dragBoardCells(b0.cell, m0.to, { steps: 8, stepDelayMs: 12 });
      await session.dragBoardCells(b1.cell, m1.to, { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '2');

      await session.clickHud('reset');
      const afterReset = await readGameAttrs(session);
      ctx.assert.equal(afterReset.steps, '0');
      ctx.assert.equal(afterReset.knotCount, String(s0.knots.length));
      assertNoRuntimeErrors(ctx, session, 'T3-PW-35');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-36',
  tier: 3,
  features: ['F23', 'F27', 'F39'],
  title: 'In-Game HUD hint 0.4s cooldown enforcement, solver highlight & telemetry emission',
  tags: ['browser', 'hint', 'telemetry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 4 }),
        },
      });
      await openLevelFromMain(ctx, session, l04);

      const beforeCanvas = await session.inspectCanvas('[data-board-canvas]');
      await session.clickHud('hint');

      const hintActive1 = await session.page.evaluate(() =>
        Boolean(document.querySelector('[data-hint-active="true"], [data-hint-from], .hint-highlight')),
      );
      const afterCanvas = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.assert(
        hintActive1 || afterCanvas.dataUrlLength !== beforeCanvas.dataUrlLength,
        'Hint click must activate DOM or canvas hint highlight',
      );

      // Second click within 50ms must be blocked by 0.4s cooldown (disabled, data-cooldown, or telemetry-ignored)
      let blockedByDisabled = false;
      try {
        await session.clickHud('hint');
      } catch (err) {
        if (err?.code === 'HUD_BUTTON_DISABLED') {
          blockedByDisabled = true;
        } else {
          throw err;
        }
      }
      const cooldownAttr = await session.page.evaluate(() =>
        document.querySelector('[data-hud-btn="hint"]')?.getAttribute('data-cooldown') ?? null,
      );

      // Wait > 400ms cooldown and click again
      await new Promise((r) => setTimeout(r, 460));
      await session.clickHud('hint');

      const telemetryHintCount = await session.page.evaluate(() => {
        const q = window.__cbjTelemetry;
        if (!Array.isArray(q)) return null;
        return q.filter((e) => e?.type === 'hint_click').length;
      });
      if (telemetryHintCount !== null) {
        ctx.assert.equal(telemetryHintCount, 2, '0.4s cooldown must emit exactly 2 hint_click events');
      } else {
        ctx.assert.assert(
          blockedByDisabled || cooldownAttr === 'true',
          'Expected hint button to enforce 0.4s cooldown via disabled/aria-disabled, data-cooldown, or __cbjTelemetry',
        );
      }
      assertNoRuntimeErrors(ctx, session, 'T3-PW-36');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-37',
  tier: 3,
  features: ['F08', 'F28', 'F04'],
  title: 'Mid-drag visibilitychange auto-pause cancels drag cleanly & tap blank resumes',
  tags: ['browser', 'pause', 'drag', 'visibility'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 4 }),
        },
      });
      await openLevelFromMain(ctx, session, l04);

      await session.dragBoardCells([0, 0], [0, 1], { steps: 6, stepDelayMs: 12, hold: true });
      await session.triggerVisibilityChange(true);
      await session.waitScreen('pause', 8_000);

      const attrs = await readGameAttrs(session);
      ctx.assert.equal(attrs.steps, '0', 'Mid-drag auto-pause must cancel drag without committing step');

      const pauseStyles = await session.getComputedStyles('[data-screen="pause"]', ['backgroundColor']);
      ctx.assert.match(pauseStyles.backgroundColor, /rgba\(\s*43\s*,\s*39\s*,\s*36\s*,\s*0\.28/);

      await session.triggerVisibilityChange(false);
      await session.page.evaluate(() => {
        const mask = document.querySelector('[data-pause-mask], [data-screen="pause"]');
        if (mask) mask.click();
      });
      await session.waitScreen('game', 8_000);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-37');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-38',
  tier: 3,
  features: ['F11', 'F28', 'F29'],
  title: 'L04 Victory Panel (织好了, 3 stars, 织画碎片 +1) & Next Level transition to L05',
  tags: ['browser', 'result', 'stars', 'L04'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 4 }),
        },
      });
      await openLevelFromMain(ctx, session, l04);
      await solveLevelInBrowser(ctx, session, l04);
      await session.waitScreen('result', 10_000);

      // 3 stars animate in with 250ms stagger; poll until all 3 stars are lit
      let resInfo = { text: '', litStars: 0 };
      const starDeadline = Date.now() + 1500;
      while (Date.now() < starDeadline) {
        resInfo = await session.page.evaluate(() => {
          const el = document.querySelector('[data-screen="result"]');
          const stars = document.querySelectorAll('[data-result-star="lit"], [data-star-lit="true"], .star.lit');
          return {
            text: (el?.textContent || '').trim(),
            litStars: stars.length,
          };
        });
        if (resInfo.litStars === 3) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      ctx.assert.includesAll(resInfo.text, ['织好了', '织画碎片']);
      ctx.assert.equal(resInfo.litStars, 3, `Expected 3 lit stars on par=4 solve, got ${resInfo.litStars}`);

      await clickFirstMatch(
        ctx,
        session,
        ['[data-result-btn="next"]', '[data-action="next-level"]'],
        ['下一关'],
        'Next Level button',
      );
      await session.waitScreen('game', 10_000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, 'L05');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-38');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-39',
  tier: 3,
  features: ['F29', 'F32', 'F35'],
  title: 'Victory Share Card (分享这一步) rendering, paper/card palette tokens & zero ads',
  tags: ['browser', 'share', 'theme'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    let session;
    try {
      session = await ctx.browser.openSession({ viewport: 'mobile' });
      await session.waitScreen('game', 10_000);
      await solveLevelInBrowser(ctx, session, l01);
      await session.waitScreen('result', 10_000);

      await clickFirstMatch(
        ctx,
        session,
        ['[data-result-btn="share"]', '[data-action="share"]'],
        ['分享这一步', '分享'],
        'Share button on Victory panel',
      );

      const shareCheck = await session.page.evaluate(() => {
        const card = document.querySelector('[data-share-card], .share-card, [data-modal="share"]');
        const adDom = document.querySelector('[data-ad], .ad-banner, .iap-modal');
        return {
          hasCard: Boolean(card),
          hasAd: Boolean(adDom),
          bg: document.body ? window.getComputedStyle(document.body).backgroundColor : '',
          cardBg: card ? window.getComputedStyle(card).backgroundColor : '',
        };
      });
      ctx.assert.equal(shareCheck.hasCard, true, 'Share card modal/canvas must render');
      ctx.assert.equal(shareCheck.hasAd, false, 'Zero ad/IAP DOM elements allowed');
      ctx.assert.assert(
        /rgb\(\s*247\s*,\s*242\s*,\s*234\s*\)|rgb\(\s*255\s*,\s*252\s*,\s*247\s*\)/.test(shareCheck.bg) ||
          /rgb\(\s*255\s*,\s*252\s*,\s*247\s*\)|rgb\(\s*247\s*,\s*242\s*,\s*234\s*\)/.test(shareCheck.cardBg),
        `Expected paper (#F7F2EA) or card (#FFFCF7) palette RGB, got body=${shareCheck.bg} card=${shareCheck.cardBg}`,
      );
      assertNoRuntimeErrors(ctx, session, 'T3-PW-39');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-40',
  tier: 3,
  features: ['F22', 'F29', 'F30'],
  title: 'Tapestry Gallery 2-col 5 tapestries + Ch6 placeholder, 3 states & HD zoom/export',
  tags: ['browser', 'gallery', 'tapestries'],
  async run(ctx) {
    const levels = {};
    for (let i = 1; i <= 10; i++) {
      levels[`L${String(i).padStart(2, '0')}`] = { completed: true, bestStars: 3, bestSteps: 3 };
    }
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 11,
            levels,
          }),
        },
      });
      await session.waitScreen('main', 10_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="gallery"]', '[data-main-btn="gallery"]', '[data-action="gallery"]'],
        ['图鉴', '织画图鉴'],
        'Gallery button',
      );
      await session.waitScreen('gallery', 10_000);

      const galInfo = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="gallery"]');
        const cards = el?.querySelectorAll('[data-tapestry-card], [data-gallery-card]') ?? [];
        return {
          cardCount: cards.length,
          text: (el?.textContent || '').trim(),
        };
      });
      ctx.assert.assert(galInfo.cardCount >= 5, 'Gallery must render 5 tapestry cards (+ placeholder)');
      ctx.assert.includesAll(galInfo.text, ['小雏菊', '小草莓', '蝴蝶', '星空', '林间小窝']);

      await clickFirstMatch(
        ctx,
        session,
        ['[data-tapestry-card="daisy"]', '[data-tapestry-card="1"]', '[data-gallery-card="daisy"]'],
        ['小雏菊'],
        'Ch1 daisy tapestry card',
      );

      const hasZoom = await session.page.evaluate(() =>
        Boolean(document.querySelector('[data-gallery-zoom], [data-tapestry-modal], .gallery-zoom-modal')),
      );
      ctx.assert.equal(hasZoom, true, 'HD zoom modal must open on completed tapestry click');

      await clickFirstMatch(
        ctx,
        session,
        ['[data-gallery-btn="export"]', '[data-action="export-tapestry"]'],
        ['保存', '导出'],
        'Export tapestry button',
      );
      assertNoRuntimeErrors(ctx, session, 'T3-PW-40');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-41',
  tier: 3,
  features: ['F04', 'F21', 'F25'],
  title: 'Daily puzzle red dot indicator cleared on completion & persisted across reload',
  tags: ['browser', 'daily', 'save'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const daily = levels.selectDailyPuzzle('2026-11-27');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        dateMock: '2026-11-27T10:00:00',
      });
      await session.seedLocalStorage({
        cbj_save_v1: makeSeedSave({ hasSeenIntro: true }),
      });
      await reloadSession(session);
      await session.waitScreen('main', 10_000);

      const dotBefore = await session.page.evaluate(() =>
        Boolean(document.querySelector('[data-daily-dot]:not([hidden]), .daily-red-dot')),
      );
      ctx.assert.equal(dotBefore, true, 'Daily red dot must be visible before daily completion');

      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="daily"]', '[data-main-btn="daily"]', '[data-action="daily"]'],
        ['每日'],
        'Daily puzzle button',
      );
      await session.waitScreen('game', 10_000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, daily.id);

      await solveLevelInBrowser(ctx, session, daily);
      await session.waitScreen('result', 10_000);

      await reloadSession(session);
      await session.waitScreen('main', 10_000);

      const save = await readSaveFromSession(ctx, session);
      ctx.assert.includesAll(save.dailyCompletedDates, ['2026-11-27']);
      const dotAfter = await session.page.evaluate(() => {
        const el = document.querySelector('[data-daily-dot], .daily-red-dot');
        if (!el) return false;
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      ctx.assert.equal(dotAfter, false, 'Daily red dot must remain cleared after reload');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-41');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-42',
  tier: 3,
  features: ['F03', 'F27', 'F31'],
  title: 'Settings screen toggles (BGM/SFX/Haptics) persist in localStorage without ads',
  tags: ['browser', 'settings', 'save'],
  async run(ctx) {
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
      });
      await session.seedLocalStorage({
        cbj_save_v1: makeSeedSave({ hasSeenIntro: true }),
      });
      await reloadSession(session);
      await session.waitScreen('main', 10_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="settings"]', '[data-main-btn="settings"]', '[data-action="settings"]'],
        ['设置'],
        'Settings button',
      );
      await session.waitScreen('settings', 10_000);

      for (const key of ['bgm', 'sfx', 'haptics']) {
        await clickFirstMatch(
          ctx,
          session,
          [`[data-setting-toggle="${key}"]`, `[data-toggle="${key}"]`],
          [],
          `Settings toggle ${key}`,
        );
      }

      const save = await readSaveFromSession(ctx, session);
      ctx.assert.equal(save.settings.bgmEnabled, false);
      ctx.assert.equal(save.settings.sfxEnabled, false);
      ctx.assert.equal(save.settings.hapticsEnabled, false);

      await reloadSession(session);
      await session.waitScreen('main', 10_000);
      const afterReload = await readSaveFromSession(ctx, session);
      ctx.assert.equal(afterReload.settings.bgmEnabled, false);
      ctx.assert.equal(afterReload.settings.sfxEnabled, false);
      ctx.assert.equal(afterReload.settings.hapticsEnabled, false);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-42');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-43',
  tier: 3,
  features: ['F31', 'F38', 'F32'],
  title: 'Colorblind shapes & left-handed mirror toggles alter live L09 board & HUD',
  tags: ['browser', 'a11y', 'settings', 'L09'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l09 = levels.getLevelById('L09');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 9 }),
        },
      });
      await session.waitScreen('main', 10_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="settings"]', '[data-main-btn="settings"]', '[data-action="settings"]'],
        ['设置'],
        'Settings button',
      );
      await session.waitScreen('settings', 10_000);

      await clickFirstMatch(ctx, session, ['[data-setting-toggle="colorblind"]', '[data-toggle="colorblind"]'], ['色弱'], 'Colorblind toggle');
      await clickFirstMatch(ctx, session, ['[data-setting-toggle="leftHanded"]', '[data-setting-toggle="left-handed"]', '[data-toggle="leftHanded"]'], ['左手'], 'Left-handed toggle');

      await clickFirstMatch(ctx, session, ['[data-action="close"]', '[data-nav="back"]', '[data-settings-btn="close"]'], ['返回', '关闭'], 'Close settings');
      await openLevelFromMain(ctx, session, l09);

      const a11yState = await session.page.evaluate(() => {
        const game = document.querySelector('[data-screen="game"]');
        const root = document.documentElement;
        const leftMirrored =
          game?.getAttribute('data-left-handed') === 'true' ||
          root.getAttribute('data-left-handed') === 'true' ||
          Boolean(document.querySelector('.left-handed'));
        const cbActive =
          game?.getAttribute('data-colorblind') === 'true' ||
          root.getAttribute('data-colorblind') === 'true' ||
          Boolean(document.querySelector('.colorblind'));
        return { leftMirrored, cbActive };
      });
      ctx.assert.equal(a11yState.leftMirrored, true, 'Left-handed mirror mode must reflect on live HUD');
      ctx.assert.equal(a11yState.cbActive, true, 'Colorblind mode must reflect on live board');

      const canvas = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(canvas.nonUniformPixels, true);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-43');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-44',
  tier: 3,
  features: ['F04', 'F31', 'F24'],
  title: 'Settings 2-step Reset Progress (清除进度): step-1 cancel keeps save, step-2 confirm resets to L01',
  tags: ['browser', 'settings', 'reset-save'],
  async run(ctx) {
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({
            hasSeenIntro: true,
            highestUnlockedLevel: 10,
            levels: { L01: { completed: true, bestStars: 3, bestSteps: 2 } },
          }),
        },
      });
      await session.waitScreen('main', 10_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="settings"]', '[data-main-btn="settings"]', '[data-action="settings"]'],
        ['设置'],
        'Settings button',
      );
      await session.waitScreen('settings', 10_000);

      // Step 1 -> Cancel
      await clickFirstMatch(ctx, session, ['[data-setting-btn="reset-progress"]', '[data-action="reset-progress"]'], ['清除进度'], 'Reset progress button');
      await clickFirstMatch(ctx, session, ['[data-confirm-btn="cancel"]', '[data-action="cancel-reset"]'], ['取消'], 'Cancel reset');
      const kept = await readSaveFromSession(ctx, session);
      ctx.assert.equal(kept.highestUnlockedLevel, 10);

      // Step 1 -> Confirm Step 2
      await clickFirstMatch(ctx, session, ['[data-setting-btn="reset-progress"]', '[data-action="reset-progress"]'], ['清除进度'], 'Reset progress button');
      await clickFirstMatch(ctx, session, ['[data-confirm-btn="confirm"]', '[data-action="confirm-reset"]'], ['确认清除', '确认'], 'Confirm reset');

      await session.waitScreen('game', 10_000);
      ctx.assert.equal((await readGameAttrs(session)).levelId, 'L01');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-44');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-45',
  tier: 3,
  features: ['F10', 'F20', 'F34'],
  title: 'L09 ant-carry tutorial, wrong-color slot reject vs matching-color slot drop',
  tags: ['browser', 'ant', 'slot', 'L09'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l09 = levels.getLevelById('L09');
    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 9 }),
        },
      });
      await openLevelFromMain(ctx, session, l09);

      // Wrong-color drop: b_pink [0,1] -> s_mint [3,2]
      await session.dragBoardCells([0, 1], [3, 2], { steps: 8, stepDelayMs: 12 });
      const afterWrong = await readGameAttrs(session);
      ctx.assert.equal(afterWrong.placedCount, '0');
      ctx.assert.equal(afterWrong.steps, '0');

      const beforeCanvas = await session.inspectCanvas('[data-board-canvas]');
      // Matching-color drop: b_pink [0,1] -> s_pink [3,1]
      await session.dragBoardCells([0, 1], [3, 1], { steps: 8, stepDelayMs: 12 });
      const afterGood = await readGameAttrs(session);
      ctx.assert.equal(afterGood.placedCount, '1');
      ctx.assert.equal(afterGood.steps, '1');
      const afterCanvas = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.notEqual(afterCanvas.dataUrlLength, beforeCanvas.dataUrlLength);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-45');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-46',
  tier: 3,
  features: ['F13', 'F14', 'F27'],
  title: 'Live browser drag on L22 (anchor immovable) & L30 (linked group sync + HUD undo)',
  tags: ['browser', 'anchor', 'linked', 'L22', 'L30'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l22 = levels.getLevelById('L22');
    const l30 = levels.getLevelById('L30');
    const l30Move0 = core.solver.solveLevel(l30).solutionMoves[0];
    const l30From = l30.blocks.find((b) => b.id === l30Move0.blockId).cell;

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 30 }),
        },
      });
      await openLevelFromMain(ctx, session, l22);
      await session.dragBoardCells([2, 2], [2, 3], { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '0', 'Anchor block must not move');

      await session.clickHud('pause');
      await session.waitScreen('pause', 5_000);
      await clickFirstMatch(ctx, session, ['[data-pause-btn="quit"]', '[data-action="quit"]'], ['返回列表', '退出'], 'Quit to level select');
      await session.waitScreen('level-select', 5_000);
      await clickFirstMatch(ctx, session, ['[data-chapter-tab="4"]', '[data-chapter="4"]'], ['Ⅳ'], 'Ch4 tab');
      await clickFirstMatch(ctx, session, ['[data-level-node="L30"]', '[data-level="L30"]'], ['联动', 'L30', '30'], 'L30 node');
      await session.waitScreen('game', 10_000);

      await session.dragBoardCells(l30From, l30Move0.to, { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');
      await session.clickHud('undo');
      ctx.assert.equal((await readGameAttrs(session)).steps, '0');
      assertNoRuntimeErrors(ctx, session, 'T3-PW-46');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-47',
  tier: 3,
  features: ['F15', 'F16', 'F17'],
  title: 'Live browser special mechanics: L31 oneway, L33 relay & L40 ghost reveal',
  tags: ['browser', 'oneway', 'relay', 'ghost'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l31 = levels.getLevelById('L31');
    const l33 = levels.getLevelById('L33');
    const l37 = levels.getLevelById('L37');
    const l40 = levels.getLevelById('L40');

    let session;
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 40 }),
        },
      });

      // L31 oneway: [1,1]->[1,2] legal (steps=1), reverse [1,2]->[1,1] rejected
      await openLevelFromMain(ctx, session, l31);
      await session.dragBoardCells([1, 1], [1, 2], { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');
      await session.dragBoardCells([1, 2], [1, 1], { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');

      // Quit to level-select -> explicitly select Ch4 tab -> L33 relay
      await session.clickHud('pause');
      await session.waitScreen('pause', 5_000);
      await clickFirstMatch(ctx, session, ['[data-pause-btn="quit"]', '[data-action="quit"]'], ['返回列表', '退出'], 'Quit');
      await session.waitScreen('level-select', 5_000);
      await clickFirstMatch(ctx, session, ['[data-chapter-tab="4"]', '[data-chapter="4"]'], ['Ⅳ'], 'Ch4 tab');
      await clickFirstMatch(ctx, session, ['[data-level-node="L33"]', '[data-level="L33"]'], ['寄存', 'L33', '33'], 'L33 node');
      await session.waitScreen('game', 10_000);

      await session.dragBoardCells([3, 2], [3, 1], { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1');
      await session.dragBoardCells([2, 2], [3, 1], { steps: 8, stepDelayMs: 12 });
      ctx.assert.equal((await readGameAttrs(session)).steps, '1', 'Occupied relay must reject second block');

      // Quit to level-select -> Ch5 tab -> dynamically replay ghost-revealing move on L40 (or L37 if L40 has no ghosts)
      const ghostLevel = (l40.ghosts && l40.ghosts.length > 0) ? l40 : l37;
      await session.clickHud('pause');
      await session.waitScreen('pause', 5_000);
      await clickFirstMatch(ctx, session, ['[data-pause-btn="quit"]', '[data-action="quit"]'], ['返回列表', '退出'], 'Quit');
      await session.waitScreen('level-select', 5_000);
      await clickFirstMatch(ctx, session, ['[data-chapter-tab="5"]', '[data-chapter="5"]'], ['Ⅴ'], 'Ch5 tab');
      await clickFirstMatch(
        ctx,
        session,
        [`[data-level-node="${ghostLevel.id}"]`, `[data-level="${ghostLevel.id}"]`],
        [ghostLevel.name, ghostLevel.id, String(ghostLevel.index)],
        `${ghostLevel.id} node`,
      );
      await session.waitScreen('game', 10_000);

      const solvedGhostLvl = core.solver.solveLevel(ghostLevel, { timeoutMs: 10_000 });
      ctx.assert.equal(solvedGhostLvl.solvable, true, `${ghostLevel.id} must be solvable`);
      let curState = core.state.createGameState(ghostLevel);
      let revealedKeys = [];
      for (const mv of solvedGhostLvl.solutionMoves) {
        const blk = curState.blocks.find((b) => b.id === mv.blockId);
        ctx.assert.assert(Boolean(blk), `Block ${mv.blockId} must exist in ${ghostLevel.id}`);
        await session.dragBoardCells(blk.cell, mv.to, { steps: 8, stepDelayMs: 12 });
        const applied = core.state.applyMove(curState, mv.blockId, mv.to);
        ctx.assert.equal(applied.validation.valid, true, `${ghostLevel.id} solver move must be valid`);
        curState = applied.state;
        ctx.assert.equal((await readGameAttrs(session)).steps, String(curState.steps));
        if (applied.moveRecord?.revealedGhosts && applied.moveRecord.revealedGhosts.length > 0) {
          revealedKeys = applied.moveRecord.revealedGhosts.map((c) => core.geometry.cellKey(c));
          break;
        }
      }
      ctx.assert.assert(revealedKeys.length > 0, `${ghostLevel.id} solution must reveal at least one ghost cell`);
      const save = await readSaveFromSession(ctx, session);
      if (!curState.won) {
        ctx.assert.assert(save.activeLevel && Array.isArray(save.activeLevel.revealedGhosts), 'Expected activeLevel.revealedGhosts in save');
        ctx.assert.includesAll(save.activeLevel.revealedGhosts, revealedKeys);
      }
      assertNoRuntimeErrors(ctx, session, 'T3-PW-47');
    } finally {
      await session?.close();
    }
  },
});

defineTest({
  id: 'T3-PW-48',
  tier: 3,
  features: ['F33', 'F36', 'F37'],
  title: 'Live browser yarn rendering, morning/night BGM ducking & tactile haptic/SFX settings linkage',
  tags: ['browser', 'yarn', 'audio', 'haptics'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');
    const l17 = levels.getLevelById('L17');

    let session;
    const failedM4aUrls = [];
    try {
      session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: makeSeedSave({ hasSeenIntro: true, highestUnlockedLevel: 20 }),
        },
      });
      if (typeof session.page.on === 'function') {
        session.page.on('response', (resp) => {
          if (resp.status() >= 400 && /\.m4a(?:\?|$)/i.test(resp.url())) {
            failedM4aUrls.push(`${resp.status()} ${resp.url()}`);
          }
        });
      }

      const readAudioSnapshot = () =>
        session.page.evaluate(() => {
          const audioSrcs = [...document.querySelectorAll('audio')]
            .map((a) => a.currentSrc || a.src || '')
            .filter(Boolean);
          return {
            state: window.__cbjAudioState ?? null,
            audioSrcs,
          };
        });

      const extractBgmId = (snap) => {
        const st = snap?.state;
        const key = st?.bgmKey ?? st?.currentBgm ?? st?.track ?? st?.bgm ?? '';
        if (typeof key === 'string' && key.length > 0) return key;
        return (snap?.audioSrcs || []).join(' ');
      };

      await session.waitScreen('main', 10_000);
      const mainAudio = await readAudioSnapshot();
      ctx.assert.assert(
        mainAudio.state && typeof mainAudio.state.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain on Main screen, got ${JSON.stringify(mainAudio)}`,
      );
      ctx.assert.near(mainAudio.state.bgmGain, 1.0, 0.05, 'Main screen BGM gain must be ~1.0');
      ctx.assert.match(extractBgmId(mainAudio), /morning/i, 'Main screen must route bgm_morning');

      // Verify SFX toggle linkage on Settings before re-enabling
      await clickFirstMatch(
        ctx,
        session,
        ['[data-nav="settings"]', '[data-main-btn="settings"]', '[data-action="settings"]'],
        ['设置'],
        'Settings button',
      );
      await session.waitScreen('settings', 5_000);
      await clickFirstMatch(
        ctx,
        session,
        ['[data-setting-toggle="sfxEnabled"]', '[data-setting-toggle="sfx"]', '[data-toggle="sfx"]'],
        ['音效'],
        'SFX toggle off',
      );
      const sfxOffSave = await readSaveFromSession(ctx, session);
      ctx.assert.equal(sfxOffSave.settings.sfxEnabled, false, 'SFX toggle must update save.settings.sfxEnabled');
      const sfxOffAudio = await readAudioSnapshot();
      if (typeof sfxOffAudio.state?.sfxEnabled === 'boolean') {
        ctx.assert.equal(sfxOffAudio.state.sfxEnabled, false, 'Audio state must reflect sfxEnabled=false');
      }
      await clickFirstMatch(
        ctx,
        session,
        ['[data-setting-toggle="sfxEnabled"]', '[data-setting-toggle="sfx"]', '[data-toggle="sfx"]'],
        ['音效'],
        'SFX toggle back on',
      );
      await clickFirstMatch(
        ctx,
        session,
        ['[data-action="close"]', '[data-nav="back"]', '[data-settings-btn="close"]', '[data-btn="close"]'],
        ['返回', '关闭'],
        'Close settings',
      );

      // Ch1 L01: yarn canvas + -6dB ducked morning BGM + 20ms haptic on wall reject
      await openLevelFromMain(ctx, session, l01);
      const c1 = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(c1.nonUniformPixels, true);

      const l01Audio = await readAudioSnapshot();
      ctx.assert.assert(
        l01Audio.state && typeof l01Audio.state.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain inside L01, got ${JSON.stringify(l01Audio)}`,
      );
      ctx.assert.near(l01Audio.state.bgmGain, theme.MOTION.bgmDuckGain, 0.05, 'In-level L01 BGM must duck -6dB');
      ctx.assert.match(extractBgmId(l01Audio), /morning/i, 'Ch1 L01 must keep bgm_morning');

      await session.page.evaluate(() => {
        window.__cbjVibrateCalls = [];
        Object.defineProperty(navigator, 'vibrate', {
          configurable: true,
          value: (pattern) => {
            window.__cbjVibrateCalls.push(pattern);
            return true;
          },
        });
      });
      await session.dragBoardCells([0, 0], [0, 1], { steps: 6, stepDelayMs: 12 });
      await new Promise((r) => setTimeout(r, 150));
      const vibrateCalls = await session.page.evaluate(() => window.__cbjVibrateCalls.slice());
      ctx.assert.assert(
        vibrateCalls.includes(theme.MOTION.hapticLightMs),
        `Expected 20ms haptic on L01 wall reject, got ${JSON.stringify(vibrateCalls)}`,
      );

      // Quit to Ch3 L17 -> verify switch to bgm_night + -6dB ducking + yarn canvas
      await session.clickHud('pause');
      await session.waitScreen('pause', 5_000);
      await clickFirstMatch(ctx, session, ['[data-pause-btn="quit"]', '[data-action="quit"]'], ['返回列表', '退出'], 'Quit');
      await session.waitScreen('level-select', 5_000);
      await clickFirstMatch(ctx, session, ['[data-chapter-tab="3"]', '[data-chapter="3"]'], ['Ⅲ'], 'Ch3 tab');
      await clickFirstMatch(ctx, session, ['[data-level-node="L17"]', '[data-level="L17"]'], [l17.name, 'L17', '17'], 'L17 node');
      await session.waitScreen('game', 10_000);

      const c3 = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(c3.nonUniformPixels, true);

      const l17Audio = await readAudioSnapshot();
      ctx.assert.assert(
        l17Audio.state && typeof l17Audio.state.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain inside L17, got ${JSON.stringify(l17Audio)}`,
      );
      ctx.assert.near(l17Audio.state.bgmGain, theme.MOTION.bgmDuckGain, 0.05, 'In-level L17 BGM must duck -6dB');
      ctx.assert.match(extractBgmId(l17Audio), /night/i, 'Ch3 L17 must switch BGM to bgm_night');

      ctx.assert.deepEqual(failedM4aUrls, [], `Failed .m4a requests: ${failedM4aUrls.join(', ')}`);
      assertNoRuntimeErrors(ctx, session, 'T3-PW-48');
    } finally {
      await session?.close();
    }
  },
});
