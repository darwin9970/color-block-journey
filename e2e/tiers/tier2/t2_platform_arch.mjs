// Tier 2 Boundary, Corner & Negative Tests: Platform, Build, Persistence, Architecture & Telemetry (F01-F05, F39).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { defineTest } from '../../helpers/registry.mjs';
import { createInspector } from '../../helpers/project_inspector.mjs';
import { BrowserDriverError, VIEWPORT_PRESETS } from '../../helpers/browser_driver.mjs';

function makeTempWorkspace(prefix = 'cbj-t2-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFileEnsureDir(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function makeSimpleTwoBlockLevel() {
  return {
    id: 'T2_ARCH_01',
    chapter: 1,
    index: 1,
    name: '架构边界',
    size: [5, 5],
    par: 2,
    blocks: [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      { id: 'b2', color: 'mint', cell: [4, 4], type: 'normal' },
    ],
    threads: [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b2'] },
    ],
    slots: [
      { id: 's1', cell: [4, 0], accepts: 'pink' },
    ],
    walls: [],
  };
}

// ---------------------------------------------------------------------------
// F01 — Cocos Creator 3.x TS Project & 9:16 Portrait (6 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F01-01',
  tier: 2,
  features: ['F01'],
  title: 'Portrait 750x1334 settings, TOUCH >=220pt/44pt/+8pt tokens & level grid [3..8] bounds hold',
  tags: ['core', 'inspector', 'platform', 'portrait', 'boundary'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.TOUCH.minBoardSizePt, 220);
    ctx.assert.equal(theme.TOUCH.boardMarginPt, 12);
    ctx.assert.equal(theme.TOUCH.minTouchTargetPt, 44);
    ctx.assert.equal(theme.TOUCH.minElementGapPt, 8);
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8);
    ctx.assert.equal(theme.LIGHTING.orthoAngleDeg, 90);
    ctx.assert.equal(theme.LIGHTING.lightAngleDeg, 45);

    // Every level's grid size [cols, rows] in [3..8] guarantees cellSize >= ceil(220 / 8) = 28pt
    const levels = await ctx.core.loadLevels();
    for (const lvl of levels.getAllLevels()) {
      const [cols, rows] = lvl.size;
      ctx.assert.assert(cols >= 3 && cols <= 8, `${lvl.id} cols=${cols} out of [3, 8]`);
      ctx.assert.assert(rows >= 3 && rows <= 8, `${lvl.id} rows=${rows} out of [3, 8]`);
      ctx.assert.assert(Math.ceil(theme.TOUCH.minBoardSizePt / Math.max(cols, rows)) >= 28);
    }

    const projectJson = ctx.inspector.readJson('settings/v2/packages/project.json');
    const design = projectJson?.general?.designResolution;
    ctx.assert.assert(design, 'project.json must define general.designResolution');
    ctx.assert.equal(design.width, 750);
    ctx.assert.equal(design.height, 1334);
    ctx.assert.equal(design.fitWidth, true);
    ctx.assert.equal(design.fitHeight, false);

    for (const tpl of ['build-templates/wechatgame/game.json', 'build-templates/bytedance-mini-game/game.json']) {
      const cfg = ctx.inspector.readJson(tpl);
      ctx.assert.equal(cfg.deviceOrientation, 'portrait', `${tpl} must enforce portrait`);
    }
  },
});

defineTest({
  id: 'T2-F01-02',
  tier: 2,
  features: ['F01'],
  title: 'BrowserDriver enforces portrait presets and rejects unknown/zero/negative viewports',
  tags: ['core', 'platform', 'portrait', 'negative'],
  async run(ctx) {
    for (const [name, vp] of Object.entries(VIEWPORT_PRESETS)) {
      ctx.assert.assert(
        vp.height > vp.width,
        `Viewport preset "${name}" must be portrait (height > width), got ${vp.width}x${vp.height}`,
      );
    }

    await ctx.assert.rejects(
      () => ctx.browser.openSession({ viewport: 'landscape-invalid' }),
      (err) => err instanceof BrowserDriverError && err.code === 'INVALID_VIEWPORT',
    );
    await ctx.assert.rejects(
      () => ctx.browser.openSession({ viewport: { width: 0, height: 640 } }),
      (err) => err instanceof BrowserDriverError && err.code === 'INVALID_VIEWPORT',
    );
    await ctx.assert.rejects(
      () => ctx.browser.openSession({ viewport: { width: -390, height: 844 } }),
      (err) => err instanceof BrowserDriverError && err.code === 'INVALID_VIEWPORT',
    );
    await ctx.assert.rejects(
      () => ctx.browser.openSession({ viewport: { width: 390, height: 0 } }),
      (err) => err instanceof BrowserDriverError && err.code === 'INVALID_VIEWPORT',
    );
  },
});

