import fs from 'node:fs';
import path from 'node:path';
import { defineTest } from '../../helpers/registry.mjs';

function readPngDimensions(absPath) {
  const buf = fs.readFileSync(absPath);
  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < pngMagic.length; i += 1) {
    if (buf[i] !== pngMagic[i]) {
      throw new Error(`Invalid PNG signature in ${absPath}`);
    }
  }
  const ihdr = buf.subarray(12, 16).toString('ascii');
  if (ihdr !== 'IHDR') {
    throw new Error(`Expected IHDR chunk in ${absPath}, got ${ihdr}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function makeSaveData({
  hasSeenIntro = true,
  highestUnlockedLevel = 1,
  levels = {},
  dailyCompletedDates = [],
  tutorialsSeen = {},
} = {}) {
  return {
    version: 1,
    hasSeenIntro,
    highestUnlockedLevel,
    levels,
    dailyCompletedDates,
    tutorialsSeen,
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

async function clickScreenElementByText(session, screenName, patternSource, description) {
  const clicked = await session.page.evaluate(
    ({ screen, src }) => {
      const re = new RegExp(src);
      const root = document.querySelector(`[data-screen="${screen}"]`);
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
    },
    { screen: screenName, src: patternSource },
  );
  if (!clicked) {
    throw new Error(`Could not find visible clickable element for ${description} on [data-screen="${screenName}"]`);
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
// F18: 5 Chapters / 40 Levels (L01-L40) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F18-01',
  tier: 1,
  features: ['F18'],
  title: 'Campaign defines 5 chapters and 40 levels L01-L40 with exact per-chapter counts [8,8,10,8,6]',
  tags: ['core', 'levels'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CHAPTERS.length, 5);
    ctx.assert.equal(levels.CAMPAIGN_LEVELS.length, 40);

    const expectedCounts = [8, 8, 10, 8, 6];
    for (let i = 0; i < levels.CHAPTERS.length; i += 1) {
      const ch = levels.CHAPTERS[i];
      ctx.assert.equal(ch.id, i + 1);
      ctx.assert.equal(ch.levelCount, expectedCounts[i]);
      const chLevels = levels.getChapterLevels(ch.id);
      ctx.assert.equal(chLevels.length, expectedCounts[i]);
      ctx.assert.deepEqual(
        chLevels.map((l) => l.id),
        [...ch.levelIds],
      );
    }

    for (let i = 0; i < 40; i += 1) {
      const expectedId = `L${String(i + 1).padStart(2, '0')}`;
      const lvl = levels.CAMPAIGN_LEVELS[i];
      ctx.assert.equal(lvl.id, expectedId);
      ctx.assert.equal(lvl.index, i + 1);
      ctx.assert.equal(levels.getLevelById(expectedId), lvl);
    }
  },
});

defineTest({
  id: 'T1-F18-02',
  tier: 1,
  features: ['F18'],
  title: 'Chapter 1 (L01-L08) is pure untangle and Chapter 2 (L09-L16) is pure ant-carry',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    const ch1 = levels.getChapterLevels(1);
    ctx.assert.equal(ch1.length, 8);
    for (const lvl of ch1) {
      ctx.assert.equal(lvl.slots.length, 0, `${lvl.id} should have no slots`);
      ctx.assert.assert(lvl.threads.length >= 1, `${lvl.id} should have >=1 thread`);
      const s0 = core.createGameState(lvl, 100);
      ctx.assert.assert(s0.knots.length >= 1, `${lvl.id} should start with >=1 knot`);
      ctx.assert.equal(s0.won, false, `${lvl.id} should not start won`);
    }

    const ch2 = levels.getChapterLevels(2);
    ctx.assert.equal(ch2.length, 8);
    for (const lvl of ch2) {
      ctx.assert.equal(lvl.threads.length, 0, `${lvl.id} should have no threads`);
      ctx.assert.assert(lvl.slots.length >= 1, `${lvl.id} should have >=1 slot`);
      const s0 = core.createGameState(lvl, 100);
      ctx.assert.equal(s0.won, false, `${lvl.id} should not start won`);
    }
  },
});

defineTest({
  id: 'T1-F18-03',
  tier: 1,
  features: ['F18'],
  title: 'Chapters 3-5 progressively introduce pre-placed blocks, anchors, linked, oneway, relay, and ghosts',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    const l21 = levels.getLevelById('L21');
    ctx.assert.equal(l21.blocks.filter((b) => b.placed === true).length, 2);
    const s21 = core.createGameState(l21, 100);
    ctx.assert.equal(s21.slots.filter((sl) => sl.filled).length, 2);

    const ch3 = levels.getChapterLevels(3);
    ctx.assert.assert(
      ch3.some((l) => l.blocks.some((b) => b.type === 'anchor')),
      'Chapter 3 should contain anchor blocks',
    );

    const ch4 = levels.getChapterLevels(4);
    ctx.assert.assert(
      ch4.some((l) => l.blocks.some((b) => b.type === 'linked')),
      'Chapter 4 should contain linked blocks',
    );
    ctx.assert.assert(
      ch4.some((l) => (l.oneways || []).length > 0),
      'Chapter 4 should contain oneway cells',
    );
    ctx.assert.assert(
      ch4.some((l) => (l.relays || []).length > 0),
      'Chapter 4 should contain relay cells',
    );

    const ch5 = levels.getChapterLevels(5);
    ctx.assert.assert(
      ch5.every((l) => (l.ghosts || []).length > 0),
      'All Chapter 5 levels should include ghost cells',
    );
    for (const lvl of ch5) {
      const wallKeys = new Set(lvl.walls.map((w) => `${w[0]},${w[1]}`));
      for (const g of lvl.ghosts || []) {
        ctx.assert.assert(
          wallKeys.has(`${g[0]},${g[1]}`),
          `${lvl.id} ghost [${g[0]},${g[1]}] should also be listed in walls`,
        );
      }
    }
  },
});

defineTest({
  id: 'T1-F18-04',
  tier: 1,
  features: ['F18'],
  title: 'Confidence recovery levels L26 and L38 are flagged isRecovery with lower par than neighbors',
  tags: ['core', 'levels'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const l25 = levels.getLevelById('L25');
    const l26 = levels.getLevelById('L26');
    const l37 = levels.getLevelById('L37');
    const l38 = levels.getLevelById('L38');

    ctx.assert.equal(l26.isRecovery, true);
    ctx.assert.equal(l26.name, '交织');
    ctx.assert.assert(Number.isInteger(l26.par) && l26.par >= 1, `Expected L26 par >= 1, got ${l26.par}`);
    ctx.assert.assert(l26.par < l25.par, `Expected L26 par (${l26.par}) < L25 par (${l25.par})`);

    ctx.assert.equal(l38.isRecovery, true);
    ctx.assert.equal(l38.name, '逆序');
    ctx.assert.assert(Number.isInteger(l38.par) && l38.par >= 1, `Expected L38 par >= 1, got ${l38.par}`);
    ctx.assert.assert(l38.par < l37.par, `Expected L38 par (${l38.par}) < L37 par (${l37.par})`);
  },
});

defineTest({
  id: 'T1-F18-05',
  tier: 1,
  features: ['F18'],
  title: 'All 40 campaign JSONs and .meta files reside in proper boot/chapters bundles with valid metadata',
  tags: ['inspector', 'levels'],
  async run(ctx) {
    for (let i = 1; i <= 40; i += 1) {
      const id = `L${String(i).padStart(2, '0')}`;
      const dir = i <= 8 ? 'assets/boot/levels' : 'assets/chapters/levels';
      const jsonPath = `${dir}/${id}.json`;
      const metaPath = `${jsonPath}.meta`;

      ctx.assert.equal(ctx.inspector.fileExists(jsonPath, { type: 'file' }), true, `Missing ${jsonPath}`);
      ctx.assert.equal(ctx.inspector.fileExists(metaPath, { type: 'file' }), true, `Missing ${metaPath}`);

      const data = ctx.inspector.readJson(jsonPath);
      ctx.assert.equal(data.id, id);
      ctx.assert.equal(data.index, i);
      const expectedChapter = i <= 8 ? 1 : i <= 16 ? 2 : i <= 26 ? 3 : i <= 34 ? 4 : 5;
      ctx.assert.equal(data.chapter, expectedChapter);
    }
  },
});

// ============================================================================
// F19: Detailed Reference Levels (L04, L22, L30) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F19-01',
  tier: 1,
  features: ['F19'],
  title: 'L04「拉住」matches 4x4 geometry, 2 initial knots, all strands locked, and par=4 solver optimum',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');

    ctx.assert.equal(l04.name, '拉住');
    ctx.assert.deepEqual(l04.size, [4, 4]);
    ctx.assert.equal(l04.par, 4);
    ctx.assert.equal(l04.slots.length, 0);
    ctx.assert.equal(l04.blocks.length, 3);
    ctx.assert.deepEqual(
      l04.blocks.map((b) => [b.id, b.cell]),
      [
        ['b_pink', [0, 0]],
        ['b_butter', [3, 1]],
        ['b_mint', [3, 3]],
      ],
    );
    ctx.assert.deepEqual(l04.walls, [
      [1, 0],
      [1, 1],
      [2, 2],
      [2, 3],
    ]);

    const s0 = core.createGameState(l04, 100);
    ctx.assert.equal(s0.knots.length, 2);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');

    const res = core.solveLevel(l04);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.initialDeadlocked, false);
    ctx.assert.equal(res.optimalSteps, 4);
    ctx.assert.equal(core.calculateStars(res.optimalSteps, l04.par), 3);
  },
});

defineTest({
  id: 'T1-F19-02',
  tier: 1,
  features: ['F19'],
  title: 'L04「拉住」certified 4-step solution replay untangles t1 & t2 and respects wall [1,1]',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');

    const s0 = core.createGameState(l04, 100);
    // [1,1] is an explicit wall in L04.json
    const wallCheck = core.validateMove(s0, 'b_butter', [1, 1]);
    ctx.assert.equal(wallCheck.valid, false);
    ctx.assert.equal(wallCheck.reason, 'wall_blocked');
    ctx.assert.deepEqual(wallCheck.blockedCell, [1, 1]);

    const solved = core.solveLevel(l04);
    ctx.assert.equal(solved.optimalSteps, 4);
    ctx.assert.equal(solved.solutionMoves.length, 4);

    let state = s0;
    for (const move of solved.solutionMoves) {
      const stepRes = core.applyMove(state, move.blockId, move.to);
      ctx.assert.equal(stepRes.validation.valid, true, `Move ${move.blockId}->${JSON.stringify(move.to)} failed`);
      state = stepRes.state;
    }

    ctx.assert.equal(state.knots.length, 0);
    ctx.assert.equal(state.strands.t1, 'free');
    ctx.assert.equal(state.strands.t2, 'free');
    ctx.assert.equal(state.won, true);
    ctx.assert.equal(state.steps, 4);
    ctx.assert.equal(core.calculateStars(state.steps, l04.par), 3);
  },
});

defineTest({
  id: 'T1-F19-03',
  tier: 1,
  features: ['F19'],
  title: 'L22「蝶翼」matches 5x5 layout, anchor at [2,2], 3 colored slots, and 7-step optimal replay',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l22 = levels.getLevelById('L22');

    ctx.assert.equal(l22.name, '蝶翼');
    ctx.assert.deepEqual(l22.size, [5, 5]);
    ctx.assert.equal(l22.par, 7);

    const anchor = l22.blocks.find((b) => b.id === 'b_anchor');
    ctx.assert.equal(anchor.type, 'anchor');
    ctx.assert.deepEqual(anchor.cell, [2, 2]);
    ctx.assert.equal(l22.slots.length, 3);
    ctx.assert.deepEqual(
      l22.slots.map((s) => s.cell),
      [
        [4, 3],
        [4, 4],
        [3, 4],
      ],
    );

    const s0 = core.createGameState(l22, 100);
    ctx.assert.assert(s0.knots.length >= 1, 'L22 should start with >=1 knot');
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');

    const res = core.solveLevel(l22);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.optimalSteps, 7);

    let state = s0;
    for (const move of res.solutionMoves) {
      const stepRes = core.applyMove(state, move.blockId, move.to);
      ctx.assert.equal(stepRes.validation.valid, true);
      state = stepRes.state;
    }
    ctx.assert.equal(state.won, true);
    ctx.assert.equal(state.steps, 7);
    ctx.assert.assert(state.slots.every((sl) => sl.filled));
  },
});

defineTest({
  id: 'T1-F19-04',
  tier: 1,
  features: ['F19'],
  title: 'L30「联动」matches 6x6 layout, 2 linked pairs, double+single threads, and 9-step optimal replay',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l30 = levels.getLevelById('L30');

    ctx.assert.equal(l30.name, '联动');
    ctx.assert.deepEqual(l30.size, [6, 6]);
    ctx.assert.equal(l30.par, 9);
    ctx.assert.assert(l30.blocks.every((b) => b.type === 'linked'));
    const groups = new Set(l30.blocks.map((b) => b.linkGroup));
    ctx.assert.deepEqual([...groups].sort(), ['pair_a', 'pair_b']);

    ctx.assert.equal(l30.threads[0].style, 'double');
    ctx.assert.equal(l30.threads[1].style, 'single');

    const s0 = core.createGameState(l30, 100);
    ctx.assert.equal(s0.knots.length, 2);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');

    const res = core.solveLevel(l30);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.optimalSteps, 9);

    let state = s0;
    for (const move of res.solutionMoves) {
      const stepRes = core.applyMove(state, move.blockId, move.to);
      ctx.assert.equal(stepRes.validation.valid, true);
      state = stepRes.state;
    }
    ctx.assert.equal(state.won, true);
    ctx.assert.equal(state.steps, 9);
    ctx.assert.assert(state.slots.every((sl) => sl.filled));
  },
});

defineTest({
  id: 'T1-F19-05',
  tier: 1,
  features: ['F19'],
  title: 'L04, L22, and L30 tolerate +2 redundant steps for 3-star threshold and drop to 2 stars at +3',
  tags: ['core', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (const id of ['L04', 'L22', 'L30']) {
      const lvl = levels.getLevelById(id);
      ctx.assert.equal(core.calculateStars(lvl.par, lvl.par), 3);
      ctx.assert.equal(core.calculateStars(lvl.par + 2, lvl.par), 3);
      ctx.assert.equal(core.calculateStars(lvl.par + 3, lvl.par), 2);
    }
  },
});

// ============================================================================
// F20: Embedded Tutorials (L01, L02, L09 + L04) — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F20-01',
  tier: 1,
  features: ['F20'],
  title: 'Embedded tutorial flags exist exclusively on L01, L02, L04, and L09',
  tags: ['core', 'tutorial'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const expected = new Map([
      ['L01', 'L01'],
      ['L02', 'L02'],
      ['L04', 'L04'],
      ['L09', 'L09'],
    ]);

    for (const lvl of levels.CAMPAIGN_LEVELS) {
      ctx.assert.equal(lvl.tutorial, expected.get(lvl.id), `Unexpected tutorial field on ${lvl.id}`);
    }
  },
});

defineTest({
  id: 'T1-F20-02',
  tier: 1,
  features: ['F20'],
  title: 'Tutorial motion constants and 96x96 finger_hint.png asset match GDD specification',
  tags: ['core', 'inspector', 'tutorial'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.MOTION.tutorialKnotZoomScale, 1.15);
    ctx.assert.equal(theme.MOTION.tutorialKnotZoomSec, 0.4);
    ctx.assert.equal(theme.MOTION.tutorialAntDemoSec, 0.6);

    const relPng = 'assets/boot/textures/finger_hint.png';
    const relMeta = `${relPng}.meta`;
    ctx.assert.equal(ctx.inspector.fileExists(relPng, { type: 'file' }), true);
    ctx.assert.equal(ctx.inspector.fileExists(relMeta, { type: 'file' }), true);

    const dims = readPngDimensions(path.join(ctx.inspector.rootDir, relPng));
    ctx.assert.equal(dims.width, 96);
    ctx.assert.equal(dims.height, 96);

    const meta = ctx.inspector.readJson(relMeta);
    ctx.assert.equal(meta.subMetas.f9941.userData.width, 96);
    ctx.assert.equal(meta.subMetas.f9941.userData.height, 96);
  },
});

defineTest({
  id: 'T1-F20-03',
  tier: 1,
  features: ['F20'],
  title: 'L01 first launch displays finger-swipe tutorial overlay and dismisses after first valid block drag',
  tags: ['browser', 'tutorial'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L01');

      const hasTutorialBefore = await session.page.evaluate(() => {
        const tut = document.querySelector('[data-tutorial], [class*="tutorial"]');
        if (tut) {
          const r = tut.getBoundingClientRect();
          const st = window.getComputedStyle(tut);
          if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
            return true;
          }
        }
        return /拖|滑|松|手指/.test(document.body.innerText || '');
      });
      ctx.assert.equal(hasTutorialBefore, true, 'Expected L01 tutorial overlay to be visible on first launch');

      // Certified L01 first move from solveLevel(L01): b_pink [0,0] -> [1,0]
      await session.dragBoardCells([0, 0], [1, 0]);
      const steps = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(steps, '1');

      const saved = await session.readLocalStorage(['cbj_save_v1']);
      const save = saved.cbj_save_v1 ? JSON.parse(saved.cbj_save_v1) : null;
      ctx.assert.assert(save && save.tutorialsSeen && save.tutorialsSeen.L01 === true, 'Expected L01 tutorial flag saved');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F20-04',
  tier: 1,
  features: ['F20'],
  title: 'L02 displays red-knot zoom tutorial caption and shows active knot count',
  tags: ['browser', 'tutorial'],
  async run(ctx) {
    const save = makeSaveData({
      hasSeenIntro: true,
      highestUnlockedLevel: 2,
      levels: { L01: { completed: true, bestStars: 3, bestSteps: 2 } },
      tutorialsSeen: { L01: true },
    });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');
      await clickScreenElementByText(session, 'main', '继续|第\\s*2\\s*关', 'primary CTA for L02');
      await session.waitScreen('game');

      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L02');
      const knots = Number(await readAttr(session, '[data-knot-count]', 'data-knot-count'));
      ctx.assert.assert(knots >= 1, `Expected L02 to start with >=1 knot, got ${knots}`);

      const hasKnotTutorial = await session.page.evaluate(() => {
        const tut = document.querySelector('[data-tutorial], [class*="tutorial"]');
        const text = (tut ? tut.textContent : '') || document.body.innerText || '';
        return /红结|缠|交叉|毛线/.test(text);
      });
      ctx.assert.equal(hasKnotTutorial, true, 'Expected L02 red-knot tutorial caption');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F20-05',
  tier: 1,
  features: ['F20'],
  title: 'L09 displays ant-carry demonstration tutorial on Ch2 entry and accepts slot drag',
  tags: ['browser', 'tutorial'],
  async run(ctx) {
    const levelsCompleted = {};
    for (let i = 1; i <= 8; i += 1) {
      levelsCompleted[`L${String(i).padStart(2, '0')}`] = { completed: true, bestStars: 3, bestSteps: 4 };
    }
    const save = makeSaveData({
      hasSeenIntro: true,
      highestUnlockedLevel: 9,
      levels: levelsCompleted,
      tutorialsSeen: { L01: true, L02: true, L04: true },
    });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');
      await clickScreenElementByText(session, 'main', '继续|第\\s*9\\s*关', 'primary CTA for L09');
      await session.waitScreen('game');

      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L09');

      const hasAntTutorial = await session.page.evaluate(() => {
        const tut = document.querySelector('[data-tutorial], [class*="tutorial"]');
        const text = (tut ? tut.textContent : '') || document.body.innerText || '';
        return /蚂蚁|凹槽|归位|搬/.test(text);
      });
      ctx.assert.equal(hasAntTutorial, true, 'Expected L09 ant-carry tutorial prompt');

      // In L09, b_pink [0,1] -> s_pink [3,1]
      await session.dragBoardCells([0, 1], [3, 1]);
      const placedCount = await readAttr(session, '[data-placed-count]', 'data-placed-count');
      ctx.assert.equal(placedCount, '1');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F21: Daily Puzzle Mode — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F21-01',
  tier: 1,
  features: ['F21'],
  title: 'DAILY_PUZZLES provides 14 distinct chapter=0 puzzles and cycles deterministically across local dates',
  tags: ['core', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.assert(levels.DAILY_PUZZLES.length >= 14);

    const seenDailyIds = new Set();
    for (const d of levels.DAILY_PUZZLES) {
      ctx.assert.equal(d.chapter, 0);
      seenDailyIds.add(d.id);
    }
    ctx.assert.equal(seenDailyIds.size, levels.DAILY_PUZZLES.length);

    const picked = new Set();
    for (let day = 1; day <= 14; day += 1) {
      const key = `2026-11-${String(day).padStart(2, '0')}`;
      picked.add(levels.selectDailyPuzzle(key).id);
    }
    ctx.assert.equal(picked.size, 14);

    const p1 = levels.selectDailyPuzzle('2026-11-27');
    const p2 = levels.selectDailyPuzzle('2026-11-27');
    ctx.assert.equal(p1.id, p2.id);
  },
});

defineTest({
  id: 'T1-F21-02',
  tier: 1,
  features: ['F21'],
  title: 'formatLocalDateKey, parseLocalDateKey, and getDayIndexFromDateKey handle local YYYY-MM-DD keys',
  tags: ['core', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const d = new Date(2026, 10, 27, 23, 59, 0);
    ctx.assert.equal(levels.formatLocalDateKey(d), '2026-11-27');
    ctx.assert.deepEqual(levels.parseLocalDateKey('2026-11-27'), {
      year: 2026,
      month: 11,
      day: 27,
    });
    ctx.assert.equal(levels.parseLocalDateKey('2026-02-30'), null);
    ctx.assert.equal(levels.parseLocalDateKey('not-a-date'), null);

    const diff =
      levels.getDayIndexFromDateKey('2026-11-28') -
      levels.getDayIndexFromDateKey('2026-11-27');
    ctx.assert.equal(diff, 1);
  },
});

defineTest({
  id: 'T1-F21-03',
  tier: 1,
  features: ['F21'],
  title: 'Recording daily puzzle completion persists dailyCompletedDates without altering highestUnlockedLevel',
  tags: ['core', 'daily', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const store = new core.SaveStorage(core.createMemoryStorage());
    const data = store.load();
    ctx.assert.equal(data.highestUnlockedLevel, 1);

    data.dailyCompletedDates.push('2026-11-27');
    data.levels.D01 = { completed: true, bestStars: 3, bestSteps: 5 };
    ctx.assert.equal(store.save(data), true);

    const reloaded = store.load();
    ctx.assert.includesAll(reloaded.dailyCompletedDates, ['2026-11-27']);
    ctx.assert.equal(reloaded.levels.D01.completed, true);
    ctx.assert.equal(reloaded.highestUnlockedLevel, 1);
  },
});

defineTest({
  id: 'T1-F21-04',
  tier: 1,
  features: ['F21'],
  title: 'Daily entry displays unread badge when today is incomplete and launches deterministic daily puzzle',
  tags: ['browser', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const expectedDaily = levels.selectDailyPuzzle('2026-11-27');
    const save = makeSaveData({ hasSeenIntro: true, highestUnlockedLevel: 1 });

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: '2026-11-27T10:00:00',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');

      const hasRedDot = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="main"]');
        if (!root) return false;
        const dot = root.querySelector('[data-daily-dot], [data-unread], [class*="dot"], [class*="badge"]');
        if (!dot) return false;
        const st = window.getComputedStyle(dot);
        return st.display !== 'none' && st.visibility !== 'hidden';
      });
      ctx.assert.equal(hasRedDot, true, 'Expected unread daily indicator when today is incomplete');

      await clickScreenElementByText(session, 'main', '每日', 'Daily puzzle button');
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, expectedDaily.id);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F21-05',
  tier: 1,
  features: ['F21'],
  title: 'Completing daily puzzle marks today complete in localStorage and clears unread badge',
  tags: ['browser', 'daily'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const dailyLvl = levels.selectDailyPuzzle('2026-11-27');
    const solved = core.solveLevel(dailyLvl);
    ctx.assert.equal(solved.solvable, true);

    const save = makeSaveData({ hasSeenIntro: true, highestUnlockedLevel: 1 });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: '2026-11-27T10:00:00',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');
      await clickScreenElementByText(session, 'main', '每日', 'Daily puzzle button');
      await session.waitScreen('game');

      const blockPos = new Map(dailyLvl.blocks.map((b) => [b.id, [...b.cell]]));
      for (const move of solved.solutionMoves) {
        const from = blockPos.get(move.blockId);
        await session.dragBoardCells(from, move.to);
        blockPos.set(move.blockId, [...move.to]);
      }

      await session.waitScreen('result');
      const stored = await session.readLocalStorage(['cbj_save_v1']);
      const save = stored.cbj_save_v1 ? JSON.parse(stored.cbj_save_v1) : null;
      ctx.assert.assert(save && Array.isArray(save.dailyCompletedDates), 'Expected dailyCompletedDates in cbj_save_v1');
      ctx.assert.includesAll(save.dailyCompletedDates, ['2026-11-27']);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F22: 5 Chapter Tapestries & Shard Progression — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F22-01',
  tier: 1,
  features: ['F22'],
  title: 'CHAPTERS defines 5 tapestries matching GDD names and 40 total shards (8+8+10+8+6)',
  tags: ['core', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const expected = [
      { id: 1, tapestryId: 'daisy', tapestryName: '小雏菊', shardCount: 8 },
      { id: 2, tapestryId: 'strawberry', tapestryName: '小草莓', shardCount: 8 },
      { id: 3, tapestryId: 'butterfly', tapestryName: '蝴蝶', shardCount: 10 },
      { id: 4, tapestryId: 'starry', tapestryName: '星空', shardCount: 8 },
      { id: 5, tapestryId: 'forest_nest', tapestryName: '林间小窝', shardCount: 6 },
    ];

    ctx.assert.equal(levels.CHAPTERS.length, 5);
    let totalShards = 0;
    for (let i = 0; i < expected.length; i += 1) {
      const ch = levels.CHAPTERS[i];
      ctx.assert.equal(ch.id, expected[i].id);
      ctx.assert.equal(ch.tapestryId, expected[i].tapestryId);
      ctx.assert.equal(ch.tapestryName, expected[i].tapestryName);
      ctx.assert.equal(ch.shardCount, expected[i].shardCount);
      totalShards += ch.shardCount;
    }
    ctx.assert.equal(totalShards, 40);
  },
});

defineTest({
  id: 'T1-F22-02',
  tier: 1,
  features: ['F22'],
  title: 'getChapterShardProgress computes partial and full shard lighting across array, Set, and map inputs',
  tags: ['core', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    const p1 = levels.getChapterShardProgress(1, ['L01', 'L02', 'L03']);
    ctx.assert.deepEqual(p1, {
      chapterId: 1,
      tapestryId: 'daisy',
      tapestryName: '小雏菊',
      lit: 3,
      total: 8,
      ratio: 3 / 8,
      completed: false,
    });

    const p5 = levels.getChapterShardProgress(
      5,
      new Set(['L35', 'L36', 'L37', 'L38', 'L39', 'L40']),
    );
    ctx.assert.deepEqual(p5, {
      chapterId: 5,
      tapestryId: 'forest_nest',
      tapestryName: '林间小窝',
      lit: 6,
      total: 6,
      ratio: 1,
      completed: true,
    });

    const pMap = levels.getChapterShardProgress(1, {
      L01: { completed: true },
      L02: { completed: false },
    });
    ctx.assert.equal(pMap.lit, 1);
    ctx.assert.equal(pMap.completed, false);
  },
});

defineTest({
  id: 'T1-F22-03',
  tier: 1,
  features: ['F22'],
  title: 'All 5 tapestry 512x512 PNGs and gallery subpackage .meta exist in assets/gallery',
  tags: ['inspector', 'tapestry'],
  async run(ctx) {
    const galleryMeta = ctx.inspector.readJson('assets/gallery.meta');
    ctx.assert.equal(galleryMeta.userData.isBundle, true);
    ctx.assert.equal(galleryMeta.userData.bundleName, 'gallery');
    ctx.assert.equal(galleryMeta.userData.compressionType.wechatgame, 'subpackage');
    ctx.assert.equal(galleryMeta.userData.compressionType['bytedance-mini-game'], 'subpackage');

    const files = [
      'tapestry_ch1_daisy.png',
      'tapestry_ch2_strawberry.png',
      'tapestry_ch3_butterfly.png',
      'tapestry_ch4_starry.png',
      'tapestry_ch5_forest_nest.png',
    ];
    for (const file of files) {
      const rel = `assets/gallery/tapestries/${file}`;
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
      const dims = readPngDimensions(path.join(ctx.inspector.rootDir, rel));
      ctx.assert.equal(dims.width, 512, `Expected 512px width for ${file}`);
      ctx.assert.equal(dims.height, 512, `Expected 512px height for ${file}`);
    }
  },
});

defineTest({
  id: 'T1-F22-04',
  tier: 1,
  features: ['F22'],
  title: 'Main screen tapestry preview reflects chapter shard completion ratio from saved progress',
  tags: ['browser', 'tapestry'],
  async run(ctx) {
    const save = makeSaveData({
      hasSeenIntro: true,
      highestUnlockedLevel: 5,
      levels: {
        L01: { completed: true, bestStars: 3, bestSteps: 2 },
        L02: { completed: true, bestStars: 3, bestSteps: 3 },
        L03: { completed: true, bestStars: 3, bestSteps: 4 },
        L04: { completed: true, bestStars: 3, bestSteps: 4 },
      },
      tutorialsSeen: { L01: true, L02: true, L04: true },
    });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');
      const mainText = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="main"]');
        return el ? el.textContent || '' : '';
      });
      ctx.assert.includesAll(mainText, ['小雏菊']);
      ctx.assert.match(mainText, /50%|4\s*\/\s*8/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F22-05',
  tier: 1,
  features: ['F22'],
  title: 'Completing L01 displays shard gain on Victory panel and marks level complete',
  tags: ['browser', 'tapestry'],
  async run(ctx) {
    const save = makeSaveData({ hasSeenIntro: true, highestUnlockedLevel: 1 });
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: save },
    });
    try {
      await session.waitScreen('main');
      await clickScreenElementByText(session, 'main', '继续|第\\s*1\\s*关', 'primary CTA for L01');
      await session.waitScreen('game');

      // Certified L01 solution: b_pink [0,0] -> [1,0] -> [1,2]
      await session.dragBoardCells([0, 0], [1, 0]);
      await session.dragBoardCells([1, 0], [1, 2]);
      await session.waitScreen('result');

      const resultText = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="result"]');
        return el ? el.textContent || '' : '';
      });
      ctx.assert.includesAll(resultText, ['织画碎片', '+1']);

      const stored = await session.readLocalStorage(['cbj_save_v1']);
      const save = stored.cbj_save_v1 ? JSON.parse(stored.cbj_save_v1) : null;
      ctx.assert.equal(save?.levels?.L01?.completed, true);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F23: Built-in Level Solver & Deadlock Verifier — 5 tests
// ============================================================================

defineTest({
  id: 'T1-F23-01',
  tier: 1,
  features: ['F23'],
  title: 'Built-in solver certifies Chapters 1-2 (L01-L16) have 0 deadlocks and optimalSteps === par',
  tags: ['core', 'solver'],
  timeoutMs: 25000,
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (let i = 1; i <= 16; i += 1) {
      const id = `L${String(i).padStart(2, '0')}`;
      const lvl = levels.getLevelById(id);
      const res = core.solveLevel(lvl);
      ctx.assert.equal(res.initialDeadlocked, false, `${id} should not start deadlocked`);
      ctx.assert.equal(res.timedOut, false, `${id} solver timed out`);
      ctx.assert.equal(res.solvable, true, `${id} must be solvable`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${id} optimalSteps mismatch`);
      ctx.assert.equal(core.calculateStars(res.optimalSteps, lvl.par), 3);
    }
  },
});

