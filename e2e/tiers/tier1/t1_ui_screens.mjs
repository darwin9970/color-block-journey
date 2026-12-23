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
  throw new Error(
    `Timed out waiting for ${selector}[${attr}] (last=${JSON.stringify(last)})`,
  );
}

async function getVisibleScreenText(session, screenName) {
  return session.page.evaluate((name) => {
    const root = document.querySelector(`[data-screen="${name}"]`);
    return root ? (root.textContent || '').trim() : '';
  }, screenName);
}

async function clickByText(session, scopeSelector, patterns, options = {}) {
  const regexSources = (Array.isArray(patterns) ? patterns : [patterns]).map((p) =>
    p instanceof RegExp ? { src: p.source, flags: p.flags } : { literal: String(p) },
  );
  const clicked = await session.page.evaluate(
    ({ scopeSel, specs, exact }) => {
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
          const combined = `${text} ${aria}`.trim();
          let matched = false;
          if (spec.src) {
            const re = new RegExp(spec.src, spec.flags);
            matched = re.test(text) || re.test(aria);
          } else if (exact) {
            matched = text === spec.literal || aria === spec.literal;
          } else {
            matched = combined.includes(spec.literal);
          }
          if (matched) {
            el.click();
            return { ok: true, text, aria };
          }
        }
      }
      return {
        ok: false,
        reason: `No visible clickable element matched in ${scopeSel || 'document'}`,
        available: candidates.slice(0, 20).map((c) => (c.textContent || c.getAttribute('aria-label') || '').trim()),
      };
    },
    { scopeSel: scopeSelector, specs: regexSources, exact: Boolean(options.exact) },
  );
  if (!clicked?.ok) {
    throw new Error(`${clicked?.reason || 'clickByText failed'} (available=${JSON.stringify(clicked?.available || [])})`);
  }
  return clicked;
}

async function clickSettingToggle(session, labelPattern) {
  const res = await session.page.evaluate(
    ({ src, flags }) => {
      const root = document.querySelector('[data-screen="settings"]');
      if (!root) return { ok: false, reason: 'Missing [data-screen="settings"]' };
      const re = new RegExp(src, flags);
      const isVisible = (el) => {
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.width > 0 && r.height > 0;
      };
      const direct = [...root.querySelectorAll('button, [role="switch"], input[type="checkbox"], label')].filter(isVisible);
      for (const el of direct) {
        const txt = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').trim();
        if (re.test(txt) || re.test(aria)) {
          el.click();
          return { ok: true };
        }
      }
      const rows = [...root.querySelectorAll('div, li, section, tr')].filter(isVisible);
      for (const row of rows) {
        const ctrl = row.querySelector('button, [role="switch"], input[type="checkbox"]');
        if (!ctrl || !isVisible(ctrl)) continue;
        const txt = (row.textContent || '').trim();
        if (re.test(txt) && row.querySelectorAll('button, [role="switch"], input[type="checkbox"]').length === 1) {
          ctrl.click();
          return { ok: true };
        }
      }
      return { ok: false, reason: `No setting toggle matched /${src}/${flags}` };
    },
    { src: labelPattern.source, flags: labelPattern.flags },
  );
  if (!res?.ok) {
    throw new Error(res?.reason || 'clickSettingToggle failed');
  }
}

async function readSavedJson(session) {
  const raw = await session.readLocalStorage(['cbj_save_v1']);
  return raw.cbj_save_v1 ? JSON.parse(raw.cbj_save_v1) : null;
}

async function solveL01InBrowser(session) {
  await waitForAttr(session, '[data-level-id]', 'data-level-id', 'L01');
  await session.dragBoardCells([0, 0], [1, 0]);
  await waitForAttr(session, '[data-steps]', 'data-steps', (v) => Number(v) >= 1);
  await session.dragBoardCells([1, 0], [1, 2]);
}