defineTest({
  id: 'T2-F01-03',
  tier: 2,
  features: ['F01'],
  title: 'Short 360x640 viewport stays non-scrollable and keeps board >=220pt',
  tags: ['platform', 'portrait', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'short' });
    try {
      await session.waitScreen('game');
      const scrollCheck = await session.page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        bodyOverflowY: window.getComputedStyle(document.body).overflowY,
        htmlOverflowY: window.getComputedStyle(document.documentElement).overflowY,
      }));
      ctx.assert.assert(
        scrollCheck.scrollHeight <= scrollCheck.innerHeight,
        `Vertical overflow on 360x640: scrollHeight=${scrollCheck.scrollHeight} > innerHeight=${scrollCheck.innerHeight}`,
      );
      ctx.assert.assert(
        scrollCheck.scrollWidth <= scrollCheck.innerWidth,
        `Horizontal overflow on 360x640: scrollWidth=${scrollCheck.scrollWidth} > innerWidth=${scrollCheck.innerWidth}`,
      );
      ctx.assert.assert(
        scrollCheck.bodyOverflowY === 'hidden' || scrollCheck.htmlOverflowY === 'hidden',
        'Document must prevent scrolling via overflow: hidden',
      );

      const metrics = await session.getBoardMetrics();
      ctx.assert.assert(metrics.rect.width >= 220, `Board width ${metrics.rect.width} < 220pt`);
      ctx.assert.assert(metrics.rect.height >= 220, `Board height ${metrics.rect.height} < 220pt`);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F01-04',
  tier: 2,
  features: ['F01'],
  title: 'All HUD interactive buttons maintain >=44pt targets and >=8pt gap on narrow 360x640 screen',
  tags: ['platform', 'touch-target', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'short' });
    try {
      await session.waitScreen('game');
      const rects = await session.page.evaluate(() => {
        const names = ['pause', 'undo', 'hint', 'reset'];
        const out = {};
        for (const name of names) {
          const el = document.querySelector(`[data-hud-btn="${name}"]`);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          out[name] = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        }
        return out;
      });

      for (const name of ['pause', 'undo', 'hint', 'reset']) {
        ctx.assert.assert(rects[name], `Missing HUD button [data-hud-btn="${name}"]`);
        ctx.assert.assert(rects[name].width >= 44, `${name} width ${rects[name].width} < 44pt`);
        ctx.assert.assert(rects[name].height >= 44, `${name} height ${rects[name].height} < 44pt`);
      }

      const toolbar = [rects.undo, rects.hint, rects.reset].sort((a, b) => a.left - b.left);
      for (let i = 0; i < toolbar.length - 1; i++) {
        const gap = toolbar[i + 1].left - toolbar[i].right;
        ctx.assert.assert(gap >= 8, `Toolbar button gap ${gap} < 8pt`);
      }
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F01-05',
  tier: 2,
  features: ['F01'],
  title: 'Drag hit pad (+8pt) accepts touch just outside block edge and ignores touch outside pad',
  tags: ['platform', 'hit-pad', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const metrics = await session.getBoardMetrics();
      const c0 = metrics.cellCenter(0, 0);
      const c1 = metrics.cellCenter(1, 0);

      // Inside +8pt pad: 4px beyond 0.4 * cellWidth visual half-width
      const padOffset = metrics.cellWidth * 0.4 + 4;
      await session.dragBoardCells(
        { x: c0.x + padOffset, y: c0.y },
        { x: c1.x + padOffset, y: c1.y },
      );

      const stepsAfterHit = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      );
      ctx.assert.equal(stepsAfterHit, 1, 'Touch within +8pt drag hit pad should grab block and commit 1 step');

      // Outside +8pt pad: empty cell [0,0] now has no block (b_pink moved to [1,0], b_mint at [2,0])
      // Wait: pick a point on [0,0] left side far from [1,0] (> 0.4*cellWidth + 8px away from b_pink at [1,0])
      await session.dragBoardCells(
        { x: metrics.rect.x + 6, y: c0.y },
        { x: metrics.rect.x + 6, y: c0.y + metrics.cellHeight * 0.5 },
      );

      const stepsAfterMiss = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? 0),
      );
      ctx.assert.equal(stepsAfterMiss, 1, 'Touch outside +8pt hit pad must not move any block');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T2-F01-06',
  tier: 2,
  features: ['F01'],
  title: 'tsconfig.json strictness, checkMetaUuids negative detection & pnpm typecheck pass',
  tags: ['inspector', 'platform', 'typescript', 'meta'],
  async run(ctx) {
    const tsconfig = ctx.inspector.readJson('tsconfig.json');
    ctx.assert.equal(tsconfig.compilerOptions?.strict, true);
    ctx.assert.includesAll(tsconfig.compilerOptions?.types ?? [], ['@cocos/creator-types/engine']);

    const metaCheck = ctx.inspector.checkMetaUuids();
    ctx.assert.equal(metaCheck.ok, true, `checkMetaUuids failed: ${JSON.stringify(metaCheck.errors)}`);

    // Negative test: synthetic temp workspace with missing .meta & duplicate UUID
    const tmpDir = makeTempWorkspace('cbj-t2-meta-');
    try {
      writeFileEnsureDir(path.join(tmpDir, 'assets/a.ts'), 'export const a = 1;\n');
      writeFileEnsureDir(path.join(tmpDir, 'assets/b.ts'), 'export const b = 2;\n');
      writeFileEnsureDir(path.join(tmpDir, 'assets/c.ts'), 'export const c = 3;\n');
      writeFileEnsureDir(
        path.join(tmpDir, 'assets/b.ts.meta'),
        JSON.stringify({ ver: '1.0.0', uuid: 'dup-uuid-1' }),
      );
      writeFileEnsureDir(
        path.join(tmpDir, 'assets/c.ts.meta'),
        JSON.stringify({ ver: '1.0.0', uuid: 'dup-uuid-1' }),
      );
      const negInsp = createInspector(tmpDir);
      const negRes = negInsp.checkMetaUuids();
      ctx.assert.equal(negRes.ok, false);
      ctx.assert.assert(negRes.errors.some((e) => /Missing \.meta/.test(e)));
      ctx.assert.assert(negRes.errors.some((e) => /Duplicate UUID/.test(e)));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const tc = await ctx.inspector.runCli('pnpm', ['typecheck']);
    ctx.assert.equal(tc.ok, true, `pnpm typecheck failed: ${tc.stderr || tc.stdout}`);
  },
});

// ---------------------------------------------------------------------------
// F02 — WeChat & Douyin Build Configs & <=4MB Budget (6 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F02-01',
  tier: 2,
  features: ['F02'],
  title: 'Main bundle fits <=4MB (4194304 B) and verifyMainBundleBudget rejects 1-byte overflow',
  tags: ['inspector', 'budget', 'boundary', 'negative'],
  async run(ctx) {
    const MAX_BYTES = 4 * 1024 * 1024;
    const budget = ctx.inspector.verifyMainBundleBudget(MAX_BYTES);
    ctx.assert.equal(budget.ok, true, `Budget check failed: ${JSON.stringify(budget.errors)}`);
    ctx.assert.withinBudget(budget.totalBytes, MAX_BYTES);

    const exact = ctx.inspector.verifyMainBundleBudget(budget.totalBytes);
    ctx.assert.equal(exact.ok, true, 'Exact byte count boundary must pass');

    const oneUnder = ctx.inspector.verifyMainBundleBudget(Math.max(1, budget.totalBytes - 1));
    ctx.assert.equal(oneUnder.ok, false, 'totalBytes - 1 budget boundary must fail');
    ctx.assert.assert(oneUnder.errors.some((e) => /exceeds/.test(e)));
  },
});

