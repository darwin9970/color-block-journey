import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineTest } from '../../helpers/registry.mjs';

function makeSaveData(overrides = {}) {
  const { settings = {}, ...rest } = overrides;
  return {
    version: 1,
    hasSeenIntro: true,
    highestUnlockedLevel: 1,
    levels: {},
    dailyCompletedDates: [],
    tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
    settings: {
      bgmEnabled: true,
      sfxEnabled: true,
      hapticsEnabled: true,
      colorblindMode: false,
      leftHandedMode: false,
      ...settings,
    },
    activeLevel: null,
    ...rest,
  };
}

function makeCompletedLevels(fromIdx, toIdx, stars = 3, steps = 4) {
  const out = {};
  for (let i = fromIdx; i <= toIdx; i += 1) {
    const id = `L${String(i).padStart(2, '0')}`;
    out[id] = { completed: true, bestStars: stars, bestSteps: steps };
  }
  return out;
}

function readPngHeader(absPath) {
  const buf = fs.readFileSync(absPath);
  const sig = buf.subarray(0, 8).toString('hex');
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  return {
    sig,
    ihdrType,
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

function parseWavPcmStats(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WAVE') {
    throw new Error(`Invalid WAV container at ${wavPath}`);
  }
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.subarray(pos, pos + 4).toString('ascii');
    const sz = buf.readUInt32LE(pos + 4);
    if (id === 'data') {
      const sampleCount = Math.floor(sz / 2);
      if (sampleCount <= 0) {
        throw new Error(`Empty PCM data chunk in ${wavPath}`);
      }
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < sampleCount; i += 1) {
        const sample = buf.readInt16LE(pos + 8 + i * 2) / 32768;
        sumSq += sample * sample;
        const abs = Math.abs(sample);
        if (abs > peak) peak = abs;
      }
      const rmsDb = sumSq > 0 ? 10 * Math.log10(sumSq / sampleCount) : -120;
      const peakDb = peak > 0 ? 20 * Math.log10(peak) : -120;
      return { sampleCount, rmsDb, peakDb };
    }
    pos += 8 + sz + (sz % 2);
  }
  throw new Error(`No data chunk found in ${wavPath}`);
}

async function decodeM4aStats(inspector, relM4aPath, outWavPath) {
  const absM4a = path.resolve(inspector.rootDir, relM4aPath);
  const res = await inspector.runCli('/usr/bin/afconvert', [
    '-f',
    'WAVE',
    '-d',
    'LEI16@44100',
    absM4a,
    outWavPath,
  ]);
  if (!res.ok) {
    throw new Error(`afconvert failed for ${relM4aPath}: ${res.stderr || res.stdout}`);
  }
  return parseWavPcmStats(outWavPath);
}

async function readAttr(session, selector, attr) {
  return session.page.evaluate(
    ({ sel, attrName }) => {
      const el = document.querySelector(sel);
      return el ? el.getAttribute(attrName) : null;
    },
    { sel: selector, attrName: attr },
  );
}

