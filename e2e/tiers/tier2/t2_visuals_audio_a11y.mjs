// Tier 2 Boundary & Corner Case Tests: Visuals, FX, Audio, Haptics & Accessibility (F32-F38, 35 tests).

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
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
    levels[`L${String(i).padStart(2, '0')}`] = {
      completed: true,
      bestStars: stars,
      bestSteps: 4,
    };
  }
  return levels;
}

function decodeRgbaPng(pngPath) {
  const bytes = fs.readFileSync(pngPath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i += 1) {
    if (bytes[i] !== sig[i]) {
      throw new Error(`Invalid PNG signature in ${pngPath}`);
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const len = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (type === 'IHDR') {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  const totalIdat = idatChunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(totalIdat);
  let cursor = 0;
  for (const chunk of idatChunks) {
    merged.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const raw = zlib.inflateSync(merged);
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = raw[srcRow + x];
      const left = x >= 4 ? rgba[dstRow + x - 4] : 0;
      const up = y > 0 ? rgba[dstRow - stride + x] : 0;
      const upLeft = y > 0 && x >= 4 ? rgba[dstRow - stride + x - 4] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(left, up, upLeft)) & 0xff;
      rgba[dstRow + x] = recon;
    }
  }

  return { width, height, bitDepth, colorType, rgba };
}

function getAfinfoMetadata(m4aPath) {
  const out = execFileSync('/usr/bin/afinfo', [m4aPath], { encoding: 'utf8' });
  const durMatch = /estimated duration:\s*([0-9.]+)\s*sec/i.exec(out);
  const durationSec = durMatch ? Number.parseFloat(durMatch[1]) : 0;
  const isAac = /\baac\b/i.test(out);
  return { durationSec, isAac, raw: out };
}

function measureM4aDbInTmp(m4aPath) {
  const { durationSec, isAac } = getAfinfoMetadata(m4aPath);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbj-e2e-audio-'));
  const wavPath = path.join(tmpDir, `${path.basename(m4aPath, '.m4a')}.wav`);
  try {
    execFileSync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16', m4aPath, wavPath]);
    const wavBytes = fs.readFileSync(wavPath);
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    let offset = 12;
    let dataOffset = -1;
    let dataSize = 0;
    while (offset + 8 <= wavBytes.byteLength) {
      const chunkId = String.fromCharCode(
        wavBytes[offset],
        wavBytes[offset + 1],
        wavBytes[offset + 2],
        wavBytes[offset + 3],
      );
      const chunkSize = view.getUint32(offset + 4, true);
      if (chunkId === 'data') {
        dataOffset = offset + 8;
        dataSize = chunkSize;
        break;
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    if (dataOffset <= 0) {
      throw new Error(`No data chunk in decoded WAV for ${m4aPath}`);
    }
    const sampleCount = Math.floor(dataSize / 2);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const s = view.getInt16(dataOffset + i * 2, true) / 32768;
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    let zeroCrossings = 0;
    let prev = 0;
    for (let i = 0; i < sampleCount; i += 1) {
      const s = view.getInt16(dataOffset + i * 2, true) / 32768;
      if (i > 0 && ((prev < 0 && s >= 0) || (prev >= 0 && s < 0))) {
        zeroCrossings += 1;
      }
      prev = s;
    }
    const zcHz = durationSec > 0 ? (zeroCrossings / 2) / durationSec : 0;

    let bestHz = 0;
    let bestMag = -1;
    const dftLen = Math.min(sampleCount, 8820);
    for (let f = 300; f <= 2000; f += 5) {
      let re = 0;
      let im = 0;
      const w = (2 * Math.PI * f) / 44100;
      for (let i = 0; i < dftLen; i += 1) {
        const s = view.getInt16(dataOffset + i * 2, true) / 32768;
        re += s * Math.cos(w * i);
        im -= s * Math.sin(w * i);
      }
      const mag = re * re + im * im;
      if (mag > bestMag) {
        bestMag = mag;
        bestHz = f;
      }
    }

    return {
      rms,
      rmsDb: rms > 1e-9 ? 20 * Math.log10(rms) : -120,
      peakDb: peak > 1e-9 ? 20 * Math.log10(peak) : -120,
      durationSec,
      isAac,
      zcHz,
      peakHz: bestHz,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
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

// ============================================================================
// F32: Paper/Felt/Cotton Theme Tokens & Typography
// ============================================================================

defineTest({
  id: 'T2-F32-01',
  tier: 2,
  features: ['F32'],
  title: 'WCAG relative luminance (+2% brighter boardBg > paper), ink contrast bounds, and swatch lightness ordering',
  tags: ['core', 'theme', 'palette', 'contrast', 'bva'],
  async run(ctx) {
    const { PALETTE, COLOR_KEYS, hexToRgb } = await ctx.core.loadTheme();

    const relLuminance = (hex) => {
      const [r8, g8, b8] = hexToRgb(hex);
      const lin = [r8, g8, b8].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    const contrastRatio = (hexA, hexB) => {
      const la = relLuminance(hexA);
      const lb = relLuminance(hexB);
      const hi = Math.max(la, lb);
      const lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    };

    // +2% brighter breathing board zone: card > boardBg > paper > paperDim
    const lumCard = relLuminance(PALETTE.card);
    const lumBoard = relLuminance(PALETTE.boardBg);
    const lumPaper = relLuminance(PALETTE.paper);
    const lumPaperDim = relLuminance(PALETTE.paperDim);
    ctx.assert.assert(
      lumCard > lumBoard && lumBoard > lumPaper && lumPaper > lumPaperDim,
      `Expected luminance card(${lumCard.toFixed(4)}) > boardBg(${lumBoard.toFixed(4)}) > paper(${lumPaper.toFixed(4)}) > paperDim(${lumPaperDim.toFixed(4)})`,
    );
    ctx.assert.assert(
      lumBoard / lumPaper > 1.02,
      `Board background must be >2% brighter in relative luminance than paper (${(lumBoard / lumPaper).toFixed(4)})`,
    );

    // Ink readability contrast thresholds on paper & card
    ctx.assert.assert(contrastRatio(PALETTE.ink, PALETTE.paper) >= 7.0, 'Primary ink on paper must meet WCAG AAA (>=7.0)');
    ctx.assert.assert(contrastRatio(PALETTE.ink, PALETTE.card) >= 7.0, 'Primary ink on card must meet WCAG AAA (>=7.0)');
    ctx.assert.assert(contrastRatio(PALETTE.ink2, PALETTE.card) >= 4.5, 'Secondary ink on card must meet WCAG AA (>=4.5)');
    ctx.assert.assert(contrastRatio(PALETTE.ink3, PALETTE.paper) >= 3.0, 'Tertiary ink on paper must meet >=3.0 contrast');

    // Every swatch must maintain light > main > dark luminance and valid hex format
    for (const k of COLOR_KEYS) {
      const sw = PALETTE.colors[k];
      ctx.assert.isHexColor(sw.main, `${k}.main`);
      ctx.assert.isHexColor(sw.light, `${k}.light`);
      ctx.assert.isHexColor(sw.dark, `${k}.dark`);
      ctx.assert.assert(
        relLuminance(sw.light) > relLuminance(sw.main) && relLuminance(sw.main) > relLuminance(sw.dark),
        `Swatch ${k} must satisfy L(light) > L(main) > L(dark)`,
      );
    }

    // pauseMaskRgba must match pauseMask RGB + pauseMaskAlpha (0.28)
    const [mr, mg, mb] = hexToRgb(PALETTE.pauseMask);
    ctx.assert.equal(PALETTE.pauseMaskRgba, `rgba(${mr}, ${mg}, ${mb}, ${PALETTE.pauseMaskAlpha})`);
    for (const [k, v] of Object.entries(PALETTE)) {
      if (typeof v === 'string' && v.startsWith('#')) {
        ctx.assert.isHexColor(v, `PALETTE.${k}`);
      }
    }
  },
});

defineTest({
  id: 'T2-F32-02',
  tier: 2,
  features: ['F32'],
  title: 'Live browser computed 12px/16px radii, shadows, paper/board colors, and font stacks across screens',
  tags: ['browser', 'theme', 'typography', 'radii', 'bva'],
  async run(ctx) {
    const { RADII } = await ctx.core.loadTheme();
    const session = await ctx.browser.openSession({
      viewport: 'short',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 2,
          levels: makeCompletedMap(1, 1, 3),
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      const mainStyles = await session.page.evaluate(() => {
        const card = document.querySelector('.tapestry-preview-card');
        const btn = document.querySelector('[data-main-btn="continue"]');
        const title = document.querySelector('.brand-title');
        const cardCs = window.getComputedStyle(card);
        const btnCs = window.getComputedStyle(btn);
        const titleCs = window.getComputedStyle(title);
        return {
          cardRadius: parseFloat(cardCs.borderRadius),
          cardShadow: cardCs.boxShadow,
          cardBg: cardCs.backgroundColor,
          btnRadius: parseFloat(btnCs.borderRadius),
          titleFont: titleCs.fontFamily,
          titleWeight: Number(titleCs.fontWeight),
        };
      });
      ctx.assert.equal(mainStyles.cardRadius, RADII.card);
      ctx.assert.equal(mainStyles.btnRadius, RADII.button);
      ctx.assert.notEqual(mainStyles.cardShadow, 'none');
      ctx.assert.match(mainStyles.cardBg, /rgb\(\s*255,\s*252,\s*247\s*\)/);
      ctx.assert.match(mainStyles.titleFont, /Noto Serif SC|serif/i);
      ctx.assert.assert(mainStyles.titleWeight >= 700, `Expected bold title weight, got ${mainStyles.titleWeight}`);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-main-btn="continue"]'],
        textIncludes: ['继续'],
      });
      await session.waitScreen('game', 8000);
      const gameStyles = await session.page.evaluate(() => {
        const frame = document.querySelector('[data-board-frame]');
        const undo = document.querySelector('[data-hud-btn="undo"]');
        const steps = document.querySelector('[data-steps-display]');
        const frameCs = window.getComputedStyle(frame);
        const undoCs = window.getComputedStyle(undo);
        const stepsCs = window.getComputedStyle(steps);
        return {
          frameRadius: parseFloat(frameCs.borderRadius),
          frameBg: frameCs.backgroundColor,
          frameShadow: frameCs.boxShadow,
          undoRadius: parseFloat(undoCs.borderRadius),
          stepsFont: stepsCs.fontFamily,
        };
      });
      ctx.assert.equal(gameStyles.frameRadius, RADII.card);
      ctx.assert.equal(gameStyles.undoRadius, RADII.button);
      ctx.assert.match(gameStyles.frameBg, /rgb\(\s*250,\s*247,\s*242\s*\)/);
      ctx.assert.notEqual(gameStyles.frameShadow, 'none');
      ctx.assert.match(gameStyles.stepsFont, /JetBrains Mono|monospace/i);

      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      const pauseStyles = await session.page.evaluate(() => {
        const card = document.querySelector('[data-pause-card]');
        const cs = window.getComputedStyle(card);
        return {
          radius: parseFloat(cs.borderRadius),
          bg: cs.backgroundColor,
        };
      });
      ctx.assert.equal(pauseStyles.radius, RADII.card);
      ctx.assert.match(pauseStyles.bg, /rgb\(\s*255,\s*252,\s*247\s*\)/);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F32-03',
  tier: 2,
  features: ['F32'],
  title: 'Theme scale monotonicity, fallback stack invariants, and relational geometry/shadow bounds',
  tags: ['core', 'theme', 'typography', 'geometry', 'bva'],
  async run(ctx) {
    const { TYPOGRAPHY, RADII, STROKES, SHADOW, LIGHTING } = await ctx.core.loadTheme();

    // Typography size & weight scales must be strictly monotonic
    const { pageTitle, sectionTitle, body, secondary, footnote } = TYPOGRAPHY.sizes;
    ctx.assert.assert(
      pageTitle > sectionTitle && sectionTitle > body && body > secondary && secondary > footnote && footnote > 0,
      `Non-monotonic typography sizes: ${JSON.stringify(TYPOGRAPHY.sizes)}`,
    );
    const { hero, title, medium, regular } = TYPOGRAPHY.weights;
    ctx.assert.assert(
      hero > title && title > medium && medium > regular && regular > 0,
      `Non-monotonic typography weights: ${JSON.stringify(TYPOGRAPHY.weights)}`,
    );

    // Every fallback stack must start with its primary font and terminate with its generic CSS family
    ctx.assert.equal(TYPOGRAPHY.useSystemFont, true);
    const stackExpectations = [
      ['serif', TYPOGRAPHY.serif, 'serif'],
      ['sans', TYPOGRAPHY.sans, 'sans-serif'],
      ['mono', TYPOGRAPHY.mono, 'monospace'],
    ];
    for (const [key, primary, generic] of stackExpectations) {
      const stack = TYPOGRAPHY.fallbackStacks[key];
      ctx.assert.assert(stack.length >= 3, `Fallback stack ${key} too short`);
      ctx.assert.equal(stack[0], primary);
      ctx.assert.equal(stack[stack.length - 1], generic);
    }

    // Relational radii, stroke, shadow & lighting invariants
    ctx.assert.assert(RADII.card > RADII.button && RADII.button > RADII.block && RADII.block === RADII.slot && RADII.slot > 0);
    ctx.assert.assert(STROKES.blockOutline > STROKES.uiLine && STROKES.uiLine > 0);
    ctx.assert.assert(SHADOW.blur > SHADOW.offsetY && SHADOW.offsetY > SHADOW.offsetX && SHADOW.offsetX >= 0);
    ctx.assert.assert(SHADOW.alpha > 0 && SHADOW.alpha < 1);
    ctx.assert.isHexColor(SHADOW.hex);
    ctx.assert.assert(SHADOW.color.startsWith('rgba(') && SHADOW.color.includes('0.10'));
    ctx.assert.equal(LIGHTING.orthoAngleDeg, 90);
    ctx.assert.assert(LIGHTING.lightAngleDeg > 0 && LIGHTING.lightAngleDeg < 90);
  },
});

defineTest({
  id: 'T2-F32-04',
  tier: 2,
  features: ['F32'],
  title: 'darkenHex and hexToRgb boundary inputs (0, 0.06, 1, -0.5, 1.5)',
  tags: ['core', 'theme', 'color', 'bva', 'negative'],
  async run(ctx) {
    const { darkenHex, hexToRgb } = await ctx.core.loadTheme();
    ctx.assert.deepEqual(hexToRgb('#E59AA9'), [229, 154, 169]);
    ctx.assert.deepEqual(hexToRgb('000000'), [0, 0, 0]);
    ctx.assert.deepEqual(hexToRgb('#FFFFFF'), [255, 255, 255]);

    ctx.assert.equal(darkenHex('#E59AA9', 0), '#E59AA9');
    ctx.assert.equal(darkenHex('#E59AA9', 0.06), '#D7919F');
    ctx.assert.equal(darkenHex('#E59AA9', 1), '#000000');
    ctx.assert.equal(darkenHex('#E59AA9', -0.5), '#E59AA9', 'Negative ratio must clamp to 0 darkening');
    ctx.assert.equal(darkenHex('#E59AA9', 1.5), '#000000', 'Ratio > 1 must clamp to #000000');
    ctx.assert.isHexColor(darkenHex('#8FC7B1', 0.5));
  },
});

defineTest({
  id: 'T2-F32-05',
  tier: 2,
  features: ['F32'],
  title: 'Theme module purity (0 cc/node/DOM imports) and tokens.ts export completeness',
  tags: ['core', 'inspector', 'theme', 'architecture', 'purity'],
  async run(ctx) {
    const themeFiles = ctx.inspector.listFiles('assets/scripts/theme', { extensions: ['.ts'] });
    ctx.assert.assert(themeFiles.length >= 2, 'Expected tokens.ts and index.ts in assets/scripts/theme/');

    for (const rel of themeFiles) {
      const src = ctx.inspector.readText(rel);
      ctx.assert.assert(!/from\s+['"]cc['"]/.test(src), `${rel} must not import 'cc'`);
      ctx.assert.assert(!/from\s+['"]node:/.test(src), `${rel} must not import 'node:*'`);
      ctx.assert.assert(!/\b(?:window|document)\b/.test(src), `${rel} must not touch window/document`);
    }

    const theme = await ctx.core.loadTheme();
    const requiredExports = [
      'COLOR_KEYS',
      'PALETTE',
      'TYPOGRAPHY',
      'RADII',
      'STROKES',
      'SHADOW',
      'LIGHTING',
      'TOUCH',
      'MOTION',
      'COLORBLIND_SHAPES',
      'hashStringSeed',
      'seededRandom',
      'generateSeededYarnEnds',
      'hexToRgb',
      'darkenHex',
    ];
    for (const name of requiredExports) {
      ctx.assert.assert(theme[name] !== undefined, `Missing export ${name} from theme`);
    }
    ctx.assert.deepEqual(Object.keys(theme.PALETTE.colors).sort(), [...theme.COLOR_KEYS].sort());
  },
});

// ============================================================================
// F33: Procedural Dual-Stroke Yarn & Seeded Thread Ends
// ============================================================================

defineTest({
  id: 'T2-F33-01',
  tier: 2,
  features: ['F33'],
  title: 'Yarn ends/seededRandom boundaries, degenerate/self-crossing Thread.bends, 54-level corpus, and L04 short-viewport canvas',
  tags: ['core', 'visuals', 'yarn', 'bva', 'negative', 'browser'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const { STROKES, seededRandom, generateSeededYarnEnds } = await ctx.core.loadTheme();

    // 1. Negative & large-N generateSeededYarnEnds boundaries
    ctx.assert.deepEqual(generateSeededYarnEnds('拉住:b_pink', -5), []);
    const burst = generateSeededYarnEnds('x'.repeat(256), 24);
    ctx.assert.equal(burst.length, 24);
    const angles = burst.map((w) => w.angleRad);
    ctx.assert.assert(Math.max(...angles) - Math.min(...angles) > Math.PI, '24 whiskers must span > PI radians');
    for (const w of burst) {
      ctx.assert.assert(Number.isFinite(w.angleRad) && Number.isFinite(w.curveRad));
      ctx.assert.assert(
        w.lengthPx >= STROKES.yarnEndMinPx && w.lengthPx <= STROKES.yarnEndMaxPx,
        `Whisker length ${w.lengthPx} outside [${STROKES.yarnEndMinPx}, ${STROKES.yarnEndMaxPx}]`,
      );
      ctx.assert.assert(Math.abs(w.curveRad) <= 0.35, `Unexpected curveRad ${w.curveRad}`);
    }

    // 2. seededRandom 32-bit wrap & negative integer coercion
    const rClamp = seededRandom(0x100000000);
    const rOne = seededRandom(1);
    ctx.assert.deepEqual([rClamp(), rClamp()], [rOne(), rOne()]);
    const negVal = seededRandom(-1)();
    ctx.assert.assert(negVal >= 0 && negVal < 1);

    // 3. Degenerate through, out-of-range/sparse bends, and same-strand self-intersection
    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 1], type: 'normal', placed: false },
      { id: 'b2', color: 'pink', cell: [1, 0], type: 'normal', placed: false },
      { id: 'b3', color: 'pink', cell: [3, 1], type: 'normal', placed: false },
    ];
    ctx.assert.deepEqual(
      core.geometry.expandThreadSegments([{ id: 't_single_pt', color: 'pink', style: 'single', through: ['b1'] }], blocks),
      [],
    );
    ctx.assert.deepEqual(
      core.geometry.expandThreadSegments([{ id: 't_missing', color: 'pink', style: 'single', through: ['b1', 'missing'] }], blocks),
      [],
    );
    const ignoredOobBends = core.geometry.expandThreadSegments(
      [{ id: 't_oob', color: 'pink', style: 'single', through: ['b1', 'b2'], bends: { 0: [], 99: [[2, 2]] } }],
      blocks,
    );
    ctx.assert.equal(ignoredOobBends.length, 1);
    ctx.assert.deepEqual([ignoredOobBends[0].a, ignoredOobBends[0].b], [[0, 1], [1, 0]]);

    const hop1Bends = core.geometry.expandThreadSegments(
      [{ id: 't_hop1', color: 'pink', style: 'single', through: ['b1', 'b2', 'b3'], bends: { 1: [[2, 1]] } }],
      blocks,
    );
    ctx.assert.deepEqual(hop1Bends.map((s) => s.subIdx), [0, 1, 2]);

    const selfThread = [
      { id: 't_self', color: 'pink', style: 'double', through: ['b1', 'b2'], bends: { 0: [[2, 1], [1, 2]] } },
    ];
    const selfTopo = core.geometry.evaluateTopology(selfThread, blocks);
    ctx.assert.equal(selfTopo.strands.t_self, 'locked', 'Non-adjacent self-crossing bend must lock strand');
    ctx.assert.equal(selfTopo.knots.length, 1);
    ctx.assert.equal(selfTopo.knots[0].threadA, 't_self');
    ctx.assert.equal(selfTopo.knots[0].threadB, 't_self');

    // 4. Corpus-wide Thread.bends & style integrity across all 54 levels
    let doubleCount = 0;
    for (const lvl of levels.getAllLevels()) {
      for (const th of lvl.threads) {
        ctx.assert.assert(th.style === 'single' || th.style === 'double', `${lvl.id}:${th.id} invalid style ${th.style}`);
        if (th.style === 'double') doubleCount += 1;
        if (th.bends) {
          for (const [segKey, pts] of Object.entries(th.bends)) {
            const idx = Number(segKey);
            ctx.assert.assert(
              Number.isInteger(idx) && idx >= 0 && idx < th.through.length - 1,
              `${lvl.id}:${th.id} out-of-range bend key ${segKey}`,
            );
            for (const [c, r] of pts) {
              ctx.assert.assert(
                Number.isInteger(c) && Number.isInteger(r) && c >= 0 && c < lvl.size[0] && r >= 0 && r < lvl.size[1],
                `${lvl.id}:${th.id} out-of-bounds bend [${c},${r}]`,
              );
            }
          }
        }
      }
    }
    ctx.assert.assert(doubleCount > 0, 'Expected at least one double-stroke strand across levels');

    // 5. Live L04 bend/knot canvas rendering & untangle on short (360x640) viewport
    const l04 = levels.getLevelById('L04');
    const solved04 = core.solver.solveLevel(l04, { maxStates: 10_000, maxDepth: 20, timeoutMs: 3000 });
    ctx.assert.equal(solved04.solvable, true);

    const session = await ctx.browser.openSession({
      viewport: 'short',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 4,
          levels: makeCompletedMap(1, 3, 3),
          tutorialsSeen: { L01: true, L02: true },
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

      const initialL04 = await session.page.evaluate(() => ({
        id: document.querySelector('[data-screen="game"]')?.getAttribute('data-level-id'),
        knots: document.querySelector('[data-screen="game"]')?.getAttribute('data-knot-count'),
      }));
      ctx.assert.equal(initialL04.id, 'L04');
      ctx.assert.equal(initialL04.knots, '2');

      const canvasSnap = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(canvasSnap.nonUniformPixels, true);
      await new Promise((r) => setTimeout(r, 180));

      let s4 = core.state.createGameState(l04, 0);
      for (const mv of solved04.solutionMoves) {
        const blk = s4.blocks.find((b) => b.id === mv.blockId);
        await session.dragBoardCells(blk.cell, mv.to, { steps: 6, stepDelayMs: 8 });
        s4 = core.state.applyMove(s4, mv.blockId, mv.to).state;
      }
      await session.waitScreen('result', 8000);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F33-02',
  tier: 2,
  features: ['F33'],
  title: 'generateSeededYarnEnds count boundaries (0, 1, default 3, 6) and [6, 9]px whisker lengths',
  tags: ['core', 'visuals', 'yarn', 'bva'],
  async run(ctx) {
    const { generateSeededYarnEnds } = await ctx.core.loadTheme();

    ctx.assert.deepEqual(generateSeededYarnEnds('t1:b1', 0), []);
    ctx.assert.equal(generateSeededYarnEnds('t1:b1', 1).length, 1);

    const def = generateSeededYarnEnds('t1:b1');
    ctx.assert.equal(def.length, 3);

    const six = generateSeededYarnEnds('t1:b1', 6);
    ctx.assert.equal(six.length, 6);

    for (const w of [...def, ...six]) {
      ctx.assert.assert(Number.isFinite(w.angleRad), 'angleRad must be finite');
      ctx.assert.assert(Number.isFinite(w.curveRad), 'curveRad must be finite');
      ctx.assert.assert(w.lengthPx >= 6 && w.lengthPx <= 9, `Whisker length ${w.lengthPx} outside [6, 9]px`);
    }
  },
});

defineTest({
  id: 'T2-F33-03',
  tier: 2,
  features: ['F33'],
  title: 'Seeded PRNG stability & edge seeds ("", 0, "t1:b1" vs "t1:b2")',
  tags: ['core', 'visuals', 'yarn', 'prng', 'bva'],
  async run(ctx) {
    const { hashStringSeed, seededRandom, generateSeededYarnEnds } = await ctx.core.loadTheme();

    ctx.assert.equal(hashStringSeed(''), 2166136261);

    const rngZero = seededRandom(0);
    const v1 = rngZero();
    const v2 = rngZero();
    ctx.assert.assert(v1 >= 0 && v1 < 1 && v2 >= 0 && v2 < 1);
    ctx.assert.notEqual(v1, v2, 'seededRandom(0) must advance state and not get stuck');

    const a1 = generateSeededYarnEnds('t1:b1');
    const a2 = generateSeededYarnEnds('t1:b1');
    const b1 = generateSeededYarnEnds('t1:b2');
    ctx.assert.deepEqual(a1, a2, 'Identical seed must yield identical whiskers');
    ctx.assert.notEqual(JSON.stringify(a1), JSON.stringify(b1), 'Distinct seeds should yield distinct whiskers');
  },
});

defineTest({
  id: 'T2-F33-04',
  tier: 2,
  features: ['F33'],
  title: 'Thread.bends expansion, double/single yarn stroke contrast, and locked/free topology transitions hold',
  tags: ['core', 'visuals', 'yarn', 'bva'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { PALETTE, STROKES, darkenHex } = await ctx.core.loadTheme();

    // Double-stroke width exceeds single-stroke width, and locked dark tone differs from free main tone
    ctx.assert.assert(STROKES.yarnDoubleMain > STROKES.yarnMain);
    ctx.assert.notEqual(PALETTE.colors.pink.dark, PALETTE.colors.pink.main);
    ctx.assert.notEqual(darkenHex(PALETTE.colors.mint.main, 0.25), PALETTE.colors.mint.main);

    const blocks = [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal', placed: false },
      { id: 'b2', color: 'pink', cell: [4, 4], type: 'normal', placed: false },
      { id: 'b3', color: 'mint', cell: [0, 4], type: 'normal', placed: false },
      { id: 'b4', color: 'mint', cell: [4, 0], type: 'normal', placed: false },
    ];
    const threads = [
      {
        id: 't_double',
        color: 'pink',
        style: 'double',
        through: ['b1', 'b2'],
        bends: { 0: [[0, 0], [2, 0], [2, 0], [2, 4]] },
      },
      {
        id: 't_single',
        color: 'mint',
        style: 'single',
        through: ['b3', 'b4'],
      },
    ];
    const expandedDouble = core.geometry.expandThreadSegments([threads[0]], blocks);
    // Duplicate bend waypoints [0,0]->[0,0] and [2,0]->[2,0] must collapse cleanly
    ctx.assert.equal(expandedDouble.length, 3);
    ctx.assert.deepEqual(expandedDouble.map((s) => [s.a, s.b]), [
      [[0, 0], [2, 0]],
      [[2, 0], [2, 4]],
      [[2, 4], [4, 4]],
    ]);

    const topo = core.geometry.evaluateTopology(threads, blocks);
    ctx.assert.equal(topo.strands.t_double, 'locked');
    ctx.assert.equal(topo.strands.t_single, 'locked');
    ctx.assert.equal(topo.knots.length, 1);
  },
});

defineTest({
  id: 'T2-F33-05',
  tier: 2,
  features: ['F33'],
  title: 'Red knot badges and untangle visual change on [data-board-canvas] in browser (L02)',
  tags: ['visuals', 'yarn', 'knots', 'browser'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const core = await ctx.core.loadCore();
    const l02 = levels.getLevelById('L02');
    const solved = core.solver.solveLevel(l02, { maxStates: 10_000, maxDepth: 20, timeoutMs: 2000 });
    ctx.assert.equal(solved.solvable, true);

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 2,
          levels: makeCompletedMap(1, 1, 3),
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
        selectors: ['[data-level-node="L02"]'],
        textIncludes: ['L02', '02'],
      });
      await session.waitScreen('game', 8000);

      const knotBefore = await session.page.evaluate(
        () => Number(document.querySelector('[data-knot-count]')?.getAttribute('data-knot-count') ?? 0),
      );
      ctx.assert.assert(knotBefore >= 1, `L02 must start with >=1 knot, got ${knotBefore}`);

      const snapBefore = await session.inspectCanvas('[data-board-canvas]');
      ctx.assert.equal(snapBefore.nonUniformPixels, true);

      let state = core.state.createGameState(l02, 0);
      for (const move of solved.solutionMoves) {
        const block = state.blocks.find((b) => b.id === move.blockId);
        await session.dragBoardCells(block.cell, move.to, { steps: 6, stepDelayMs: 10 });
        state = core.state.applyMove(state, move.blockId, move.to).state;
      }

      const knotAfter = await session.page.evaluate(
        () => Number(document.querySelector('[data-knot-count]')?.getAttribute('data-knot-count') ?? -1),
      );
      ctx.assert.equal(knotAfter, 0, 'Untangled L02 must have 0 knots');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F34: Ant Sprite Animation, Particles & Drag Spring
// ============================================================================

defineTest({
  id: 'T2-F34-01',
  tier: 2,
  features: ['F34'],
  title: 'ant_spritesheet.png exact 384x288 (4x3 of 96x96) with 12 unique non-empty RGBA frames',
  tags: ['inspector', 'visuals', 'ant', 'png', 'bva'],
  async run(ctx) {
    const antPath = path.join(ctx.rootDir, 'assets/boot/textures/ant_spritesheet.png');
    ctx.assert.equal(fs.existsSync(antPath), true, 'Missing ant_spritesheet.png');
    const { width, height, bitDepth, colorType, rgba } = decodeRgbaPng(antPath);
    ctx.assert.equal(width, 384);
    ctx.assert.equal(height, 288);
    ctx.assert.equal(bitDepth, 8);
    ctx.assert.equal(colorType, 6);

    const frameSize = 96;
    const hashes = [];
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) {
        const tile = new Uint8Array(frameSize * frameSize * 4);
        let opaque = 0;
        for (let y = 0; y < frameSize; y += 1) {
          const srcOffset = ((r * frameSize + y) * width + c * frameSize) * 4;
          const dstOffset = y * frameSize * 4;
          tile.set(rgba.subarray(srcOffset, srcOffset + frameSize * 4), dstOffset);
          for (let x = 0; x < frameSize; x += 1) {
            if (tile[dstOffset + x * 4 + 3] > 0) opaque += 1;
          }
        }
        ctx.assert.assert(opaque > 500, `Ant frame (${c},${r}) has too few opaque pixels: ${opaque}`);
        hashes.push(crypto.createHash('sha256').update(tile).digest('hex'));
      }
    }
    ctx.assert.equal(hashes.length, 12);
    ctx.assert.equal(new Set(hashes).size, 12, 'All 12 ant frames must be visually distinct');
  },
});

defineTest({
  id: 'T2-F34-02',
  tier: 2,
  features: ['F34'],
  title: 'Particle PNGs (64x64 non-empty) have unique .meta UUIDs and engine.json excludes particle-2d',
  tags: ['inspector', 'visuals', 'particles', 'subpackage'],
  async run(ctx) {
    const particles = ['particle_thread.png', 'particle_star.png', 'particle_dust.png'];
    const uuids = new Set();
    for (const name of particles) {
      const rel = `assets/boot/textures/${name}`;
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      ctx.assert.equal(ctx.inspector.fileExists(`${rel}.meta`, { type: 'file' }), true, `Missing ${rel}.meta`);
      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.assert(typeof meta?.uuid === 'string' && meta.uuid.length > 0, `${rel}.meta missing uuid`);
      ctx.assert.equal(uuids.has(meta.uuid), false, `Duplicate UUID in ${rel}.meta`);
      uuids.add(meta.uuid);

      const { width, height, rgba } = decodeRgbaPng(path.join(ctx.rootDir, rel));
      ctx.assert.equal(width, 64);
      ctx.assert.equal(height, 64);
      let nonZeroAlpha = 0;
      for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] > 0) nonZeroAlpha += 1;
      }
      ctx.assert.assert(nonZeroAlpha > 50, `${name} must contain visible non-zero alpha pixels`);
    }

    const engineJson = ctx.inspector.readJson('settings/v2/packages/engine.json');
    const includeModules = engineJson?.modules?.includeModules ?? [];
    ctx.assert.includesAll(includeModules, ['2d', 'graphics', 'tween']);
    ctx.assert.equal(includeModules.includes('particle-2d'), false, 'engine.json must exclude particle-2d');
  },
});

defineTest({
  id: 'T2-F34-03',
  tier: 2,
  features: ['F34'],
  title: 'Drag threshold (6px), drag lag (0.08), spring stiffness (0.35), ant approach (0.25s) & drop radius',
  tags: ['core', 'visuals', 'drag', 'spring', 'bva'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.dragThresholdPx, 6);
    ctx.assert.near(MOTION.dragLag, 0.08, 1e-6);
    ctx.assert.near(MOTION.yarnSpringStiffness, 0.35, 1e-6);
    ctx.assert.near(MOTION.antApproachSec, 0.25, 1e-6);
    ctx.assert.near(MOTION.slotDropRadius, 0.4, 1e-6);
    ctx.assert.equal(MOTION.placeExtrudedEnds, 6);

    // Verify core ant/drop contract aligns with MOTION.slotDropRadius
    const levels = await ctx.core.loadLevels();
    const s09 = core.state.createGameState(levels.getLevelById('L09'));
    ctx.assert.equal(core.rules.canSummonAnt(s09, 'b_pink'), true);
    ctx.assert.equal(core.rules.validateDrop(s09, 'b_pink', 3.4, 1.0, MOTION.slotDropRadius).valid, true);
    ctx.assert.equal(core.rules.validateDrop(s09, 'b_pink', 3.41, 1.0, MOTION.slotDropRadius).valid, false);
  },
});

defineTest({
  id: 'T2-F34-04',
  tier: 2,
  features: ['F34', 'F01'],
  title: 'Board viewport metrics enforce >=220pt minimum board on narrow (260x480) and short (360x640) screens',
  tags: ['browser', 'visuals', 'layout', 'bva'],
  async run(ctx) {
    const { TOUCH } = await ctx.core.loadTheme();
    ctx.assert.equal(TOUCH.minBoardSizePt, 220);

    for (const viewport of [{ width: 260, height: 480 }, 'short']) {
      const session = await ctx.browser.openSession({
        viewport,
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

        const metrics = await session.getBoardMetrics();
        ctx.assert.assert(metrics.rect.width >= 220, `boardWidth ${metrics.rect.width} < 220`);
        ctx.assert.assert(metrics.rect.height >= 220, `boardHeight ${metrics.rect.height} < 220`);
        ctx.assert.assert(metrics.cellWidth >= 220 / Math.max(metrics.cols, metrics.rows) - 0.5);
      } finally {
        await session.close();
      }
    }
  },
});

defineTest({
  id: 'T2-F34-05',
  tier: 2,
  features: ['F34'],
  title: 'Micro-drag (<=4px) does not move block/steps while real drag (>6px) completes L09 placement',
  tags: ['visuals', 'drag', 'bva', 'browser'],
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
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      await session.waitScreen('game', 8000);

      const metrics = await session.getBoardMetrics();
      const start = metrics.cellCenter(0, 1);

      // Micro-drag 4px (< 6px threshold)
      await session.dragBoardCells(start, { x: start.x + 4, y: start.y }, { steps: 3, stepDelayMs: 10 });
      const stepsAfterMicro = await session.page.evaluate(
        () => document.querySelector('[data-steps]')?.getAttribute('data-steps'),
      );
      ctx.assert.equal(stepsAfterMicro, '0', 'Micro-drag <=6px must not increment steps');

      // Real drag to matching pink slot at [3, 1]
      await session.dragBoardCells([0, 1], [3, 1], { steps: 8, stepDelayMs: 12 });
      const afterReal = await session.page.evaluate(() => ({
        steps: document.querySelector('[data-steps]')?.getAttribute('data-steps'),
        placed: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
      }));
      ctx.assert.equal(afterReal.steps, '1');
      ctx.assert.equal(afterReal.placed, '1');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F35: Core Motion Curves & Transitions
// ============================================================================

defineTest({
  id: 'T2-F35-01',
  tier: 2,
  features: ['F35'],
  title: 'L02 1.15x knot zoom, 0.4s hint cooldown, 1.2s weaveReveal, and 250ms star-stagger (3-star vs 1-star) in browser',
  tags: ['browser', 'motion', 'transitions', 'bva'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const { MOTION } = await ctx.core.loadTheme();

    const l01 = levels.getLevelById('L01');
    const l02 = levels.getLevelById('L02');
    const solved01 = core.solver.solveLevel(l01, { maxStates: 5000, maxDepth: 15, timeoutMs: 2000 });
    const solved02 = core.solver.solveLevel(l02, { maxStates: 5000, maxDepth: 15, timeoutMs: 2000 });
    ctx.assert.equal(solved01.solvable, true);
    ctx.assert.equal(solved02.solvable, true);

    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 2,
          levels: makeCompletedMap(1, 1, 3),
          tutorialsSeen: { L01: true },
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
        selectors: ['[data-level-node="L02"]'],
        textIncludes: ['L02', '02'],
      });
      await session.waitScreen('game', 8000);

      // 1. L02 1.15x knot zoom active while knotted
      const zoomWhileKnotted = await session.page.evaluate(() => ({
        canvasZoom: document.querySelector('[data-board-canvas]')?.getAttribute('data-zoom-scale') ?? null,
        tut: document.querySelector('[data-tutorial-box]')?.getAttribute('data-tutorial') ?? null,
        tutZoom: document.querySelector('[data-tutorial-box]')?.getAttribute('data-zoom-scale') ?? null,
      }));
      ctx.assert.equal(zoomWhileKnotted.canvasZoom, String(MOTION.tutorialKnotZoomScale));
      ctx.assert.equal(zoomWhileKnotted.tut, 'L02');
      ctx.assert.equal(zoomWhileKnotted.tutZoom, String(MOTION.tutorialKnotZoomScale));

      // 2. 0.4s hint cooldown rejects immediate second click and re-opens once cooldown clears
      await session.clickHud('hint');
      const hintMid = await session.page.evaluate(() => ({
        cd: document.querySelector('[data-hud-btn="hint"]')?.getAttribute('data-cooldown'),
        cnt: Number(document.querySelector('[data-screen="game"]')?.getAttribute('data-hint-count') ?? 0),
      }));
      ctx.assert.equal(hintMid.cd, 'true');
      ctx.assert.equal(hintMid.cnt, 1);

      await session.clickHud('hint');
      const hintBlockedCnt = await session.page.evaluate(() =>
        Number(document.querySelector('[data-screen="game"]')?.getAttribute('data-hint-count') ?? 0),
      );
      ctx.assert.equal(hintBlockedCnt, 1, 'Hint click inside 0.4s cooldown must be ignored');

      const deadlineCd = Date.now() + 1500;
      let cdAfter = 'true';
      while (Date.now() < deadlineCd) {
        cdAfter = await session.page.evaluate(
          () => document.querySelector('[data-hud-btn="hint"]')?.getAttribute('data-cooldown') ?? 'true',
        );
        if (cdAfter === 'false') break;
        await new Promise((r) => setTimeout(r, 40));
      }
      ctx.assert.equal(cdAfter, 'false', 'Hint cooldown must clear after ~0.4s');

      await session.clickHud('hint');
      const hintReopenedCnt = await session.page.evaluate(() =>
        Number(document.querySelector('[data-screen="game"]')?.getAttribute('data-hint-count') ?? 0),
      );
      ctx.assert.equal(hintReopenedCnt, 2);

      // 3. Install deterministic MutationObserver inside page before solving L02 to record exact star-stagger timestamps
      await session.page.evaluate(() => {
        const starEls = [...document.querySelectorAll('[data-result-stars] .star')];
        window.__f35Probe = { starTimes: {}, observer: null };
        const obs = new MutationObserver(() => {
          starEls.forEach((el, idx) => {
            if (el.getAttribute('data-star-lit') === 'true' && window.__f35Probe.starTimes[idx] === undefined) {
              window.__f35Probe.starTimes[idx] = performance.now();
            }
          });
        });
        starEls.forEach((el) => obs.observe(el, { attributes: true, attributeFilter: ['data-star-lit'] }));
        window.__f35Probe.observer = obs;
      });

      let s2 = core.state.createGameState(l02, 0);
      for (const mv of solved02.solutionMoves) {
        const blk = s2.blocks.find((b) => b.id === mv.blockId);
        await session.dragBoardCells(blk.cell, mv.to, { steps: 6, stepDelayMs: 8 });
        s2 = core.state.applyMove(s2, mv.blockId, mv.to).state;
      }
      const zoomCleared = await session.page.evaluate(
        () => document.querySelector('[data-board-canvas]')?.getAttribute('data-zoom-scale') ?? null,
      );
      ctx.assert.equal(zoomCleared, null, 'Zoom scale must clear once knots reach 0');

      await session.waitScreen('result', 8000);
      const starDeadline = Date.now() + 2500;
      let res3 = null;
      while (Date.now() < starDeadline) {
        res3 = await session.page.evaluate(() => ({
          starsAttr: document.querySelector('[data-screen="result"]')?.getAttribute('data-stars'),
          weaving: document.querySelector('[data-reward-weave]')?.classList.contains('weaving') ?? false,
          animName: window.getComputedStyle(document.querySelector('[data-reward-weave]')).animationName,
          animDuration: window.getComputedStyle(document.querySelector('[data-reward-weave]')).animationDuration,
          lit: [...document.querySelectorAll('[data-result-stars] .star')].map(
            (el) => el.getAttribute('data-star-lit') === 'true',
          ),
          starTimes: { ...(window.__f35Probe?.starTimes ?? {}) },
        }));
        if (res3.lit.every(Boolean)) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      await session.page.evaluate(() => window.__f35Probe?.observer?.disconnect());

      ctx.assert.equal(res3.starsAttr, '3');
      ctx.assert.equal(res3.weaving, true);
      ctx.assert.equal(res3.animName, 'weaveReveal');
      ctx.assert.equal(res3.animDuration, `${MOTION.weaveSec}s`);
      ctx.assert.deepEqual(res3.lit, [true, true, true]);
      const d01 = res3.starTimes[1] - res3.starTimes[0];
      const d12 = res3.starTimes[2] - res3.starTimes[1];
      ctx.assert.assert(d01 >= 180, `Expected ~250ms star 0->1 stagger, got ${d01}ms`);
      ctx.assert.assert(d12 >= 180, `Expected ~250ms star 1->2 stagger, got ${d12}ms`);

      // 4. Replay L01 with redundant reversible moves (> ceil(par * 1.6)) -> 1-star partial lighting
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-result-btn="list"]'],
        textIncludes: ['回关卡选择'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L01"]'],
        textIncludes: ['L01', '01'],
      });
      await session.waitScreen('game', 8000);

      let s1 = core.state.createGameState(l01, 0);
      const firstMv = solved01.solutionMoves[0];
      const origCell = [...s1.blocks.find((b) => b.id === firstMv.blockId).cell];
      while (s1.steps + solved01.optimalSteps <= Math.ceil(l01.par * 1.6)) {
        await session.dragBoardCells(origCell, firstMv.to, { steps: 5, stepDelayMs: 8 });
        s1 = core.state.applyMove(s1, firstMv.blockId, firstMv.to).state;
        ctx.assert.equal(s1.won, false);
        await session.dragBoardCells(firstMv.to, origCell, { steps: 5, stepDelayMs: 8 });
        s1 = core.state.applyMove(s1, firstMv.blockId, origCell).state;
        ctx.assert.equal(s1.won, false);
      }
      for (const mv of solved01.solutionMoves) {
        const blk = s1.blocks.find((b) => b.id === mv.blockId);
        await session.dragBoardCells(blk.cell, mv.to, { steps: 5, stepDelayMs: 8 });
        s1 = core.state.applyMove(s1, mv.blockId, mv.to).state;
      }

      await session.waitScreen('result', 8000);
      await new Promise((r) => setTimeout(r, Math.round(MOTION.starStaggerMs * 2 + 250)));
      const res1 = await session.page.evaluate(() => ({
        starsAttr: document.querySelector('[data-screen="result"]')?.getAttribute('data-stars'),
        weaving: document.querySelector('[data-reward-weave]')?.classList.contains('weaving') ?? false,
        lit: [...document.querySelectorAll('[data-result-stars] .star')].map(
          (el) => el.getAttribute('data-star-lit') === 'true',
        ),
      }));
      ctx.assert.equal(res1.starsAttr, '1');
      ctx.assert.equal(res1.weaving, true);
      ctx.assert.deepEqual(res1.lit, [true, false, false]);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F35-02',
  tier: 2,
  features: ['F35'],
  title: 'Non-queueing tween interruption: mid-shake valid move and mid-place undo stay consistent',
  tags: ['browser', 'motion', 'tweens'],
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
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      await session.waitScreen('game', 8000);

      // Trigger 0.28s reject shake on wrong-color slot [3,2], interrupt immediately (<80ms) with valid placement [0,1]->[3,1]
      await session.dragBoardCells([0, 1], [3, 2], { steps: 4, stepDelayMs: 5 });
      await new Promise((r) => setTimeout(r, 50));
      await session.dragBoardCells([0, 1], [3, 1], { steps: 5, stepDelayMs: 5 });

      const afterPlace = await session.page.evaluate(() => ({
        steps: document.querySelector('[data-steps]')?.getAttribute('data-steps'),
        placed: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
      }));
      ctx.assert.equal(afterPlace.steps, '1', 'Interrupting reject shake must allow immediate valid placement');
      ctx.assert.equal(afterPlace.placed, '1');

      // Interrupt 0.55s place squeeze immediately (<80ms) with undo
      await new Promise((r) => setTimeout(r, 50));
      await session.clickHud('undo');
      const afterUndo = await session.page.evaluate(() => ({
        steps: document.querySelector('[data-steps]')?.getAttribute('data-steps'),
        placed: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
      }));
      ctx.assert.equal(afterUndo.steps, '0', 'Interrupting place tween with undo must revert cleanly');
      ctx.assert.equal(afterUndo.placed, '0');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F35-03',
  tier: 2,
  features: ['F35'],
  title: 'Rapid screen switches (main -> gallery -> main -> settings -> main) isolate single visible screen',
  tags: ['browser', 'motion', 'router', 'negative'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);

      const assertSingleScreen = async (expected) => {
        await session.waitScreen(expected, 8000);
        await new Promise((r) => setTimeout(r, 350));
        const vis = await session.page.evaluate(() => {
          return Array.from(document.querySelectorAll('[data-screen]'))
            .filter((el) => {
              const cs = window.getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
            })
            .map((el) => ({ name: el.getAttribute('data-screen'), opacity: window.getComputedStyle(el).opacity }));
        });
        ctx.assert.equal(vis.length, 1, `Expected 1 visible screen (${expected}), got ${JSON.stringify(vis)}`);
        ctx.assert.equal(vis[0].name, expected);
        ctx.assert.equal(vis[0].opacity, '1');
      };

      await clickByTextOrSelector(session.page, { selectors: ['[data-nav="gallery"]'], textIncludes: ['织画图鉴', '图鉴'] });
      await assertSingleScreen('gallery');
      await clickByTextOrSelector(session.page, { selectors: ['[data-nav="back"]', '[data-action="back"]'], textIncludes: ['返回'] });
      await assertSingleScreen('main');
      await clickByTextOrSelector(session.page, { selectors: ['[data-nav="settings"]'], textIncludes: ['设置'] });
      await assertSingleScreen('settings');
      await clickByTextOrSelector(session.page, { selectors: ['[data-nav="back"]', '[data-action="back"]'], textIncludes: ['返回'] });
      await assertSingleScreen('main');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F35-04',
  tier: 2,
  features: ['F35'],
  title: 'Rapid consecutive invalid drops (reject shake) on L09 do not accumulate steps or ghost placement',
  tags: ['motion', 'reject', 'negative', 'browser'],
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
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="2"]'],
        textIncludes: ['Ⅱ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L09"]'],
        textIncludes: ['L09', '09'],
      });
      await session.waitScreen('game', 8000);

      // Drag pink block [0,1] onto wrong-color mint slot [3,2] 3 times rapidly
      for (let i = 0; i < 3; i += 1) {
        await session.dragBoardCells([0, 1], [3, 2], { steps: 4, stepDelayMs: 5 });
      }
      const state = await session.page.evaluate(() => ({
        steps: document.querySelector('[data-steps]')?.getAttribute('data-steps'),
        placed: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
      }));
      ctx.assert.equal(state.steps, '0');
      ctx.assert.equal(state.placed, '0');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F35-05',
  tier: 2,
  features: ['F35'],
  title: 'Page transition (main -> level-select -> game) settles cleanly with opacity=1 and 0 errors',
  tags: ['motion', 'transition', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await new Promise((r) => setTimeout(r, 450));
      const lsOpacity = (await session.getComputedStyles('[data-screen="level-select"]', ['opacity'])).opacity;
      ctx.assert.equal(lsOpacity, '1');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L01"]'],
        textIncludes: ['L01', '01'],
      });
      await session.waitScreen('game', 8000);
      await new Promise((r) => setTimeout(r, 450));
      const gameOpacity = (await session.getComputedStyles('[data-screen="game"]', ['opacity'])).opacity;
      ctx.assert.equal(gameOpacity, '1');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F36: BGM & -6dB Ducking
// ============================================================================

defineTest({
  id: 'T2-F36-01',
  tier: 2,
  features: ['F36'],
  title: 'BGM durations (~90s morning/night, ~45s gallery), AAC format, subpackages, and <450KB boot audio',
  tags: ['inspector', 'audio', 'bgm', 'budget', 'bva'],
  async run(ctx) {
    const morning = getAfinfoMetadata(path.join(ctx.rootDir, 'assets/boot/audio/bgm_morning.m4a'));
    const night = getAfinfoMetadata(path.join(ctx.rootDir, 'assets/chapters/audio/bgm_night.m4a'));
    const gallery = getAfinfoMetadata(path.join(ctx.rootDir, 'assets/gallery/audio/bgm_gallery.m4a'));

    ctx.assert.equal(morning.isAac, true, 'bgm_morning.m4a must be AAC');
    ctx.assert.equal(night.isAac, true, 'bgm_night.m4a must be AAC');
    ctx.assert.equal(gallery.isAac, true, 'bgm_gallery.m4a must be AAC');

    ctx.assert.assert(morning.durationSec >= 89 && morning.durationSec <= 91, `morning duration ${morning.durationSec}s`);
    ctx.assert.assert(night.durationSec >= 89 && night.durationSec <= 91, `night duration ${night.durationSec}s`);
    ctx.assert.assert(gallery.durationSec >= 44 && gallery.durationSec <= 46, `gallery duration ${gallery.durationSec}s`);

    const bootM4aFiles = ctx.inspector.listFiles('assets/boot/audio', { extensions: ['.m4a'] });
    let bootBytes = 0;
    for (const rel of bootM4aFiles) {
      bootBytes += fs.statSync(path.join(ctx.rootDir, rel)).size;
    }
    ctx.assert.withinBudget(bootBytes, 450 * 1024, 'assets/boot/audio/*.m4a');

    ctx.assert.equal(ctx.inspector.readJson('assets/chapters.meta').userData?.compressionType?.wechatgame, 'subpackage');
    ctx.assert.equal(ctx.inspector.readJson('assets/gallery.meta').userData?.compressionType?.wechatgame, 'subpackage');
  },
});

defineTest({
  id: 'T2-F36-02',
  tier: 2,
  features: ['F36'],
  title: 'Exact -6dB ducking gain math (10^(-6/20) ~= 0.501187) attenuates bgm_morning RMS by -6.0dB',
  tags: ['core', 'inspector', 'audio', 'bgm', 'ducking', 'bva'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.bgmDuckDb, -6);
    ctx.assert.near(MOTION.bgmDuckGain, Math.pow(10, -6 / 20), 1e-6);

    const morningStats = measureM4aDbInTmp(path.join(ctx.rootDir, 'assets/boot/audio/bgm_morning.m4a'));
    const duckedRms = morningStats.rms * MOTION.bgmDuckGain;
    const duckedDb = 20 * Math.log10(duckedRms / morningStats.rms);
    ctx.assert.near(duckedDb, -6.0, 1e-4, `Ducked attenuation must equal -6.0dB, got ${duckedDb}`);
    ctx.assert.assert(20 * Math.log10(duckedRms) > -50, 'Ducked BGM must remain audible above noise floor');
  },
});

defineTest({
  id: 'T2-F36-03',
  tier: 2,
  features: ['F36'],
  title: 'Chapter/Gallery BGM assets exist in correct main/chapters/gallery bundles with unique audio-clip UUIDs',
  tags: ['core', 'inspector', 'audio', 'bgm', 'routing'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    ctx.assert.equal(levels.CHAPTERS.length, 5);
    ctx.assert.equal(levels.getChapterLevels(1).length + levels.getChapterLevels(2).length, 16);
    ctx.assert.equal(levels.getChapterLevels(3).length + levels.getChapterLevels(4).length + levels.getChapterLevels(5).length, 24);

    const bgmAssets = [
      'assets/boot/audio/bgm_morning.m4a',
      'assets/chapters/audio/bgm_night.m4a',
      'assets/gallery/audio/bgm_gallery.m4a',
    ];
    const uuids = new Set();
    for (const rel of bgmAssets) {
      ctx.assert.equal(ctx.inspector.fileExists(rel, { type: 'file' }), true, `Missing ${rel}`);
      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.equal(meta.importer, 'audio-clip', `${rel}.meta must use audio-clip importer`);
      ctx.assert.assert(typeof meta.uuid === 'string' && meta.uuid.length > 0);
      ctx.assert.equal(uuids.has(meta.uuid), false, `Duplicate UUID on ${rel}.meta`);
      uuids.add(meta.uuid);
    }

    ctx.assert.equal(ctx.inspector.readJson('assets/chapters.meta').userData?.bundleName, 'chapters');
    ctx.assert.equal(ctx.inspector.readJson('assets/gallery.meta').userData?.bundleName, 'gallery');
  },
});

defineTest({
  id: 'T2-F36-04',
  tier: 2,
  features: ['F36'],
  title: 'Negative: bgmEnabled=false suppresses BGM playback and toggles cleanly in browser Settings',
  tags: ['audio', 'bgm', 'negative', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          settings: { ...makeDefaultSettings(), bgmEnabled: false },
        }),
      },
    });
    try {
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="continue"]', '[data-nav="game"]', '[data-continue-btn]'],
        textIncludes: ['继续', '第1关', 'L01'],
      });
      await session.waitScreen('game', 8000);

      const audioMuted = await session.page.evaluate(() => {
        const audios = Array.from(document.querySelectorAll('audio'));
        const unmutedPlaying = audios.some((a) => !a.paused && a.volume > 0 && !a.muted);
        const attr = document.querySelector('[data-bgm-enabled]')?.getAttribute('data-bgm-enabled') ?? null;
        const state = window.__cbjAudioState ?? null;
        return { unmutedPlaying, attr, state };
      });
      ctx.assert.equal(audioMuted.unmutedPlaying, false, 'When bgmEnabled=false, no <audio> may play at volume > 0');
      ctx.assert.equal(audioMuted.attr, 'false', 'Expected [data-bgm-enabled="false"] when bgmEnabled=false');
      ctx.assert.equal(audioMuted.state?.bgmEnabled, false, 'Expected window.__cbjAudioState.bgmEnabled === false');

      // Open pause -> quit to level-select (GDD §4.5) -> back to main -> Settings -> toggle bgmEnabled on -> verify persistence
      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="quit"]'],
        textIncludes: ['退出关卡', '退出到关卡选择', '返回列表', '退出'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]', '[data-action="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);
      await session.page.evaluate(() => {
        document.querySelector('[data-setting-toggle="bgmEnabled"]')?.click();
      });

      const saved = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(saved.settings.bgmEnabled, true, 'Toggling bgmEnabled in Settings must persist true');
      const audioRestored = await session.page.evaluate(() => {
        const audios = Array.from(document.querySelectorAll('audio'));
        const bgmAudio = audios.find((a) => /bgm_/i.test(a.src || a.currentSrc || '')) ?? audios[0] ?? null;
        const attr = document.querySelector('[data-bgm-enabled]')?.getAttribute('data-bgm-enabled') ?? null;
        const state = window.__cbjAudioState ?? null;
        return {
          attr,
          state,
          hasAudio: bgmAudio !== null,
          volume: bgmAudio ? bgmAudio.volume : null,
          muted: bgmAudio ? bgmAudio.muted : null,
        };
      });
      ctx.assert.equal(audioRestored.attr, 'true', 'Expected [data-bgm-enabled="true"] after toggling bgmEnabled on');
      ctx.assert.equal(audioRestored.state?.bgmEnabled, true, 'Expected window.__cbjAudioState.bgmEnabled === true after toggle');
      ctx.assert.assert(
        audioRestored.hasAudio && audioRestored.muted === false && audioRestored.volume > 0,
        `Expected active unmuted <audio> after toggling bgmEnabled on, got ${JSON.stringify(audioRestored)}`,
      );
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F36-05',
  tier: 2,
  features: ['F36'],
  title: 'Browser audio asset loading and live -6dB ducking/restoration across main -> game -> level-select -> main -> gallery',
  tags: ['audio', 'bgm', 'ducking', 'browser'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { [SAVE_KEY]: makeReturningSave() },
    });
    const loadedUrls = [];
    const failedUrls = [];
    const readAudioSnapshot = () =>
      session.page.evaluate(() => {
        const audios = Array.from(document.querySelectorAll('audio'));
        const srcs = audios.map((a) => a.currentSrc || a.src || '').filter(Boolean);
        const bgmAudio = audios.find((a) => /bgm_/i.test(a.currentSrc || a.src || '')) ?? audios[0] ?? null;
        return {
          state: window.__cbjAudioState ?? null,
          srcs,
          domVolume: bgmAudio ? bgmAudio.volume : null,
        };
      });
    try {
      if (typeof session.page.on === 'function') {
        session.page.on('response', (resp) => {
          if (/\.m4a(?:\?|$)/i.test(resp.url())) {
            if (resp.status() >= 400) {
              failedUrls.push(`${resp.status()} ${resp.url()}`);
            } else {
              loadedUrls.push(resp.url());
            }
          }
        });
      }

      await session.waitScreen('main', 8000);
      const mainAudio = await readAudioSnapshot();
      ctx.assert.assert(
        mainAudio.state && typeof mainAudio.state.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain on main, got ${JSON.stringify(mainAudio)}`,
      );
      ctx.assert.near(mainAudio.state.bgmGain, 1.0, 0.05, 'Main screen BGM gain must be ~1.0');
      ctx.assert.equal(mainAudio.state.inLevelDucking, false, 'Main screen must not apply inLevelDucking');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-action="continue"]', '[data-nav="game"]', '[data-continue-btn]'],
        textIncludes: ['继续', '第1关', 'L01'],
      });
      await session.waitScreen('game', 8000);
      await session.dragBoardCells([0, 0], [1, 0], { steps: 5, stepDelayMs: 10 });

      const gameAudio = await readAudioSnapshot();
      ctx.assert.assert(
        gameAudio.state && typeof gameAudio.state.bgmGain === 'number',
        `Expected window.__cbjAudioState.bgmGain in game, got ${JSON.stringify(gameAudio)}`,
      );
      ctx.assert.near(
        gameAudio.state.bgmGain,
        MOTION.bgmDuckGain,
        0.05,
        `In-level BGM must duck -6dB (~${MOTION.bgmDuckGain}), got ${gameAudio.state.bgmGain}`,
      );
      ctx.assert.equal(gameAudio.state.inLevelDucking, true, 'In-level game screen must set inLevelDucking=true');
      ctx.assert.assert(typeof gameAudio.domVolume === 'number', `Expected <audio>.volume in game, got ${JSON.stringify(gameAudio)}`);
      ctx.assert.near(
        gameAudio.domVolume,
        MOTION.bgmDuckGain,
        0.05,
        `In-level <audio>.volume must duck -6dB (~${MOTION.bgmDuckGain}), got ${gameAudio.domVolume}`,
      );

      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="quit"]'],
        textIncludes: ['退出关卡', '退出到关卡选择', '返回列表', '退出'],
      });
      await session.waitScreen('level-select', 8000);
      const levelSelectAudio = await readAudioSnapshot();
      ctx.assert.near(levelSelectAudio.state?.bgmGain, 1.0, 0.05, 'Level-select screen must restore BGM gain ~1.0');
      ctx.assert.equal(levelSelectAudio.state?.inLevelDucking, false, 'Level-select screen must set inLevelDucking=false');
      ctx.assert.assert(
        typeof levelSelectAudio.domVolume === 'number',
        `Expected <audio>.volume on level-select, got ${JSON.stringify(levelSelectAudio)}`,
      );
      ctx.assert.near(levelSelectAudio.domVolume, 1.0, 0.05, 'Level-select <audio>.volume must restore ~1.0');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]', '[data-action="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      const mainRestoredAudio = await readAudioSnapshot();
      ctx.assert.near(mainRestoredAudio.state?.bgmGain, 1.0, 0.05, 'Returned main screen must restore BGM gain ~1.0');
      ctx.assert.equal(mainRestoredAudio.state?.inLevelDucking, false, 'Returned main screen must set inLevelDucking=false');
      ctx.assert.assert(
        typeof mainRestoredAudio.domVolume === 'number',
        `Expected <audio>.volume on returned main, got ${JSON.stringify(mainRestoredAudio)}`,
      );
      ctx.assert.near(mainRestoredAudio.domVolume, 1.0, 0.05, 'Returned main <audio>.volume must restore ~1.0');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="gallery"]'],
        textIncludes: ['织画图鉴', '图鉴'],
      });
      await session.waitScreen('gallery', 8000);
      await new Promise((r) => setTimeout(r, 200));
      const galleryAudio = await readAudioSnapshot();
      ctx.assert.near(galleryAudio.state?.bgmGain, 1.0, 0.05, 'Gallery screen must restore/keep BGM gain ~1.0');
      ctx.assert.equal(galleryAudio.state?.inLevelDucking, false, 'Gallery screen must set inLevelDucking=false');
      ctx.assert.assert(
        typeof galleryAudio.domVolume === 'number',
        `Expected <audio>.volume on gallery, got ${JSON.stringify(galleryAudio)}`,
      );
      ctx.assert.near(galleryAudio.domVolume, 1.0, 0.05, 'Gallery <audio>.volume must be ~1.0');

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]', '[data-action="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);

      const domAudioCount = await session.page.evaluate(() =>
        Array.from(document.querySelectorAll('audio')).filter((a) => /\.m4a/i.test(a.src || a.currentSrc || '')).length,
      );
      const galleryLoaded =
        loadedUrls.some((u) => /bgm_gallery\.m4a/i.test(u)) ||
        galleryAudio.srcs.some((s) => /bgm_gallery\.m4a/i.test(s));
      ctx.assert.deepEqual(failedUrls, [], `Failed .m4a requests: ${failedUrls.join(', ')}`);
      ctx.assert.assert(
        loadedUrls.length >= 1 || domAudioCount >= 1,
        'Expected at least one .m4a audio asset loaded across main -> game -> gallery',
      );
      ctx.assert.equal(
        galleryLoaded,
        true,
        `Expected bgm_gallery.m4a loaded in network or active DOM audio src; loadedUrls=${JSON.stringify(loadedUrls)}, gallerySrcs=${JSON.stringify(galleryAudio.srcs)}`,
      );
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F37: Tactile Material SFX & 20ms Haptics
// ============================================================================

defineTest({
  id: 'T2-F37-01',
  tier: 2,
  features: ['F37'],
  title: 'All 12 SFX .m4a files exist in assets/boot/audio/, >1KB, non-zero duration, valid unique .meta UUIDs',
  tags: ['inspector', 'audio', 'sfx', 'bva'],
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

    const uuids = new Set();
    for (const name of expectedSfx) {
      const rel = `assets/boot/audio/${name}`;
      const abs = path.join(ctx.rootDir, rel);
      ctx.assert.equal(fs.existsSync(abs), true, `Missing ${rel}`);
      const size = fs.statSync(abs).size;
      ctx.assert.assert(size > 1000, `${rel} too small: ${size}B`);
      const info = getAfinfoMetadata(abs);
      ctx.assert.equal(info.isAac, true, `${rel} must be AAC`);
      ctx.assert.assert(info.durationSec > 0.03, `${rel} duration too short: ${info.durationSec}s`);

      const meta = ctx.inspector.readJson(`${rel}.meta`);
      ctx.assert.equal(meta.importer, 'audio-clip');
      ctx.assert.assert(typeof meta.uuid === 'string' && meta.uuid.length > 0);
      uuids.add(meta.uuid);
    }
    ctx.assert.equal(uuids.size, expectedSfx.length);
  },
});

defineTest({
  id: 'T2-F37-02',
  tier: 2,
  features: ['F37'],
  title: 'Negative SFX (knot, reject) >= 6dB quieter than positive SFX (untangle, place, win) and ui_click < BGM',
  tags: ['inspector', 'audio', 'sfx', 'dsp', 'bva'],
  async run(ctx) {
    const bootAudio = path.join(ctx.rootDir, 'assets/boot/audio');
    const bgmMorning = measureM4aDbInTmp(path.join(bootAudio, 'bgm_morning.m4a'));
    const knot = measureM4aDbInTmp(path.join(bootAudio, 'sfx_knot.m4a'));
    const reject = measureM4aDbInTmp(path.join(bootAudio, 'sfx_reject.m4a'));
    const untangle = measureM4aDbInTmp(path.join(bootAudio, 'sfx_untangle.m4a'));
    const place = measureM4aDbInTmp(path.join(bootAudio, 'sfx_place.m4a'));
    const win = measureM4aDbInTmp(path.join(bootAudio, 'sfx_win.m4a'));
    const uiClick = measureM4aDbInTmp(path.join(bootAudio, 'sfx_ui_click.m4a'));

    const maxNegRms = Math.max(knot.rmsDb, reject.rmsDb);
    const minPosRms = Math.min(untangle.rmsDb, place.rmsDb, win.rmsDb);
    ctx.assert.assert(
      minPosRms - maxNegRms >= 6.0,
      `RMS headroom ${minPosRms - maxNegRms}dB < 6.0dB`,
    );

    const maxNegPeak = Math.max(knot.peakDb, reject.peakDb);
    const minPosPeak = Math.min(untangle.peakDb, place.peakDb, win.peakDb);
    ctx.assert.assert(
      minPosPeak - maxNegPeak >= 6.0,
      `Peak headroom ${minPosPeak - maxNegPeak}dB < 6.0dB`,
    );

    ctx.assert.assert(
      uiClick.rmsDb < bgmMorning.rmsDb,
      `ui_click RMS (${uiClick.rmsDb}) must be quieter than bgm_morning (${bgmMorning.rmsDb})`,
    );
  },
});

defineTest({
  id: 'T2-F37-03',
  tier: 2,
  features: ['F37'],
  title: 'Browser 20ms light haptic fires on placement & reject when enabled and suppresses when disabled',
  tags: ['haptics', 'sfx', 'bva', 'negative', 'browser'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.hapticLightMs, 20);

    const runHapticProbe = async (hapticsEnabled) => {
      const session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          [SAVE_KEY]: makeReturningSave({
            highestUnlockedLevel: 9,
            levels: makeCompletedMap(1, 8, 3),
            settings: { ...makeDefaultSettings(), hapticsEnabled },
          }),
        },
      });
      try {
        await session.waitScreen('main', 8000);
        await clickByTextOrSelector(session.page, { selectors: ['[data-nav="level-select"]'], textIncludes: ['关卡选择', '选择关卡'] });
        await session.waitScreen('level-select', 8000);
        await clickByTextOrSelector(session.page, { selectors: ['[data-chapter-capsule="2"]'], textIncludes: ['Ⅱ'] });
        await clickByTextOrSelector(session.page, { selectors: ['[data-level-node="L09"]'], textIncludes: ['L09', '09'] });
        await session.waitScreen('game', 8000);

        await session.page.evaluate(() => {
          window.__cbjVibrates = [];
          Object.defineProperty(navigator, 'vibrate', {
            configurable: true,
            value: (pattern) => {
              window.__cbjVibrates.push(pattern);
              return true;
            },
          });
        });

        // Wrong-color reject ([0,1] pink -> [3,2] mint slot)
        await session.dragBoardCells([0, 1], [3, 2], { steps: 6, stepDelayMs: 10 });
        await new Promise((r) => setTimeout(r, 120));
        const afterReject = await session.page.evaluate(() => window.__cbjVibrates.slice());

        // Valid placement ([0,1] pink -> [3,1] pink slot)
        await session.dragBoardCells([0, 1], [3, 1], { steps: 6, stepDelayMs: 10 });
        await new Promise((r) => setTimeout(r, 120));
        const afterPlace = await session.page.evaluate(() => window.__cbjVibrates.slice());

        return { afterReject, afterPlace };
      } finally {
        await session.close();
      }
    };

    const enabled = await runHapticProbe(true);
    ctx.assert.assert(enabled.afterReject.includes(20), `Reject must trigger 20ms haptic, got ${JSON.stringify(enabled.afterReject)}`);
    ctx.assert.assert(enabled.afterPlace.filter((v) => v === 20).length >= 2, `Place must trigger 20ms haptic, got ${JSON.stringify(enabled.afterPlace)}`);

    const disabled = await runHapticProbe(false);
    ctx.assert.equal(disabled.afterPlace.length, 0, `Disabled haptics must emit 0 vibrates, got ${JSON.stringify(disabled.afterPlace)}`);
  },
});

defineTest({
  id: 'T2-F37-04',
  tier: 2,
  features: ['F37'],
  title: 'sfx_drag_rustle.m4a loopable AAC audio (>=1.0s, balanced RMS) and MOTION drag thresholds hold',
  tags: ['core', 'inspector', 'audio', 'sfx', 'bva'],
  async run(ctx) {
    const { MOTION } = await ctx.core.loadTheme();
    ctx.assert.equal(MOTION.dragThresholdPx, 6);
    ctx.assert.near(MOTION.dragLag, 0.08, 1e-6);

    const rustleRel = 'assets/boot/audio/sfx_drag_rustle.m4a';
    ctx.assert.equal(ctx.inspector.fileExists(rustleRel, { type: 'file' }), true);
    const meta = ctx.inspector.readJson(`${rustleRel}.meta`);
    ctx.assert.equal(meta.importer, 'audio-clip');

    const stats = measureM4aDbInTmp(path.join(ctx.rootDir, rustleRel));
    ctx.assert.equal(stats.isAac, true);
    ctx.assert.assert(stats.durationSec >= 1.0, `sfx_drag_rustle.m4a duration ${stats.durationSec}s < 1.0s`);
    ctx.assert.assert(stats.rmsDb > -45 && stats.rmsDb < -10, `sfx_drag_rustle RMS ${stats.rmsDb}dB out of expected [-45, -10]dB`);
    ctx.assert.assert(stats.peakDb <= 0, `sfx_drag_rustle clips: peak=${stats.peakDb}dB`);
  },
});

defineTest({
  id: 'T2-F37-05',
  tier: 2,
  features: ['F37'],
  title: 'sfx_star_1 < sfx_star_2 < sfx_star_3 ascending DSP pitch, non-clipping SFX, and sfxEnabled=false persistence',
  tags: ['core', 'inspector', 'audio', 'sfx', 'negative'],
  async run(ctx) {
    const bootAudio = path.join(ctx.rootDir, 'assets/boot/audio');
    const star1 = measureM4aDbInTmp(path.join(bootAudio, 'sfx_star_1.m4a'));
    const star2 = measureM4aDbInTmp(path.join(bootAudio, 'sfx_star_2.m4a'));
    const star3 = measureM4aDbInTmp(path.join(bootAudio, 'sfx_star_3.m4a'));

    ctx.assert.assert(
      star1.peakHz < star2.peakHz && star2.peakHz < star3.peakHz,
      `Expected ascending star dominant Hz (star1=${star1.peakHz}, star2=${star2.peakHz}, star3=${star3.peakHz})`,
    );
    ctx.assert.assert(
      star1.zcHz < star2.zcHz && star2.zcHz < star3.zcHz,
      `Expected ascending star zero-crossing Hz (${star1.zcHz}, ${star2.zcHz}, ${star3.zcHz})`,
    );

    const allSfx = ctx.inspector.listFiles('assets/boot/audio', { extensions: ['.m4a'] }).filter((f) => path.basename(f).startsWith('sfx_'));
    ctx.assert.equal(allSfx.length, 12);
    for (const rel of allSfx) {
      const st = measureM4aDbInTmp(path.join(ctx.rootDir, rel));
      ctx.assert.assert(st.durationSec > 0.03 && st.durationSec < 2.5, `${rel} duration ${st.durationSec}s out of SFX bounds`);
      ctx.assert.assert(st.peakDb <= 0, `${rel} peak ${st.peakDb}dB clips`);
    }

    const core = await ctx.core.loadCore();
    const mem = core.storage.createMemoryStorage();
    const store = new core.storage.SaveStorage(mem);
    const data = store.load();
    data.settings.sfxEnabled = false;
    ctx.assert.equal(store.save(data), true);
    ctx.assert.equal(store.load().settings.sfxEnabled, false);
  },
});

// ============================================================================
// F38: Colorblind Shapes & Left-Handed Mirror
// ============================================================================

defineTest({
  id: 'T2-F38-01',
  tier: 2,
  features: ['F38'],
  title: 'Live Settings colorblind/left-handed toggles, L22 short-viewport canvas diff + full mirrored HUD, 2-step reset preservation, and Share Card',
  tags: ['browser', 'a11y', 'settings', 'left-handed', 'colorblind', 'bva'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const levels = await ctx.core.loadLevels();
    const { TOUCH } = await ctx.core.loadTheme();
    const l01 = levels.getLevelById('L01');
    const solved01 = core.solver.solveLevel(l01, { maxStates: 5000, maxDepth: 15, timeoutMs: 2000 });
    ctx.assert.equal(solved01.solvable, true);

    const session = await ctx.browser.openSession({
      viewport: 'short',
      storageSeed: {
        [SAVE_KEY]: makeReturningSave({
          highestUnlockedLevel: 22,
          levels: makeCompletedMap(1, 21, 3),
          settings: makeDefaultSettings(),
        }),
      },
    });
    try {
      // 1. Capture baseline L22 (anchor + normal blocks/slots) canvas on short (360x640) with a11y off
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="3"]'],
        textIncludes: ['Ⅲ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L22"]'],
        textIncludes: ['L22', '22'],
      });
      await session.waitScreen('game', 8000);

      const baselineDataUrl = await session.page.evaluate(() => {
        const c = document.querySelector('[data-board-canvas]');
        return c?.tagName === 'CANVAS' ? c.toDataURL() : '';
      });
      ctx.assert.assert(baselineDataUrl.length > 0, 'Baseline L22 canvas dataURL must be non-empty');

      // 2. Navigate to Settings and toggle colorblindMode & leftHandedMode interactively
      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="quit"]'],
        textIncludes: ['退出关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      await session.page.evaluate(() => {
        document.querySelector('[data-setting-toggle="colorblindMode"]')?.click();
        document.querySelector('[data-setting-toggle="leftHandedMode"]')?.click();
      });

      const toggled = await session.page.evaluate(() => ({
        cbAttr: document.documentElement.getAttribute('data-colorblind'),
        lhAttr: document.documentElement.getAttribute('data-left-handed'),
        cbChecked: document.querySelector('[data-setting-toggle="colorblindMode"]')?.getAttribute('aria-checked'),
        lhChecked: document.querySelector('[data-setting-toggle="leftHandedMode"]')?.getAttribute('aria-checked'),
      }));
      ctx.assert.equal(toggled.cbAttr, 'true');
      ctx.assert.equal(toggled.lhAttr, 'true');
      ctx.assert.equal(toggled.cbChecked, 'true');
      ctx.assert.equal(toggled.lhChecked, 'true');

      // 3. Re-enter L22 on short (360x640): verify L22 canvas diff + full 3-button mirrored HUD geometry
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-settings-btn="close"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="level-select"]'],
        textIncludes: ['关卡选择', '选择关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-chapter-capsule="3"]'],
        textIncludes: ['Ⅲ'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-level-node="L22"]'],
        textIncludes: ['L22', '22'],
      });
      await session.waitScreen('game', 8000);

      const l22After = await session.page.evaluate(() => {
        const box = (btn) => {
          const r = document.querySelector(`[data-hud-btn="${btn}"]`).getBoundingClientRect();
          return { left: r.left, right: r.right, cx: r.left + r.width / 2, height: r.height };
        };
        const game = document.querySelector('[data-screen="game"]');
        const c = document.querySelector('[data-board-canvas]');
        return {
          cb: game?.getAttribute('data-colorblind'),
          lh: game?.getAttribute('data-left-handed'),
          dataUrl: c?.tagName === 'CANVAS' ? c.toDataURL() : '',
          pause: box('pause'),
          reset: box('reset'),
          hint: box('hint'),
          undo: box('undo'),
        };
      });
      ctx.assert.equal(l22After.cb, 'true');
      ctx.assert.equal(l22After.lh, 'true');
      ctx.assert.notEqual(l22After.dataUrl, baselineDataUrl, 'L22 canvas must change when colorblind shapes + anchor pin shift activate');
      ctx.assert.assert(l22After.pause.cx > 180, `Pause must mirror to right half of 360px viewport, got cx=${l22After.pause.cx}`);
      ctx.assert.assert(
        l22After.reset.cx < l22After.hint.cx && l22After.hint.cx < l22After.undo.cx,
        `Bottom HUD must mirror to reset < hint < undo: ${JSON.stringify(l22After)}`,
      );
      ctx.assert.assert(l22After.reset.right <= l22After.hint.left + 1 && l22After.hint.right <= l22After.undo.left + 1);
      ctx.assert.assert(l22After.reset.left >= 0 && l22After.undo.right <= 360);
      for (const key of ['pause', 'reset', 'hint', 'undo']) {
        ctx.assert.assert(l22After[key].height >= TOUCH.minTouchTargetPt, `${key} height < ${TOUCH.minTouchTargetPt}pt`);
      }

      // 4. Two-step Reset Progress must wipe campaign progress while preserving colorblindMode & leftHandedMode
      await session.clickHud('pause');
      await session.waitScreen('pause', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-pause-btn="quit"]'],
        textIncludes: ['退出关卡'],
      });
      await session.waitScreen('level-select', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="back"]'],
        textIncludes: ['返回'],
      });
      await session.waitScreen('main', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-nav="settings"]'],
        textIncludes: ['设置'],
      });
      await session.waitScreen('settings', 8000);

      await clickByTextOrSelector(session.page, {
        selectors: ['[data-setting-btn="clear-progress"]'],
        textIncludes: ['清除进度'],
      });
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-reset-confirm]'],
        textIncludes: ['确认清除'],
      });
      await session.waitScreen('game', 8000);

      const savedAfterReset = JSON.parse((await session.readLocalStorage([SAVE_KEY]))[SAVE_KEY]);
      ctx.assert.equal(savedAfterReset.highestUnlockedLevel, 1);
      ctx.assert.deepEqual(savedAfterReset.levels, {});
      ctx.assert.equal(savedAfterReset.settings.colorblindMode, true);
      ctx.assert.equal(savedAfterReset.settings.leftHandedMode, true);

      // 5. Solve L01 in colorblind+left-handed mode and verify Share Card canvas renders
      let s1 = core.state.createGameState(l01, 0);
      for (const mv of solved01.solutionMoves) {
        const blk = s1.blocks.find((b) => b.id === mv.blockId);
        await session.dragBoardCells(blk.cell, mv.to, { steps: 6, stepDelayMs: 8 });
        s1 = core.state.applyMove(s1, mv.blockId, mv.to).state;
      }
      await session.waitScreen('result', 8000);
      await clickByTextOrSelector(session.page, {
        selectors: ['[data-result-btn="share"]'],
        textIncludes: ['分享这一步'],
      });
      const shareSnap = await session.inspectCanvas('[data-share-canvas]');
      ctx.assert.equal(shareSnap.nonUniformPixels, true);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F38-02',
  tier: 2,
  features: ['F38'],
  title: 'Every block & slot color across all 54 levels maps to a distinct high-contrast COLORBLIND_SHAPES spec',
  tags: ['core', 'a11y', 'colorblind'],
  async run(ctx) {
    const levels = await ctx.core.loadLevels();
    const { COLORBLIND_SHAPES, PALETTE } = await ctx.core.loadTheme();

    ctx.assert.equal(PALETTE.colors.cream.border, '#D8CBBA');
    const usedColors = new Set();
    for (const lvl of levels.getAllLevels()) {
      for (const b of lvl.blocks) {
        ctx.assert.assert(COLORBLIND_SHAPES[b.color], `${lvl.id} block ${b.id} color ${b.color} missing shape`);
        usedColors.add(b.color);
      }
      for (const s of lvl.slots) {
        ctx.assert.assert(COLORBLIND_SHAPES[s.accepts], `${lvl.id} slot ${s.id} color ${s.accepts} missing shape`);
        usedColors.add(s.accepts);
      }
    }
    ctx.assert.equal(usedColors.size, 6, 'All 6 colorblind-mapped colors should be covered across campaign/daily');
  },
});

defineTest({
  id: 'T2-F38-03',
  tier: 2,
  features: ['F38'],
  title: 'loadSaveData & SaveStorage sanitize non-boolean colorblindMode/leftHandedMode and persist true values',
  tags: ['core', 'a11y', 'settings', 'storage', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const mem = core.storage.createMemoryStorage();
    mem.setItem(
      core.storage.SAVE_KEY,
      JSON.stringify({
        version: 1,
        hasSeenIntro: true,
        highestUnlockedLevel: 1,
        levels: {},
        dailyCompletedDates: [],
        tutorialsSeen: {},
        settings: {
          bgmEnabled: 'yes',
          sfxEnabled: 0,
          hapticsEnabled: null,
          colorblindMode: 'true',
          leftHandedMode: 1,
        },
        activeLevel: null,
      }),
    );

    const store = new core.storage.SaveStorage(mem);
    const loaded = store.load();
    ctx.assert.equal(loaded.settings.bgmEnabled, true);
    ctx.assert.equal(loaded.settings.sfxEnabled, true);
    ctx.assert.equal(loaded.settings.hapticsEnabled, true);
    ctx.assert.equal(loaded.settings.colorblindMode, false, 'String "true" must sanitize to false');
    ctx.assert.equal(loaded.settings.leftHandedMode, false, 'Number 1 must sanitize to false');

    loaded.settings.colorblindMode = true;
    loaded.settings.leftHandedMode = true;
    ctx.assert.equal(store.save(loaded), true);
    const reloaded = store.load();
    ctx.assert.equal(reloaded.settings.colorblindMode, true);
    ctx.assert.equal(reloaded.settings.leftHandedMode, true);
  },
});

defineTest({
  id: 'T2-F38-04',
  tier: 2,
  features: ['F38'],
  title: 'Left-handed mode mirrors HUD pause button & bottom toolbar horizontal order in browser',
  tags: ['a11y', 'left-handed', 'browser'],
  async run(ctx) {
    const readHudX = async (leftHandedMode) => {
      const session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          [SAVE_KEY]: makeReturningSave({
            hasSeenIntro: false,
            settings: { ...makeDefaultSettings(), leftHandedMode },
          }),
        },
      });
      try {
        await session.waitScreen('game', 8000);
        return await session.page.evaluate(() => {
          const rectOf = (btn) => {
            const el = document.querySelector(`[data-hud-btn="${btn}"]`);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left, cx: r.left + r.width / 2 };
          };
          return {
            pause: rectOf('pause'),
            undo: rectOf('undo'),
            reset: rectOf('reset'),
            mirroredAttr: document.querySelector('[data-screen="game"]')?.getAttribute('data-left-handed'),
          };
        });
      } finally {
        await session.close();
      }
    };

    const rightHanded = await readHudX(false);
    const leftHanded = await readHudX(true);

    ctx.assert.assert(rightHanded.pause && leftHanded.pause, 'Pause button must exist in both modes');
    ctx.assert.notEqual(
      Math.sign(rightHanded.pause.cx - 195),
      Math.sign(leftHanded.pause.cx - 195),
      `Pause button should mirror horizontally across center (normal=${rightHanded.pause.cx}, left=${leftHanded.pause.cx})`,
    );
    ctx.assert.notEqual(
      Math.sign(rightHanded.undo.cx - rightHanded.reset.cx),
      Math.sign(leftHanded.undo.cx - leftHanded.reset.cx),
      'Bottom toolbar undo/reset order must mirror in left-handed mode',
    );
  },
});

defineTest({
  id: 'T2-F38-05',
  tier: 2,
  features: ['F38'],
  title: 'Colorblind mode toggle overlays distinct shape markers on blocks and slots in browser (L09)',
  tags: ['a11y', 'colorblind', 'browser'],
  async run(ctx) {
    const captureL09 = async (colorblindMode) => {
      const session = await ctx.browser.openSession({
        viewport: 'mobile',
        storageSeed: {
          [SAVE_KEY]: makeReturningSave({
            highestUnlockedLevel: 9,
            levels: makeCompletedMap(1, 8, 3),
            settings: { ...makeDefaultSettings(), colorblindMode },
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
          selectors: ['[data-chapter-capsule="2"]'],
          textIncludes: ['Ⅱ'],
        });
        await clickByTextOrSelector(session.page, {
          selectors: ['[data-level-node="L09"]'],
          textIncludes: ['L09', '09'],
        });
        await session.waitScreen('game', 8000);
        const snap = await session.inspectCanvas('[data-board-canvas]');
        const details = await session.page.evaluate(() => {
          const c = document.querySelector('[data-board-canvas]');
          const canvasEl = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
          let dataUrl = '';
          try {
            dataUrl = canvasEl ? canvasEl.toDataURL() : '';
          } catch {
            dataUrl = '';
          }
          return {
            attr: document.querySelector('[data-screen="game"]')?.getAttribute('data-colorblind') ?? null,
            shapeMarkers: document.querySelectorAll('[data-colorblind-shape]').length,
            dataUrl,
          };
        });
        return {
          snap,
          ...details,
          errs: session.consoleErrors.length + session.pageErrors.length,
        };
      } finally {
        await session.close();
      }
    };

    const normal = await captureL09(false);
    const cb = await captureL09(true);
    ctx.assert.equal(normal.errs, 0);
    ctx.assert.equal(cb.errs, 0);
    ctx.assert.notEqual(normal.attr, 'true');
    ctx.assert.equal(cb.attr, 'true');
    ctx.assert.equal(cb.snap.nonUniformPixels, true);
    ctx.assert.assert(
      (cb.dataUrl && normal.dataUrl && cb.dataUrl !== normal.dataUrl) || cb.shapeMarkers > normal.shapeMarkers,
      'Colorblind mode must produce observable canvas pixel or shape-marker difference vs normal mode',
    );
  },
});
