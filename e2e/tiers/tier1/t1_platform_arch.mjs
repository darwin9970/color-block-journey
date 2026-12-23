import { defineTest } from '../../helpers/registry.mjs';

function makeTwoStepSolvableLevel() {
  return {
    id: 'T1-SYNTH-F03',
    chapter: 2,
    index: 99,
    name: 'Synthetic Pure Local',
    size: [4, 3],
    par: 2,
    blocks: [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      { id: 'b2', color: 'mint', cell: [0, 2], type: 'normal' },
    ],
    threads: [],
    slots: [
      { id: 's1', cell: [3, 0], accepts: 'pink' },
      { id: 's2', cell: [3, 2], accepts: 'mint' },
    ],
    walls: [],
  };
}

function makeSnapshotTestLevel() {
  return {
    id: 'T1-SYNTH-F04',
    chapter: 5,
    index: 98,
    name: 'Synthetic Snapshot',
    size: [5, 4],
    par: 3,
    blocks: [
      { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
      { id: 'b2', color: 'pink', cell: [4, 0], type: 'normal' },
      { id: 'b3', color: 'mint', cell: [0, 3], type: 'normal' },
      { id: 'b4', color: 'mint', cell: [4, 3], type: 'normal' },
    ],
    threads: [
      { id: 't1', color: 'pink', style: 'single', through: ['b1', 'b4'] },
      { id: 't2', color: 'mint', style: 'single', through: ['b2', 'b3'] },
    ],
    slots: [
      { id: 's1', cell: [4, 1], accepts: 'pink' },
    ],
    walls: [[2, 0]],
    ghosts: [[2, 0]],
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

async function ensureGameScreen(session) {
  const visible = await pollUntil(async () => {
    return session.page.evaluate(() => {
      for (const el of document.querySelectorAll('[data-screen]')) {
        const st = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        if (st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' && r.width > 0 && r.height > 0) {
          return el.getAttribute('data-screen');
        }
      }
      return null;
    });
  }, 8000);

  if (visible === 'game') {
    return true;
  }

  if (visible === 'startup') {
    await session.waitScreen('game', 8000).catch(async () => {
      await session.waitScreen('main', 4000);
    });
  }

  const nowScreen = await session.page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-screen]')) {
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0' && r.width > 0 && r.height > 0) {
        return el.getAttribute('data-screen');
      }
    }
    return null;
  });

  if (nowScreen === 'main') {
    await session.page.evaluate(() => {
      const btn =
        document.querySelector('[data-action="continue"]') ||
        document.querySelector('[data-hud-btn="continue"]') ||
        document.querySelector('[data-nav="game"]') ||
        document.querySelector('[data-screen="main"] button');
      if (btn) btn.click();
    });
  }

  return session.waitScreen('game', 8000);
}

// ============================================================================
// F01: Cocos Creator 3.x TS Project & 9:16 Portrait
// ============================================================================

defineTest({
  id: 'T1-F01-01',
  tier: 1,
  features: ['F01'],
  title: 'Cocos 3.8.x TS config and full pnpm typecheck succeed',
  tags: ['inspector', 'platform'],
  async run(ctx) {
    const pkg = ctx.inspector.readJson('package.json');
    const tsconfig = ctx.inspector.readJson('tsconfig.json');

    ctx.assert.assert(
      typeof pkg.devDependencies?.['@cocos/creator-types'] === 'string',
      'package.json must declare @cocos/creator-types in devDependencies',
    );
    ctx.assert.equal(tsconfig.compilerOptions?.strict, true, 'tsconfig.json strict must be true');
    ctx.assert.equal(
      tsconfig.compilerOptions?.experimentalDecorators,
      true,
      'tsconfig.json experimentalDecorators must be true',
    );
    ctx.assert.equal(
      tsconfig.compilerOptions?.useDefineForClassFields,
      false,
      'tsconfig.json useDefineForClassFields must be false for Cocos 3.x',
    );
    ctx.assert.includesAll(
      tsconfig.include ?? [],
      ['assets/scripts/**/*.ts'],
      'tsconfig.json include must cover assets/scripts/**/*.ts',
    );

    const res = await ctx.inspector.runCli('pnpm', ['typecheck']);
    ctx.assert.equal(
      res.ok,
      true,
      `pnpm typecheck failed (exit=${res.exitCode}): ${res.stderr || res.stdout}`,
    );
  },
});