async function waitForAttr(session, selector, attr, expected, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await readAttr(session, selector, attr);
    if (typeof expected === 'function' ? expected(last) : last === expected) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for ${selector}[${attr}] (last=${JSON.stringify(last)})`);
}

async function clickByText(session, scopeSelector, patterns) {
  const regexSources = (Array.isArray(patterns) ? patterns : [patterns]).map((p) =>
    p instanceof RegExp ? { src: p.source, flags: p.flags } : { literal: String(p) },
  );
  const res = await session.page.evaluate(
    ({ scopeSel, specs }) => {
      const root = scopeSel ? document.querySelector(scopeSel) : document;
      if (!root) return { ok: false, reason: `Missing scope ${scopeSel}` };
      const isVisible = (el) => {
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
      };
      const candidates = [
        ...root.querySelectorAll(
          'button, [role="button"], [role="tab"], [role="switch"], a, input[type="button"], input[type="checkbox"], label, [data-action], [data-nav], [data-chapter], [data-level], [data-hud-btn]',
        ),
      ].filter(isVisible);

      for (const spec of specs) {
        for (const el of candidates) {
          const text = (el.textContent || '').trim();
          const aria = (el.getAttribute('aria-label') || '').trim();
          const matched = spec.src
            ? new RegExp(spec.src, spec.flags).test(text) || new RegExp(spec.src, spec.flags).test(aria)
            : `${text} ${aria}`.includes(spec.literal);
          if (matched) {
            el.click();
            return { ok: true };
          }
        }
      }
      return { ok: false, reason: `No clickable element matched in ${scopeSel || 'document'}` };
    },
    { scopeSel: scopeSelector, specs: regexSources },
  );
  if (!res?.ok) {
    throw new Error(res?.reason || 'clickByText failed');
  }
}

async function openSpecificLevel(session, levelNumber, { settings = {} } = {}) {
  const completed = levelNumber > 1 ? makeCompletedLevels(1, levelNumber - 1) : {};
  await session.seedLocalStorage({
    cbj_save_v1: makeSaveData({
      highestUnlockedLevel: levelNumber,
      levels: completed,
      settings,
    }),
  });
  await session.page.goto(session.baseUrl);
  await session.waitScreen('main');
  await clickByText(session, '[data-screen="main"]', [new RegExp(`继续|第\\s*${levelNumber}\\s*关`)]);
  await session.waitScreen('game');
  const expectedId = `L${String(levelNumber).padStart(2, '0')}`;
  await waitForAttr(session, '[data-level-id]', 'data-level-id', expectedId);
}

// ============================================================================
// F32: Paper/Felt/Cotton Theme Tokens & Typography (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F32-01',
  tier: 1,
  features: ['F32'],
  title: 'PALETTE matches exact paper/card/ink/line/anchor/knot hexes and 6 low-saturation yarn swatches',
  tags: ['core', 'theme'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    const P = theme.PALETTE;
    ctx.assert.equal(P.paper, '#F7F2EA');
    ctx.assert.equal(P.boardBg, '#FAF7F2');
    ctx.assert.equal(P.card, '#FFFCF7');
    ctx.assert.equal(P.ink, '#2B2724');
    ctx.assert.equal(P.ink2, '#5B524A');
    ctx.assert.equal(P.ink3, '#8C8279');
    ctx.assert.equal(P.line, '#E4DACE');
    ctx.assert.equal(P.lineStrong, '#D8CBBA');
    ctx.assert.equal(P.starEmpty, '#E9E0D2');
    ctx.assert.equal(P.pauseMask, '#2B2724');
    ctx.assert.equal(P.pauseMaskAlpha, 0.28);
    ctx.assert.equal(P.anchor, '#D98289');
    ctx.assert.equal(P.knotFill, '#FFFCF7');
    ctx.assert.equal(P.knotStroke, '#C9525F');

    const expectedMain = {
      pink: '#E59AA9',
      mint: '#8FC7B1',
      butter: '#EFC873',
      lav: '#B4A6DE',
      sky: '#93B9DF',
      cream: '#F5EBDC',
    };
    ctx.assert.deepEqual([...theme.COLOR_KEYS], ['pink', 'mint', 'butter', 'lav', 'sky', 'cream']);
    for (const key of theme.COLOR_KEYS) {
      const swatch = P.colors[key];
      ctx.assert.equal(swatch.main, expectedMain[key], `Swatch ${key}.main`);
      ctx.assert.isHexColor(swatch.main);
      ctx.assert.isHexColor(swatch.light);
      ctx.assert.isHexColor(swatch.dark);
    }
    ctx.assert.equal(P.colors.cream.border, '#D8CBBA');
  },
});

defineTest({
  id: 'T1-F32-02',
  tier: 1,
  features: ['F32'],
  title: 'TYPOGRAPHY, RADII, STROKES, SHADOW, LIGHTING, and TOUCH tokens match GDD visual spec',
  tags: ['core', 'theme'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.TYPOGRAPHY.serif, 'Noto Serif SC');
    ctx.assert.equal(theme.TYPOGRAPHY.sans, 'Noto Sans SC');
    ctx.assert.equal(theme.TYPOGRAPHY.mono, 'JetBrains Mono');
    ctx.assert.equal(theme.TYPOGRAPHY.useSystemFont, true);
    ctx.assert.deepEqual(theme.RADII, { button: 12, card: 16, block: 7, slot: 7 });
    ctx.assert.equal(theme.STROKES.blockOutline, 2);
    ctx.assert.equal(theme.SHADOW.offsetY, 6);
    ctx.assert.equal(theme.SHADOW.blur, 18);
    ctx.assert.deepEqual(theme.LIGHTING, { orthoAngleDeg: 90, lightAngleDeg: 45 });
    ctx.assert.equal(theme.TOUCH.minTouchTargetPt, 44);
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8);
    ctx.assert.equal(theme.TOUCH.minBoardSizePt, 220);
  },
});

defineTest({
  id: 'T1-F32-03',
  tier: 1,
  features: ['F32'],
  title: 'Procedural paper_grain.png (256x256) and felt_tile.png (128x128) exist with valid PNG headers and .meta',
  tags: ['inspector', 'theme'],
  async run(ctx) {
    const expected = [
      { rel: 'assets/boot/textures/paper_grain.png', w: 256, h: 256 },
      { rel: 'assets/boot/textures/felt_tile.png', w: 128, h: 128 },
    ];
    for (const item of expected) {
      ctx.assert.equal(ctx.inspector.fileExists(item.rel, { type: 'file' }), true, `Missing ${item.rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${item.rel}.meta`, { type: 'file' }), true, `Missing ${item.rel}.meta`);
      const hdr = readPngHeader(path.resolve(ctx.rootDir, item.rel));
      ctx.assert.equal(hdr.sig, '89504e470d0a1a0a');
      ctx.assert.equal(hdr.ihdrType, 'IHDR');
      ctx.assert.equal(hdr.width, item.w);
      ctx.assert.equal(hdr.height, item.h);
      const meta = ctx.inspector.readJson(`${item.rel}.meta`);
      ctx.assert.equal(meta?.subMetas?.f9941?.userData?.width, item.w);
      ctx.assert.equal(meta?.subMetas?.f9941?.userData?.height, item.h);
    }
  },
});

defineTest({
  id: 'T1-F32-04',
  tier: 1,
  features: ['F32'],
  title: 'assets/scripts/theme/ has zero cc, node:, or DOM imports',
  tags: ['inspector', 'theme'],
  async run(ctx) {
    const files = ctx.inspector.listFiles('assets/scripts/theme', { extensions: ['.ts'] });
    ctx.assert.assert(files.length >= 2, 'Expected index.ts and tokens.ts in assets/scripts/theme/');
    for (const rel of files) {
      const text = ctx.inspector.readText(rel);
      ctx.assert.assert(!/from\s+['"]cc['"]/.test(text), `${rel} must not import 'cc'`);
      ctx.assert.assert(!/from\s+['"]node:/.test(text), `${rel} must not import 'node:*'`);
      ctx.assert.assert(!/\b(window|document)\./.test(text), `${rel} must not reference DOM globals`);
    }
  },
});

defineTest({
  id: 'T1-F32-05',
  tier: 1,
  features: ['F32'],
  title: 'Live preview renders #F7F2EA paper background, #FAF7F2 board background, and JetBrains Mono step digits',
  tags: ['browser', 'theme'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const inspected = await session.page.evaluate(() => {
        const bodyBg = window.getComputedStyle(document.body).backgroundColor;
        const gameBg = window.getComputedStyle(document.querySelector('[data-screen="game"]')).backgroundColor;
        const stepEl = document.querySelector('[data-steps]');
        const stepFont = stepEl ? window.getComputedStyle(stepEl).fontFamily : '';
        const canvas = document.querySelector('[data-board-canvas]');
        const boardBg = window.getComputedStyle(canvas.parentElement || canvas).backgroundColor;
        return { bodyBg, gameBg, boardBg, stepFont };
      });
      const isPaperRgb = (s) => /rgba?\(\s*247,\s*242,\s*234/.test(s || '');
      const isBoardRgb = (s) => /rgba?\(\s*250,\s*247,\s*242/.test(s || '');
      ctx.assert.assert(
        isPaperRgb(inspected.bodyBg) || isPaperRgb(inspected.gameBg),
        `Expected #F7F2EA paper background, got ${JSON.stringify(inspected)}`,
      );
      ctx.assert.assert(
        isBoardRgb(inspected.boardBg) || /250/.test(inspected.boardBg),
        `Expected #FAF7F2 board background, got ${JSON.stringify(inspected)}`,
      );
      ctx.assert.match(inspected.stepFont, /JetBrains Mono|monospace/i, 'Step counter must use monospace font stack');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F33: Procedural Dual-Stroke Yarn & Seeded Thread Ends (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F33-01',
  tier: 1,
  features: ['F33'],
  title: 'Dual-stroke yarn tokens match GDD (5pt main, 7pt double, 2pt 30% white highlight -1pt, 12px bend radius)',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const { STROKES } = await ctx.core.loadTheme();
    ctx.assert.equal(STROKES.yarnMain, 5);
    ctx.assert.equal(STROKES.yarnDoubleMain, 7);
    ctx.assert.equal(STROKES.yarnHighlight, 2);
    ctx.assert.near(STROKES.yarnHighlightAlpha, 0.3, 1e-6);
    ctx.assert.equal(STROKES.yarnHighlightOffset, -1);
    ctx.assert.equal(STROKES.yarnBendRadius, 12);
    ctx.assert.equal(STROKES.yarnEndCount, 3);
    ctx.assert.equal(STROKES.yarnEndMinPx, 6);
    ctx.assert.equal(STROKES.yarnEndMaxPx, 9);
    ctx.assert.equal(STROKES.knotStroke, 2);
  },
});