defineTest({
  id: 'T2-F02-02',
  tier: 2,
  features: ['F02'],
  title: 'Synthetic 4MB+1 byte main bundle triggers verifyMainBundleBudget & withinBudget failure',
  tags: ['inspector', 'budget', 'negative'],
  async run(ctx) {
    const MAX_BYTES = 4 * 1024 * 1024;
    ctx.assert.throws(
      () => ctx.assert.withinBudget(MAX_BYTES + 1, MAX_BYTES),
      ctx.assert.AssertionError,
    );

    const tmpDir = makeTempWorkspace('cbj-t2-budget-');
    try {
      fs.mkdirSync(path.join(tmpDir, 'assets/boot'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'assets/scripts'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'assets/scripts/a.ts'), 'export const x = 1;\n', 'utf8');
      // 4MB + 1 byte in assets/boot/big.bin
      fs.writeFileSync(path.join(tmpDir, 'assets/boot/big.bin'), Buffer.alloc(MAX_BYTES + 1));

      const tmpInspector = createInspector(tmpDir);
      const res = tmpInspector.verifyMainBundleBudget(MAX_BYTES);
      ctx.assert.equal(res.ok, false);
      ctx.assert.assert(res.totalBytes > MAX_BYTES);
      ctx.assert.assert(
        res.errors.some((e) => /exceeds.*4\.00 MB/.test(e)),
        `Expected exceeds 4.00 MB error, got: ${JSON.stringify(res.errors)}`,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T2-F02-03',
  tier: 2,
  features: ['F02'],
  title: 'chapters & gallery subpackages are configured and excluded from main bundle totalBytes',
  tags: ['inspector', 'budget', 'subpackages'],
  async run(ctx) {
    const budget = ctx.inspector.verifyMainBundleBudget(4 * 1024 * 1024);
    ctx.assert.assert(budget.breakdown.chaptersSubpackageBytes > 0, 'chapters subpackage must be non-empty');
    ctx.assert.assert(budget.breakdown.gallerySubpackageBytes > 0, 'gallery subpackage must be non-empty');

    const expectedMainSum =
      budget.breakdown.bootBytes +
      budget.breakdown.scriptsBytes +
      budget.breakdown.scenesBytes +
      budget.breakdown.prefabsBytes +
      budget.breakdown.otherMainBytes;
    ctx.assert.equal(budget.totalBytes, expectedMainSum, 'Subpackages must not be added to main bundle bytes');

    for (const bundleName of ['chapters', 'gallery']) {
      const meta = ctx.inspector.readJson(`assets/${bundleName}.meta`);
      ctx.assert.equal(meta?.userData?.isBundle, true, `${bundleName}.meta must mark isBundle=true`);
      ctx.assert.equal(meta?.userData?.compressionType?.wechatgame, 'subpackage');
      ctx.assert.equal(meta?.userData?.compressionType?.['bytedance-mini-game'], 'subpackage');
    }
  },
});

defineTest({
  id: 'T2-F02-04',
  tier: 2,
  features: ['F02'],
  title: 'WeChat & Douyin build-templates and builder.json maintain portrait & module crop parity',
  tags: ['inspector', 'build-config', 'wechat', 'douyin'],
  async run(ctx) {
    const builder = ctx.inspector.readJson('settings/v2/packages/builder.json');
    const wxGame = ctx.inspector.readJson('build-templates/wechatgame/game.json');
    const dyGame = ctx.inspector.readJson('build-templates/bytedance-mini-game/game.json');

    for (const [label, gameJson] of [['wechatgame', wxGame], ['bytedance-mini-game', dyGame]]) {
      ctx.assert.equal(gameJson.deviceOrientation, 'portrait', `${label} must use portrait orientation`);
      const names = (gameJson.subpackages ?? []).map((s) => s.name);
      ctx.assert.includesAll(names, ['chapters', 'gallery'], `${label} missing subpackages`);
    }

    const common = builder?.common ?? {};
    const incMods = common.overwriteProjectSettings?.includeModules ?? common.includeModules ?? {};
    ctx.assert.equal(incMods.physics, 'off');
    ctx.assert.equal(incMods['physics-2d'], 'off');
    ctx.assert.equal(incMods['gfx-webgl2'], 'off');

    const taskMap = builder?.BuildTaskManager?.taskMap ?? {};
    const wxTask = Object.values(taskMap).find((t) => (t?.options?.platform ?? t?.platform) === 'wechatgame');
    const dyTask = Object.values(taskMap).find((t) => (t?.options?.platform ?? t?.platform) === 'bytedance-mini-game');
    ctx.assert.assert(wxTask && dyTask, 'builder.json must define both wechatgame and bytedance-mini-game tasks');
    for (const task of [wxTask, dyTask]) {
      const opts = task.options ?? task;
      const pkg = opts.packages?.[opts.platform] ?? {};
      ctx.assert.equal(pkg.orientation, 'portrait');
      ctx.assert.equal(pkg.separateEngine, false);
      ctx.assert.equal(pkg.wasmSubpackage, false);
    }
  },
});

defineTest({
  id: 'T2-F02-05',
  tier: 2,
  features: ['F02'],
  title: 'Zero multi-MB font binaries exist in assets/ and TYPOGRAPHY.useSystemFont is true',
  tags: ['core', 'inspector', 'budget', 'fonts'],
  async run(ctx) {
    const fontFiles = ctx.inspector.globFiles('assets/**/*.{ttf,otf,woff,woff2}');
    ctx.assert.equal(fontFiles.length, 0, `Bundled fonts forbidden for <=4MB budget, found: ${JSON.stringify(fontFiles)}`);

    const theme = await ctx.core.loadTheme();
    ctx.assert.equal(theme.TYPOGRAPHY.useSystemFont, true);
  },
});

defineTest({
  id: 'T2-F02-06',
  tier: 2,
  features: ['F02'],
  title: 'scripts/check-cocos-project.mjs exists and pnpm validate:project succeeds',
  tags: ['inspector', 'build-config', 'cli'],
  async run(ctx) {
    ctx.assert.equal(
      ctx.inspector.fileExists('scripts/check-cocos-project.mjs', { type: 'file' }),
      true,
      'scripts/check-cocos-project.mjs must exist (M4 deliverable)',
    );
    const res = await ctx.inspector.runCli('pnpm', ['validate:project']);
    ctx.assert.equal(res.ok, true, `pnpm validate:project failed: ${res.stderr || res.stdout}`);
  },
});

// ---------------------------------------------------------------------------
// F03 — Pure Local Offline Mode — Zero Ads/IAP (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F03-01',
  tier: 2,
  features: ['F03'],
  title: 'scanNoAdsOrIap boundary & false-positive resistance (empty dir fails, benign substrings pass, tt.pay/interstitial/myIap fail)',
  tags: ['inspector', 'no-ads', 'offline', 'boundary', 'negative'],
  async run(ctx) {
    // 1. Missing and empty directories must fail safely (ok=false)
    const missingDir = path.join(os.tmpdir(), `cbj-t2-missing-${Date.now()}`);
    const missingScan = createInspector(missingDir).scanNoAdsOrIap();
    ctx.assert.equal(missingScan.ok, false);
    ctx.assert.equal(missingScan.scannedFiles, 0);
    ctx.assert.assert(missingScan.errors.length > 0);

    const emptyDir = makeTempWorkspace('cbj-t2-empty-');
    const cleanDir = makeTempWorkspace('cbj-t2-clean-');
    const badDir = makeTempWorkspace('cbj-t2-bad-');
    try {
      const emptyScan = createInspector(emptyDir).scanNoAdsOrIap();
      ctx.assert.equal(emptyScan.ok, false);
      ctx.assert.equal(emptyScan.scannedFiles, 0);
      ctx.assert.assert(emptyScan.errors.length > 0);

      // 2. False-positive resistance: benign substrings like shadowHelper, threadLoader, pad, displayHint must pass
      writeFileEnsureDir(
        path.join(cleanDir, 'assets/clean.ts'),
        'export const pad = 8;\nexport function displayHint(readyState: boolean) { return readyState ? "shadowHelper" : "threadLoader"; }\n',
      );
      writeFileEnsureDir(
        path.join(cleanDir, 'build-templates/wechatgame/game.json'),
        JSON.stringify({
          deviceOrientation: 'portrait',
          plugins: {
            shadowHelper: { version: '1.0.0' },
            threadLoader: { version: '1.0.0' },
          },
        }),
      );
      const cleanScan = createInspector(cleanDir).scanNoAdsOrIap();
      ctx.assert.equal(cleanScan.ok, true, `Unexpected false positive: ${JSON.stringify(cleanScan.matches)}`);
      ctx.assert.assert(cleanScan.scannedFiles >= 2);
      ctx.assert.equal(cleanScan.matches.length, 0);
      ctx.assert.equal(cleanScan.errors.length, 0);

      // 3. Negative checks: tt.pay, createInterstitialAd, and camelCase myIap plugin must fail
      writeFileEnsureDir(
        path.join(badDir, 'assets/bad.ts'),
        'export function trigger() { tt.pay({}); return wx.createInterstitialAd({ adUnitId: "z" }); }\n',
      );
      writeFileEnsureDir(
        path.join(badDir, 'build-templates/bytedance-mini-game/game.json'),
        JSON.stringify({
          deviceOrientation: 'portrait',
          plugins: { myIap: { version: '1.0.0' } },
        }),
      );
      const badScan = createInspector(badDir).scanNoAdsOrIap();
      ctx.assert.equal(badScan.ok, false);
      const rules = new Set(badScan.matches.map((m) => m.rule));
      ctx.assert.includesAll(rules, ['minigame_pay_api', 'minigame_ad_api', 'game_json_ad_plugin']);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
      fs.rmSync(cleanDir, { recursive: true, force: true });
      fs.rmSync(badDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T2-F03-02',
  tier: 2,
  features: ['F03'],
  title: 'scanNoAdsOrIap catches mini-game ad & payment APIs in synthetic fixture',
  tags: ['inspector', 'no-ads', 'negative'],
  async run(ctx) {
    const tmpDir = makeTempWorkspace('cbj-t2-adapi-');
    try {
      writeFileEnsureDir(
        path.join(tmpDir, 'assets/ad.ts'),
        'export const ad = wx.createRewardedVideoAd({ adUnitId: "x" });\n',
      );
      writeFileEnsureDir(
        path.join(tmpDir, 'assets/pay.ts'),
        'export function buy() { return wx.requestPayment({}); }\n',
      );

      const scan = createInspector(tmpDir).scanNoAdsOrIap();
      ctx.assert.equal(scan.ok, false);
      const rules = new Set(scan.matches.map((m) => m.rule));
      ctx.assert.includesAll(rules, ['minigame_ad_api', 'minigame_pay_api']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T2-F03-03',
  tier: 2,
  features: ['F03'],
  title: 'scanNoAdsOrIap catches game.json adUnitId and ad/IAP plugin keys',
  tags: ['inspector', 'no-ads', 'negative'],
  async run(ctx) {
    const tmpDir = makeTempWorkspace('cbj-t2-gamejson-');
    try {
      writeFileEnsureDir(
        path.join(tmpDir, 'build-templates/wechatgame/game.json'),
        JSON.stringify({
          deviceOrientation: 'portrait',
          adUnitId: 'adunit-12345',
          plugins: {
            myAdPlugin: { version: '1.0.0' },
            iapBilling: { version: '1.0.0' },
          },
        }),
      );

      const scan = createInspector(tmpDir).scanNoAdsOrIap();
      ctx.assert.equal(scan.ok, false);
      const rules = new Set(scan.matches.map((m) => m.rule));
      ctx.assert.includesAll(rules, ['game_json_adUnitId', 'game_json_ad_plugin']);
      ctx.assert.assert(scan.matches.length >= 3, 'Must flag adUnitId and both plugins');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T2-F03-04',
  tier: 2,
  features: ['F03'],
  title: 'scanNoAdsOrIap catches Chinese monetization UI copy',
  tags: ['inspector', 'no-ads', 'negative'],
  async run(ctx) {
    const tmpDir = makeTempWorkspace('cbj-t2-adcopy-');
    try {
      writeFileEnsureDir(
        path.join(tmpDir, 'assets/ui.ts'),
        'export const label = "观看广告解锁提示";\nexport const btn = "立即购买";\n',
      );

      const scan = createInspector(tmpDir).scanNoAdsOrIap();
      ctx.assert.equal(scan.ok, false);
      ctx.assert.assert(scan.matches.some((m) => m.rule === 'monetization_ui_copy'));
      ctx.assert.assert(scan.matches.length >= 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
});

defineTest({
  id: 'T2-F03-05',
  tier: 2,
  features: ['F03'],
  title: 'Runtime executes completely offline with 0 external requests and unblocked hint/undo/reset tools',
  tags: ['no-ads', 'offline', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    const externalRequests = [];
    const onRequest = (req) => {
      const url = typeof req.url === 'function' ? req.url() : String(req.url ?? '');
      if (url && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url) && !/^(data:|blob:)/.test(url)) {
        externalRequests.push(url);
      }
    };

    try {
      if (typeof session.page.on === 'function') {
        session.page.on('request', onRequest);
      }
      await session.waitScreen('game');

      const readSteps = () =>
        session.page.evaluate(() =>
          Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? -1),
        );

      // Use hint, make a move, undo, move again, reset — all must execute freely without ad/paywalls
      const beforeHintUrl = await session.page.evaluate(() => {
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        try { return el ? el.toDataURL() : ''; } catch { return ''; }
      });
      await session.clickHud('hint');
      const hintFeedback = await session.page.evaluate((prevUrl) => {
        const active = Boolean(document.querySelector('[data-hint-active="true"], .hint-active, [data-hint-target], [data-hint-cell]'));
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        let nextUrl = '';
        try { nextUrl = el ? el.toDataURL() : ''; } catch { nextUrl = ''; }
        return active || (prevUrl && nextUrl && nextUrl !== prevUrl);
      }, beforeHintUrl);
      ctx.assert.equal(hintFeedback, true, 'Hint button must produce visible feedback freely without ad gate');
      ctx.assert.equal(await readSteps(), 0, 'Hint must not increment steps');

      await session.dragBoardCells([0, 0], [1, 0]);
      ctx.assert.equal(await readSteps(), 1, 'Valid move must increment steps to 1');
      const saveAfterMove = JSON.parse((await session.readLocalStorage(['cbj_save_v1'])).cbj_save_v1 || 'null');
      ctx.assert.equal(saveAfterMove?.activeLevel?.steps, 1, 'Auto-save must persist steps=1 locally');

      await session.clickHud('undo');
      ctx.assert.equal(await readSteps(), 0, 'Undo must freely revert steps to 0');

      await session.dragBoardCells([0, 0], [1, 0]);
      ctx.assert.equal(await readSteps(), 1);
      await session.clickHud('reset');
      ctx.assert.equal(await readSteps(), 0, 'Reset must freely revert steps to 0');

      const adCheck = await session.page.evaluate(() => {
        const adDom = document.querySelector('[data-ad-modal], [data-iap-modal], [data-paywall], .ad-modal, .iap-modal');
        const bodyText = (document.body.innerText || '').trim();
        return {
          hasAdModal: Boolean(adDom),
          hasMonetizationCopy: /(?:看广告|观看广告|激励视频|插屏广告|去广告|免广告|内购弹窗|立即购买|支付解锁|充值)/.test(bodyText),
        };
      });
      ctx.assert.equal(adCheck.hasAdModal, false, 'Zero ad/IAP modal DOM elements allowed');
      ctx.assert.equal(adCheck.hasMonetizationCopy, false, 'Zero monetization UI copy allowed');

      ctx.assert.equal(
        externalRequests.length,
        0,
        `Unexpected external network requests: ${JSON.stringify(externalRequests)}`,
      );
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ---------------------------------------------------------------------------
// F04 — Local Auto-Save & Snapshot (6 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F04-01',
  tier: 2,
  features: ['F04'],
  title: 'detectStorageBackend handles throwing localStorage getter and wx -> tt -> memory priority',
  tags: ['core', 'storage', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { detectStorageBackend, loadSaveData, saveSaveData, createDefaultSaveData } = core.storage;

    // 1. Throwing localStorage getter (SecurityError) falls back to working memory storage
    const throwingEnv = {};
    Object.defineProperty(throwingEnv, 'localStorage', {
      get() {
        throw new Error('SecurityError');
      },
    });
    const memBackend = detectStorageBackend(throwingEnv);
    const data = createDefaultSaveData();
    data.highestUnlockedLevel = 7;
    ctx.assert.equal(saveSaveData(memBackend, data), true);
    ctx.assert.equal(loadSaveData(memBackend).highestUnlockedLevel, 7);

    // 2. tt selected when wx absent
    const ttMap = new Map();
    const ttEnv = {
      tt: {
        getStorageSync: (k) => ttMap.get(k) ?? '',
        setStorageSync: (k, v) => ttMap.set(k, v),
        removeStorageSync: (k) => ttMap.delete(k),
      },
    };
    const ttBackend = detectStorageBackend(ttEnv);
    saveSaveData(ttBackend, data);
    ctx.assert.assert(ttMap.has(core.storage.SAVE_KEY), 'tt.setStorageSync must receive save key');

    // 3. wx takes precedence over tt
    const wxMap = new Map();
    const wxAndTtEnv = {
      wx: {
        getStorageSync: (k) => wxMap.get(k) ?? '',
        setStorageSync: (k, v) => wxMap.set(k, v),
      },
      tt: ttEnv.tt,
    };
    const wxBackend = detectStorageBackend(wxAndTtEnv);
    wxBackend.setItem('k1', 'v1');
    ctx.assert.equal(wxMap.get('k1'), 'v1');
    ctx.assert.equal(ttMap.has('k1'), false);
  },
});

defineTest({
  id: 'T2-F04-02',
  tier: 2,
  features: ['F04'],
  title: 'loadSaveData recovers cleanly from corrupt JSON, non-object JSON, and throwing getItem',
  tags: ['core', 'storage', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { SAVE_KEY, createMemoryStorage, createDefaultSaveData, loadSaveData } = core.storage;
    const expectedDefault = createDefaultSaveData();

    for (const badPayload of ['{bad json', '[]', '123', 'null', '""', '']) {
      const mem = createMemoryStorage();
      mem.setItem(SAVE_KEY, badPayload);
      ctx.assert.deepEqual(
        loadSaveData(mem),
        expectedDefault,
        `Corrupt payload ${JSON.stringify(badPayload)} must recover to defaults`,
      );
    }

    const throwingStorage = {
      getItem() {
        throw new Error('IO read failure');
      },
      setItem() {},
      removeItem() {},
    };
    ctx.assert.deepEqual(loadSaveData(throwingStorage), expectedDefault);
  },
});

defineTest({
  id: 'T2-F04-03',
  tier: 2,
  features: ['F04'],
  title: 'loadSaveData sanitizes out-of-range bestStars, highestUnlockedLevel, and caps undoSnapshots at 3',
  tags: ['core', 'storage', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { SAVE_KEY, MAX_PERSISTED_UNDO, createMemoryStorage, loadSaveData } = core.storage;
    ctx.assert.equal(MAX_PERSISTED_UNDO, 3);

    const mem = createMemoryStorage();
    mem.setItem(
      SAVE_KEY,
      JSON.stringify({
        version: 1,
        hasSeenIntro: 'yes',
        highestUnlockedLevel: 0,
        levels: {
          L01: { completed: true, bestStars: 5, bestSteps: -3 },
          L02: { completed: true, bestStars: -2, bestSteps: 4.9 },
        },
        activeLevel: {
          levelId: 'L01',
          blocks: [{ id: 'b1', cell: [0, 0], placed: false }],
          slots: [],
          steps: -10,
          undoCount: -1,
          undoSnapshots: [
            { blockId: 'b1', from: [0, 0], to: [1, 0] },
            { blockId: 'b1', from: [1, 0], to: [2, 0] },
            { blockId: 'b1', from: [2, 0], to: [3, 0] },
            { blockId: 'b1', from: [3, 0], to: [4, 0] },
            { blockId: 'b1', from: [4, 0], to: [4, 1] },
          ],
        },
      }),
    );

    const loaded = loadSaveData(mem);
    ctx.assert.equal(loaded.hasSeenIntro, false);
    ctx.assert.equal(loaded.highestUnlockedLevel, 1);
    ctx.assert.equal(loaded.levels.L01.bestStars, 0);
    ctx.assert.equal(loaded.levels.L01.bestSteps, null);
    ctx.assert.equal(loaded.levels.L02.bestStars, 0);
    ctx.assert.equal(loaded.levels.L02.bestSteps, 4);
    ctx.assert.equal(loaded.activeLevel.steps, 0);
    ctx.assert.equal(loaded.activeLevel.undoCount, 0);
    ctx.assert.equal(loaded.activeLevel.undoSnapshots.length, 3);
    ctx.assert.deepEqual(loaded.activeLevel.undoSnapshots[0].to, [3, 0]);
    ctx.assert.deepEqual(loaded.activeLevel.undoSnapshots[2].to, [4, 1]);
  },
});

defineTest({
  id: 'T2-F04-04',
  tier: 2,
  features: ['F04'],
  title: 'saveSaveData returns false gracefully on QuotaExceededError without throwing',
  tags: ['core', 'storage', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { saveSaveData, createDefaultSaveData } = core.storage;

    const quotaStorage = {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    };

    const ok = saveSaveData(quotaStorage, createDefaultSaveData());
    ctx.assert.equal(ok, false);
  },
});

defineTest({
  id: 'T2-F04-05',
  tier: 2,
  features: ['F04'],
  title: 'restoreGameStateFromSnapshot falls back on levelId mismatch, missing entities, or OOB cells',
  tags: ['core', 'storage', 'snapshot', 'negative'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeSimpleTwoBlockLevel();
    const s0 = core.state.createGameState(level, 1000);
    const s1 = core.state.applyMove(s0, 'b1', [1, 0]).state;
    const baseSnap = core.storage.snapshotGameState(s1, false, 2000);

    // 1. levelId mismatch
    const badId = { ...baseSnap, levelId: 'OTHER' };
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(level, badId, 3000).steps, 0);

    // 2. missing block ID
    const missingBlock = { ...baseSnap, blocks: baseSnap.blocks.slice(1) };
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(level, missingBlock, 3000).steps, 0);

    // 3. missing slot ID
    const missingSlot = { ...baseSnap, slots: [] };
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(level, missingSlot, 3000).steps, 0);

    // 4. negative & >= cols out-of-bounds block cell
    const negCell = {
      ...baseSnap,
      blocks: [{ id: 'b1', cell: [-1, 0], placed: false }, baseSnap.blocks[1]],
    };
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(level, negCell, 3000).steps, 0);

    const highCell = {
      ...baseSnap,
      blocks: [{ id: 'b1', cell: [5, 0], placed: false }, baseSnap.blocks[1]],
    };
    ctx.assert.equal(core.storage.restoreGameStateFromSnapshot(level, highCell, 3000).steps, 0);
  },
});

defineTest({
  id: 'T2-F04-06',
  tier: 2,
  features: ['F04'],
  title: 'Browser reload preserves auto-saved mid-level steps and caps undoSnapshots at 3',
  tags: ['storage', 'auto-save', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      // On L01: b_pink starts at [0,0], [1,0] & [1,1] are free, and [1,1] keeps the knot active;
      // perform 4 valid non-winning moves so activeLevel stays populated with steps=4 and 3 undo snapshots.
      await session.dragBoardCells([0, 0], [1, 0]);
      await session.dragBoardCells([1, 0], [1, 1]);
      await session.dragBoardCells([1, 1], [1, 0]);
      await session.dragBoardCells([1, 0], [1, 1]);

      const rawStore = await session.readLocalStorage(['cbj_save_v1']);
      ctx.assert.assert(rawStore.cbj_save_v1, 'cbj_save_v1 must be persisted after moves');
      const parsed = JSON.parse(rawStore.cbj_save_v1);
      ctx.assert.equal(parsed.activeLevel?.steps, 4);
      ctx.assert.equal(parsed.activeLevel?.undoSnapshots?.length, 3);

      await session.page.reload();
      await session.waitScreen('game');
      const stepsAfterReload = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? -1),
      );
      ctx.assert.equal(stepsAfterReload, 4, 'Reload must restore auto-saved step count');
    } finally {
      await session.close();
    }
  },
});

// ---------------------------------------------------------------------------
// F05 — Three-Layer Separation (Render <- Rules <- State) (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F05-01',
  tier: 2,
  features: ['F05'],
  title: 'core/, levels/, theme/ contain zero Cocos (cc) or DOM/window imports',
  tags: ['inspector', 'architecture', 'layering'],
  async run(ctx) {
    const tsFiles = ctx.inspector.globFiles('assets/scripts/{core,levels,theme}/**/*.ts');
    ctx.assert.assert(tsFiles.length >= 6, 'Expected core/levels/theme TypeScript modules');

    for (const file of tsFiles) {
      const src = ctx.inspector.readText(file);
      ctx.assert.equal(
        /\bfrom\s+['"]cc['"]|require\(\s*['"]cc['"]\s*\)/.test(src),
        false,
        `${file} must not import 'cc'`,
      );
      ctx.assert.equal(
        /from\s+['"][^'"]*cocos/.test(src),
        false,
        `${file} must not depend on cocos/ render layer`,
      );
    }

    for (const pureRuleFile of [
      'assets/scripts/core/geometry.ts',
      'assets/scripts/core/rules.ts',
      'assets/scripts/core/state.ts',
      'assets/scripts/core/solver.ts',
    ]) {
      const src = ctx.inspector.readText(pureRuleFile);
      ctx.assert.equal(/\b(window|document)\b/.test(src), false, `${pureRuleFile} must not reference DOM globals`);
    }
  },
});

defineTest({
  id: 'T2-F05-02',
  tier: 2,
  features: ['F05'],
  title: 'tsconfig.test.json sets types: [], excludes cocos/**, and passes pnpm typecheck:core',
  tags: ['inspector', 'architecture', 'typescript'],
  async run(ctx) {
    const testTsConfig = ctx.inspector.readJson('tsconfig.test.json');
    ctx.assert.deepEqual(testTsConfig.compilerOptions?.types, []);
    ctx.assert.includesAll(testTsConfig.exclude ?? [], ['assets/scripts/cocos/**']);

    const res = await ctx.inspector.runCli('pnpm', ['typecheck:core']);
    ctx.assert.equal(res.ok, true, `pnpm typecheck:core failed: ${res.stderr || res.stdout}`);
  },
});

defineTest({
  id: 'T2-F05-03',
  tier: 2,
  features: ['F05'],
  title: 'Pure Rules/State/Solver run in headless Node with window & document undefined',
  tags: ['core', 'architecture', 'pure-ts'],
  async run(ctx) {
    const out = await ctx.core.runSnippetInCore(`
      import { createGameState, validateMove, applyMove, undoMove, solveLevel } from '@core';
      import type { LevelFile } from '@core';

      export function run() {
        const hasWindow = typeof (globalThis as Record<string, unknown>).window !== 'undefined';
        const hasDocument = typeof (globalThis as Record<string, unknown>).document !== 'undefined';
        const level: LevelFile = {
          id: 'HEADLESS',
          chapter: 1,
          index: 1,
          name: 'Headless',
          size: [3, 3],
          par: 1,
          blocks: [
            { id: 'a', color: 'pink', cell: [0, 0], type: 'normal' },
            { id: 'b', color: 'mint', cell: [2, 2], type: 'normal' },
            { id: 'c', color: 'butter', cell: [0, 2], type: 'normal' },
            { id: 'd', color: 'sky', cell: [2, 0], type: 'normal' },
          ],
          threads: [
            { id: 't1', color: 'pink', style: 'single', through: ['a', 'b'] },
            { id: 't2', color: 'butter', style: 'single', through: ['c', 'd'] },
          ],
          slots: [],
          walls: [],
        };
        const s0 = createGameState(level, 0);
        const v = validateMove(s0, 'a', [0, 1]);
        const s1 = applyMove(s0, 'a', [0, 1]).state;
        const sBack = undoMove(s1).state;
        const solved = solveLevel(level, { maxStates: 500 });
        return { hasWindow, hasDocument, valid: v.valid, steps1: s1.steps, stepsBack: sBack.steps, solvable: solved.solvable };
      }
    `);

    ctx.assert.equal(out.hasWindow, false);
    ctx.assert.equal(out.hasDocument, false);
    ctx.assert.equal(out.valid, true);
    ctx.assert.equal(out.steps1, 1);
    ctx.assert.equal(out.stepsBack, 0);
    ctx.assert.equal(out.solvable, true);
  },
});

defineTest({
  id: 'T2-F05-04',
  tier: 2,
  features: ['F05'],
  title: 'applyMove & undoMove preserve immutability of prior GameState and frozen LevelFile',
  tags: ['core', 'architecture', 'immutability'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeSimpleTwoBlockLevel();
    Object.freeze(level.size);
    level.blocks.forEach((b) => {
      Object.freeze(b.cell);
      Object.freeze(b);
    });
    Object.freeze(level.blocks);
    Object.freeze(level.slots);
    Object.freeze(level.threads);
    Object.freeze(level.walls);
    Object.freeze(level);

    const s0 = core.state.createGameState(level, 100);
    const snapshotBefore = structuredClone(s0);

    // Invalid move returns identical state ref without mutation
    const bad = core.state.applyMove(s0, 'b1', [-1, 0]);
    ctx.assert.equal(bad.validation.valid, false);
    ctx.assert.equal(bad.state, s0);

    // Valid move + undo leaves s0 completely untouched
    const s1 = core.state.applyMove(s0, 'b1', [1, 0]).state;
    const s2 = core.state.undoMove(s1).state;
    ctx.assert.notEqual(s1, s0);
    ctx.assert.notEqual(s2, s1);
    ctx.assert.deepEqual(s0, snapshotBefore);
    ctx.assert.equal(s1.steps, 1);
    ctx.assert.deepEqual(s1.blocks[0].cell, [1, 0]);
    ctx.assert.equal(s2.steps, 0);
    ctx.assert.deepEqual(s2.blocks[0].cell, [0, 0]);
  },
});

defineTest({
  id: 'T2-F05-05',
  tier: 2,
  features: ['F05'],
  title: 'Rules layer rejects non-integer/NaN/Infinity pixel-like coordinates as out_of_bounds',
  tags: ['core', 'architecture', 'negative', 'integer-grid'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const s0 = core.state.createGameState(makeSimpleTwoBlockLevel(), 0);

    for (const badCoord of [[1.5, 0], [0, 2.25], [NaN, 0], [0, Infinity], [-0.1, 0]]) {
      const res = core.rules.validateMove(s0, 'b1', badCoord);
      ctx.assert.equal(res.valid, false, `Expected rejection for ${JSON.stringify(badCoord)}`);
      ctx.assert.equal(res.reason, 'out_of_bounds');
    }
  },
});

// ---------------------------------------------------------------------------
// F39 — Local Analytics / Telemetry Event Queue (5 tests)
// ---------------------------------------------------------------------------

defineTest({
  id: 'T2-F39-01',
  tier: 2,
  features: ['F39'],
  title: 'TelemetryQueue default capacity 200 retains 200 events and FIFO-evicts oldest on 201st',
  tags: ['core', 'telemetry', 'ring-buffer', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.state.createTelemetryQueue();

    for (let i = 0; i < 200; i++) {
      q.push({ type: 'hint_click', levelId: 'L01', steps: i });
    }
    ctx.assert.equal(q.size(), 200);

    q.push({ type: 'hint_click', levelId: 'L01', steps: 200 });
    ctx.assert.equal(q.size(), 200);
    const events = q.getEvents();
    ctx.assert.equal(events[0].steps, 1, 'Oldest event (steps=0) must be evicted');
    ctx.assert.equal(events[199].steps, 200, 'Newest event must be retained');
  },
});

defineTest({
  id: 'T2-F39-02',
  tier: 2,
  features: ['F39'],
  title: 'TelemetryQueue clamps <=0 to 1, floors float capacity, and defaults NaN/Infinity to 200',
  tags: ['core', 'telemetry', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const { createTelemetryQueue } = core.state;

    for (const nonPositive of [0, -1, -50]) {
      const q = createTelemetryQueue(nonPositive);
      q.push({ type: 'hint_click', levelId: 'L01', steps: 1 });
      q.push({ type: 'hint_click', levelId: 'L01', steps: 2 });
      ctx.assert.equal(q.size(), 1, `Capacity ${nonPositive} must clamp to 1`);
      ctx.assert.equal(q.getEvents()[0].steps, 2);
    }

    const qFloat = createTelemetryQueue(2.9);
    qFloat.push({ type: 'hint_click', levelId: 'L01', steps: 10 });
    qFloat.push({ type: 'hint_click', levelId: 'L01', steps: 11 });
    qFloat.push({ type: 'hint_click', levelId: 'L01', steps: 12 });
    ctx.assert.equal(qFloat.size(), 2, 'Float 2.9 must floor to capacity 2');
    ctx.assert.equal(qFloat.getEvents()[0].steps, 11);

    for (const nonFinite of [NaN, Infinity, -Infinity]) {
      const q = createTelemetryQueue(nonFinite);
      for (let i = 0; i < 205; i++) {
        q.push({ type: 'hint_click', levelId: 'L01', steps: i });
      }
      ctx.assert.equal(q.size(), 200, `Non-finite capacity ${String(nonFinite)} must default to 200`);
    }
  },
});

defineTest({
  id: 'T2-F39-03',
  tier: 2,
  features: ['F39'],
  title: 'TelemetryQueue post-clear capacity preservation, wraparound, capacity=1 overwrite, and defensive getEvents copy',
  tags: ['core', 'telemetry', 'immutability', 'boundary'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.state.createTelemetryQueue(3);
    q.push({ type: 'level_start', levelId: 'L01', chapter: 1 });
    q.push({ type: 'hint_click', levelId: 'L01', steps: 1 });

    // Mutating returned defensive copy array must not alter internal buffer
    const copy = q.getEvents();
    copy.push({ type: 'hint_click', levelId: 'L01', steps: 99 });
    copy.shift();
    ctx.assert.equal(q.size(), 2, 'Mutating returned getEvents() array must not mutate queue');

    // clear() resets size to 0 AND preserves capacity=3 on subsequent wraparound pushes
    q.clear();
    ctx.assert.equal(q.size(), 0);
    ctx.assert.deepEqual(q.getEvents(), []);
    for (let s = 10; s <= 14; s += 1) {
      q.push({ type: 'hint_click', levelId: 'L02', steps: s });
    }
    ctx.assert.equal(q.size(), 3, 'Queue must preserve capacity=3 after clear()');
    ctx.assert.deepEqual(q.getEvents().map((e) => e.steps), [12, 13, 14]);

    // Capacity=1 single-slot overwrite boundary before and after clear()
    const q1 = core.state.createTelemetryQueue(1);
    q1.push({ type: 'hint_click', levelId: 'L01', steps: 1 });
    q1.push({ type: 'hint_click', levelId: 'L01', steps: 2 });
    ctx.assert.equal(q1.size(), 1);
    ctx.assert.equal(q1.getEvents()[0].steps, 2);
    q1.clear();
    q1.push({ type: 'hint_click', levelId: 'L01', steps: 3 });
    q1.push({ type: 'hint_click', levelId: 'L01', steps: 4 });
    ctx.assert.equal(q1.size(), 1);
    ctx.assert.equal(q1.getEvents()[0].steps, 4);
  },
});

defineTest({
  id: 'T2-F39-04',
  tier: 2,
  features: ['F39'],
  title: 'All 5 TelemetryEvent variants round-trip cleanly and default queue enforces 200-item capacity',
  tags: ['core', 'telemetry', 'schema'],
  async run(ctx) {
    const out = await ctx.core.runSnippetInCore(`
      import { createTelemetryQueue } from '@core';
      import type { TelemetryEvent } from '@core';

      export function run() {
        const q = createTelemetryQueue(10);
        const samples: TelemetryEvent[] = [
          { type: 'level_start', levelId: 'L04', chapter: 1 },
          { type: 'knot_created', levelId: 'L04', knotCount: 2 },
          { type: 'hint_click', levelId: 'L04', steps: 1 },
          { type: 'level_quit', levelId: 'L04', steps: 2, remaining_slots: 0 },
          { type: 'level_finish', levelId: 'L04', steps: 4, par: 4, stars: 3, undo_count: 0, duration: 1200 },
        ];
        for (const ev of samples) q.push(ev);

        const defaultQ = createTelemetryQueue();
        for (let i = 0; i < 205; i++) {
          defaultQ.push({ type: 'hint_click', levelId: 'L04', steps: i });
        }
        return {
          events: q.getEvents(),
          defaultSize: defaultQ.size(),
          firstDefaultSteps: (defaultQ.getEvents()[0] as { steps: number }).steps,
        };
      }
    `);
    ctx.assert.equal(out.events.length, 5);
    ctx.assert.deepEqual(out.events.map((e) => e.type), [
      'level_start',
      'knot_created',
      'hint_click',
      'level_quit',
      'level_finish',
    ]);
    ctx.assert.equal(out.events[4].par, 4);
    ctx.assert.equal(out.events[4].undo_count, 0);
    ctx.assert.equal(out.events[4].duration, 1200);
    ctx.assert.equal(out.defaultSize, 200);
    ctx.assert.equal(out.firstDefaultSteps, 5);
  },
});

defineTest({
  id: 'T2-F39-05',
  tier: 2,
  features: ['F39'],
  title: 'Browser gameplay records local telemetry/save state cleanly with zero external network calls',
  tags: ['telemetry', 'offline', 'browser'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    const externalUrls = [];
    const onRequest = (req) => {
      const url = typeof req.url === 'function' ? req.url() : String(req.url ?? '');
      if (url && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url) && !/^(data:|blob:)/.test(url)) {
        externalUrls.push(url);
      }
    };

    try {
      if (typeof session.page.on === 'function') {
        session.page.on('request', onRequest);
      }
      await session.waitScreen('game');
      const beforeUrl = await session.page.evaluate(() => {
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        try { return el ? el.toDataURL() : ''; } catch { return ''; }
      });

      await session.clickHud('hint');
      const hintTriggered = await session.page.evaluate((prevUrl) => {
        const active = Boolean(document.querySelector('[data-hint-active="true"], .hint-active, [data-hint-target], [data-hint-cell]'));
        const c = document.querySelector('[data-board-canvas]');
        const el = c?.tagName === 'CANVAS' ? c : c?.querySelector('canvas');
        let nextUrl = '';
        try { nextUrl = el ? el.toDataURL() : ''; } catch { nextUrl = ''; }
        return active || (prevUrl && nextUrl && nextUrl !== prevUrl);
      }, beforeUrl);
      ctx.assert.equal(hintTriggered, true, 'Hint click must trigger hint feedback');

      await session.dragBoardCells([0, 0], [1, 0]);
      const stepsAfter = await session.page.evaluate(() =>
        Number(document.querySelector('[data-steps]')?.getAttribute('data-steps') ?? document.querySelector('[data-steps]')?.textContent ?? -1),
      );
      ctx.assert.equal(stepsAfter, 1, 'Move must advance steps to 1');

      const rawStore = await session.readLocalStorage(['cbj_save_v1']);
      ctx.assert.assert(rawStore.cbj_save_v1, 'cbj_save_v1 must be persisted locally after gameplay');
      const saved = JSON.parse(rawStore.cbj_save_v1);
      ctx.assert.equal(saved.activeLevel?.levelId, 'L01');
      ctx.assert.equal(saved.activeLevel?.steps, 1);

      const hasLocalTelemetryOrSave = await session.page.evaluate(() => {
        const q = window.__cbjTelemetry;
        if (Array.isArray(q)) return q.length >= 1;
        if (q && typeof q.size === 'function') return q.size() >= 1;
        if (q && typeof q.getEvents === 'function') return q.getEvents().length >= 1;
        return Boolean(window.localStorage.getItem('cbj_save_v1'));
      });
      ctx.assert.equal(hasLocalTelemetryOrSave, true, 'Local telemetry/save state must record gameplay locally');

      ctx.assert.equal(externalUrls.length, 0, `Unexpected external telemetry requests: ${JSON.stringify(externalUrls)}`);
      ctx.assert.equal(session.consoleErrors.length, 0, `Console errors: ${JSON.stringify(session.consoleErrors)}`);
      ctx.assert.equal(session.pageErrors.length, 0, `Page errors: ${JSON.stringify(session.pageErrors)}`);
    } finally {
      await session.close();
    }
  },
});