defineTest({
  id: 'T1-F23-02',
  tier: 1,
  features: ['F23'],
  title: 'Built-in solver certifies Chapter 3 (L17-L26) has 0 deadlocks, optimalSteps === par, and valid replay',
  tags: ['core', 'solver'],
  timeoutMs: 25000,
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (const lvl of levels.getChapterLevels(3)) {
      const res = core.solveLevel(lvl);
      ctx.assert.equal(res.initialDeadlocked, false, `${lvl.id} should not start deadlocked`);
      ctx.assert.equal(res.timedOut, false, `${lvl.id} solver timed out`);
      ctx.assert.equal(res.solvable, true, `${lvl.id} must be solvable`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${lvl.id} optimalSteps mismatch`);

      let state = core.createGameState(lvl, 100);
      for (const move of res.solutionMoves) {
        const step = core.applyMove(state, move.blockId, move.to);
        ctx.assert.equal(step.validation.valid, true, `${lvl.id} solution move failed`);
        state = step.state;
      }
      ctx.assert.equal(state.won, true, `${lvl.id} replay did not reach won`);
    }
  },
});

defineTest({
  id: 'T1-F23-03',
  tier: 1,
  features: ['F23'],
  title: 'Built-in solver certifies Chapters 4-5 (L27-L40) and Daily Puzzles (D01-D14) have 0 deadlocks and optimalSteps === par',
  tags: ['core', 'solver'],
  timeoutMs: 45000,
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const targets = [
      ...levels.getChapterLevels(4),
      ...levels.getChapterLevels(5),
      ...levels.DAILY_PUZZLES,
    ];

    for (const lvl of targets) {
      const res = core.solveLevel(lvl);
      ctx.assert.equal(res.initialDeadlocked, false, `${lvl.id} should not start deadlocked`);
      ctx.assert.equal(res.timedOut, false, `${lvl.id} solver timed out`);
      ctx.assert.equal(res.solvable, true, `${lvl.id} must be solvable`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${lvl.id} optimalSteps mismatch`);

      let state = core.createGameState(lvl, 100);
      for (const move of res.solutionMoves) {
        const step = core.applyMove(state, move.blockId, move.to);
        ctx.assert.equal(step.validation.valid, true, `${lvl.id} solution move failed`);
        state = step.state;
      }
      ctx.assert.equal(state.won, true, `${lvl.id} replay did not reach won`);
    }
  },
});