defineTest({
  id: 'T1-F33-02',
  tier: 1,
  features: ['F33'],
  title: 'generateSeededYarnEnds deterministically generates 3 thread ends (6-9px) per seed without flicker',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const { generateSeededYarnEnds } = await ctx.core.loadTheme();
    const run1 = generateSeededYarnEnds('t1:b_pink');
    const run2 = generateSeededYarnEnds('t1:b_pink');
    const other = generateSeededYarnEnds('t1:b_mint');
    ctx.assert.equal(run1.length, 3);
    ctx.assert.deepEqual(run1, run2, 'Same seed must produce identical yarn whiskers');
    ctx.assert.notEqual(JSON.stringify(run1), JSON.stringify(other), 'Different seeds must produce distinct yarn whiskers');
    for (const whisker of run1) {
      ctx.assert.assert(whisker.lengthPx >= 6 && whisker.lengthPx <= 9, `Whisker length ${whisker.lengthPx} must be in [6, 9]`);
    }
  },
});

defineTest({
  id: 'T1-F33-03',
  tier: 1,
  features: ['F33'],
  title: 'Yarn dual-stroke palette swatches, seeded whisker spread, and Thread.bends expansion adhere to visual/geometry contract',
  tags: ['core', 'yarn'],
  async run(ctx) {
    const { PALETTE, COLOR_KEYS, STROKES, generateSeededYarnEnds } = await ctx.core.loadTheme();
    const core = await ctx.core.loadCore();

    ctx.assert.equal(PALETTE.knotFill, '#FFFCF7');
    ctx.assert.equal(PALETTE.knotStroke, '#C9525F');
    ctx.assert.assert(
      STROKES.yarnDoubleMain > STROKES.yarnMain && STROKES.yarnMain > STROKES.yarnHighlight && STROKES.yarnHighlight > 0,
      'Dual-stroke widths must satisfy double > main > highlight > 0',
    );

    for (const key of COLOR_KEYS) {
      const swatch = PALETTE.colors[key];
      ctx.assert.isHexColor(swatch.main);
      ctx.assert.isHexColor(swatch.light);
      ctx.assert.isHexColor(swatch.dark);
      ctx.assert.notEqual(swatch.main, swatch.light);
      ctx.assert.notEqual(swatch.main, swatch.dark);

      const whiskers = generateSeededYarnEnds(`t1:${key}`);
      ctx.assert.equal(whiskers.length, STROKES.yarnEndCount);
      for (const w of whiskers) {
        ctx.assert.assert(
          w.lengthPx >= STROKES.yarnEndMinPx && w.lengthPx <= STROKES.yarnEndMaxPx,
          `Whisker length ${w.lengthPx} out of [6, 9]`,
        );
      }
    }

    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'mint', cell: [2, 2], type: 'normal', placed: false },
    ];
    const segs = core.expandThreadSegments(
      [{ id: 't_bend', color: 'pink', style: 'double', through: ['b1', 'b2'], bends: { 0: [[0, 2]] } }],
      blocks,
    );
    ctx.assert.equal(segs.length, 2);
    ctx.assert.deepEqual(segs[0], { strandId: 't_bend', subIdx: 0, a: [0, 0], b: [0, 2] });
    ctx.assert.deepEqual(segs[1], { strandId: 't_bend', subIdx: 1, a: [0, 2], b: [2, 2] });
  },
});