defineTest({
  id: 'T1-F01-02',
  tier: 1,
  features: ['F01'],
  title: 'settings/v2/packages/project.json configures 9:16 portrait 750x1334',
  tags: ['inspector', 'platform'],
  run(ctx) {
    const project = ctx.inspector.readJson('settings/v2/packages/project.json');
    const dr = project?.general?.designResolution;
    ctx.assert.deepEqual(
      dr,
      {
        width: 750,
        height: 1334,
        fitWidth: true,
        fitHeight: false,
      },
      'designResolution must configure 750x1334 9:16 portrait fitWidth=true, fitHeight=false',
    );
    ctx.assert.near(dr.width / dr.height, 9 / 16, 0.001, 'Aspect ratio must match 9:16 portrait');
  },
});

defineTest({
  id: 'T1-F01-03',
  tier: 1,
  features: ['F01'],
  title: 'settings/v2/packages/engine.json sets minimal 2D feature crop',
  tags: ['inspector', 'platform'],
  run(ctx) {
    const engine = ctx.inspector.readJson('settings/v2/packages/engine.json');
    const mods = engine?.modules?.includeModules ?? [];
    ctx.assert.includesAll(
      mods,
      ['base', 'gfx-webgl', '2d', 'ui', 'graphics', 'mask', 'audio', 'tween'],
      'engine.json must include all required 2D/UI/Audio/Tween modules',
    );
    ctx.assert.assert(!mods.includes('physics'), 'engine.json must omit 3D physics');
    ctx.assert.assert(!mods.includes('physics-2d'), 'engine.json must omit physics-2d');
    ctx.assert.equal(
      engine?.modules?.noDeprecatedFeatures?.value,
      true,
      'engine.json must enable noDeprecatedFeatures',
    );
  },
});

defineTest({
  id: 'T1-F01-04',
  tier: 1,
  features: ['F01'],
  title: 'Theme TOUCH layout tokens enforce min board, target size, and hit pad',
  tags: ['core', 'platform'],
  async run(ctx) {
    const theme = await ctx.core.loadTheme();
    ctx.assert.assert(theme.TOUCH.minBoardSizePt >= 220, 'minBoardSizePt must be >= 220');
    ctx.assert.assert(theme.TOUCH.minTouchTargetPt >= 44, 'minTouchTargetPt must be >= 44');
    ctx.assert.assert(theme.TOUCH.minElementGapPt >= 8, 'minElementGapPt must be >= 8');
    ctx.assert.equal(theme.TOUCH.dragHitPadPt, 8, 'dragHitPadPt must be 8');
  },
});

