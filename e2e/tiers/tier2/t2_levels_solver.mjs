import fs from 'node:fs';
import path from 'node:path';
import { defineTest } from '../../helpers/registry.mjs';

function readPngIhdr(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = buf.subarray(0, 8);
  const expectedSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!sig.equals(expectedSig)) {
    throw new Error(`Invalid PNG signature in ${filePath}`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType !== 'IHDR') {
    throw new Error(`Expected IHDR first chunk in ${filePath}, got ${chunkType}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf.readUInt8(24),
    colorType: buf.readUInt8(25),
  };
}

// ============================================================================
// F18: 5 Chapters / 40 Levels (L01–L40) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F18-01',
  tier: 2,
  features: ['F18'],
  title: 'Campaign index boundaries (L01..L40) and out-of-range/prototype-key getLevelById lookups',
  tags: ['core', 'bva', 'negative', 'levels'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CAMPAIGN_LEVELS.length, 40);

    const first = levels.CAMPAIGN_LEVELS[0];
    const last = levels.CAMPAIGN_LEVELS[39];
    ctx.assert.equal(first.id, 'L01');
    ctx.assert.equal(first.chapter, 1);
    ctx.assert.equal(first.index, 1);
    ctx.assert.deepEqual(first.size, [3, 3]);

    ctx.assert.equal(last.id, 'L40');
    ctx.assert.equal(last.chapter, 5);
    ctx.assert.equal(last.index, 40);
    ctx.assert.assert(
      last.size[0] >= 6 && last.size[0] <= 8 && last.size[1] >= 6 && last.size[1] <= 8,
      `L40 size ${JSON.stringify(last.size)} out of expected [6..8]x[6..8] Ch5 boundary`,
    );

    for (let i = 0; i < 40; i++) {
      const lvl = levels.CAMPAIGN_LEVELS[i];
      const expectedId = `L${String(i + 1).padStart(2, '0')}`;
      ctx.assert.equal(lvl.id, expectedId);
      ctx.assert.equal(lvl.index, i + 1);
      ctx.assert.equal(levels.getLevelById(expectedId)?.id, expectedId);
    }

    for (const badId of ['L00', 'L41', 'L99', '', 'l01', '__proto__', 'constructor', 'toString']) {
      ctx.assert.equal(
        levels.getLevelById(badId),
        undefined,
        `Expected getLevelById(${JSON.stringify(badId)}) to return undefined`,
      );
    }
  },
});

defineTest({
  id: 'T2-F18-02',
  tier: 2,
  features: ['F18'],
  title: 'Chapter boundaries (1..5), out-of-range chapter queries, and chapter progression structure',
  tags: ['core', 'bva', 'negative', 'chapters'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const expectedCounts = [8, 8, 10, 8, 6];

    for (let ch = 1; ch <= 5; ch++) {
      const chLevels = levels.getChapterLevels(ch);
      ctx.assert.equal(chLevels.length, expectedCounts[ch - 1], `Chapter ${ch} level count mismatch`);
      const meta = levels.getChapterById(ch);
      ctx.assert.assert(meta !== undefined, `Chapter ${ch} meta must exist`);
      ctx.assert.equal(meta.levelCount, expectedCounts[ch - 1]);
    }

    for (const badCh of [-1, 0, 6, 99, NaN]) {
      ctx.assert.deepEqual(levels.getChapterLevels(badCh), []);
      ctx.assert.equal(levels.getChapterById(badCh), undefined);
    }

    // Ch1 (L01-L08): untangle only (0 slots, >=1 thread)
    for (const lvl of levels.getChapterLevels(1)) {
      ctx.assert.equal(lvl.slots.length, 0, `${lvl.id} in Ch1 should have 0 slots`);
      ctx.assert.assert(lvl.threads.length >= 1, `${lvl.id} in Ch1 should have threads`);
    }

    // Ch2 (L09-L16): ant carrying only (0 threads, >0 slots)
    for (const lvl of levels.getChapterLevels(2)) {
      ctx.assert.equal(lvl.threads.length, 0, `${lvl.id} in Ch2 should have 0 threads`);
      ctx.assert.assert(lvl.slots.length > 0, `${lvl.id} in Ch2 should have slots`);
    }

    // Ch3 introduces anchor; Ch4 introduces linked/oneway/relay; Ch5 includes ghosts
    const ch3HasAnchor = levels.getChapterLevels(3).some((l) => l.blocks.some((b) => b.type === 'anchor'));
    const ch4HasLinked = levels.getChapterLevels(4).some((l) => l.blocks.some((b) => b.type === 'linked'));
    const ch4HasOneway = levels.getChapterLevels(4).some((l) => (l.oneways?.length ?? 0) > 0);
    const ch4HasRelay = levels.getChapterLevels(4).some((l) => (l.relays?.length ?? 0) > 0);
    const ch5HasGhost = levels.getChapterLevels(5).some((l) => (l.ghosts?.length ?? 0) > 0);
    ctx.assert.equal(ch3HasAnchor, true);
    ctx.assert.equal(ch4HasLinked, true);
    ctx.assert.equal(ch4HasOneway, true);
    ctx.assert.equal(ch4HasRelay, true);
    ctx.assert.equal(ch5HasGhost, true);
  },
});

defineTest({
  id: 'T2-F18-03',
  tier: 2,
  features: ['F18'],
  title: 'Confidence recovery points (L26 and L38) dip par below preceding peaks and match solver optimalSteps',
  tags: ['core', 'bva', 'levels', 'recovery'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l24 = levels.getLevelById('L24');
    const l25 = levels.getLevelById('L25');
    const l26 = levels.getLevelById('L26');
    const l36 = levels.getLevelById('L36');
    const l37 = levels.getLevelById('L37');
    const l38 = levels.getLevelById('L38');

    ctx.assert.equal(l26.isRecovery, true);
    ctx.assert.assert(l26.par >= 1, 'L26 par must be >= 1');
    ctx.assert.assert(l26.par < l24.par && l26.par < l25.par, 'L26 par must dip below L24/L25');
    const solve26 = core.solver.solveLevel(l26, { maxStates: 100_000, maxDepth: 60, timeoutMs: 5000 });
    ctx.assert.equal(solve26.solvable, true, 'L26 must be solvable');
    ctx.assert.equal(solve26.optimalSteps, l26.par, 'L26 solver optimalSteps must equal dynamic par');

    ctx.assert.equal(l38.isRecovery, true);
    ctx.assert.assert(l38.par >= 1, 'L38 par must be >= 1');
    ctx.assert.assert(l38.par < l36.par && l38.par < l37.par, 'L38 par must dip below L36/L37');
    const solve38 = core.solver.solveLevel(l38, { maxStates: 100_000, maxDepth: 60, timeoutMs: 5000 });
    ctx.assert.equal(solve38.solvable, true, 'L38 must be solvable');
    ctx.assert.equal(solve38.optimalSteps, l38.par, 'L38 solver optimalSteps must equal dynamic par');

    const recoveryIds = levels.getAllLevels()
      .filter((l) => l.isRecovery === true)
      .map((l) => l.id);
    ctx.assert.deepEqual(recoveryIds, ['L26', 'L38']);
  },
});

defineTest({
  id: 'T2-F18-04',
  tier: 2,
  features: ['F18'],
  title: 'Pre-placed blocks boundary (L21) and initial non-won/in-bounds invariants across L01..L40',
  tags: ['core', 'bva', 'levels'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    // L21 starts with 2 pre-placed blocks synced to 2 pre-filled slots yet won === false
    const l21 = levels.getLevelById('L21');
    const s21 = core.state.createGameState(l21);
    ctx.assert.equal(s21.blocks.filter((b) => b.placed).length, 2);
    ctx.assert.equal(s21.slots.filter((s) => s.filled).length, 2);
    ctx.assert.equal(s21.won, false);

    for (const lvl of levels.CAMPAIGN_LEVELS) {
      const [cols, rows] = lvl.size;
      ctx.assert.assert(cols >= 3 && cols <= 8, `${lvl.id} cols=${cols} out of [3,8]`);
      ctx.assert.assert(rows >= 3 && rows <= 8, `${lvl.id} rows=${rows} out of [3,8]`);
      ctx.assert.assert(lvl.par >= 1, `${lvl.id} par must be >= 1`);

      const state = core.state.createGameState(lvl);
      ctx.assert.equal(state.won, false, `${lvl.id} must not start already won`);
      ctx.assert.equal(state.steps, 0);

      const inBounds = ([c, r]) =>
        Number.isInteger(c) && Number.isInteger(r) && c >= 0 && c < cols && r >= 0 && r < rows;

      for (const b of lvl.blocks) ctx.assert.assert(inBounds(b.cell), `${lvl.id} block ${b.id} OOB`);
      for (const s of lvl.slots) ctx.assert.assert(inBounds(s.cell), `${lvl.id} slot ${s.id} OOB`);
      for (const w of lvl.walls) ctx.assert.assert(inBounds(w), `${lvl.id} wall OOB`);
      for (const ow of lvl.oneways ?? []) ctx.assert.assert(inBounds(ow.cell), `${lvl.id} oneway OOB`);
      for (const rl of lvl.relays ?? []) ctx.assert.assert(inBounds(rl), `${lvl.id} relay OOB`);
      for (const gh of lvl.ghosts ?? []) ctx.assert.assert(inBounds(gh), `${lvl.id} ghost OOB`);
    }
  },
});

defineTest({
  id: 'T2-F18-05',
  tier: 2,
  features: ['F18'],
  title: 'Structural invariants across all 54 levels: ghost-in-walls, linked >=2, unique IDs, valid bends',
  tags: ['core', 'bva', 'negative', 'levels'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    for (const lvl of levels.getAllLevels()) {
      const blockIds = new Set();
      const linkGroups = new Map();
      for (const b of lvl.blocks) {
        ctx.assert.equal(blockIds.has(b.id), false, `${lvl.id} duplicate block id ${b.id}`);
        blockIds.add(b.id);
        if (b.type === 'linked') {
          ctx.assert.assert(typeof b.linkGroup === 'string' && b.linkGroup.length > 0, `${lvl.id} missing linkGroup`);
          linkGroups.set(b.linkGroup, (linkGroups.get(b.linkGroup) ?? 0) + 1);
        }
      }
      for (const [group, count] of linkGroups.entries()) {
        ctx.assert.assert(count >= 2, `${lvl.id} linkGroup ${group} has < 2 members (${count})`);
      }

      const slotIds = new Set();
      for (const s of lvl.slots) {
        ctx.assert.equal(slotIds.has(s.id), false, `${lvl.id} duplicate slot id ${s.id}`);
        slotIds.add(s.id);
      }

      const threadIds = new Set();
      for (const t of lvl.threads) {
        ctx.assert.equal(threadIds.has(t.id), false, `${lvl.id} duplicate thread id ${t.id}`);
        threadIds.add(t.id);
        ctx.assert.assert(t.through.length >= 2, `${lvl.id} thread ${t.id} through < 2`);
        for (const bid of t.through) {
          ctx.assert.assert(blockIds.has(bid), `${lvl.id} thread ${t.id} unknown block ${bid}`);
        }
        if (t.bends) {
          for (const key of Object.keys(t.bends)) {
            const idx = Number(key);
            ctx.assert.assert(
              Number.isInteger(idx) && idx >= 0 && idx < t.through.length - 1,
              `${lvl.id} thread ${t.id} invalid bend segment index ${key}`,
            );
          }
        }
      }

      if (lvl.ghosts && lvl.ghosts.length > 0) {
        const wallSet = new Set(lvl.walls.map(([c, r]) => `${c},${r}`));
        for (const [gc, gr] of lvl.ghosts) {
          ctx.assert.assert(wallSet.has(`${gc},${gr}`), `${lvl.id} ghost [${gc},${gr}] missing from walls`);
        }
      }
    }
  },
});

// ============================================================================
// F19: Detailed Reference Levels (L04, L22, L30) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F19-01',
  tier: 2,
  features: ['F19'],
  title: 'L04「拉住」matches exact 4x4 geometry, bends, 2 initial knots, par=4, and locked ant guard',
  tags: ['core', 'bva', 'reference', 'L04'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l04 = levels.getLevelById('L04');

    ctx.assert.equal(l04.name, '拉住');
    ctx.assert.deepEqual(l04.size, [4, 4]);
    ctx.assert.equal(l04.par, 4);
    ctx.assert.equal(l04.tutorial, 'L04');
    ctx.assert.equal(l04.blocks.length, 3);
    ctx.assert.equal(l04.threads.length, 2);
    ctx.assert.equal(l04.slots.length, 0);
    ctx.assert.deepEqual(l04.threads[0].bends, { 0: [[2, 2]] });
    ctx.assert.deepEqual(l04.threads[1].bends, { 0: [[2, 3], [1, 0]] });

    const s0 = core.state.createGameState(l04);
    ctx.assert.equal(s0.knots.length, 2);
    ctx.assert.equal(s0.strands.t1, 'locked');
    ctx.assert.equal(s0.strands.t2, 'locked');
    for (const b of s0.blocks) {
      ctx.assert.equal(core.rules.canSummonAnt(s0, b.id), false);
    }

    const res = core.solver.solveLevel(l04);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.optimalSteps, 4);
  },
});

defineTest({
  id: 'T2-F19-02',
  tier: 2,
  features: ['F19'],
  title: 'L22「蝶翼」matches 5x5 anchor/bend geometry, par=7, and anchor/locked-slot rejections',
  tags: ['core', 'bva', 'negative', 'reference', 'L22'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l22 = levels.getLevelById('L22');

    ctx.assert.equal(l22.name, '蝶翼');
    ctx.assert.deepEqual(l22.size, [5, 5]);
    ctx.assert.equal(l22.par, 7);
    ctx.assert.equal(l22.slots.length, 3);
    const anchor = l22.blocks.find((b) => b.id === 'b_anchor');
    ctx.assert.equal(anchor.type, 'anchor');
    ctx.assert.deepEqual(anchor.cell, [2, 2]);

    const s0 = core.state.createGameState(l22);
    ctx.assert.assert(s0.knots.length >= 1, 'L22 should start with tangled knots');

    // Negative 1: moving b_anchor rejects with block_anchor
    const anchorRes = core.rules.validateMove(s0, 'b_anchor', [2, 1]);
    ctx.assert.equal(anchorRes.valid, false);
    ctx.assert.equal(anchorRes.reason, 'block_anchor');

    // Negative 2: locked b_cream [1,4] moved along clear row 4 directly onto matching s_cream [3,4] -> strand_locked
    ctx.assert.equal(s0.strands.t2, 'locked');
    ctx.assert.equal(core.rules.canSummonAnt(s0, 'b_cream'), false);
    const lockedDrop = core.rules.validateMove(s0, 'b_cream', [3, 4]);
    ctx.assert.equal(lockedDrop.valid, false);
    ctx.assert.equal(lockedDrop.reason, 'strand_locked');
    ctx.assert.deepEqual(lockedDrop.blockedCell, [3, 4]);

    const res = core.solver.solveLevel(l22);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.optimalSteps, 7);
  },
});

defineTest({
  id: 'T2-F19-03',
  tier: 2,
  features: ['F19'],
  title: 'L30「联动」matches 6x6 2-linkGroup geometry, double+single threads, par=9, and linked_blocked',
  tags: ['core', 'bva', 'negative', 'reference', 'L30'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l30 = levels.getLevelById('L30');

    ctx.assert.equal(l30.name, '联动');
    ctx.assert.deepEqual(l30.size, [6, 6]);
    ctx.assert.equal(l30.par, 9);
    ctx.assert.equal(l30.slots.length, 4);
    ctx.assert.equal(l30.threads[0].style, 'double');
    ctx.assert.equal(l30.threads[1].style, 'single');

    const groups = new Set(l30.blocks.map((b) => b.linkGroup));
    ctx.assert.deepEqual([...groups].sort(), ['pair_a', 'pair_b']);

    const s0 = core.state.createGameState(l30);
    ctx.assert.equal(s0.knots.length, 2);

    // Pushing b_butter [1,1]->[3,1] (clear for b_butter? wall [3,2] not on row 1, b_sky at [4,1]->[6,1] OOB!)
    const oobLinked = core.rules.validateMove(s0, 'b_butter', [3, 1]);
    ctx.assert.equal(oobLinked.valid, false);
    ctx.assert.equal(oobLinked.reason, 'linked_blocked');
    ctx.assert.deepEqual(oobLinked.blockedCell, [6, 1]);

    const res = core.solver.solveLevel(l30);
    ctx.assert.equal(res.solvable, true);
    ctx.assert.equal(res.optimalSteps, 9);
  },
});

defineTest({
  id: 'T2-F19-04',
  tier: 2,
  features: ['F19'],
  title: 'Star boundary arithmetic on L04 (par=4), L22 (par=7), and L30 (par=9)',
  tags: ['core', 'bva', 'stars', 'reference'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (const id of ['L04', 'L22', 'L30']) {
      const par = levels.getLevelById(id).par;
      const twoStarMax = Math.ceil(par * 1.6);

      ctx.assert.equal(core.rules.calculateStars(par, par), 3, `${id} par steps -> 3★`);
      ctx.assert.equal(core.rules.calculateStars(par + 2, par), 3, `${id} par+2 steps -> 3★`);
      ctx.assert.equal(core.rules.calculateStars(par + 3, par), 2, `${id} par+3 steps -> 2★`);
      ctx.assert.equal(core.rules.calculateStars(twoStarMax, par), 2, `${id} ceil(par*1.6) -> 2★`);
      ctx.assert.equal(core.rules.calculateStars(twoStarMax + 1, par), 1, `${id} ceil(par*1.6)+1 -> 1★`);
    }
  },
});

defineTest({
  id: 'T2-F19-05',
  tier: 2,
  features: ['F19'],
  title: 'Replay solutionMoves and full undo roundtrip on L04, L22, L30 leave zero dirty state',
  tags: ['core', 'bva', 'undo', 'reference'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    for (const id of ['L04', 'L22', 'L30']) {
      const lvl = levels.getLevelById(id);
      const s0 = core.state.createGameState(lvl, 1000);
      const solved = core.solver.solveLevel(lvl);
      ctx.assert.equal(solved.solvable, true);
      ctx.assert.equal(solved.solutionMoves.length, lvl.par);

      let cur = s0;
      for (const move of solved.solutionMoves) {
        const applied = core.state.applyMove(cur, move.blockId, move.to);
        ctx.assert.equal(applied.validation.valid, true, `${id} solver move failed`);
        cur = applied.state;
      }
      ctx.assert.equal(cur.won, true);
      ctx.assert.equal(cur.steps, lvl.par);

      for (let u = 0; u < lvl.par; u++) {
        const res = core.state.undoMove(cur);
        ctx.assert.assert(res.undone !== null);
        cur = res.state;
      }
      ctx.assert.equal(cur.won, false);
      ctx.assert.equal(cur.steps, 0);
      ctx.assert.equal(cur.undoCount, lvl.par);
      ctx.assert.deepEqual(cur.blocks, s0.blocks);
      ctx.assert.deepEqual(cur.slots, s0.slots);
      ctx.assert.deepEqual(cur.strands, s0.strands);
      ctx.assert.equal(cur.knots.length, s0.knots.length);

      const extraUndo = core.state.undoMove(cur);
      ctx.assert.equal(extraUndo.undone, null);
      ctx.assert.equal(extraUndo.state.undoCount, lvl.par);
    }
  },
});

// ============================================================================
// F20: Embedded Tutorials (L01, L02, L09 + L04) — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F20-01',
  tier: 2,
  features: ['F20'],
  title: 'Tutorial tags appear exclusively on L01, L02, L04, and L09 with matching IDs',
  tags: ['core', 'bva', 'negative', 'tutorial'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const expected = new Set(['L01', 'L02', 'L04', 'L09']);
    const actual = [];

    for (const lvl of levels.getAllLevels()) {
      if (lvl.tutorial !== undefined) {
        ctx.assert.equal(expected.has(lvl.id), true, `Unexpected tutorial tag on ${lvl.id}`);
        ctx.assert.equal(lvl.tutorial, lvl.id, `Tutorial tag mismatch on ${lvl.id}`);
        actual.push(lvl.id);
      } else {
        ctx.assert.equal(expected.has(lvl.id), false, `${lvl.id} missing required tutorial tag`);
      }
    }
    ctx.assert.deepEqual(actual.sort(), ['L01', 'L02', 'L04', 'L09']);
  },
});

defineTest({
  id: 'T2-F20-02',
  tier: 2,
  features: ['F20'],
  title: 'Tutorial timing/zoom tokens (1.15x, 0.4s, 0.6s, 0.25s) and finger_hint.png 96x96 asset',
  tags: ['core', 'inspector', 'bva', 'tutorial', 'assets'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.MOTION.tutorialKnotZoomScale, 1.15);
    ctx.assert.equal(theme.MOTION.tutorialKnotZoomSec, 0.4);
    ctx.assert.equal(theme.MOTION.tutorialAntDemoSec, 0.6);
    ctx.assert.equal(theme.MOTION.antApproachSec, 0.25);

    const hintRel = 'assets/boot/textures/finger_hint.png';
    ctx.assert.equal(ctx.inspector.fileExists(hintRel, { type: 'file' }), true);
    ctx.assert.equal(ctx.inspector.fileExists(`${hintRel}.meta`, { type: 'file' }), true);
    const ihdr = readPngIhdr(path.join(ctx.rootDir, hintRel));
    ctx.assert.equal(ihdr.width, 96);
    ctx.assert.equal(ihdr.height, 96);
  },
});

defineTest({
  id: 'T2-F20-03',
  tier: 2,
  features: ['F20'],
  title: 'Tutorial levels L01, L02, L04, and L09 satisfy exact initial knot and ant preconditions',
  tags: ['core', 'bva', 'tutorial'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    const s01 = core.state.createGameState(levels.getLevelById('L01'));
    ctx.assert.assert(s01.knots.length >= 1, 'L01 must start tangled for swipe tutorial');
    ctx.assert.equal(s01.strands.t1, 'locked');

    const s02 = core.state.createGameState(levels.getLevelById('L02'));
    ctx.assert.assert(s02.knots.length >= 1, 'L02 must start with knot for 1.15x zoom tutorial');

    const s04 = core.state.createGameState(levels.getLevelById('L04'));
    ctx.assert.equal(s04.knots.length, 2, 'L04 must start with 2 knots');

    const s09 = core.state.createGameState(levels.getLevelById('L09'));
    ctx.assert.equal(s09.level.threads.length, 0);
    ctx.assert.equal(s09.slots.length, 2);
    for (const b of s09.blocks) {
      ctx.assert.equal(core.rules.canSummonAnt(s09, b.id), true, `L09 block ${b.id} must allow ant`);
    }
  },
});

defineTest({
  id: 'T2-F20-04',
  tier: 2,
  features: ['F20'],
  title: 'tutorialsSeen persistence sanitizes non-boolean entries and roundtrips cleanly',
  tags: ['core', 'bva', 'negative', 'tutorial', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const mem = core.storage.createMemoryStorage();
    mem.setItem(
      core.storage.SAVE_KEY,
      JSON.stringify({
        version: 1,
        tutorialsSeen: { L01: true, L02: 'yes', L04: 1, L09: false, extra: null },
      }),
    );

    const loaded = core.storage.loadSaveData(mem);
    ctx.assert.deepEqual(loaded.tutorialsSeen, { L01: true, L09: false });

    loaded.tutorialsSeen.L02 = true;
    ctx.assert.equal(core.storage.saveSaveData(mem, loaded), true);
    const reloaded = core.storage.loadSaveData(mem);
    ctx.assert.equal(reloaded.tutorialsSeen.L01, true);
    ctx.assert.equal(reloaded.tutorialsSeen.L02, true);
    ctx.assert.equal(reloaded.tutorialsSeen.L09, false);
  },
});

defineTest({
  id: 'T2-F20-05',
  tier: 2,
  features: ['F20'],
  title: 'Invalid moves on tutorial levels L01, L02, L04, and L09 keep steps=0 and won=false',
  tags: ['core', 'negative', 'tutorial'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();

    // L01: b_pink [0,0] -> wall [0,1]; L02: b_pink [0,0] -> wall [1,0]
    for (const [id, blockId, badTo, reason] of [
      ['L01', 'b_pink', [0, 1], 'wall_blocked'],
      ['L02', 'b_pink', [1, 0], 'wall_blocked'],
      ['L04', 'b_pink', [1, 0], 'wall_blocked'],
      ['L09', 'b_pink', [3, 2], 'slot_wrong_color'],
    ]) {
      const s0 = core.state.createGameState(levels.getLevelById(id));
      const res = core.state.applyMove(s0, blockId, badTo);
      ctx.assert.equal(res.validation.valid, false);
      ctx.assert.equal(res.validation.reason, reason);
      ctx.assert.equal(res.state.steps, 0);
      ctx.assert.equal(res.state.won, false);
    }
  },
});

// ============================================================================
// F21: Daily Puzzle Mode — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F21-01',
  tier: 2,
  features: ['F21'],
  title: 'Daily puzzle pool boundary (>=14 puzzles, D01..D14, chapter=0) and 14-day wraparound',
  tags: ['core', 'bva', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.assert(levels.DAILY_PUZZLES.length >= 14);
    ctx.assert.equal(levels.DAILY_PUZZLES.length, 14);

    for (let i = 0; i < levels.DAILY_PUZZLES.length; i++) {
      const d = levels.DAILY_PUZZLES[i];
      ctx.assert.equal(d.id, `D${String(i + 1).padStart(2, '0')}`);
      ctx.assert.equal(d.chapter, 0);
      ctx.assert.equal(d.index, i + 1);
      ctx.assert.assert(d.slots.length > 0, `${d.id} must have >= 1 slot`);
    }

    const p1 = levels.selectDailyPuzzle('2026-11-01');
    const p15 = levels.selectDailyPuzzle('2026-11-15');
    ctx.assert.equal(p1.id, p15.id, '14-day cycle must wrap deterministically');

    const p2 = levels.selectDailyPuzzle('2026-11-02');
    ctx.assert.notEqual(p1.id, p2.id);
  },
});

defineTest({
  id: 'T2-F21-02',
  tier: 2,
  features: ['F21'],
  title: 'Calendar BVA: leap-year 2024-02-29/2000-02-29 valid vs non-leap/invalid calendar dates rejected',
  tags: ['core', 'bva', 'negative', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    for (const validLeap of ['2024-02-29', '2000-02-29']) {
      const parsed = levels.parseLocalDateKey(validLeap);
      ctx.assert.assert(parsed !== null, `${validLeap} must parse`);
      const puzzle = levels.selectDailyPuzzle(validLeap);
      ctx.assert.equal(puzzle.chapter, 0);
    }

    const invalidDates = [
      '2026-02-29',
      '1900-02-29',
      '2026-02-30',
      '2026-04-31',
      '2026-00-01',
      '2026-13-01',
      '2026-01-00',
      '2026-01-32',
    ];
    for (const bad of invalidDates) {
      ctx.assert.equal(levels.parseLocalDateKey(bad), null, `${bad} must return null`);
      ctx.assert.throws(() => levels.getDayIndexFromDateKey(bad), /Invalid local date key/);
      ctx.assert.throws(() => levels.selectDailyPuzzle(bad), /Invalid local date key/);
    }
  },
});

defineTest({
  id: 'T2-F21-03',
  tier: 2,
  features: ['F21'],
  title: 'Malformed date keys, invalid Date(NaN), and negative epoch wraparound (1969-12-31 -> D14)',
  tags: ['core', 'bva', 'negative', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    for (const malformed of ['', '2026/11/27', '26-11-27', '2026-11-27T00:00:00Z', 'not-a-date']) {
      ctx.assert.equal(levels.parseLocalDateKey(malformed), null);
      ctx.assert.throws(() => levels.selectDailyPuzzle(malformed), /Invalid local date key/);
    }

    ctx.assert.throws(() => levels.formatLocalDateKey(new Date('invalid')), /Invalid Date/);

    ctx.assert.equal(levels.getDayIndexFromDateKey('1970-01-01'), 0);
    ctx.assert.equal(levels.selectDailyPuzzle('1970-01-01').id, 'D01');

    ctx.assert.equal(levels.getDayIndexFromDateKey('1969-12-31'), -1);
    ctx.assert.equal(levels.selectDailyPuzzle('1969-12-31').id, 'D14');
  },
});

defineTest({
  id: 'T2-F21-04',
  tier: 2,
  features: ['F21'],
  title: 'Local midnight rollover (23:59:59.999 vs 00:00:00.000) formats distinct keys and puzzles',
  tags: ['core', 'bva', 'daily'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const beforeMidnight = new Date(2026, 10, 27, 23, 59, 59, 999);
    const atMidnight = new Date(2026, 10, 28, 0, 0, 0, 0);

    const k1 = levels.formatLocalDateKey(beforeMidnight);
    const k2 = levels.formatLocalDateKey(atMidnight);
    ctx.assert.equal(k1, '2026-11-27');
    ctx.assert.equal(k2, '2026-11-28');

    const p1 = levels.selectDailyPuzzle(k1);
    const p2 = levels.selectDailyPuzzle(k2);
    ctx.assert.notEqual(p1.id, p2.id);
  },
});

defineTest({
  id: 'T2-F21-05',
  tier: 2,
  features: ['F21'],
  title: 'Daily completion does not unlock campaign levels and loadSaveData strips non-string dates',
  tags: ['negative', 'daily', 'storage', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const mem = core.storage.createMemoryStorage();
    mem.setItem(
      core.storage.SAVE_KEY,
      JSON.stringify({
        version: 1,
        highestUnlockedLevel: 1,
        dailyCompletedDates: ['2026-11-27', 12345, null, { bad: true }, '2026-11-28'],
      }),
    );

    const loaded = core.storage.loadSaveData(mem);
    ctx.assert.deepEqual(loaded.dailyCompletedDates, ['2026-11-27', '2026-11-28']);
    ctx.assert.equal(loaded.highestUnlockedLevel, 1);

    // Dynamically solve today's daily puzzle in browser and assert campaign progression stays untouched
    const dateKey = '2026-11-27';
    const dailyPuzzle = levels.selectDailyPuzzle(dateKey);
    const solved = core.solver.solveLevel(dailyPuzzle, { maxStates: 100_000, maxDepth: 60, timeoutMs: 5000 });
    ctx.assert.equal(solved.solvable, true, `Daily puzzle ${dailyPuzzle.id} must be solvable`);

    const seed = {
      ...core.storage.createDefaultSaveData(),
      hasSeenIntro: true,
      highestUnlockedLevel: 1,
      tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    };
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: `${dateKey}T10:00:00`,
      storageSeed: { [core.storage.SAVE_KEY]: seed },
    });
    try {
      await session.waitScreen('main', 8000);
      const clickedDaily = await session.page.evaluate(() => {
        const el =
          document.querySelector('[data-nav="daily"], [data-action="daily"]') ||
          Array.from(document.querySelectorAll('[data-screen="main"] button, [data-screen="main"] [role="button"]')).find(
            (b) => /每日/.test(b.textContent || b.getAttribute('aria-label') || ''),
          );
        if (!el) return false;
        el.click();
        return true;
      });
      ctx.assert.equal(clickedDaily, true, 'Main screen must have daily entry button');
      await session.waitScreen('game', 8000);

      let state = core.state.createGameState(dailyPuzzle, 0);
      for (const move of solved.solutionMoves) {
        const block = state.blocks.find((b) => b.id === move.blockId);
        ctx.assert.assert(block, `Missing block ${move.blockId} in ${dailyPuzzle.id}`);
        await session.dragBoardCells(block.cell, move.to, { steps: 6, stepDelayMs: 10 });
        state = core.state.applyMove(state, move.blockId, move.to).state;
      }

      await session.waitScreen('result', 8000);
      const raw = await session.readLocalStorage([core.storage.SAVE_KEY]);
      const saved = JSON.parse(raw[core.storage.SAVE_KEY]);
      ctx.assert.equal(saved.highestUnlockedLevel, 1, 'Daily completion must not unlock campaign levels');
      ctx.assert.assert(
        Array.isArray(saved.dailyCompletedDates) && saved.dailyCompletedDates.includes(dateKey),
        `Expected ${dateKey} in dailyCompletedDates`,
      );
      ctx.assert.equal(
        new Set(saved.dailyCompletedDates).size,
        saved.dailyCompletedDates.length,
        'dailyCompletedDates must not contain duplicates',
      );
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F22: 5 Chapter Tapestries & Shard Progression — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F22-01',
  tier: 2,
  features: ['F22'],
  title: 'Tapestry shard progress boundaries: 0/N, 1/N, (N-1)/N, and N/N across chapters',
  tags: ['core', 'bva', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    for (const ch of levels.CHAPTERS) {
      const n = ch.levelCount;
      const p0 = levels.getChapterShardProgress(ch.id, []);
      ctx.assert.equal(p0.lit, 0);
      ctx.assert.equal(p0.total, n);
      ctx.assert.equal(p0.ratio, 0);
      ctx.assert.equal(p0.completed, false);

      const p1 = levels.getChapterShardProgress(ch.id, ch.levelIds.slice(0, 1));
      ctx.assert.equal(p1.lit, 1);
      ctx.assert.near(p1.ratio, 1 / n, 1e-9);
      ctx.assert.equal(p1.completed, false);

      const pAlmost = levels.getChapterShardProgress(ch.id, ch.levelIds.slice(0, n - 1));
      ctx.assert.equal(pAlmost.lit, n - 1);
      ctx.assert.near(pAlmost.ratio, (n - 1) / n, 1e-9);
      ctx.assert.equal(pAlmost.completed, false);

      const pFull = levels.getChapterShardProgress(ch.id, ch.levelIds);
      ctx.assert.equal(pFull.lit, n);
      ctx.assert.equal(pFull.ratio, 1);
      ctx.assert.equal(pFull.completed, true);
    }
  },
});

defineTest({
  id: 'T2-F22-02',
  tier: 2,
  features: ['F22'],
  title: 'getChapterShardProgress supports Set, Array, Record and isolates cross-chapter/daily IDs',
  tags: ['core', 'bva', 'negative', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();

    // Unrelated IDs (L09 from Ch2, D01 daily, UNKNOWN) yield 0 for Ch1
    const isolated = levels.getChapterShardProgress(1, ['L09', 'D01', 'UNKNOWN']);
    ctx.assert.equal(isolated.lit, 0);
    ctx.assert.equal(isolated.completed, false);

    const viaSet = levels.getChapterShardProgress(1, new Set(['L01', 'L02', 'L09']));
    ctx.assert.equal(viaSet.lit, 2);

    const viaRecord = levels.getChapterShardProgress(1, {
      L01: { completed: false },
      L02: true,
      L03: { completed: true },
      L04: false,
      L09: true,
    });
    ctx.assert.equal(viaRecord.lit, 2);
    ctx.assert.equal(viaRecord.tapestryId, 'daisy');
    ctx.assert.equal(viaRecord.tapestryName, '小雏菊');
  },
});

defineTest({
  id: 'T2-F22-03',
  tier: 2,
  features: ['F22'],
  title: 'getChapterShardProgress rejects out-of-range and NaN chapter IDs explicitly',
  tags: ['core', 'bva', 'negative', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    for (const badId of [-1, 0, 1.5, 6, 99, NaN]) {
      ctx.assert.throws(
        () => levels.getChapterShardProgress(badId, []),
        /Unknown chapterId/,
        `Expected chapterId=${badId} to throw`,
      );
    }
  },
});

defineTest({
  id: 'T2-F22-04',
  tier: 2,
  features: ['F22'],
  title: 'All 5 tapestry PNGs in gallery subpackage are 512x512 RGBA with unique .meta UUIDs',
  tags: ['inspector', 'bva', 'tapestry', 'assets'],
  async run(ctx) {
    const expectedFiles = [
      'assets/gallery/tapestries/tapestry_ch1_daisy.png',
      'assets/gallery/tapestries/tapestry_ch2_strawberry.png',
      'assets/gallery/tapestries/tapestry_ch3_butterfly.png',
      'assets/gallery/tapestries/tapestry_ch4_starry.png',
      'assets/gallery/tapestries/tapestry_ch5_forest_nest.png',
    ];

    const uuids = new Set();
    for (const rel of expectedFiles) {
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
      const ihdr = readPngIhdr(path.join(ctx.rootDir, rel));
      ctx.assert.equal(ihdr.width, 512, `${rel} width must be 512`);
      ctx.assert.equal(ihdr.height, 512, `${rel} height must be 512`);
      ctx.assert.equal(ihdr.bitDepth, 8);
      ctx.assert.equal(ihdr.colorType, 6, `${rel} must be RGBA`);

      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.equal(typeof meta.uuid, 'string');
      ctx.assert.equal(uuids.has(meta.uuid), false, `Duplicate UUID in ${rel}.meta`);
      uuids.add(meta.uuid);
    }

    const galleryMeta = ctx.inspector.readJson('assets/gallery.meta');
    ctx.assert.equal(galleryMeta.userData.isBundle, true);
    ctx.assert.equal(galleryMeta.userData.compressionType.wechatgame, 'subpackage');
    ctx.assert.equal(galleryMeta.userData.compressionType['bytedance-mini-game'], 'subpackage');
  },
});

defineTest({
  id: 'T2-F22-05',
  tier: 2,
  features: ['F22'],
  title: '5 tapestries sum to 40 shards with unique IDs, Chinese names, Roman numerals, and valid hexes',
  tags: ['core', 'bva', 'tapestry'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CHAPTERS.length, 5);

    const shardSum = levels.CHAPTERS.reduce((acc, ch) => acc + ch.shardCount, 0);
    ctx.assert.equal(shardSum, 40);

    const ids = new Set(levels.CHAPTERS.map((c) => c.tapestryId));
    const names = new Set(levels.CHAPTERS.map((c) => c.tapestryName));
    const romans = levels.CHAPTERS.map((c) => c.roman);

    ctx.assert.equal(ids.size, 5);
    ctx.assert.equal(names.size, 5);
    ctx.assert.deepEqual([...names], ['小雏菊', '小草莓', '蝴蝶', '星空', '林间小窝']);
    ctx.assert.deepEqual(romans, ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ']);

    for (const ch of levels.CHAPTERS) {
      ctx.assert.isHexColor(ch.accentHex);
    }
  },
});

// ============================================================================
// F23: Built-in Level Solver & Deadlock Verifier — 5 tests
// ============================================================================

defineTest({
  id: 'T2-F23-01',
  tier: 2,
  features: ['F23'],
  title: 'Solver on already-won state returns optimalSteps=0, nextHintMove=null, exploredStates=1',
  tags: ['core', 'bva', 'solver'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l01 = levels.getLevelById('L01');

    const solved01 = core.solver.solveLevel(l01);
    let cur = core.state.createGameState(l01);
    for (const m of solved01.solutionMoves) {
      cur = core.state.applyMove(cur, m.blockId, m.to).state;
    }
    ctx.assert.equal(cur.won, true);

    const fromWon = core.solver.solveFromState(cur);
    ctx.assert.equal(fromWon.solvable, true);
    ctx.assert.equal(fromWon.initialDeadlocked, false);
    ctx.assert.equal(fromWon.optimalSteps, 0);
    ctx.assert.deepEqual(fromWon.solutionMoves, []);
    ctx.assert.equal(fromWon.nextHintMove, null);
    ctx.assert.equal(fromWon.exploredStates, 1);
    ctx.assert.equal(fromWon.timedOut, false);
  },
});

defineTest({
  id: 'T2-F23-02',
  tier: 2,
  features: ['F23'],
  title: 'Solver detects initial deadlock (0 valid moves) for walled-in and anchor-only levels',
  tags: ['core', 'bva', 'negative', 'solver', 'deadlock'],
  async run(ctx) {
    const core = await ctx.core.loadCore();

    const walledLevel = {
      id: 'SYNTH_DEAD_WALL',
      chapter: 2,
      index: 99,
      name: 'WalledDead',
      size: [3, 3],
      par: 1,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
      walls: [[1, 0], [0, 1], [1, 1]],
    };
    const r1 = core.solver.solveLevel(walledLevel);
    ctx.assert.equal(r1.solvable, false);
    ctx.assert.equal(r1.initialDeadlocked, true);
    ctx.assert.equal(r1.optimalSteps, null);
    ctx.assert.deepEqual(r1.solutionMoves, []);
    ctx.assert.equal(r1.nextHintMove, null);
    ctx.assert.equal(r1.exploredStates, 1);
    ctx.assert.equal(r1.timedOut, false);

    const anchorOnlyLevel = {
      id: 'SYNTH_DEAD_ANCHOR',
      chapter: 3,
      index: 99,
      name: 'AnchorDead',
      size: [3, 3],
      par: 1,
      blocks: [{ id: 'a1', color: 'lav', cell: [1, 1], type: 'anchor' }],
      threads: [],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'lav' }],
      walls: [],
    };
    const r2 = core.solver.solveLevel(anchorOnlyLevel);
    ctx.assert.equal(r2.solvable, false);
    ctx.assert.equal(r2.initialDeadlocked, true);
    ctx.assert.equal(r2.exploredStates, 1);
  },
});

defineTest({
  id: 'T2-F23-03',
  tier: 2,
  features: ['F23'],
  title: 'Solver search budget boundaries (maxStates=1, maxDepth=0, timeoutMs=0) terminate cleanly',
  tags: ['core', 'bva', 'negative', 'solver'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const l30 = levels.getLevelById('L30');

    const budgetStates = core.solver.solveLevel(l30, { maxStates: 1 });
    ctx.assert.equal(budgetStates.solvable, false);
    ctx.assert.equal(budgetStates.initialDeadlocked, false);
    ctx.assert.equal(budgetStates.timedOut, true);
    ctx.assert.equal(budgetStates.optimalSteps, null);
    ctx.assert.equal(budgetStates.nextHintMove, null);

    const zeroDepth = core.solver.solveLevel(l30, { maxDepth: 0 });
    ctx.assert.equal(zeroDepth.solvable, false);
    ctx.assert.equal(zeroDepth.initialDeadlocked, false);
    ctx.assert.equal(zeroDepth.timedOut, false);
    ctx.assert.equal(zeroDepth.exploredStates, 1);

    const zeroTime = core.solver.solveLevel(l30, { timeoutMs: 0 });
    ctx.assert.equal(zeroTime.solvable, false);
    ctx.assert.equal(zeroTime.timedOut, true);
  },
});

defineTest({
  id: 'T2-F23-04',
  tier: 2,
  features: ['F23'],
  title: 'Solver detects unsolvable post-move oneway trap and recovers nextHintMove after undoMove',
  tags: ['core', 'negative', 'solver', 'oneway', 'undo'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    // Moving b1 [0,0]->[1,0] crosses right-oneway into a walled pocket [1,0] with no exit (walls at [2,0],[1,1]);
    // instead b1 should go down [0,0]->[0,2]->[2,2] (slot)
    const trapLevel = {
      id: 'SYNTH_ONEWAY_TRAP',
      chapter: 4,
      index: 99,
      name: 'OnewayTrap',
      size: [3, 3],
      par: 2,
      blocks: [{ id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' }],
      threads: [],
      slots: [{ id: 's1', cell: [2, 2], accepts: 'pink' }],
      walls: [[2, 0], [1, 1], [2, 1]],
      oneways: [{ cell: [1, 0], dir: 'right' }],
    };

    const s0 = core.state.createGameState(trapLevel);
    const initialSolve = core.solver.solveFromState(s0);
    ctx.assert.equal(initialSolve.solvable, true);
    ctx.assert.equal(initialSolve.optimalSteps, 2);

    // Trigger post-move unsolvable trap
    const trapped = core.state.applyMove(s0, 'b1', [1, 0]);
    ctx.assert.equal(trapped.validation.valid, true);
    const deadSolve = core.solver.solveFromState(trapped.state);
    ctx.assert.equal(deadSolve.solvable, false);
    ctx.assert.equal(deadSolve.optimalSteps, null);
    ctx.assert.equal(deadSolve.nextHintMove, null);

    // Undo recovers solvability and valid nextHintMove
    const recovered = core.state.undoMove(trapped.state).state;
    const hintSolve = core.solver.solveFromState(recovered);
    ctx.assert.equal(hintSolve.solvable, true);
    ctx.assert.assert(hintSolve.nextHintMove !== null);
    ctx.assert.equal(hintSolve.nextHintMove.blockId, 'b1');
  },
});

defineTest({
  id: 'T2-F23-05',
  tier: 2,
  features: ['F23'],
  title: 'All 40 campaign + 14 daily levels certify 0 deadlocks, optimalSteps===par, and 3-star solution',
  tags: ['core', 'bva', 'solver', 'certification'],
  timeoutMs: 90000,
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const all = levels.getAllLevels();
    ctx.assert.equal(all.length, 54);

    for (const lvl of all) {
      const res = core.solver.solveLevel(lvl, {
        maxStates: 100000,
        maxDepth: 60,
        timeoutMs: 15000,
      });
      ctx.assert.equal(res.initialDeadlocked, false, `${lvl.id} has initial deadlock`);
      ctx.assert.equal(res.timedOut, false, `${lvl.id} solver timed out`);
      ctx.assert.equal(res.solvable, true, `${lvl.id} is unsolvable`);
      ctx.assert.equal(res.optimalSteps, lvl.par, `${lvl.id} optimalSteps (${res.optimalSteps}) !== par (${lvl.par})`);
      ctx.assert.equal(res.solutionMoves.length, lvl.par, `${lvl.id} solutionMoves length mismatch`);
      ctx.assert.assert(res.nextHintMove !== null, `${lvl.id} missing nextHintMove`);

      let cur = core.state.createGameState(lvl);
      for (const m of res.solutionMoves) {
        const applied = core.state.applyMove(cur, m.blockId, m.to);
        ctx.assert.equal(applied.validation.valid, true, `${lvl.id} invalid move in solutionMoves`);
        cur = applied.state;
      }
      ctx.assert.equal(cur.won, true, `${lvl.id} replay did not win`);
      ctx.assert.equal(core.rules.calculateStars(cur.steps, lvl.par), 3, `${lvl.id} optimal replay must earn 3★`);
    }
  },
});