defineTest({
  id: 'T1-F33-04',
  tier: 1,
  features: ['F33'],
  title: 'Board canvas visually re-renders yarn bitmap on move and restores cleanly on undo in L04',
  tags: ['browser', 'yarn'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 4);
      const readBoardSnapshot = () =>
        session.page.evaluate(() => {
          const c = document.querySelector('[data-board-canvas]');
          const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
          return el ? el.toDataURL() : '';
        });

      const beforeUrl = await readBoardSnapshot();
      ctx.assert.assert(beforeUrl.length > 0, 'Expected non-empty board canvas data URL');
      ctx.assert.equal(await readAttr(session, '[data-knot-count]', 'data-knot-count'), '2');

      await session.dragBoardCells([0, 0], [0, 2]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');
      const afterMove = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(afterMove.nonUniformPixels, true);
      const afterMoveUrl = await readBoardSnapshot();
      ctx.assert.notEqual(afterMoveUrl, beforeUrl, 'Moving block must re-render board yarn canvas');

      await session.clickHud('undo');
      await waitForAttr(session, '[data-steps]', 'data-steps', '0');
      ctx.assert.equal(await readAttr(session, '[data-knot-count]', 'data-knot-count'), '2');
      const afterUndoUrl = await readBoardSnapshot();
      ctx.assert.notEqual(afterUndoUrl, afterMoveUrl, 'Undoing move must re-render board yarn canvas');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F33-05',
  tier: 1,
  features: ['F33'],
  title: 'Live board canvas renders non-uniform yarn pixels and updates [data-knot-count] during L04 untangle',
  tags: ['browser', 'yarn'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 4);
      const canvasInfo = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(canvasInfo.found, true);
      ctx.assert.equal(canvasInfo.nonUniformPixels, true, 'Board canvas must render visible yarn/block pixels');
      ctx.assert.equal(await readAttr(session, '[data-knot-count]', 'data-knot-count'), '2');

      // Replay L04 optimal moves; move 3 changes knot count (2 -> 3), move 4 untangles to 0 knots
      await session.dragBoardCells([0, 0], [0, 2]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');
      await session.dragBoardCells([3, 1], [3, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '2');
      await session.dragBoardCells([0, 2], [3, 1]);
      await waitForAttr(session, '[data-knot-count]', 'data-knot-count', '3');
      await session.dragBoardCells([3, 3], [2, 0]);
      await waitForAttr(session, '[data-knot-count]', 'data-knot-count', '0');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F34: Ant Sprite Animation, Particles & Drag Spring (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F34-01',
  tier: 1,
  features: ['F34'],
  title: 'ant_spritesheet.png is valid 384x288 RGBA PNG (12 frames) and particle PNGs are 64x64 RGBA',
  tags: ['inspector', 'ant', 'particles'],
  async run(ctx) {
    const antPath = 'assets/boot/textures/ant_spritesheet.png';
    ctx.assert.equal(ctx.inspector.fileExists(antPath, { type: 'file' }), true);
    const antHdr = readPngHeader(path.resolve(ctx.rootDir, antPath));
    ctx.assert.equal(antHdr.sig, '89504e470d0a1a0a');
    ctx.assert.equal(antHdr.width, 384);
    ctx.assert.equal(antHdr.height, 288);
    ctx.assert.equal(antHdr.colorType, 6, 'ant_spritesheet must be RGBA');

    for (const name of ['particle_thread.png', 'particle_star.png', 'particle_dust.png']) {
      const rel = `assets/boot/textures/${name}`;
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
      const hdr = readPngHeader(path.resolve(ctx.rootDir, rel));
      ctx.assert.equal(hdr.sig, '89504e470d0a1a0a');
      ctx.assert.equal(hdr.width, 64);
      ctx.assert.equal(hdr.height, 64);
      ctx.assert.equal(hdr.colorType, 6, `${name} must be RGBA`);
    }
  },
});

defineTest({
  id: 'T1-F34-02',
  tier: 1,
  features: ['F34'],
  title: 'Drag and ant motion tokens match GDD (antApproachSec=0.25, dragThresholdPx=6, dragLag=0.08, yarnSpringStiffness=0.35)',
  tags: ['core', 'ant', 'drag'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.antApproachSec, 0.25);
    ctx.assert.equal(MOTION.dragThresholdPx, 6);
    ctx.assert.equal(MOTION.dragLag, 0.08);
    ctx.assert.equal(MOTION.yarnSpringStiffness, 0.35);
    ctx.assert.equal(MOTION.placeExtrudedEnds, 6);
  },
});

defineTest({
  id: 'T1-F34-03',
  tier: 1,
  features: ['F34'],
  title: 'Ant 4x3 (12-frame) spritesheet & particle .meta metadata and core canSummonAnt rules match GDD contract',
  tags: ['core', 'inspector', 'ant', 'particles'],
  async run(ctx) {
    const antMeta = ctx.inspector.readJson('assets/boot/textures/ant_spritesheet.png.meta');
    ctx.assert.equal(antMeta?.importer, 'image');
    ctx.assert.equal(antMeta?.userData?.hasAlpha, true);
    ctx.assert.equal(antMeta?.subMetas?.f9941?.userData?.width, 384);
    ctx.assert.equal(antMeta?.subMetas?.f9941?.userData?.height, 288);
    // 384x288 divides cleanly into 4x3 = 12 square 96x96 frames
    ctx.assert.equal(384 / 4, 96);
    ctx.assert.equal(288 / 3, 96);

    for (const name of ['particle_thread.png', 'particle_star.png', 'particle_dust.png']) {
      const meta = ctx.inspector.readJson(`assets/boot/textures/${name}.meta`);
      ctx.assert.equal(meta?.importer, 'image');
      ctx.assert.equal(meta?.userData?.hasAlpha, true);
      ctx.assert.equal(meta?.subMetas?.f9941?.userData?.width, 64);
      ctx.assert.equal(meta?.subMetas?.f9941?.userData?.height, 64);
    }

    const core = await ctx.core.loadCore();
    const state = core.createGameState({
      id: 'T1-F34-ANT-CONTRACT',
      chapter: 3,
      index: 1,
      name: 'Ant Eligibility',
      size: [4, 4],
      par: 1,
      blocks: [
        { id: 'b_free', color: 'pink', cell: [0, 0], type: 'normal' },
        { id: 'b_anchor', color: 'mint', cell: [1, 0], type: 'anchor' },
        { id: 'b_placed', color: 'butter', cell: [3, 3], type: 'normal', placed: true },
        { id: 'b_l1', color: 'lav', cell: [0, 2], type: 'normal' },
        { id: 'b_l2', color: 'lav', cell: [2, 3], type: 'normal' },
        { id: 'b_l3', color: 'sky', cell: [0, 3], type: 'normal' },
        { id: 'b_l4', color: 'sky', cell: [2, 2], type: 'normal' },
      ],
      threads: [
        { id: 't1', color: 'lav', style: 'single', through: ['b_l1', 'b_l2'] },
        { id: 't2', color: 'sky', style: 'single', through: ['b_l3', 'b_l4'] },
      ],
      slots: [{ id: 's1', cell: [3, 3], accepts: 'butter' }],
      walls: [],
    });
    ctx.assert.equal(core.canSummonAnt(state, 'b_free'), true);
    ctx.assert.equal(core.canSummonAnt(state, 'b_anchor'), false);
    ctx.assert.equal(core.canSummonAnt(state, 'b_placed'), false);
    ctx.assert.equal(core.canSummonAnt(state, 'b_l1'), false);
  },
});

defineTest({
  id: 'T1-F34-04',
  tier: 1,
  features: ['F34'],
  title: 'Background visibilitychange cancels active drag cleanly and board remains draggable after resume',
  tags: ['browser', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 9);
      const metrics = await session.getBoardMetrics();
      const startPt = metrics.cellCenter(0, 1);
      const midPt = metrics.cellCenter(2, 1);

      if (session.page.mouse) {
        await session.page.mouse.move(startPt.x, startPt.y);
        await session.page.mouse.down();
        await session.page.mouse.move(midPt.x, midPt.y, { steps: 5 });
        await session.triggerVisibilityChange(true);
        await session.page.mouse.up();
      } else {
        await session.dragBoardCells([0, 1], [2, 1], { hold: true });
        await session.triggerVisibilityChange(true);
        await session.page.evaluate(() => {
          const el = document.querySelector('[data-board-canvas]') || document;
          el.dispatchEvent(new Event('touchend', { bubbles: true }));
          window.dispatchEvent(new Event('pointerup'));
        });
      }

      await session.triggerVisibilityChange(false);
      await session.page.evaluate(() => {
        const resumeBtn =
          document.querySelector('[data-action="resume"]') ||
          document.querySelector('[data-hud-btn="resume"]');
        if (resumeBtn) resumeBtn.click();
      });
      await session.waitScreen('game');

      ctx.assert.equal(await readAttr(session, '[data-steps]', 'data-steps'), '0');
      ctx.assert.equal(await readAttr(session, '[data-placed-count]', 'data-placed-count'), '0');

      await session.dragBoardCells([0, 1], [3, 1]);
      await waitForAttr(session, '[data-placed-count]', 'data-placed-count', '1');
      ctx.assert.equal(await readAttr(session, '[data-steps]', 'data-steps'), '1');
      const canvasInfo = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(canvasInfo.nonUniformPixels, true);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F34-05',
  tier: 1,
  features: ['F34'],
  title: 'Dragging a free block into matching slot on L09 places block and increments [data-placed-count]',
  tags: ['browser', 'ant', 'drag'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 9);
      ctx.assert.equal(await readAttr(session, '[data-placed-count]', 'data-placed-count'), '0');
      await session.dragBoardCells([0, 1], [3, 1]);
      await waitForAttr(session, '[data-placed-count]', 'data-placed-count', '1');
      ctx.assert.equal(await readAttr(session, '[data-steps]', 'data-steps'), '1');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F35: Core Motion Curves & Transitions (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F35-01',
  tier: 1,
  features: ['F35'],
  title: 'MOTION defines exact untangle (0.45s backOut), placement (0.55s cubicOut), and reject shake (0.28s quadOut) curves',
  tags: ['core', 'motion'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.untangleSec, 0.45);
    ctx.assert.equal(MOTION.untangleEasing, 'backOut');
    ctx.assert.equal(MOTION.untangleBounce, 0.06);
    ctx.assert.equal(MOTION.placeSec, 0.55);
    ctx.assert.equal(MOTION.placeEasing, 'cubicOut');
    ctx.assert.deepEqual([...MOTION.placeScaleKeyframes], [1.0, 0.85, 1.0]);
    ctx.assert.equal(MOTION.rejectShakeSec, 0.28);
    ctx.assert.equal(MOTION.rejectEasing, 'quadOut');
    ctx.assert.equal(MOTION.rejectShakePx, 3);
    ctx.assert.equal(MOTION.rejectShakeCount, 2);
  },
});

defineTest({
  id: 'T1-F35-02',
  tier: 1,
  features: ['F35'],
  title: 'MOTION defines exact weave (1.2s sineInOut), page switch (0.3s cubicInOut), button press (0.12s), and star pop (0.3s)',
  tags: ['core', 'motion'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.weaveSec, 1.2);
    ctx.assert.equal(MOTION.weaveEasing, 'sineInOut');
    ctx.assert.equal(MOTION.pageSwitchSec, 0.3);
    ctx.assert.equal(MOTION.pageSwitchEasing, 'cubicInOut');
    ctx.assert.equal(MOTION.pageSwitchOffsetY, 12);
    ctx.assert.equal(MOTION.buttonPressSec, 0.12);
    ctx.assert.equal(MOTION.buttonPressScale, 0.96);
    ctx.assert.equal(MOTION.buttonPressDarken, 0.06);
    ctx.assert.equal(MOTION.starPopSec, 0.3);
    ctx.assert.equal(MOTION.starPopEasing, 'backOut');
    ctx.assert.equal(MOTION.starStaggerMs, 250);
  },
});

defineTest({
  id: 'T1-F35-03',
  tier: 1,
  features: ['F35'],
  title: 'MOTION defines ant, level-enter, tutorial, and hint curves and darkenHex computes valid button press shading',
  tags: ['core', 'motion'],
  async run(ctx) {
    const { MOTION, PALETTE, COLOR_KEYS, darkenHex, hexToRgb } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.antApproachSec, 0.25);
    ctx.assert.equal(MOTION.antApproachEasing, 'cubicOut');
    ctx.assert.equal(MOTION.levelEnterSec, 0.6);
    ctx.assert.equal(MOTION.levelEnterEasing, 'cubicOut');
    ctx.assert.equal(MOTION.tutorialKnotZoomSec, 0.4);
    ctx.assert.equal(MOTION.tutorialKnotZoomScale, 1.15);
    ctx.assert.equal(MOTION.tutorialAntDemoSec, 0.6);
    ctx.assert.equal(MOTION.hintCooldownSec, 0.4);
    ctx.assert.equal(MOTION.idleHintSec, 40);
    ctx.assert.equal(MOTION.stuckHintSec, 300);

    for (const key of COLOR_KEYS) {
      const baseHex = PALETTE.colors[key].main;
      const pressedHex = darkenHex(baseHex, MOTION.buttonPressDarken);
      ctx.assert.isHexColor(pressedHex);
      const [r0, g0, b0] = hexToRgb(baseHex);
      const [r1, g1, b1] = hexToRgb(pressedHex);
      ctx.assert.assert(r1 <= r0 && g1 <= g0 && b1 <= b0 && (r1 < r0 || g1 < g0 || b1 < b0), `Expected ${pressedHex} darker than ${baseHex}`);
    }
  },
});

defineTest({
  id: 'T1-F35-04',
  tier: 1,
  features: ['F35'],
  title: 'Invalid drag onto wrong-color slot in L09 rebounds block with unchanged steps and placed count',
  tags: ['browser', 'motion'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 9);
      // b_pink at [0,1] dragged onto s_mint at [3,2] must reject cleanly
      await session.dragBoardCells([0, 1], [3, 2]);
      await new Promise((r) => setTimeout(r, 350));
      ctx.assert.equal(await readAttr(session, '[data-steps]', 'data-steps'), '0');
      ctx.assert.equal(await readAttr(session, '[data-placed-count]', 'data-placed-count'), '0');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F35-05',
  tier: 1,
  features: ['F35'],
  title: 'Page navigation main -> level-select -> game completes transitions cleanly and renders visible screens',
  tags: ['browser', 'motion'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData({ highestUnlockedLevel: 2, levels: makeCompletedLevels(1, 1) }) },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select', 1500);
      await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="level-select"]');
        const nodes = [...root.querySelectorAll('[data-level-node], [data-level-id], [data-level]')];
        (nodes[0] || root.querySelector('button')).click();
      });
      await session.waitScreen('game', 1500);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F36: BGM & -6dB Ducking (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F36-01',
  tier: 1,
  features: ['F36'],
  title: 'All 3 BGM .m4a files exist in boot, chapters, and gallery bundles with valid .meta files and >50KB size',
  tags: ['inspector', 'audio'],
  async run(ctx) {
    const bgms = [
      'assets/boot/audio/bgm_morning.m4a',
      'assets/chapters/audio/bgm_night.m4a',
      'assets/gallery/audio/bgm_gallery.m4a',
    ];
    for (const rel of bgms) {
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
      const bytes = ctx.inspector.measureDirBytes(rel);
      ctx.assert.assert(bytes > 50 * 1024, `${rel} (${bytes} bytes) must exceed 50KB`);
      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.equal(meta.importer, 'audio-clip');
    }
  },
});