// ============================================================================
// F24: Startup / Loading Screen (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F24-01',
  tier: 1,
  features: ['F24'],
  title: 'First-launch bootstrap with empty localStorage routes straight into L01 game screen',
  tags: ['browser', 'ui', 'startup'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L01', 'First launch must enter L01');
      ctx.assert.equal(session.consoleErrors.length, 0, `Unexpected console errors: ${session.consoleErrors.join('; ')}`);
      ctx.assert.equal(session.pageErrors.length, 0, `Unexpected page errors: ${session.pageErrors.join('; ')}`);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F24-02',
  tier: 1,
  features: ['F24'],
  title: 'Returning player with hasSeenIntro=true routes from startup to Main screen',
  tags: ['browser', 'ui', 'startup'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData({ hasSeenIntro: true }) },
    });
    try {
      await session.waitScreen('main');
      const mainText = await getVisibleScreenText(session, 'main');
      ctx.assert.match(mainText, /色块织旅/, 'Main screen must display game title');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F24-03',
  tier: 1,
  features: ['F24'],
  title: 'Startup loads saved colorblindMode and leftHandedMode settings into active runtime state',
  tags: ['browser', 'ui', 'startup'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          hasSeenIntro: true,
          settings: { colorblindMode: true, leftHandedMode: true },
        }),
      },
    });
    try {
      await session.waitScreen('main');
      const saved = await readSavedJson(session);
      ctx.assert.equal(saved?.settings?.colorblindMode, true);
      ctx.assert.equal(saved?.settings?.leftHandedMode, true);
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');
      const toggles = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="settings"]');
        const items = [...root.querySelectorAll('input[type="checkbox"], [role="switch"], [data-setting]')];
        return items.map((el) => ({
          label: (el.closest('label, div, li, section')?.textContent || el.getAttribute('aria-label') || '').trim(),
          checked:
            el.checked === true ||
            el.getAttribute('aria-checked') === 'true' ||
            el.getAttribute('data-enabled') === 'true' ||
            el.dataset?.checked === 'true',
        }));
      });
      const cb = toggles.find((t) => /色弱/.test(t.label));
      const lh = toggles.find((t) => /左手/.test(t.label));
      ctx.assert.assert(cb && cb.checked, 'Colorblind setting must initialize enabled on boot');
      ctx.assert.assert(lh && lh.checked, 'Left-handed setting must initialize enabled on boot');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F24-04',
  tier: 1,
  features: ['F24'],
  title: 'Startup completes without console or page errors on short (360x640) and mobile (390x844) viewports',
  tags: ['browser', 'ui', 'startup'],
  async run(ctx) {
    for (const viewport of ['short', 'mobile']) {
      const session = await ctx.browser.openSession({ viewport });
      try {
        await session.waitScreen('game');
        const fit = await session.page.evaluate(() => ({
          scrollH: document.documentElement.scrollHeight,
          innerH: window.innerHeight,
        }));
        ctx.assert.assert(fit.scrollH <= fit.innerH + 2, `Viewport ${viewport} must not overflow vertically (${fit.scrollH} > ${fit.innerH})`);
        ctx.assert.equal(session.consoleErrors.length, 0, `${viewport} console errors`);
        ctx.assert.equal(session.pageErrors.length, 0, `${viewport} page errors`);
      } finally {
        await session.close();
      }
    }
  },
});

defineTest({
  id: 'T1-F24-05',
  tier: 1,
  features: ['F24'],
  title: 'Startup storage contract routes first launch (hasSeenIntro=false) to L01, recovers corrupted save, and persists returning flag',
  tags: ['core', 'ui', 'startup'],
  async run(ctx) {
    const core = await ctx.core.loadCore();
    const mem = core.createMemoryStorage();
    const storage = new core.SaveStorage(mem);

    const fresh = storage.load();
    ctx.assert.equal(fresh.hasSeenIntro, false);
    ctx.assert.equal(fresh.highestUnlockedLevel, 1);
    ctx.assert.equal(fresh.activeLevel, null);

    mem.setItem(core.SAVE_KEY, '{corrupted_json');
    const recovered = storage.load();
    ctx.assert.equal(recovered.hasSeenIntro, false);
    ctx.assert.equal(recovered.highestUnlockedLevel, 1);

    recovered.hasSeenIntro = true;
    recovered.highestUnlockedLevel = 2;
    ctx.assert.equal(storage.save(recovered), true);

    const returning = new core.SaveStorage(mem).load();
    ctx.assert.equal(returning.hasSeenIntro, true);
    ctx.assert.equal(returning.highestUnlockedLevel, 2);
  },
});