defineTest({
  id: 'T1-F01-05',
  tier: 1,
  features: ['F01'],
  title: 'Preview 9:16 mobile viewport is non-scrollable with valid board and target sizes',
  tags: ['browser', 'platform'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      const layout = await session.page.evaluate(() => {
        const doc = document.documentElement;
        const buttons = [];
        for (const el of document.querySelectorAll('[data-hud-btn]')) {
          const st = window.getComputedStyle(el);
          const r = el.getBoundingClientRect();
          if (st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
            buttons.push({
              btn: el.getAttribute('data-hud-btn'),
              width: r.width,
              height: r.height,
            });
          }
        }
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: doc.scrollWidth,
          scrollHeight: doc.scrollHeight,
          buttons,
        };
      });

      ctx.assert.assert(
        layout.scrollWidth <= layout.innerWidth,
        `Horizontal overflow detected: scrollWidth=${layout.scrollWidth} > innerWidth=${layout.innerWidth}`,
      );
      ctx.assert.assert(
        layout.scrollHeight <= layout.innerHeight,
        `Vertical overflow detected: scrollHeight=${layout.scrollHeight} > innerHeight=${layout.innerHeight}`,
      );

      const metrics = await session.getBoardMetrics();
      ctx.assert.assert(metrics.rect.width >= 220, `Board width ${metrics.rect.width} < 220`);
      ctx.assert.assert(metrics.rect.height >= 220, `Board height ${metrics.rect.height} < 220`);

      ctx.assert.assert(layout.buttons.length > 0, 'Expected visible [data-hud-btn] elements');
      for (const b of layout.buttons) {
        ctx.assert.assert(
          b.width >= 44 && b.height >= 44,
          `HUD button "${b.btn}" smaller than 44x44: ${b.width}x${b.height}`,
        );
      }
      ctx.assert.equal(session.pageErrors.length, 0, 'Expected zero uncaught page errors');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F02: WeChat & Douyin Build Configs & <=4MB Budget
// ============================================================================

defineTest({
  id: 'T1-F02-01',
  tier: 1,
  features: ['F02'],
  title: 'builder.json configures WeChat & Douyin portrait release tasks & subpackages',
  tags: ['inspector', 'build'],
  run(ctx) {
    const builder = ctx.inspector.readJson('settings/v2/packages/builder.json');
    ctx.assert.equal(builder?.common?.experimentalEraseModules, true);
    const incMods = builder?.common?.overwriteProjectSettings?.includeModules ?? {};
    ctx.assert.equal(incMods.physics, 'off');
    ctx.assert.equal(incMods['physics-2d'], 'off');
    ctx.assert.equal(incMods['gfx-webgl2'], 'off');

    const taskMap = builder?.BuildTaskManager?.taskMap ?? {};
    for (const [taskKey, pkgKey] of [
      ['wechatgame-release', 'wechatgame'],
      ['bytedance-mini-game-release', 'bytedance-mini-game'],
    ]) {
      const task = taskMap[taskKey];
      ctx.assert.assert(task && task.options, `Missing build task ${taskKey}`);
      ctx.assert.equal(task.options.experimentalEraseModules, true);
      const bundles = task.options.bundleConfigs ?? [];
      const chaptersBundle = bundles.find((b) => b.name === 'chapters');
      const galleryBundle = bundles.find((b) => b.name === 'gallery');
      ctx.assert.equal(chaptersBundle?.compressionType, 'subpackage');
      ctx.assert.equal(galleryBundle?.compressionType, 'subpackage');

      const pkgCfg = task.options.packages?.[pkgKey];
      ctx.assert.equal(pkgCfg?.orientation, 'portrait', `${taskKey} orientation must be portrait`);
      const subNames = (pkgCfg?.subpackages ?? []).map((s) => s.name);
      ctx.assert.includesAll(subNames, ['chapters', 'gallery']);
    }
  },
});

defineTest({
  id: 'T1-F02-02',
  tier: 1,
  features: ['F02'],
  title: 'build-templates/wechatgame/game.json enforces portrait & subpackages',
  tags: ['inspector', 'build'],
  run(ctx) {
    const cfg = ctx.inspector.readJson('build-templates/wechatgame/game.json');
    ctx.assert.equal(cfg.deviceOrientation, 'portrait');
    ctx.assert.equal(cfg.showStatusBar, false);
    ctx.assert.assert(cfg.networkTimeout && typeof cfg.networkTimeout === 'object');
    for (const k of ['request', 'connectSocket', 'uploadFile', 'downloadFile']) {
      ctx.assert.assert(
        typeof cfg.networkTimeout[k] === 'number' && cfg.networkTimeout[k] > 0,
        `wechatgame networkTimeout.${k} must be positive number`,
      );
    }
    const subNames = (cfg.subpackages ?? []).map((s) => s.name);
    ctx.assert.includesAll(subNames, ['chapters', 'gallery']);
  },
});

defineTest({
  id: 'T1-F02-03',
  tier: 1,
  features: ['F02'],
  title: 'build-templates/bytedance-mini-game/game.json enforces portrait & subpackages',
  tags: ['inspector', 'build'],
  run(ctx) {
    const cfg = ctx.inspector.readJson('build-templates/bytedance-mini-game/game.json');
    ctx.assert.equal(cfg.deviceOrientation, 'portrait');
    const subNames = (cfg.subpackages ?? []).map((s) => s.name);
    ctx.assert.includesAll(subNames, ['chapters', 'gallery']);
  },
});

defineTest({
  id: 'T1-F02-04',
  tier: 1,
  features: ['F02'],
  title: 'Main package assets fit strictly within 4MB mini-game budget',
  tags: ['inspector', 'build'],
  run(ctx) {
    const MAX_BYTES = 4 * 1024 * 1024;
    const budget = ctx.inspector.verifyMainBundleBudget(MAX_BYTES);
    ctx.assert.equal(budget.ok, true, `Main bundle budget check failed: ${budget.errors.join('; ')}`);
    ctx.assert.equal(budget.errors.length, 0);
    ctx.assert.assert(budget.totalBytes > 0, 'Main bundle totalBytes must be > 0');
    ctx.assert.withinBudget(budget.totalBytes, MAX_BYTES, 'Main bundle exceeds 4MB limit');
    ctx.assert.assert(budget.breakdown.chaptersSubpackageBytes > 0, 'chapters subpackage must be non-empty');
    ctx.assert.assert(budget.breakdown.gallerySubpackageBytes > 0, 'gallery subpackage must be non-empty');
  },
});

defineTest({
  id: 'T1-F02-05',
  tier: 1,
  features: ['F02'],
  title: 'All assets entries have valid unique Cocos .meta UUIDs',
  tags: ['inspector', 'build'],
  run(ctx) {
    const meta = ctx.inspector.checkMetaUuids();
    ctx.assert.equal(meta.ok, true, `Meta UUID errors: ${meta.errors.join('; ')}`);
    ctx.assert.equal(meta.errors.length, 0);
    ctx.assert.assert(meta.assetCount > 0, 'Expected assets under assets/');
    ctx.assert.equal(meta.metaCount, meta.assetCount, 'Every asset file/dir must have a .meta file');
    ctx.assert.assert(meta.uuidCount >= meta.metaCount, 'Each .meta must declare a unique UUID');
  },
});

// ============================================================================
// F03: Pure Local Offline Mode (Zero Ads/IAP)
// ============================================================================

defineTest({
  id: 'T1-F03-01',
  tier: 1,
  features: ['F03'],
  title: 'Project-wide scan detects zero ad SDKs, IAP APIs, or monetization copy',
  tags: ['inspector', 'noads'],
  run(ctx) {
    const scan = ctx.inspector.scanNoAdsOrIap();
    ctx.assert.equal(scan.ok, true, `Ad/IAP tokens found: ${JSON.stringify(scan.matches)}`);
    ctx.assert.assert(scan.scannedFiles > 0, 'Expected scannedFiles > 0');
    ctx.assert.equal(scan.matches.length, 0);
    ctx.assert.equal(scan.errors.length, 0);
  },
});

defineTest({
  id: 'T1-F03-02',
  tier: 1,
  features: ['F03'],
  title: 'package.json & mini-game game.json contain zero ad plugins or adUnitId',
  tags: ['inspector', 'noads'],
  run(ctx) {
    const pkg = ctx.inspector.readJson('package.json');
    ctx.assert.equal(
      Object.keys(pkg.dependencies ?? {}).length,
      0,
      'Runtime dependencies should be empty (no third-party ad/analytics SDKs)',
    );
    const devDepNames = Object.keys(pkg.devDependencies ?? {}).join(',').toLowerCase();
    ctx.assert.assert(!/admob|pangle|ironsource|applovin|unityads|iap/.test(devDepNames));

    for (const templatePath of [
      'build-templates/wechatgame/game.json',
      'build-templates/bytedance-mini-game/game.json',
    ]) {
      const cfg = ctx.inspector.readJson(templatePath);
      ctx.assert.equal(cfg.plugins, undefined, `${templatePath} must not declare plugins`);
      const text = JSON.stringify(cfg);
      ctx.assert.assert(!/adUnitId/i.test(text), `${templatePath} must not contain adUnitId`);
    }
  },
});

defineTest({
  id: 'T1-F03-03',
  tier: 1,
  features: ['F03'],
  title: 'Solver hint, unlimited undo, and reset operate without gates or quotas',
  tags: ['core', 'noads'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeTwoStepSolvableLevel();
    let state = core.createGameState(level, 1000);

    const hintRes = core.solveFromState(state);
    ctx.assert.equal(hintRes.solvable, true);
    ctx.assert.assert(hintRes.nextHintMove !== null);

    // 5 unrestricted move + undo cycles
    for (let i = 0; i < 5; i += 1) {
      const moved = core.applyMove(state, 'b1', [1, 0]);
      ctx.assert.equal(moved.validation.valid, true);
      state = moved.state;
      const undone = core.undoMove(state);
      ctx.assert.assert(undone.undone !== null);
      state = undone.state;
    }
    ctx.assert.equal(state.undoCount, 5);

    const moved = core.applyMove(state, 'b1', [2, 0]);
    ctx.assert.equal(moved.validation.valid, true);
    const reset = core.resetLevel(moved.state, 2000);
    ctx.assert.equal(reset.steps, 0);
    ctx.assert.equal(reset.undoCount, 0);
  },
});

defineTest({
  id: 'T1-F03-04',
  tier: 1,
  features: ['F03'],
  title: 'SaveData schema contains zero monetization fields (coins/lives/ads/VIP)',
  tags: ['core', 'noads'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const d = core.storage.createDefaultSaveData();
    const keys = Object.keys(d).sort();
    ctx.assert.deepEqual(keys, [
      'activeLevel',
      'dailyCompletedDates',
      'hasSeenIntro',
      'highestUnlockedLevel',
      'levels',
      'settings',
      'tutorialsSeen',
      'version',
    ]);
    for (const forbidden of ['coins', 'lives', 'energy', 'ads', 'vip', 'iap', 'gems']) {
      ctx.assert.equal(Object.prototype.hasOwnProperty.call(d, forbidden), false);
    }
  },
});

defineTest({
  id: 'T1-F03-05',
  tier: 1,
  features: ['F03'],
  title: 'Preview gameplay allows direct undo, hint, and reset with zero ad or IAP overlays',
  tags: ['browser', 'noads'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      // Make one valid move on L01 so undo and reset are actionable
      await session.dragBoardCells([0, 0], [1, 0]);
      await pollUntil(
        () => session.page.evaluate(() => document.querySelector('[data-steps]')?.getAttribute('data-steps') === '1'),
        2000,
      );

      await session.clickHud('hint');
      await session.clickHud('undo');
      await pollUntil(
        () => session.page.evaluate(() => document.querySelector('[data-steps]')?.getAttribute('data-steps') === '0'),
        2000,
      );

      await session.dragBoardCells([0, 0], [1, 0]);
      await session.clickHud('reset');

      const bodyText = await session.page.evaluate(() => document.body.innerText || '');
      ctx.assert.assert(
        !/观看广告|广告解锁|激励视频|充值|内购|购买体力|VIP|adUnit/i.test(bodyText),
        `Unexpected monetization copy detected in DOM: ${bodyText.slice(0, 200)}`,
      );
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F04: Local Auto-Save & Snapshot
// ============================================================================

defineTest({
  id: 'T1-F04-01',
  tier: 1,
  features: ['F04'],
  title: 'detectStorageBackend resolves wx > tt > localStorage > memory',
  tags: ['core', 'storage'],
  async run(ctx) {
    const { detectStorageBackend } = (await ctx.core.loadCore()).storage;

    const wxMap = new Map();
    const ttMap = new Map();
    const lsMap = new Map();

    const makeMini = (m) => ({
      getStorageSync: (k) => m.get(k) ?? '',
      setStorageSync: (k, v) => m.set(k, v),
      removeStorageSync: (k) => m.delete(k),
    });
    const makeLs = (m) => ({
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => m.set(k, v),
      removeItem: (k) => m.delete(k),
    });

    const b1 = detectStorageBackend({ wx: makeMini(wxMap), tt: makeMini(ttMap), localStorage: makeLs(lsMap) });
    b1.setItem('k', 'from_wx');
    ctx.assert.equal(wxMap.get('k'), 'from_wx');
    ctx.assert.equal(ttMap.has('k'), false);
    ctx.assert.equal(lsMap.has('k'), false);

    const b2 = detectStorageBackend({ tt: makeMini(ttMap), localStorage: makeLs(lsMap) });
    b2.setItem('k', 'from_tt');
    ctx.assert.equal(ttMap.get('k'), 'from_tt');
    ctx.assert.equal(lsMap.has('k'), false);

    const b3 = detectStorageBackend({ localStorage: makeLs(lsMap) });
    b3.setItem('k', 'from_ls');
    ctx.assert.equal(lsMap.get('k'), 'from_ls');

    const b4 = detectStorageBackend({});
    b4.setItem('k', 'from_mem');
    ctx.assert.equal(b4.getItem('k'), 'from_mem');
    b4.removeItem('k');
    ctx.assert.equal(b4.getItem('k'), null);
  },
});

defineTest({
  id: 'T1-F04-02',
  tier: 1,
  features: ['F04'],
  title: 'saveSaveData and loadSaveData round-trip full SaveData under cbj_save_v1',
  tags: ['core', 'storage'],
  async run(ctx) {
    const { storage } = await ctx.core.loadCore();
    const mem = storage.createMemoryStorage();
    const custom = {
      version: storage.SAVE_VERSION,
      hasSeenIntro: true,
      highestUnlockedLevel: 7,
      levels: {
        L01: { completed: true, bestStars: 3, bestSteps: 2 },
        L02: { completed: true, bestStars: 2, bestSteps: 5 },
      },
      dailyCompletedDates: ['2026-11-28'],
      tutorialsSeen: { L01: true, L02: true },
      settings: {
        bgmEnabled: false,
        sfxEnabled: true,
        hapticsEnabled: false,
        colorblindMode: true,
        leftHandedMode: true,
      },
      activeLevel: null,
    };

    const ok = storage.saveSaveData(mem, custom);
    ctx.assert.equal(ok, true);
    const raw = mem.getItem(storage.SAVE_KEY);
    ctx.assert.equal(storage.SAVE_KEY, 'cbj_save_v1');
    ctx.assert.assert(typeof raw === 'string' && raw.length > 0);
    JSON.parse(raw);

    const loaded = storage.loadSaveData(mem);
    ctx.assert.deepEqual(loaded, custom);
  },
});

defineTest({
  id: 'T1-F04-03',
  tier: 1,
  features: ['F04'],
  title: 'snapshotGameState & restoreGameStateFromSnapshot restore mid-level state',
  tags: ['core', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeSnapshotTestLevel();
    const s0 = core.createGameState(level, 1000);

    // Move b1 from [0,0] across ghost [2,0] to [3,0]
    const m1 = core.applyMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(m1.validation.valid, true);
    // Move b2 from [4,0] to slot s1 at [4,1] (note: b2 is on locked t2, so move b2 to [3,1] first or untangle)
    // Move b3 from [0,3] to [1,2]
    const m2 = core.applyMove(m1.state, 'b3', [1, 2]);
    ctx.assert.equal(m2.validation.valid, true);
    const s2 = m2.state;

    const snap = core.snapshotGameState(s2, false, 15_000);
    const restored = core.restoreGameStateFromSnapshot(level, snap, 20_000);

    ctx.assert.deepEqual(restored.blocks, s2.blocks);
    ctx.assert.deepEqual(restored.slots, s2.slots);
    ctx.assert.deepEqual(restored.revealedGhosts, s2.revealedGhosts);
    ctx.assert.equal(restored.steps, s2.steps);
    ctx.assert.equal(restored.undoCount, s2.undoCount);
    ctx.assert.deepEqual(restored.strands, s2.strands);
    ctx.assert.deepEqual(restored.knots, s2.knots);
    ctx.assert.equal(restored.won, s2.won);
  },
});

defineTest({
  id: 'T1-F04-04',
  tier: 1,
  features: ['F04'],
  title: 'Persisted undoSnapshots keeps up to MAX_PERSISTED_UNDO (3) recent moves',
  tags: ['core', 'storage'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeTwoStepSolvableLevel();
    let s = core.createGameState(level, 1000);

    const targets = [[1, 0], [2, 0], [2, 1], [1, 1], [0, 1]];
    for (const to of targets) {
      const m = core.applyMove(s, 'b1', to);
      ctx.assert.equal(m.validation.valid, true);
      s = m.state;
    }
    ctx.assert.equal(s.steps, 5);

    const mem = core.createMemoryStorage();
    const store = new core.SaveStorage(mem);
    const save = core.createDefaultSaveData();
    save.activeLevel = core.snapshotGameState(s, false, 5000);
    store.save(save);

    const reloaded = store.load();
    ctx.assert.equal(core.MAX_PERSISTED_UNDO, 3);
    ctx.assert.equal(reloaded.activeLevel.undoSnapshots.length, 3);

    let restored = core.restoreGameStateFromSnapshot(level, reloaded.activeLevel, 6000);
    for (let i = 0; i < 3; i += 1) {
      const u = core.undoMove(restored);
      ctx.assert.assert(u.undone !== null, `Expected undo #${i + 1} to succeed`);
      restored = u.state;
    }
    ctx.assert.equal(restored.steps, 2);
    ctx.assert.equal(core.undoMove(restored).undone, null);
  },
});

defineTest({
  id: 'T1-F04-05',
  tier: 1,
  features: ['F04'],
  title: 'SaveStorage.clear() / clearSaveData() removes SAVE_KEY and resets defaults',
  tags: ['core', 'storage'],
  async run(ctx) {
    const { storage } = await ctx.core.loadCore();
    const mem = storage.createMemoryStorage();
    const ss = new storage.SaveStorage(mem);

    const data = storage.createDefaultSaveData();
    data.hasSeenIntro = true;
    data.highestUnlockedLevel = 12;
    ss.save(data);
    ctx.assert.notEqual(mem.getItem(storage.SAVE_KEY), null);

    const cleared = ss.clear();
    ctx.assert.equal(mem.getItem(storage.SAVE_KEY), null);
    ctx.assert.deepEqual(cleared, storage.createDefaultSaveData());
    ctx.assert.deepEqual(ss.load(), storage.createDefaultSaveData());
  },
});

defineTest({
  id: 'T1-F04-06',
  tier: 1,
  features: ['F04'],
  title: 'Preview auto-saves moves to localStorage and restores on reload',
  tags: ['browser', 'storage'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await ensureGameScreen(session);

      await session.dragBoardCells([0, 0], [1, 0]);
      await pollUntil(
        () => session.page.evaluate(() => document.querySelector('[data-steps]')?.getAttribute('data-steps') === '1'),
        2000,
      );

      const saved = await session.readLocalStorage(['cbj_save_v1']);
      ctx.assert.assert(typeof saved.cbj_save_v1 === 'string', 'cbj_save_v1 must be written to localStorage');
      const parsed = JSON.parse(saved.cbj_save_v1);
      ctx.assert.assert(parsed.activeLevel && parsed.activeLevel.steps >= 1, 'activeLevel.steps must be >= 1');

      await session.page.goto(session.baseUrl);
      await ensureGameScreen(session);

      const persistedSteps = await session.page.evaluate(() => {
        const el = document.querySelector('[data-steps]');
        return Number(el?.getAttribute('data-steps') ?? el?.textContent ?? 0);
      });
      ctx.assert.assert(persistedSteps >= 1, `Expected persisted steps >= 1 after reload, got ${persistedSteps}`);
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F05: Three-Layer Separation (Render <- Rules <- State)
// ============================================================================

defineTest({
  id: 'T1-F05-01',
  tier: 1,
  features: ['F05'],
  title: 'tsconfig.test.json isolates pure TS layers with types: [] and typecheck:core passes',
  tags: ['inspector', 'arch'],
  async run(ctx) {
    const cfg = ctx.inspector.readJson('tsconfig.test.json');
    ctx.assert.deepEqual(cfg?.compilerOptions?.types, []);
    ctx.assert.includesAll(cfg?.exclude ?? [], ['assets/scripts/cocos/**']);
    ctx.assert.includesAll(cfg?.include ?? [], [
      'assets/scripts/core/**/*.ts',
      'assets/scripts/levels/**/*.ts',
      'assets/scripts/theme/**/*.ts',
    ]);

    const res = await ctx.inspector.runCli('pnpm', ['typecheck:core']);
    ctx.assert.equal(
      res.ok,
      true,
      `pnpm typecheck:core failed (exit=${res.exitCode}): ${res.stderr || res.stdout}`,
    );
  },
});

defineTest({
  id: 'T1-F05-02',
  tier: 1,
  features: ['F05'],
  title: 'Pure layers (core/, levels/, theme/) contain zero cc or cocos/ imports',
  tags: ['inspector', 'arch'],
  run(ctx) {
    const files = [
      ...ctx.inspector.globFiles('assets/scripts/core/**/*.ts'),
      ...ctx.inspector.globFiles('assets/scripts/levels/**/*.ts'),
      ...ctx.inspector.globFiles('assets/scripts/theme/**/*.ts'),
    ];
    ctx.assert.assert(files.length > 0, 'Expected pure TypeScript files under core/levels/theme');

    for (const rel of files) {
      const content = ctx.inspector.readText(rel);
      ctx.assert.assert(
        !/from\s+['"]cc['"]/.test(content) && !/require\(['"]cc['"]\)/.test(content),
        `${rel} must not import 'cc'`,
      );
      ctx.assert.assert(
        !/from\s+['"][^'"]*cocos\//.test(content),
        `${rel} must not import from cocos/`,
      );
    }
  },
});

defineTest({
  id: 'T1-F05-03',
  tier: 1,
  features: ['F05'],
  title: 'geometry.ts and rules.ts never import state, storage, or solver',
  tags: ['inspector', 'arch'],
  run(ctx) {
    const geoSrc = ctx.inspector.readText('assets/scripts/core/geometry.ts');
    const rulesSrc = ctx.inspector.readText('assets/scripts/core/rules.ts');

    const getImportTargets = (src) =>
      [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);

    const geoImports = getImportTargets(geoSrc);
    for (const imp of geoImports) {
      ctx.assert.equal(imp, './types', `geometry.ts may only import ./types, found ${imp}`);
    }

    const rulesImports = getImportTargets(rulesSrc);
    for (const imp of rulesImports) {
      ctx.assert.assert(
        imp === './types' || imp === './geometry',
        `rules.ts may only import ./types or ./geometry, found ${imp}`,
      );
    }
  },
});

defineTest({
  id: 'T1-F05-04',
  tier: 1,
  features: ['F05'],
  title: 'applyMove and undoMove do not mutate prior GameState snapshots',
  tags: ['core', 'arch'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const level = makeTwoStepSolvableLevel();
    const s0 = core.createGameState(level, 1000);
    const snap0 = JSON.parse(JSON.stringify(s0));

    const m1 = core.applyMove(s0, 'b1', [1, 0]);
    ctx.assert.equal(m1.validation.valid, true);
    const snap1 = JSON.parse(JSON.stringify(m1.state));

    const u1 = core.undoMove(m1.state);
    ctx.assert.assert(u1.undone !== null);

    ctx.assert.deepEqual(JSON.parse(JSON.stringify(s0)), snap0, 's0 was mutated by applyMove/undoMove');
    ctx.assert.deepEqual(JSON.parse(JSON.stringify(m1.state)), snap1, 's1 was mutated by undoMove');
  },
});

defineTest({
  id: 'T1-F05-05',
  tier: 1,
  features: ['F05'],
  title: 'ctx.core.loadCore() runs cleanly in pure Node ESM without DOM/Cocos globals',
  tags: ['core', 'arch'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    ctx.assert.equal(typeof globalThis.cc, 'undefined');
    ctx.assert.equal(typeof globalThis.document, 'undefined');

    const level = makeTwoStepSolvableLevel();
    const s0 = core.createGameState(level);
    const topo = core.evaluateTopology(level.threads, s0.blocks);
    ctx.assert.deepEqual(topo.knots, []);
    const val = core.validateMove(s0, 'b1', [3, 0]);
    ctx.assert.equal(val.valid, true);
    const sol = core.solveLevel(level);
    ctx.assert.equal(sol.solvable, true);
    const ss = new core.SaveStorage(core.createMemoryStorage());
    ctx.assert.equal(ss.load().version, core.SAVE_VERSION);
  },
});

// ============================================================================
// F39: Local Analytics / Telemetry Event Queue
// ============================================================================

defineTest({
  id: 'T1-F39-01',
  tier: 1,
  features: ['F39'],
  title: 'createTelemetryQueue() initializes empty and returns defensive copies',
  tags: ['core', 'telemetry'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.createTelemetryQueue();
    ctx.assert.equal(q.size(), 0);
    ctx.assert.deepEqual(q.getEvents(), []);

    const copy = q.getEvents();
    copy.push({ type: 'level_start', timestamp: 1, levelId: 'L01' });
    ctx.assert.equal(q.size(), 0);
    ctx.assert.deepEqual(q.getEvents(), []);
  },
});

defineTest({
  id: 'T1-F39-02',
  tier: 1,
  features: ['F39'],
  title: 'Telemetry queue records all 5 event types in FIFO order',
  tags: ['core', 'telemetry'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.createTelemetryQueue();
    const events = [
      { type: 'level_start', timestamp: 100, levelId: 'L02' },
      { type: 'knot_created', timestamp: 200, levelId: 'L02', knotCount: 2 },
      { type: 'hint_click', timestamp: 300, levelId: 'L02', steps: 1 },
      { type: 'level_quit', timestamp: 400, levelId: 'L02', steps: 2, remaining_slots: 0 },
      { type: 'level_finish', timestamp: 500, levelId: 'L02', steps: 3, par: 3, undo_count: 1, duration: 400 },
    ];
    for (const ev of events) {
      q.push(ev);
    }

    ctx.assert.equal(q.size(), 5);
    const recorded = q.getEvents();
    ctx.assert.deepEqual(
      recorded.map((e) => e.type),
      ['level_start', 'knot_created', 'hint_click', 'level_quit', 'level_finish'],
    );
    ctx.assert.deepEqual(recorded, events);
  },
});

defineTest({
  id: 'T1-F39-03',
  tier: 1,
  features: ['F39'],
  title: 'Bounded ring buffer evicts oldest events beyond maxSize',
  tags: ['core', 'telemetry'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.createTelemetryQueue(3);
    for (let i = 1; i <= 5; i += 1) {
      q.push({ type: 'level_start', timestamp: i * 100, levelId: `L0${i}` });
    }
    ctx.assert.equal(q.size(), 3);
    ctx.assert.deepEqual(
      q.getEvents().map((e) => e.levelId),
      ['L03', 'L04', 'L05'],
    );
  },
});

defineTest({
  id: 'T1-F39-04',
  tier: 1,
  features: ['F39'],
  title: 'clear() resets queue size to 0 and accepts subsequent pushes',
  tags: ['core', 'telemetry'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const q = core.createTelemetryQueue(10);
    q.push({ type: 'level_start', timestamp: 1, levelId: 'L01' });
    q.push({ type: 'hint_click', timestamp: 2, levelId: 'L01', steps: 0 });
    ctx.assert.equal(q.size(), 2);

    q.clear();
    ctx.assert.equal(q.size(), 0);
    ctx.assert.deepEqual(q.getEvents(), []);

    q.push({ type: 'level_start', timestamp: 3, levelId: 'L02' });
    ctx.assert.equal(q.size(), 1);
    ctx.assert.equal(q.getEvents()[0].levelId, 'L02');
  },
});

defineTest({
  id: 'T1-F39-05',
  tier: 1,
  features: ['F39'],
  title: 'Gameplay, hint, and reset emit zero external telemetry network requests in browser preview',
  tags: ['browser', 'telemetry'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    const externalRequests = [];
    try {
      if (typeof session.page.on === 'function') {
        session.page.on('request', (req) => {
          const url = typeof req.url === 'function' ? req.url() : '';
          if (
            url &&
            !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url) &&
            !/^(data:|blob:|about:)/i.test(url)
          ) {
            externalRequests.push(url);
          }
        });
      }

      await ensureGameScreen(session);
      await session.clickHud('hint');
      await session.dragBoardCells([0, 0], [1, 0]);
      await session.clickHud('reset');

      const resourceEntries = await session.page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .map((e) => e.name)
          .filter(
            (u) =>
              u &&
              !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(u) &&
              !/^(data:|blob:)/i.test(u),
          ),
      );
      ctx.assert.deepEqual(externalRequests, [], `Unexpected external telemetry requests: ${JSON.stringify(externalRequests)}`);
      ctx.assert.deepEqual(resourceEntries, [], `Unexpected external resource entries: ${JSON.stringify(resourceEntries)}`);
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});