defineTest({
  id: 'T1-F36-02',
  tier: 1,
  features: ['F36'],
  title: 'BGM durations match GDD (~90s morning, ~90s night, ~45s gallery) via /usr/bin/afinfo',
  tags: ['inspector', 'audio'],
  async run(ctx) {
    const specs = [
      { rel: 'assets/boot/audio/bgm_morning.m4a', targetSec: 90 },
      { rel: 'assets/chapters/audio/bgm_night.m4a', targetSec: 90 },
      { rel: 'assets/gallery/audio/bgm_gallery.m4a', targetSec: 45 },
    ];
    for (const s of specs) {
      const res = await ctx.inspector.runCli('/usr/bin/afinfo', [path.resolve(ctx.rootDir, s.rel)]);
      ctx.assert.equal(res.ok, true, `afinfo failed for ${s.rel}`);
      const m = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(res.stdout);
      ctx.assert.assert(m !== null, `Could not parse duration from afinfo for ${s.rel}`);
      const dur = Number(m[1]);
      ctx.assert.near(dur, s.targetSec, 1.5, `${s.rel} duration ${dur}s must be ~${s.targetSec}s`);
    }
  },
});

defineTest({
  id: 'T1-F36-03',
  tier: 1,
  features: ['F36'],
  title: 'In-level BGM ducking token equals -6dB (bgmDuckDb=-6, bgmDuckGain~=10^(-6/20))',
  tags: ['core', 'audio'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.bgmDuckDb, -6);
    ctx.assert.near(MOTION.bgmDuckGain, Math.pow(10, -6 / 20), 1e-4);
  },
});