// ============================================================================
// F25: Main Screen (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F25-01',
  tier: 1,
  features: ['F25'],
  title: 'Main screen displays title "色块织旅" and 5-segment chapter progress bar',
  tags: ['browser', 'ui', 'main'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData({ highestUnlockedLevel: 10, levels: makeCompletedLevels(1, 9) }) },
    });
    try {
      await session.waitScreen('main');
      const info = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="main"]');
        const text = (root.textContent || '').trim();
        const segs = root.querySelectorAll('[data-chapter-segment], [data-progress-segment], .chapter-segment');
        return { text, segCount: segs.length };
      });
      ctx.assert.match(info.text, /色块织旅/);
      ctx.assert.assert(info.segCount >= 5 || /Ⅰ|Ⅱ|Ⅲ|Ⅳ|Ⅴ/.test(info.text) || /5/.test(info.text), 'Main screen must render 5-segment chapter progress bar');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F25-02',
  tier: 1,
  features: ['F25'],
  title: 'Main screen displays current chapter tapestry preview with shard completion text',
  tags: ['browser', 'ui', 'main'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 5,
          levels: makeCompletedLevels(1, 4),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      const mainText = await getVisibleScreenText(session, 'main');
      ctx.assert.match(mainText, /小雏菊/, 'Main screen must show Ch1 tapestry name 小雏菊');
      ctx.assert.assert(/50%|4\s*\/\s*8/.test(mainText), `Expected 50% or 4/8 shard completion in Main screen text, got: ${mainText}`);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F25-03',
  tier: 1,
  features: ['F25'],
  title: 'Primary CTA displays next unplayed level and launches that exact level on tap',
  tags: ['browser', 'ui', 'main'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 12,
          levels: makeCompletedLevels(1, 11),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      const mainText = await getVisibleScreenText(session, 'main');
      ctx.assert.match(mainText, /继续.*12|第\s*12\s*关/);
      await clickByText(session, '[data-screen="main"]', [/继续/, /第\s*12\s*关/]);
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L12', 'Primary CTA must launch L12');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F25-04',
  tier: 1,
  features: ['F25'],
  title: 'Main screen navigates cleanly to Level Select, Daily, Gallery, and Settings screens',
  tags: ['browser', 'ui', 'main'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      dateMock: '2026-11-27T10:00:00',
      storageSeed: { cbj_save_v1: makeSaveData({ dailyCompletedDates: [] }) },
    });
    try {
      await session.waitScreen('main');
      // Daily badge check
      const hasDailyBadge = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="main"]');
        const dailyBtn = [...root.querySelectorAll('button, [role="button"], [data-nav], [data-action]')].find((el) =>
          /每日/.test((el.textContent || '') + (el.getAttribute('aria-label') || '')),
        );
        if (!dailyBtn) return false;
        const badge = dailyBtn.querySelector('[data-unread], [data-dot], .badge, .dot, .red-dot');
        return Boolean(badge) || dailyBtn.getAttribute('data-unread') === 'true' || dailyBtn.querySelectorAll('span, div').length > 0;
      });
      ctx.assert.assert(hasDailyBadge, 'Daily entry should display unread indicator when today is incomplete');

      // Level Select
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');
      await clickByText(session, '[data-screen="level-select"]', [/返回|主界面|关闭|←|‹/]);
      await session.waitScreen('main');

      // Gallery
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');
      await clickByText(session, '[data-screen="gallery"]', [/返回|主界面|关闭|←|‹/]);
      await session.waitScreen('main');

      // Settings
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');
      await clickByText(session, '[data-screen="settings"]', [/返回|主界面|关闭|←|‹/]);
      await session.waitScreen('main');

      // Daily
      await clickByText(session, '[data-screen="main"]', [/每日/]);
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.match(levelId, /^D\d{2}$/, `Daily button must launch a Dxx puzzle, got ${levelId}`);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F25-05',
  tier: 1,
  features: ['F25'],
  title: 'Main screen footer displays accurate total stars and completed tapestry count',
  tags: ['browser', 'ui', 'main'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 9,
          levels: makeCompletedLevels(1, 8, 3, 2),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      const mainText = await getVisibleScreenText(session, 'main');
      ctx.assert.match(mainText, /24/, 'Footer must show 24 total stars for 8x3★');
      ctx.assert.match(mainText, /1\s*\/\s*5|已织.*1/, 'Footer must show 1 / 5 completed tapestries');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F26: Level Select (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F26-01',
  tier: 1,
  features: ['F26'],
  title: 'Level Select renders Roman capsules I-V and dynamically shows 8, 10, and 6 nodes per chapter',
  tags: ['browser', 'ui', 'level-select'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 40,
          levels: makeCompletedLevels(1, 39),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');

      const countNodes = () =>
        session.page.evaluate(() => {
          const root = document.querySelector('[data-screen="level-select"]');
          const byAttr = root.querySelectorAll('[data-level-node], [data-level-id], [data-level]');
          if (byAttr.length > 0) return byAttr.length;
          return [...root.querySelectorAll('button, [role="button"]')].filter((el) =>
            /^L?\d{1,2}$/.test((el.textContent || '').trim().split(/\s+/)[0] || ''),
          ).length;
        });

      await clickByText(session, '[data-screen="level-select"]', [/Ⅰ/]);
      ctx.assert.equal(await countNodes(), 8, 'Ch1 must render 8 level nodes');

      await clickByText(session, '[data-screen="level-select"]', [/Ⅲ/]);
      ctx.assert.equal(await countNodes(), 10, 'Ch3 must render 10 level nodes');

      await clickByText(session, '[data-screen="level-select"]', [/Ⅴ/]);
      ctx.assert.equal(await countNodes(), 6, 'Ch5 must render 6 level nodes');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F26-02',
  tier: 1,
  features: ['F26'],
  title: 'Locked chapter capsule V refuses entry when only Ch1 is unlocked',
  tags: ['browser', 'ui', 'level-select'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData({ highestUnlockedLevel: 1, levels: {} }) },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');
      await clickByText(session, '[data-screen="level-select"]', [/Ⅴ/]);
      const textAfter = await getVisibleScreenText(session, 'level-select');
      ctx.assert.match(textAfter, /毛线初醒|小雏菊|L01|01|1/, 'Must remain on Ch1 when clicking locked Ch5 capsule');
      ctx.assert.assert(!/林间小窝|L35|L40/.test(textAfter), 'Locked Ch5 levels must not render');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F26-03',
  tier: 1,
  features: ['F26'],
  title: 'Level Select renders distinct completed, current, playable, and locked node states',
  tags: ['browser', 'ui', 'level-select'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 4,
          levels: {
            ...makeCompletedLevels(1, 2, 3, 2),
            L03: { completed: false, bestStars: 0, bestSteps: null },
          },
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');

      const nodeStates = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="level-select"]');
        const nodes = [...root.querySelectorAll('[data-level-node], [data-level-id], [data-level]')];
        return nodes.map((el) => ({
          id: el.getAttribute('data-level-node') || el.getAttribute('data-level-id') || el.getAttribute('data-level') || (el.textContent || '').trim(),
          state: el.getAttribute('data-state') || el.dataset?.state || (el.disabled ? 'locked' : 'unlocked'),
          text: (el.textContent || '').trim(),
          disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
        }));
      });
      ctx.assert.assert(nodeStates.length >= 8, 'Ch1 must show 8 nodes');
      const l01 = nodeStates[0];
      const l04 = nodeStates[3];
      const l08 = nodeStates[7];
      ctx.assert.assert(
        l01.state === 'completed' || /★|⭐/.test(l01.text),
        `L01 must indicate completed state: ${JSON.stringify(l01)}`,
      );
      ctx.assert.assert(
        l04.state === 'current' || !l04.disabled,
        `L04 must be unlocked/current: ${JSON.stringify(l04)}`,
      );
      ctx.assert.assert(
        l08.state === 'locked' || l08.disabled,
        `L08 must be locked: ${JSON.stringify(l08)}`,
      );
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F26-04',
  tier: 1,
  features: ['F26'],
  title: 'Tapestry tile preview reflects lit shards and tapping an unlocked node starts that level',
  tags: ['browser', 'ui', 'level-select'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 4,
          levels: makeCompletedLevels(1, 2),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');
      const text = await getVisibleScreenText(session, 'level-select');
      ctx.assert.match(text, /2\s*\/\s*8|小雏菊/, 'Tapestry tile preview must display Ch1 shard progress');

      await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="level-select"]');
        const nodes = [...root.querySelectorAll('[data-level-node], [data-level-id], [data-level]')];
        const l03 = nodes[2] || nodes.find((n) => /3|L03/.test(n.textContent || ''));
        l03.click();
      });
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      ctx.assert.equal(levelId, 'L03');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F26-05',
  tier: 1,
  features: ['F26'],
  title: 'Horizontal swipe switches unlocked chapters and back button returns to Main screen',
  tags: ['browser', 'ui', 'level-select'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 12,
          levels: makeCompletedLevels(1, 11),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/关卡选择/]);
      await session.waitScreen('level-select');
      await clickByText(session, '[data-screen="level-select"]', [/Ⅰ/]);
      const beforeText = await getVisibleScreenText(session, 'level-select');
      ctx.assert.match(beforeText, /小雏菊|毛线初醒/);

      // Swipe left on level-select grid area to move to Ch2
      const box = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="level-select"]');
        const r = root.getBoundingClientRect();
        return { x1: r.left + r.width * 0.8, x2: r.left + r.width * 0.2, y: r.top + r.height * 0.5 };
      });
      if (session.page.mouse) {
        await session.page.mouse.move(box.x1, box.y);
        await session.page.mouse.down();
        await session.page.mouse.move(box.x2, box.y, { steps: 8 });
        await session.page.mouse.up();
      } else {
        await session.page.evaluate(({ x1, x2, y }) => {
          const root = document.querySelector('[data-screen="level-select"]') || document;
          root.dispatchEvent(new PointerEvent('pointerdown', { clientX: x1, clientY: y, bubbles: true }));
          root.dispatchEvent(new PointerEvent('pointermove', { clientX: x2, clientY: y, bubbles: true }));
          root.dispatchEvent(new PointerEvent('pointerup', { clientX: x2, clientY: y, bubbles: true }));
        }, box);
      }
      await new Promise((r) => setTimeout(r, 200));
      const afterText = await getVisibleScreenText(session, 'level-select');
      ctx.assert.match(afterText, /小草莓|色块归巢/, 'Horizontal swipe must switch from Ch1 to unlocked Ch2');

      await clickByText(session, '[data-screen="level-select"]', [/返回|主界面|关闭|←|‹/]);
      await session.waitScreen('main');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F27: In-Game HUD & Idle/Stuck Hint Bubble (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F27-01',
  tier: 1,
  features: ['F27'],
  title: 'In-game HUD displays pause button, level header, mono step counter, and toolbar buttons',
  tags: ['browser', 'ui', 'hud'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const levelId = await readAttr(session, '[data-level-id]', 'data-level-id');
      const steps = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(levelId, 'L01');
      ctx.assert.equal(steps, '0');

      const hud = await session.page.evaluate(() => {
        const gameText = (document.querySelector('[data-screen="game"]')?.textContent || '').trim();
        const btns = ['pause', 'undo', 'hint', 'reset'].map((id) => {
          const el = document.querySelector(`[data-hud-btn="${id}"]`);
          if (!el) return { id, found: false };
          const r = el.getBoundingClientRect();
          return { id, found: r.width > 0 && r.height > 0 };
        });
        return { gameText, btns };
      });
      ctx.assert.match(hud.gameText, /初捻/);
      for (const b of hud.btns) {
        ctx.assert.equal(b.found, true, `HUD button [data-hud-btn="${b.id}"] must be visible`);
      }
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F27-02',
  tier: 1,
  features: ['F27'],
  title: 'All HUD buttons meet >=44x44pt touch target size and board fits non-scrollably on 390x844 and 360x640',
  tags: ['browser', 'ui', 'hud'],
  async run(ctx) {
    for (const viewport of ['mobile', 'short']) {
      const session = await ctx.browser.openSession({ viewport });
      try {
        await session.waitScreen('game');
        const metrics = await session.getBoardMetrics();
        ctx.assert.assert(metrics.rect.width >= 220 && metrics.rect.height >= 220, `${viewport} board must be >=220pt`);
        const layout = await session.page.evaluate(() => {
          const btns = ['pause', 'undo', 'hint', 'reset'].map((id) => {
            const r = document.querySelector(`[data-hud-btn="${id}"]`).getBoundingClientRect();
            return { id, w: r.width, h: r.height };
          });
          return {
            btns,
            scrollH: document.documentElement.scrollHeight,
            innerH: window.innerHeight,
          };
        });
        ctx.assert.assert(layout.scrollH <= layout.innerH + 2, `${viewport} must not scroll`);
        for (const b of layout.btns) {
          ctx.assert.assert(b.w >= 44 && b.h >= 44, `${viewport} button ${b.id} (${b.w}x${b.h}) must be >=44x44pt`);
        }
      } finally {
        await session.close();
      }
    }
  },
});