defineTest({
  id: 'T1-F23-04',
  tier: 1,
  features: ['F23'],
  title: 'solveFromState returns valid nextHintMove mid-level that strictly reduces remaining optimalSteps',
  tags: ['core', 'solver'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (const id of ['L04', 'L22', 'L30']) {
      const lvl = levels.getLevelById(id);
      const s0 = core.createGameState(lvl, 100);
      const r0 = core.solveFromState(s0);
      ctx.assert.equal(r0.solvable, true);
      ctx.assert.notEqual(r0.nextHintMove, null);

      const s1 = core.applyMove(s0, r0.nextHintMove.blockId, r0.nextHintMove.to).state;
      const r1 = core.solveFromState(s1);
      ctx.assert.equal(r1.solvable, true);
      ctx.assert.notEqual(r1.nextHintMove, null);
      ctx.assert.equal(r1.optimalSteps, r0.optimalSteps - 1);

      const step2 = core.applyMove(s1, r1.nextHintMove.blockId, r1.nextHintMove.to);
      ctx.assert.equal(step2.validation.valid, true);
      const r2 = core.solveFromState(step2.state);
      ctx.assert.equal(r2.optimalSteps, r1.optimalSteps - 1);
    }
  },
});

defineTest({
  id: 'T1-F23-05',
  tier: 1,
  features: ['F23'],
  title: 'pnpm validate:levels CLI exits 0 and certifies all 40 campaign + 14 daily levels',
  tags: ['inspector', 'cli', 'solver'],
  timeoutMs: 120000,
  async run(ctx) {
    const res = await ctx.inspector.runCli('pnpm', ['validate:levels'], { timeoutMs: 110000 });
    ctx.assert.equal(res.ok, true, `validate:levels failed: ${res.stderr || res.stdout}`);
    ctx.assert.equal(res.exitCode, 0);
    ctx.assert.match(res.stdout, /ALL 40 CAMPAIGN \+ 14 DAILY PUZZLES CERTIFIED/);
  },
});