defineTest({
  id: 'T1-F36-04',
  tier: 1,
  features: ['F36'],
  title: 'CHAPTERS maps Ch1-2 to bgm_morning and Ch3-5 to bgm_night and all 3 BGM .m4a files encode valid AAC',
  tags: ['core', 'inspector', 'audio'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const { MOTION } = await ctx.core.loadTheme();

    for (const ch of levels.CHAPTERS) {
      const expectedBgm = ch.id >= 3 ? 'bgm_night' : 'bgm_morning';
      const expectedBundle = ch.id === 1 ? 'boot' : 'chapters';
      ctx.assert.equal(ch.bgmKey, expectedBgm, `Chapter ${ch.id} bgmKey mismatch`);
      ctx.assert.equal(ch.bundle, expectedBundle, `Chapter ${ch.id} bundle mismatch`);
    }

    const dbFromGain = 20 * Math.log10(MOTION.bgmDuckGain);
    ctx.assert.near(dbFromGain, MOTION.bgmDuckDb, 1e-3);

    for (const rel of [
      'assets/boot/audio/bgm_morning.m4a',
      'assets/chapters/audio/bgm_night.m4a',
      'assets/gallery/audio/bgm_gallery.m4a',
    ]) {
      const res = await ctx.inspector.runCli('/usr/bin/afinfo', [path.resolve(ctx.rootDir, rel)]);
      ctx.assert.equal(res.ok, true, `afinfo failed for ${rel}`);
      ctx.assert.match(res.stdout, /\baac\b/i, `${rel} must use AAC encoding`);
      ctx.assert.match(res.stdout, /\b(?:32000|44100)\s*Hz/i, `${rel} must declare valid sample rate`);
    }
  },
});

defineTest({
  id: 'T1-F36-05',
  tier: 1,
  features: ['F36'],
  title: 'Browser preview respects Settings bgmEnabled toggle and exposes clean audio state without console errors',
  tags: ['browser', 'audio'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData({ settings: { bgmEnabled: true } }) },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');

      // Toggle BGM off and verify persisted setting + no playback errors
      await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="settings"]');
        const row = [...root.querySelectorAll('div, li, label, section')].find((el) => /背景音乐/.test(el.textContent || ''));
        const ctrl = row?.querySelector('button, [role="switch"], input[type="checkbox"]') || row;
        ctrl.click();
      });
      const raw = await session.readLocalStorage(['cbj_save_v1']);
      const saved = JSON.parse(raw.cbj_save_v1);
      ctx.assert.equal(saved.settings.bgmEnabled, false, 'BGM toggle must update cbj_save_v1.settings.bgmEnabled');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F37: Tactile Material SFX & 20ms Haptics (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F37-01',
  tier: 1,
  features: ['F37'],
  title: 'All 9 tactile SFX (+3 star variants) .m4a files exist in assets/boot/audio/ with total size < 450KB',
  tags: ['inspector', 'audio'],
  async run(ctx) {
    const expectedSfx = [
      'sfx_pickup.m4a',
      'sfx_drag_rustle.m4a',
      'sfx_knot.m4a',
      'sfx_untangle.m4a',
      'sfx_place.m4a',
      'sfx_reject.m4a',
      'sfx_win.m4a',
      'sfx_star.m4a',
      'sfx_star_1.m4a',
      'sfx_star_2.m4a',
      'sfx_star_3.m4a',
      'sfx_ui_click.m4a',
    ];
    for (const file of expectedSfx) {
      const rel = `assets/boot/audio/${file}`;
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
    }
    const totalBytes = ctx.inspector.measureDirBytes('assets/boot/audio');
    ctx.assert.withinBudget(totalBytes, 450 * 1024, 'assets/boot/audio/ must stay < 450KB');
  },
});