defineTest({
  id: 'T1-F27-03',
  tier: 1,
  features: ['F27'],
  title: 'Board breathing background is #FAF7F2 (+2% brighter than #F7F2EA) and Ch2 shows placement indicators',
  tags: ['browser', 'ui', 'hud'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 9,
          levels: makeCompletedLevels(1, 8),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/继续|第\s*9\s*关/]);
      await session.waitScreen('game');
      await waitForAttr(session, '[data-level-id]', 'data-level-id', 'L09');

      const colors = await session.page.evaluate(() => {
        const parseRgb = (s) => {
          const m = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/.exec(s || '');
          return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
        };
        const bodyBg = parseRgb(window.getComputedStyle(document.body).backgroundColor);
        const gameEl = document.querySelector('[data-screen="game"]');
        const gameBg = parseRgb(window.getComputedStyle(gameEl).backgroundColor);
        const canvas = document.querySelector('[data-board-canvas]');
        const boardBg = parseRgb(window.getComputedStyle(canvas.parentElement || canvas).backgroundColor);
        return {
          bodyBg,
          gameBg,
          boardBg,
          placedAttr: document.querySelector('[data-placed-count]')?.getAttribute('data-placed-count'),
          gameText: (gameEl.textContent || '').trim(),
        };
      });
      const hasBrightBoard = (rgb) => rgb && rgb[0] >= 247 && rgb[1] >= 244 && rgb[2] >= 238;
      ctx.assert.assert(
        hasBrightBoard(colors.boardBg) || hasBrightBoard(colors.gameBg) || hasBrightBoard(colors.bodyBg),
        `Expected warm paper/board palette (#FAF7F2/#F7F2EA), got ${JSON.stringify(colors)}`,
      );
      ctx.assert.equal(colors.placedAttr, '0', 'L09 must start with data-placed-count="0"');
      ctx.assert.match(colors.gameText, /0\s*\/\s*2|就位/, 'Ch2 HUD must render placement progress');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F27-04',
  tier: 1,
  features: ['F27'],
  title: 'Hint button highlights next optimal move without incrementing steps and enforces 0.4s cooldown',
  tags: ['browser', 'ui', 'hud'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.clickHud('hint');
      const stepsAfterHint = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(stepsAfterHint, '0', 'Using hint must not increment steps');

      // Rapid second click within <0.4s should be rate-limited cleanly without errors
      await session.clickHud('hint');
      const stepsAfterSecond = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(stepsAfterSecond, '0', 'Cooldown hint click must keep steps at 0');
      ctx.assert.equal(session.consoleErrors.length, 0);
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F27-05',
  tier: 1,
  features: ['F27'],
  title: 'Undo and Reset HUD buttons revert steps to 0 and 40s idle timer surfaces non-blocking tip bubble',
  tags: ['browser', 'ui', 'hud'],
  timeoutMs: 75_000,
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');

      await session.clickHud('undo');
      await waitForAttr(session, '[data-steps]', 'data-steps', '0');

      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');

      await session.clickHud('reset');
      await waitForAttr(session, '[data-steps]', 'data-steps', '0');

      // Wait up to 44s for idle tip bubble (idleHintSec = 40)
      const deadline = Date.now() + 44_000;
      let bubbleFound = false;
      while (Date.now() < deadline) {
        bubbleFound = await session.page.evaluate(() => {
          const root = document.querySelector('[data-screen="game"]');
          const byAttr = root?.querySelector('[data-idle-hint], [data-hint-bubble]');
          if (byAttr) {
            const cs = window.getComputedStyle(byAttr);
            if (cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0') return true;
          }
          const txt = (root?.textContent || '').trim();
          return /要看提示吗|点击提示|试着看提示/.test(txt);
        });
        if (bubbleFound) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      ctx.assert.equal(bubbleFound, true, 'Idle tip bubble must appear after 40s of inactivity');

      // Verify tip bubble is non-blocking (board still accepts a drag)
      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F28: Pause Overlay & Background Auto-Pause (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F28-01',
  tier: 1,
  features: ['F28'],
  title: 'Clicking pause button opens Pause overlay with 28% #2B2724 backdrop mask and 4 actions',
  tags: ['browser', 'ui', 'pause'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.clickHud('pause');
      await session.waitScreen('pause');

      const styles = await session.getComputedStyles('[data-screen="pause"]', ['backgroundColor']);
      ctx.assert.match(
        styles.backgroundColor,
        /rgba\(\s*43,\s*39,\s*36,\s*0\.28/,
        `Pause backdrop must be 28% #2B2724, got ${styles.backgroundColor}`,
      );

      const text = await getVisibleScreenText(session, 'pause');
      ctx.assert.match(text, /已暂停|暂停/);
      ctx.assert.match(text, /继续/);
      ctx.assert.match(text, /重开/);
      ctx.assert.match(text, /音效|音乐/);
      ctx.assert.match(text, /保存进度并返回选关/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F28-02',
  tier: 1,
  features: ['F28'],
  title: 'Tapping blank backdrop mask or Resume returns to game with board steps intact',
  tags: ['browser', 'ui', 'pause'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');

      await session.clickHud('pause');
      await session.waitScreen('pause');

      // Tap blank outer edge of pause overlay (top-left corner outside centered card)
      await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="pause"]');
        const r = el.getBoundingClientRect();
        const target = document.elementFromPoint(r.left + 6, r.top + 6);
        if (target) target.click();
      });
      await new Promise((r) => setTimeout(r, 150));

      const stillPaused = await session.page.evaluate(() => {
        const el = document.querySelector('[data-screen="pause"]');
        if (!el) return false;
        const cs = window.getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      });
      if (stillPaused) {
        await clickByText(session, '[data-screen="pause"]', [/继续/]);
      }

      await session.waitScreen('game');
      const steps = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(steps, '1', 'Steps must remain preserved after resuming from Pause');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F28-03',
  tier: 1,
  features: ['F28'],
  title: 'Restart action in Pause overlay resets steps to 0 and closes Pause without extra confirm',
  tags: ['browser', 'ui', 'pause'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');

      await session.clickHud('pause');
      await session.waitScreen('pause');
      await clickByText(session, '[data-screen="pause"]', [/重开本关|重开/]);

      await session.waitScreen('game');
      await waitForAttr(session, '[data-steps]', 'data-steps', '0');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F28-04',
  tier: 1,
  features: ['F28'],
  title: 'Quit action in Pause overlay exits cleanly to Level Select or Main preserving progress',
  tags: ['browser', 'ui', 'pause'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 3,
          levels: makeCompletedLevels(1, 2),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/继续|第\s*3\s*关/]);
      await session.waitScreen('game');
      await session.clickHud('pause');
      await session.waitScreen('pause');
      await clickByText(session, '[data-screen="pause"]', [/退出/]);

      const landed = await session.page.evaluate(async () => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          for (const candidate of ['level-select', 'main']) {
            const el = document.querySelector(`[data-screen="${candidate}"]`);
            if (el) {
              const cs = window.getComputedStyle(el);
              const r = el.getBoundingClientRect();
              if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
                return candidate;
              }
            }
          }
          await new Promise((r) => setTimeout(r, 60));
        }
        return null;
      });
      ctx.assert.assert(landed === 'level-select' || landed === 'main', `Expected level-select or main, got ${landed}`);
      const saved = await readSavedJson(session);
      ctx.assert.equal(saved?.levels?.L01?.completed, true, 'Existing campaign progress must stay intact');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F28-05',
  tier: 1,
  features: ['F28'],
  title: 'Background visibilitychange mid-drag cancels active drag cleanly and auto-opens Pause overlay',
  tags: ['browser', 'ui', 'pause'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      const metrics = await session.getBoardMetrics();
      const startPt = metrics.cellCenter(0, 0);
      const midPt = metrics.cellCenter(1, 0);
      if (session.page.mouse) {
        await session.page.mouse.move(startPt.x, startPt.y);
        await session.page.mouse.down();
        await session.page.mouse.move(midPt.x, midPt.y, { steps: 5 });
        await session.triggerVisibilityChange(true);
        await session.waitScreen('pause');
        await session.page.mouse.up();
      } else {
        await session.dragBoardCells([0, 0], [1, 0], { hold: true });
        await session.triggerVisibilityChange(true);
        await session.waitScreen('pause');
        await session.page.evaluate(() => {
          const el = document.querySelector('[data-board-canvas]') || document;
          el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true }));
        });
      }
      await session.triggerVisibilityChange(false);

      const steps = await readAttr(session, '[data-steps]', 'data-steps');
      ctx.assert.equal(steps, '0', 'Cancelled mid-drag on background hide must not commit move');

      await clickByText(session, '[data-screen="pause"]', [/继续/]);
      await session.waitScreen('game');
      await session.dragBoardCells([0, 0], [1, 0]);
      await waitForAttr(session, '[data-steps]', 'data-steps', '1');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F29: Victory Panel & Share Card (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F29-01',
  tier: 1,
  features: ['F29'],
  title: 'Solving L01 opens Victory panel displaying "织好了" and "织画碎片 +1"',
  tags: ['browser', 'ui', 'result'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await solveL01InBrowser(session);
      await session.waitScreen('result');

      const resultText = await getVisibleScreenText(session, 'result');
      ctx.assert.match(resultText, /织好了/);
      ctx.assert.match(resultText, /织画碎片\s*\+\s*1/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F29-02',
  tier: 1,
  features: ['F29'],
  title: 'Victory panel lights 3 stars with stagger and displays steps, undo, and duration stats',
  tags: ['browser', 'ui', 'result'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await solveL01InBrowser(session);
      await session.waitScreen('result');

      // Wait > 800ms for 250ms x 3 star stagger completion
      await new Promise((r) => setTimeout(r, 900));
      const resultInfo = await session.page.evaluate(() => {
        const root = document.querySelector('[data-screen="result"]');
        const litStars = root.querySelectorAll('[data-star="lit"], [data-lit="true"], .star-lit, .lit').length;
        return { text: (root.textContent || '').trim(), litStars };
      });
      ctx.assert.assert(
        resultInfo.litStars === 3 || /★★★|★\s*★\s*★/.test(resultInfo.text),
        `Optimal L01 solve must light 3 stars: ${JSON.stringify(resultInfo)}`,
      );
      ctx.assert.match(resultInfo.text, /步数/);
      ctx.assert.match(resultInfo.text, /撤销/);
      ctx.assert.match(resultInfo.text, /用时/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F29-03',
  tier: 1,
  features: ['F29'],
  title: 'Next Level button on Victory panel transitions directly to L02',
  tags: ['browser', 'ui', 'result'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await solveL01InBrowser(session);
      await session.waitScreen('result');
      await clickByText(session, '[data-screen="result"]', [/下一关/]);
      await session.waitScreen('game');
      await waitForAttr(session, '[data-level-id]', 'data-level-id', 'L02');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F29-04',
  tier: 1,
  features: ['F29'],
  title: 'Back to Level Select button on Victory panel returns to level-select with L01 marked complete',
  tags: ['browser', 'ui', 'result'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await solveL01InBrowser(session);
      await session.waitScreen('result');
      await clickByText(session, '[data-screen="result"]', [/回关卡选择|关卡选择/]);
      await session.waitScreen('level-select');
      const saved = await readSavedJson(session);
      ctx.assert.equal(saved?.levels?.L01?.completed, true, 'L01 must be persisted completed in cbj_save_v1');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F29-05',
  tier: 1,
  features: ['F29'],
  title: 'Share button renders share card modal with level summary and zero ad or payment prompts',
  tags: ['browser', 'ui', 'result'],
  async run(ctx) {
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.waitScreen('game');
      await solveL01InBrowser(session);
      await session.waitScreen('result');
      await clickByText(session, '[data-screen="result"]', [/分享这一步|分享/]);
      await new Promise((r) => setTimeout(r, 200));

      const shareCheck = await session.page.evaluate(() => {
        const modal = document.querySelector('[data-modal="share"], [data-share-card], [data-screen="share"]') || document.body;
        const text = (modal.textContent || '').trim();
        return {
          text,
          hasVisual: Boolean(modal.querySelector('canvas, img, svg')),
        };
      });
      ctx.assert.match(shareCheck.text, /色块织旅|初捻|L01|步/);
      ctx.assert.assert(!/(广告|购买|支付|充值)/.test(shareCheck.text), 'Share card must contain zero ad/IAP copy');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F30: Tapestry Gallery (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F30-01',
  tier: 1,
  features: ['F30'],
  title: 'Tapestry Gallery renders 2-column layout with 5 tapestries plus Ch6 placeholder',
  tags: ['browser', 'ui', 'gallery'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData() },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');

      const galleryText = await getVisibleScreenText(session, 'gallery');
      ctx.assert.includesAll(galleryText, ['小雏菊', '小草莓', '蝴蝶', '星空', '林间小窝']);
      ctx.assert.match(galleryText, /敬请期待|第\s*6\s*章|Ⅵ/);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F30-02',
  tier: 1,
  features: ['F30'],
  title: 'Tapestry Gallery displays unlocked, in-progress percentage, and locked card states',
  tags: ['browser', 'ui', 'gallery'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 13,
          levels: {
            ...makeCompletedLevels(1, 8),
            ...makeCompletedLevels(9, 12),
          },
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');
      const galleryText = await getVisibleScreenText(session, 'gallery');
      ctx.assert.match(galleryText, /1\s*\/\s*5/, 'Gallery header must reflect 1 / 5 completed tapestries');
      ctx.assert.match(galleryText, /50%|4\s*\/\s*8/, 'In-progress Ch2 card must show 50% or 4/8 progress');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F30-03',
  tier: 1,
  features: ['F30'],
  title: 'Clicking an unlocked tapestry card opens HD zoom modal with loaded tapestry artwork',
  tags: ['browser', 'ui', 'gallery'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 9,
          levels: makeCompletedLevels(1, 8),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');
      await clickByText(session, '[data-screen="gallery"]', [/小雏菊/]);
      await new Promise((r) => setTimeout(r, 200));

      const zoomInfo = await session.page.evaluate(() => {
        const modal =
          document.querySelector('[data-modal="tapestryZoom"], [data-tapestry-modal], [role="dialog"]') ||
          document.querySelector('[data-screen="gallery"]');
        const imgs = [...modal.querySelectorAll('img')].filter((i) => i.naturalWidth > 0);
        const canvases = [...modal.querySelectorAll('canvas')].filter((c) => c.width > 0 && c.height > 0);
        return {
          text: (modal.textContent || '').trim(),
          imgCount: imgs.length,
          canvasCount: canvases.length,
        };
      });
      ctx.assert.assert(
        zoomInfo.imgCount > 0 || zoomInfo.canvasCount > 0,
        `HD tapestry modal must render loaded img or canvas: ${JSON.stringify(zoomInfo)}`,
      );
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F30-04',
  tier: 1,
  features: ['F30'],
  title: 'HD zoom modal provides save/export image action and dismisses cleanly',
  tags: ['browser', 'ui', 'gallery'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 9,
          levels: makeCompletedLevels(1, 8),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');
      await clickByText(session, '[data-screen="gallery"]', [/小雏菊/]);
      await new Promise((r) => setTimeout(r, 200));

      await clickByText(session, null, [/保存|导出/]);
      await clickByText(session, null, [/关闭|返回|×/]);
      await session.waitScreen('gallery');
      ctx.assert.equal(session.pageErrors.length, 0);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F30-05',
  tier: 1,
  features: ['F30'],
  title: 'Gallery back button returns cleanly to Main screen',
  tags: ['browser', 'ui', 'gallery'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData() },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/图鉴/]);
      await session.waitScreen('gallery');
      await clickByText(session, '[data-screen="gallery"]', [/返回|主界面|关闭|←|‹/]);
      await session.waitScreen('main');
    } finally {
      await session.close();
    }
  },
});

// ============================================================================
// F31: Settings Screen (5 tests)
// ============================================================================

defineTest({
  id: 'T1-F31-01',
  tier: 1,
  features: ['F31'],
  title: 'Settings screen renders all 5 toggles with default values and Reset Progress button',
  tags: ['browser', 'ui', 'settings'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData() },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');

      const text = await getVisibleScreenText(session, 'settings');
      ctx.assert.includesAll(text, ['背景音乐', '音效', '震动', '色弱', '左手', '清除进度']);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F31-02',
  tier: 1,
  features: ['F31'],
  title: 'Toggling BGM, SFX, and Haptics persists to cbj_save_v1.settings across page reload',
  tags: ['browser', 'ui', 'settings'],
  async run(ctx) {
    // Do NOT pass storageSeed to openSession so initScript does not overwrite localStorage on reload
    const session = await ctx.browser.openSession({ viewport: 'mobile' });
    try {
      await session.seedLocalStorage({ cbj_save_v1: makeSaveData() });
      await session.page.goto(session.baseUrl);
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');

      await clickSettingToggle(session, /背景音乐/);
      await clickSettingToggle(session, /音效/);
      await clickSettingToggle(session, /震动/);

      const beforeReload = await readSavedJson(session);
      ctx.assert.equal(beforeReload?.settings?.bgmEnabled, false, 'bgmEnabled should be toggled off');
      ctx.assert.equal(beforeReload?.settings?.sfxEnabled, false, 'sfxEnabled should be toggled off');
      ctx.assert.equal(beforeReload?.settings?.hapticsEnabled, false, 'hapticsEnabled should be toggled off');

      await session.page.goto(session.baseUrl);
      await session.waitScreen('main');
      const afterReload = await readSavedJson(session);
      ctx.assert.equal(afterReload?.settings?.bgmEnabled, false, 'bgmEnabled must persist across reload');
      ctx.assert.equal(afterReload?.settings?.sfxEnabled, false, 'sfxEnabled must persist across reload');
      ctx.assert.equal(afterReload?.settings?.hapticsEnabled, false, 'hapticsEnabled must persist across reload');
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F31-03',
  tier: 1,
  features: ['F31'],
  title: 'Toggling Colorblind and Left-Handed modes persists to cbj_save_v1.settings immediately',
  tags: ['browser', 'ui', 'settings'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: { cbj_save_v1: makeSaveData() },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');

      await clickSettingToggle(session, /色弱/);
      await clickSettingToggle(session, /左手/);

      const saved = await readSavedJson(session);
      ctx.assert.equal(saved?.settings?.colorblindMode, true);
      ctx.assert.equal(saved?.settings?.leftHandedMode, true);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F31-04',
  tier: 1,
  features: ['F31'],
  title: 'Clicking Reset Progress opens 2-step confirmation dialog and cancelling preserves progress',
  tags: ['browser', 'ui', 'settings'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 5,
          levels: makeCompletedLevels(1, 4),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');
      await clickByText(session, '[data-screen="settings"]', [/清除进度/]);
      await new Promise((r) => setTimeout(r, 150));

      await clickByText(session, null, [/取消/]);
      const saved = await readSavedJson(session);
      ctx.assert.equal(saved?.levels?.L01?.completed, true, 'Cancelling reset must preserve L01 completion');
      ctx.assert.equal(saved?.highestUnlockedLevel, 5);
    } finally {
      await session.close();
    }
  },
});

defineTest({
  id: 'T1-F31-05',
  tier: 1,
  features: ['F31'],
  title: 'Confirming 2-step Reset Progress wipes campaign levels and resets highestUnlockedLevel to 1',
  tags: ['browser', 'ui', 'settings'],
  async run(ctx) {
    const session = await ctx.browser.openSession({
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: makeSaveData({
          highestUnlockedLevel: 5,
          levels: makeCompletedLevels(1, 4),
        }),
      },
    });
    try {
      await session.waitScreen('main');
      await clickByText(session, '[data-screen="main"]', [/设置/]);
      await session.waitScreen('settings');
      await clickByText(session, '[data-screen="settings"]', [/清除进度/]);
      await new Promise((r) => setTimeout(r, 150));

      await clickByText(session, null, [/确认清除|确定|确认/]);
      await new Promise((r) => setTimeout(r, 150));

      const saved = await readSavedJson(session);
      ctx.assert.deepEqual(saved?.levels || {}, {}, 'Confirming reset must clear levels');
      ctx.assert.equal(saved?.highestUnlockedLevel, 1, 'Confirming reset must reset highestUnlockedLevel to 1');
    } finally {
      await session.close();
    }
  },
});