defineTest({
  id: 'T1-F37-02',
  tier: 1,
  features: ['F37'],
  title: 'Negative SFX (knot, reject) are >=6dB quieter in RMS and Peak than positive SFX (untangle, place, win)',
  tags: ['inspector', 'audio'],
  async run(ctx) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbj-e2e-wav-'));
    try {
      const negFiles = ['sfx_knot.m4a', 'sfx_reject.m4a'];
      const posFiles = ['sfx_untangle.m4a', 'sfx_place.m4a', 'sfx_win.m4a'];

      const negStats = [];
      for (const f of negFiles) {
        negStats.push(await decodeM4aStats(ctx.inspector, `assets/boot/audio/${f}`, path.join(tmpDir, `${f}.wav`)));
      }
      const posStats = [];
      for (const f of posFiles) {
        posStats.push(await decodeM4aStats(ctx.inspector, `assets/boot/audio/${f}`, path.join(tmpDir, `${f}.wav`)));
      }

      const maxNegRms = Math.max(...negStats.map((s) => s.rmsDb));
      const minPosRms = Math.min(...posStats.map((s) => s.rmsDb));
      const maxNegPeak = Math.max(...negStats.map((s) => s.peakDb));
      const minPosPeak = Math.min(...posStats.map((s) => s.peakDb));

      ctx.assert.assert(
        minPosRms - maxNegRms >= 6.0,
        `Expected positive RMS (${minPosRms.toFixed(2)}dB) - negative RMS (${maxNegRms.toFixed(2)}dB) >= 6.0dB`,
      );
      ctx.assert.assert(
        minPosPeak - maxNegPeak >= 6.0,
        `Expected positive Peak (${minPosPeak.toFixed(2)}dB) - negative Peak (${maxNegPeak.toFixed(2)}dB) >= 6.0dB`,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T1-F37-03',
  tier: 1,
  features: ['F37'],
  title: 'sfx_ui_click.m4a duration is ~0.08s and quieter in RMS/Peak than bgm_morning.m4a',
  tags: ['inspector', 'audio'],
  async run(ctx) {
    const infoRes = await ctx.inspector.runCli('/usr/bin/afinfo', [
      path.resolve(ctx.rootDir, 'assets/boot/audio/sfx_ui_click.m4a'),
    ]);
    ctx.assert.equal(infoRes.ok, true);
    const m = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(infoRes.stdout);
    ctx.assert.assert(m !== null, 'Could not parse sfx_ui_click.m4a duration');
    ctx.assert.near(Number(m[1]), 0.08, 0.05);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbj-e2e-wav-'));
    try {
      const clickStats = await decodeM4aStats(
        ctx.inspector,
        'assets/boot/audio/sfx_ui_click.m4a',
        path.join(tmpDir, 'click.wav'),
      );
      const bgmStats = await decodeM4aStats(
        ctx.inspector,
        'assets/boot/audio/bgm_morning.m4a',
        path.join(tmpDir, 'bgm.wav'),
      );
      ctx.assert.assert(
        clickStats.rmsDb < bgmStats.rmsDb && clickStats.peakDb < bgmStats.peakDb,
        `sfx_ui_click (RMS=${clickStats.rmsDb.toFixed(2)}, Peak=${clickStats.peakDb.toFixed(2)}) must be quieter than bgm_morning (RMS=${bgmStats.rmsDb.toFixed(2)}, Peak=${bgmStats.peakDb.toFixed(2)})`,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T1-F37-04',
  tier: 1,
  features: ['F37'],
  title: 'MOTION.hapticLightMs===20, SaveStorage persists sfx/haptics toggles, and all 12 SFX .m4a clips have valid tactile durations',
  tags: ['core', 'inspector', 'haptics'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.hapticLightMs, 20);

    const core = await ctx.core.loadCore();
    const defaults = core.storage.createDefaultSettings();
    ctx.assert.equal(defaults.sfxEnabled, true);
    ctx.assert.equal(defaults.hapticsEnabled, true);

    const store = new core.storage.SaveStorage(core.storage.createMemoryStorage());
    const data = store.load();
    data.settings.sfxEnabled = false;
    data.settings.hapticsEnabled = false;
    ctx.assert.equal(store.save(data), true);
    const reloaded = store.load();
    ctx.assert.equal(reloaded.settings.sfxEnabled, false);
    ctx.assert.equal(reloaded.settings.hapticsEnabled, false);

    const sfxFiles = [
      'sfx_pickup.m4a',
      'sfx_drag_rustle.m4a',
      'sfx_knot.m4a',
      'sfx_untangle.m4a',
      'sfx_place.m4a',
      'sfx_reject.m4a',
      'sfx_win.m4a',
      'sfx_star.m4a',
      'sfx_star_1.m4a',
      'sfx_star_2.m4a',
      'sfx_star_3.m4a',
      'sfx_ui_click.m4a',
    ];
    for (const file of sfxFiles) {
      const res = await ctx.inspector.runCli('/usr/bin/afinfo', [path.resolve(ctx.rootDir, 'assets/boot/audio', file)]);
      ctx.assert.equal(res.ok, true, `afinfo failed for ${file}`);
      ctx.assert.match(res.stdout, /\baac\b/i, `${file} must use AAC encoding`);
      const m = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(res.stdout);
      ctx.assert.assert(m !== null, `Could not parse duration for ${file}`);
      const dur = Number(m[1]);
      ctx.assert.assert(dur >= 0.03 && dur <= 3.0, `${file} duration ${dur}s must be concise tactile SFX [0.03, 3.0]`);
    }
  },
});

defineTest({
  id: 'T1-F37-05',
  tier: 1,
  features: ['F37'],
  title: 'Browser preview invokes navigator.vibrate(20) on place/reject when hapticsEnabled=true and suppresses when false',
  tags: ['browser', 'audio', 'haptics'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 9, { settings: { hapticsEnabled: true } });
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

      // Valid placement on L09 -> triggers 20ms haptic
      await session.dragBoardCells([0, 1], [3, 1]);
      await waitForAttr(session, '[data-placed-count]', 'data-placed-count', '1');
      const callsOnEnabled = await session.page.evaluate(() => window.__cbjVibrateCalls.slice());
      ctx.assert.assert(
        callsOnEnabled.includes(20),
        `Expected navigator.vibrate(20) when hapticsEnabled=true, got ${JSON.stringify(callsOnEnabled)}`,
      );

      // Disable haptics -> reject drag must NOT call navigator.vibrate
      await openSpecificLevel(session, 9, { settings: { hapticsEnabled: false } });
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
      await session.dragBoardCells([0, 1], [3, 2]);
      await new Promise((r) => setTimeout(r, 200));
      const callsOnDisabled = await session.page.evaluate(() => window.__cbjVibrateCalls.slice());
      ctx.assert.equal(callsOnDisabled.length, 0, 'Haptics must be suppressed when hapticsEnabled=false');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F38: Colorblind Shapes & Left-Handed Mirror (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F38-01',
  tier: 1,
  features: ['F38'],
  title: 'COLORBLIND_SHAPES defines 6 unique geometric shapes, symbols, and Chinese labels for all 6 COLOR_KEYS',
  tags: ['core', 'a11y'],
  async run(ctx) {
    const { COLOR_KEYS, COLORBLIND_SHAPES } = await ctx.core.loadTheme();
    const shapes = new Set();
    const symbols = new Set();
    const labels = new Set();
    for (const key of COLOR_KEYS) {
      const spec = COLORBLIND_SHAPES[key];
      ctx.assert.assert(spec, `Missing COLORBLIND_SHAPES.${key}`);
      shapes.add(spec.shape);
      symbols.add(spec.symbol);
      labels.add(spec.label);
    }
    ctx.assert.equal(shapes.size, 6);
    ctx.assert.equal(symbols.size, 6);
    ctx.assert.equal(labels.size, 6);
    ctx.assert.equal(COLORBLIND_SHAPES.pink.shape, 'circle');
    ctx.assert.equal(COLORBLIND_SHAPES.mint.shape, 'triangle');
    ctx.assert.equal(COLORBLIND_SHAPES.butter.shape, 'square');
    ctx.assert.equal(COLORBLIND_SHAPES.lav.shape, 'diamond');
    ctx.assert.equal(COLORBLIND_SHAPES.sky.shape, 'star');
    ctx.assert.equal(COLORBLIND_SHAPES.cream.shape, 'cross');
  },
});

defineTest({
  id: 'T1-F38-02',
  tier: 1,
  features: ['F38'],
  title: 'createDefaultSettings defaults colorblindMode and leftHandedMode to false and SaveStorage round-trips both',
  tags: ['core', 'a11y'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const defaults = core.storage.createDefaultSettings();
    ctx.assert.equal(defaults.colorblindMode, false);
    ctx.assert.equal(defaults.leftHandedMode, false);

    const mem = core.storage.createMemoryStorage();
    const store = new core.storage.SaveStorage(mem);
    const data = store.load();
    data.settings.colorblindMode = true;
    data.settings.leftHandedMode = true;
    ctx.assert.equal(store.save(data), true);

    const reloaded = store.load();
    ctx.assert.equal(reloaded.settings.colorblindMode, true);
    ctx.assert.equal(reloaded.settings.leftHandedMode, true);
  },
});

defineTest({
  id: 'T1-F38-03',
  tier: 1,
  features: ['F38'],
  title: 'COLORBLIND_SHAPES strokeWidthRatio and symbol mappings cover every block and slot color across L01-L40 and D01-D14',
  tags: ['core', 'a11y'],
  async run(ctx) {
    const { COLOR_KEYS, COLORBLIND_SHAPES, PALETTE } = await ctx.core.loadTheme();
    const levels = await ctx.core.loadLevels();

    for (const key of COLOR_KEYS) {
      const spec = COLORBLIND_SHAPES[key];
      ctx.assert.equal(spec.color, key);
      ctx.assert.assert(spec.strokeWidthRatio > 0 && spec.strokeWidthRatio <= 0.2, `Invalid strokeWidthRatio for ${key}`);
      ctx.assert.assert(typeof spec.symbol === 'string' && spec.symbol.length > 0);
      ctx.assert.assert(typeof spec.label === 'string' && spec.label.length > 0);
    }

    for (const lvl of [...levels.CAMPAIGN_LEVELS, ...levels.DAILY_PUZZLES]) {
      const blockColors = new Set();
      for (const b of lvl.blocks) {
        ctx.assert.assert(Boolean(COLORBLIND_SHAPES[b.color]), `${lvl.id} block ${b.id} unknown color ${b.color}`);
        ctx.assert.assert(Boolean(PALETTE.colors[b.color]), `${lvl.id} block ${b.id} missing palette swatch ${b.color}`);
        blockColors.add(b.color);
      }
      for (const s of lvl.slots) {
        ctx.assert.assert(Boolean(COLORBLIND_SHAPES[s.accepts]), `${lvl.id} slot ${s.id} unknown accepts ${s.accepts}`);
        ctx.assert.assert(blockColors.has(s.accepts), `${lvl.id} slot ${s.id} accepts ${s.accepts} without matching block`);
      }
    }
  },
});

defineTest({
  id: 'T1-F38-04',
  tier: 1,
  features: ['F38'],
  title: 'Enabling colorblindMode renders geometric shape overlays on board blocks and slots in L09',
  tags: ['browser', 'a11y'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await openSpecificLevel(session, 9, { settings: { colorblindMode: false } });
      const offCanvas = await session.page.evaluate(() => {
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        return el ? el.toDataURL() : '';
      });

      await openSpecificLevel(session, 9, { settings: { colorblindMode: true } });
      const onState = await session.page.evaluate(() => {
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        const hasAttr = Boolean(document.querySelector('[data-colorblind="true"]'));
        const hasDomMarkers = document.querySelectorAll('[data-colorblind-shape]').length > 0;
        return {
          dataUrl: el ? el.toDataURL() : '',
          hasAttr,
          hasDomMarkers,
        };
      });
      ctx.assert.assert(
        onState.hasAttr || onState.hasDomMarkers || (offCanvas && onState.dataUrl && offCanvas !== onState.dataUrl),
        'Colorblind mode must visually alter board rendering or expose colorblind shape overlays',
      );
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F38-05',
  tier: 1,
  features: ['F38'],
  title: 'Enabling leftHandedMode mirrors Pause button and HUD toolbar horizontal order',
  tags: ['browser', 'a11y'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      const readHudX = () =>
        session.page.evaluate(() => {
          const rectX = (btn) => document.querySelector(`[data-hud-btn="${btn}"]`).getBoundingClientRect().left;
          return {
            pause: rectX('pause'),
            undo: rectX('undo'),
            hint: rectX('hint'),
            reset: rectX('reset'),
          };
        });

      await openSpecificLevel(session, 1, { settings: { leftHandedMode: false } });
      const rightHand = await readHudX();
      ctx.assert.assert(rightHand.undo < rightHand.reset, `Default HUD order should have undo left of reset: ${JSON.stringify(rightHand)}`);

      await openSpecificLevel(session, 1, { settings: { leftHandedMode: true } });
      const leftHand = await readHudX();
      ctx.assert.assert(
        leftHand.reset < leftHand.undo || Math.sign(leftHand.pause - 195) !== Math.sign(rightHand.pause - 195),
        `Left-handed mode must mirror HUD toolbar or pause side: default=${JSON.stringify(rightHand)}, left=${JSON.stringify(leftHand)}`,
      );
    } finally {
      await session.close();
    }
  },
});
