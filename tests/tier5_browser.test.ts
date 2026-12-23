import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyMove, createGameState, solveLevel } from '../assets/scripts/core';
import {
  CAMPAIGN_LEVELS,
  DAILY_PUZZLES,
  formatLocalDateKey,
  getLevelById,
  selectDailyPuzzle,
} from '../assets/scripts/levels';
import type { MoveRecord } from '../assets/scripts/core/types';

interface PlaywrightRequestLike {
  url(): string;
}

interface PlaywrightKeyboardMouseLike {
  move(x: number, y: number, opts?: { steps?: number }): Promise<void>;
  down(): Promise<void>;
  up(): Promise<void>;
  click(x: number, y: number): Promise<void>;
}

interface PlaywrightLocatorLike {
  click(): Promise<void>;
}

interface PlaywrightPageLike {
  on(event: 'request', fn: (req: PlaywrightRequestLike) => void): void;
  off?(event: 'request', fn: (req: PlaywrightRequestLike) => void): void;
  addInitScript(script: string): Promise<void>;
  goto(url: string, opts?: { waitUntil?: string }): Promise<unknown>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  evaluate<T = unknown>(fnOrCode: string | ((arg?: unknown) => T), arg?: unknown): Promise<T>;
  locator(selector: string): PlaywrightLocatorLike;
  click(selector: string): Promise<void>;
  mouse: PlaywrightKeyboardMouseLike;
  _dispatchTouchEvent?: (evt: {
    type: string;
    touchPoints: Array<{ x: number; y: number; id: number }>;
  }) => Promise<void>;
}

interface BrowserSessionLike {
  page: PlaywrightPageLike;
  baseUrl: string;
  consoleErrors: string[];
  pageErrors: string[];
  waitScreen(name: string, timeoutMs?: number): Promise<void>;
  clickHud(btn: 'pause' | 'undo' | 'hint' | 'reset'): Promise<void>;
  getBoardMetrics(): Promise<{
    rect: { x: number; y: number; width: number; height: number };
    cols: number;
    rows: number;
    cellWidth: number;
    cellHeight: number;
    cellCenter(col: number, row: number): { x: number; y: number };
  }>;
  dragBoardCells(
    fromCell: readonly [number, number],
    toCell: readonly [number, number],
    opts?: { steps?: number; stepDelayMs?: number; hold?: boolean }
  ): Promise<unknown>;
  triggerVisibilityChange(hidden?: boolean): Promise<void>;
  close(): Promise<void>;
}

interface BrowserDriverLike {
  openSession(opts?: {
    url?: string;
    port?: number;
    viewport?: 'mobile' | '9:16' | 'design' | 'short';
    storageSeed?: Record<string, unknown>;
    dateMock?: string | number;
  }): Promise<BrowserSessionLike>;
  closeAll(): Promise<void>;
}

async function loadBrowserDriver(): Promise<BrowserDriverLike> {
  const proc = (
    globalThis as unknown as {
      process: { cwd(): string; getBuiltinModule(id: string): unknown };
    }
  ).process;
  const pathMod = proc.getBuiltinModule('node:path') as {
    resolve(...parts: string[]): string;
  };
  const urlMod = proc.getBuiltinModule('node:url') as {
    pathToFileURL(p: string): { href: string };
  };
  const driverUrl = urlMod.pathToFileURL(
    pathMod.resolve(proc.cwd(), 'e2e/helpers/browser_driver.mjs')
  ).href;
  const mod = (await import(/* @vite-ignore */ driverUrl)) as {
    createBrowserDriver: (opts?: { port?: number }) => BrowserDriverLike;
  };
  return mod.createBrowserDriver({ port: 0 });
}

function findDateKeyForDailyLevel(targetId: string): string {
  for (let day = 1; day <= DAILY_PUZZLES.length + 5; day++) {
    const key = `2026-12-${String(day).padStart(2, '0')}`;
    if (selectDailyPuzzle(key).id === targetId) {
      return key;
    }
  }
  throw new Error(`Unable to find date key mapping to daily level ${targetId}`);
}

function sleep(ms: number): Promise<void> {
  const st = (
    globalThis as unknown as {
      setTimeout(fn: () => void, ms: number): unknown;
    }
  ).setTimeout;
  return new Promise((resolve) => st(resolve, ms));
}

describe('Tier 5 White-Box Browser Regression & Stress Suite (B1, B3, B5, B8, C5-C7, G1)', () => {
  let driver: BrowserDriverLike;
  let anchorSession: BrowserSessionLike;
  let sharedUrl: string;

  beforeAll(async () => {
    driver = await loadBrowserDriver();
    anchorSession = await driver.openSession({
      port: 0,
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: {
          version: 1,
          hasSeenIntro: true,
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
          },
          activeLevel: null,
        },
      },
    });
    sharedUrl = anchorSession.baseUrl;
    await anchorSession.waitScreen('main');
  }, 45_000);

  afterAll(async () => {
    if (driver) {
      await driver.closeAll();
    }
  }, 30_000);

  it('B1: D14 partner-only linked placement triggers sfx_place.m4a and 20ms vibrate', async () => {
    const d14 = getLevelById('D14')!;
    const solved = solveLevel(d14, { maxDepth: 25, timeoutMs: 5000 });
    expect(solved.solvable).toBe(true);

    // Locate the partner-only placement move in D14
    let simState = createGameState(d14);
    const cellByBlock = new Map<string, [number, number]>();
    for (const b of d14.blocks) {
      cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
    }
    const replayMoves: Array<{
      from: [number, number];
      to: [number, number];
      isPartnerOnly: boolean;
    }> = [];

    for (const m of solved.solutionMoves) {
      const from = cellByBlock.get(m.blockId)!;
      const applied = applyMove(simState, m.blockId, m.to);
      simState = applied.state;
      for (const b of simState.blocks) {
        cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
      }
      const rec: MoveRecord | undefined = applied.moveRecord;
      const isPartnerOnly =
        Boolean(rec) &&
        !rec?.placed &&
        Boolean(rec?.linkedWith?.some((lw) => Boolean(lw.placed)));
      replayMoves.push({ from, to: [m.to[0], m.to[1]], isPartnerOnly });
      if (isPartnerOnly) break;
    }

    expect(replayMoves.some((m) => m.isPartnerOnly)).toBe(true);

    const dateKey = findDateKeyForDailyLevel('D14');
    const session = await driver.openSession({
      url: sharedUrl,
      viewport: 'mobile',
      dateMock: `${dateKey}T12:00:00`,
      storageSeed: {
        cbj_save_v1: {
          version: 1,
          hasSeenIntro: true,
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
          },
          activeLevel: null,
        },
      },
    });

    try {
      await session.page.addInitScript(`(() => {
        window.__vibrateCalls = [];
        Object.defineProperty(navigator, 'vibrate', {
          configurable: true,
          value: (pattern) => { window.__vibrateCalls.push(pattern); return true; },
        });
      })();`);
      await session.page.goto(sharedUrl, { waitUntil: 'domcontentloaded' });
      await session.waitScreen('main');

      const audioRequests: string[] = [];
      session.page.on('request', (req) => {
        const u = req.url();
        if (u.includes('/audio/')) audioRequests.push(u);
      });

      await session.page.click('[data-main-btn="daily"]');
      await session.waitScreen('game');
      const levelId = await session.page.evaluate(
        'document.querySelector(\'[data-screen="game"]\')?.getAttribute("data-level-id")'
      );
      expect(levelId).toBe('D14');

      for (const step of replayMoves) {
        if (step.isPartnerOnly) {
          audioRequests.length = 0;
          await session.page.evaluate('window.__vibrateCalls = []');
        }
        await session.dragBoardCells(step.from, step.to, { steps: 10, stepDelayMs: 12 });
        await sleep(80);
      }

      const placedAfter = await session.page.evaluate(
        'Number(document.querySelector(\'[data-screen="game"]\')?.getAttribute("data-placed-count") ?? 0)'
      );
      const vibrateCalls = await session.page.evaluate<number[]>('window.__vibrateCalls');

      expect(placedAfter).toBeGreaterThanOrEqual(1);
      expect(audioRequests.some((u) => u.includes('sfx_place.m4a'))).toBe(true);
      expect(vibrateCalls).toContain(20);
      expect(session.consoleErrors).toEqual([]);
      expect(session.pageErrors).toEqual([]);
    } finally {
      await session.close();
    }
  }, 45_000);

  it('B3: L01 win immediately followed by reset stays on game screen with steps=0 after 350ms', async () => {
    const l01 = getLevelById('L01')!;
    const solved = solveLevel(l01, { maxDepth: 10, timeoutMs: 2000 });
    expect(solved.solvable).toBe(true);

    let sim = createGameState(l01);
    const cellByBlock = new Map<string, [number, number]>();
    for (const b of l01.blocks) {
      cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
    }
    const moves: Array<{ from: [number, number]; to: [number, number] }> = [];
    for (const m of solved.solutionMoves) {
      moves.push({ from: cellByBlock.get(m.blockId)!, to: [m.to[0], m.to[1]] });
      sim = applyMove(sim, m.blockId, m.to).state;
      for (const b of sim.blocks) {
        cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
      }
    }

    const session = await driver.openSession({
      url: sharedUrl,
      viewport: 'mobile',
    });

    try {
      await session.waitScreen('game');
      for (const m of moves) {
        await session.dragBoardCells(m.from, m.to, { steps: 8, stepDelayMs: 8 });
      }
      // Click reset immediately within the 220ms win transition window
      await session.clickHud('reset');

      const immediate = await session.page.evaluate<{ screen: string | null; steps: string | null }>(
        '({ screen: document.querySelector(".screen.active")?.getAttribute("data-screen") ?? null, steps: document.querySelector("[data-steps-display]")?.getAttribute("data-steps") ?? null })'
      );
      expect(immediate.screen).toBe('game');
      expect(immediate.steps).toBe('0');

      await sleep(350);

      const afterDelay = await session.page.evaluate<{ screen: string | null; steps: string | null }>(
        '({ screen: document.querySelector(".screen.active")?.getAttribute("data-screen") ?? null, steps: document.querySelector("[data-steps-display]")?.getAttribute("data-steps") ?? null })'
      );
      expect(afterDelay.screen).toBe('game');
      expect(afterDelay.steps).toBe('0');
      expect(session.consoleErrors).toEqual([]);
      expect(session.pageErrors).toEqual([]);
    } finally {
      await session.close();
    }
  }, 45_000);

  it('G1: L09 win -> pause within <220ms -> wait 350ms -> resume opens result ("织好了") without soft-lock', async () => {
    const l09 = getLevelById('L09')!;
    const solved = solveLevel(l09, { maxDepth: 10, timeoutMs: 2000 });
    expect(solved.solvable).toBe(true);

    let sim = createGameState(l09);
    const cellByBlock = new Map<string, [number, number]>();
    for (const b of l09.blocks) {
      cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
    }
    const moves: Array<{ from: [number, number]; to: [number, number] }> = [];
    for (const m of solved.solutionMoves) {
      moves.push({ from: cellByBlock.get(m.blockId)!, to: [m.to[0], m.to[1]] });
      sim = applyMove(sim, m.blockId, m.to).state;
      for (const b of sim.blocks) {
        cellByBlock.set(b.id, [b.cell[0], b.cell[1]]);
      }
    }

    const runWinPauseResume = async (mode: 'button' | 'visibility'): Promise<void> => {
      const session = await driver.openSession({
        url: sharedUrl,
        viewport: 'mobile',
        storageSeed: {
          cbj_save_v1: {
            version: 1,
            hasSeenIntro: true,
            highestUnlockedLevel: 9,
            levels: {
              L01: { completed: true, bestStars: 3, bestSteps: 2 },
              L08: { completed: true, bestStars: 3, bestSteps: 4 },
            },
            dailyCompletedDates: [],
            tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
            settings: {
              bgmEnabled: true,
              sfxEnabled: true,
              hapticsEnabled: true,
              colorblindMode: false,
              leftHandedMode: false,
            },
            activeLevel: null,
          },
        },
      });

      try {
        await session.waitScreen('main');
        await session.page.click('[data-main-btn="level-select"]');
        await session.waitScreen('level-select');
        await session.page.click('[data-chapter-capsule="2"]');
        await session.page.click('[data-level-node="L09"]');
        await session.waitScreen('game');

        for (const m of moves) {
          await session.dragBoardCells(m.from, m.to, { steps: 8, stepDelayMs: 6 });
        }

        // Trigger pause immediately within the 220ms win transition window
        if (mode === 'button') {
          await session.clickHud('pause');
        } else {
          await session.triggerVisibilityChange(true);
        }
        await session.waitScreen('pause');

        // Result must NOT open while paused even after waiting past 220ms
        await sleep(350);
        const whilePaused = await session.page.evaluate<{
          pauseActive: boolean;
          resultActive: boolean;
        }>(
          '({ pauseActive: Boolean(document.querySelector(\'[data-screen="pause"].active\')), resultActive: Boolean(document.querySelector(\'[data-screen="result"].active\')) })'
        );
        expect(whilePaused.pauseActive).toBe(true);
        expect(whilePaused.resultActive).toBe(false);

        // Resuming from pause on a won board must transition directly to Result ("织好了")
        await session.page.click('[data-pause-btn="resume"]');
        await session.waitScreen('result');

        const resultState = await session.page.evaluate<{
          resultActive: boolean;
          resultText: string;
          stars: string | null;
        }>(
          '({ resultActive: Boolean(document.querySelector(\'[data-screen="result"].active\')), resultText: document.querySelector(\'[data-screen="result"]\')?.textContent ?? "", stars: document.querySelector(\'[data-screen="result"]\')?.getAttribute("data-stars") ?? null })'
        );
        expect(resultState.resultActive).toBe(true);
        expect(resultState.resultText).toContain('织好了');
        expect(resultState.stars).toBe('3');
        expect(session.consoleErrors).toEqual([]);
        expect(session.pageErrors).toEqual([]);
      } finally {
        await session.close();
      }
    };

    await runWinPauseResume('button');
    await runWinPauseResume('visibility');
  }, 60_000);

  it('B5 & B8: locked level node L02 triggers shake + reject SFX on click and capsule height >= 44px', async () => {
    const audioRequests: string[] = [];
    const onReq = (req: PlaywrightRequestLike) => {
      const u = req.url();
      if (u.includes('/audio/')) audioRequests.push(u);
    };
    anchorSession.page.on('request', onReq);

    try {
      await anchorSession.page.click('[data-main-btn="level-select"]');
      await anchorSession.waitScreen('level-select');

      const l02State = await anchorSession.page.evaluate<{
        disabled: boolean;
        ariaDisabled: string | null;
        capsuleHeight: number;
        centerX: number;
        centerY: number;
      }>(`(() => {
        const l02 = document.querySelector('[data-level-node="L02"]');
        const cap2 = document.querySelector('[data-chapter-capsule="2"]');
        const r = l02 ? l02.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
        return {
          disabled: Boolean(l02 && l02.disabled),
          ariaDisabled: l02 ? l02.getAttribute('aria-disabled') : null,
          capsuleHeight: cap2 ? cap2.getBoundingClientRect().height : 0,
          centerX: r.left + r.width / 2,
          centerY: r.top + r.height / 2,
        };
      })()`);

      expect(l02State.disabled).toBe(false);
      expect(l02State.ariaDisabled).toBe('true');
      expect(l02State.capsuleHeight).toBeGreaterThanOrEqual(44);

      audioRequests.length = 0;
      await anchorSession.page.mouse.click(l02State.centerX, l02State.centerY);
      await sleep(60);

      const hasShake = await anchorSession.page.evaluate<boolean>(
        'Boolean(document.querySelector(\'[data-level-node="L02"]\')?.classList.contains("shake"))'
      );
      expect(hasShake).toBe(true);
      expect(audioRequests.some((u) => u.includes('sfx_reject.m4a'))).toBe(true);
      expect(anchorSession.consoleErrors).toEqual([]);
      expect(anchorSession.pageErrors).toEqual([]);
    } finally {
      anchorSession.page.off?.('request', onReq);
    }
  }, 30_000);

  it('C5: L04 hint 400ms cooldown + rapid drag -> hint -> undo -> reset -> undo stress', async () => {
    const session = await driver.openSession({
      url: sharedUrl,
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: {
          version: 1,
          hasSeenIntro: true,
          highestUnlockedLevel: 4,
          levels: {
            L01: { completed: true, bestStars: 3, bestSteps: 2 },
            L02: { completed: true, bestStars: 3, bestSteps: 2 },
            L03: { completed: true, bestStars: 3, bestSteps: 3 },
          },
          dailyCompletedDates: [],
          tutorialsSeen: { L01: true, L02: true, L04: true },
          settings: {
            bgmEnabled: true,
            sfxEnabled: true,
            hapticsEnabled: true,
            colorblindMode: false,
            leftHandedMode: false,
          },
          activeLevel: null,
        },
      },
    });

    try {
      await session.waitScreen('main');
      await session.page.click('[data-main-btn="level-select"]');
      await session.waitScreen('level-select');
      await session.page.click('[data-level-node="L04"]');
      await session.waitScreen('game');

      // Double-click hint within 80ms (< 400ms cooldown)
      await session.clickHud('hint');
      await sleep(80);
      await session.clickHud('hint');

      const duringCooldown = await session.page.evaluate<{
        count: string | null;
        cooldown: string | null;
      }>(
        '({ count: document.querySelector(\'[data-screen="game"]\')?.getAttribute("data-hint-count") ?? null, cooldown: document.querySelector(\'[data-hud-btn="hint"]\')?.getAttribute("data-cooldown") ?? null })'
      );
      expect(duringCooldown.count).toBe('1');
      expect(duringCooldown.cooldown).toBe('true');

      await sleep(420);
      await session.clickHud('hint');
      const afterCooldown = await session.page.evaluate<string | null>(
        'document.querySelector(\'[data-screen="game"]\')?.getAttribute("data-hint-count") ?? null'
      );
      expect(afterCooldown).toBe('2');

      // Rapid drag -> hint -> undo -> reset -> undo
      await session.dragBoardCells([3, 1], [3, 0], { steps: 6, stepDelayMs: 6 });
      await session.clickHud('hint');
      await session.clickHud('undo');
      await session.clickHud('reset');
      await session.clickHud('undo');

      const finalHud = await session.page.evaluate<{
        steps: string | null;
        knots: string | null;
      }>(
        '({ steps: document.querySelector("[data-steps-display]")?.getAttribute("data-steps") ?? null, knots: document.querySelector(\'[data-screen="game"]\')?.getAttribute("data-knot-count") ?? null })'
      );
      expect(finalHud.steps).toBe('0');
      expect(finalHud.knots).toBe('2');
      expect(session.consoleErrors).toEqual([]);
      expect(session.pageErrors).toEqual([]);
    } finally {
      await session.close();
    }
  }, 45_000);

  it('C6: L09 multi-touch + touchcancel, visibilitychange auto-pause, and responsive resize', async () => {
    const session = await driver.openSession({
      url: sharedUrl,
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: {
          version: 1,
          hasSeenIntro: true,
          highestUnlockedLevel: 9,
          levels: {
            L01: { completed: true, bestStars: 3, bestSteps: 2 },
            L08: { completed: true, bestStars: 3, bestSteps: 4 },
          },
          dailyCompletedDates: [],
          tutorialsSeen: { L01: true, L02: true, L04: true, L09: true },
          settings: {
            bgmEnabled: true,
            sfxEnabled: true,
            hapticsEnabled: true,
            colorblindMode: false,
            leftHandedMode: false,
          },
          activeLevel: null,
        },
      },
    });

    try {
      await session.waitScreen('main');
      await session.page.click('[data-main-btn="level-select"]');
      await session.waitScreen('level-select');
      await session.page.click('[data-chapter-capsule="2"]');
      await session.page.click('[data-level-node="L09"]');
      await session.waitScreen('game');

      const metrics = await session.getBoardMetrics();
      const b0 = metrics.cellCenter(0, 1);
      const b1 = metrics.cellCenter(1, 1);

      // Synthetic touch drag + second-finger touchstart + touchcancel
      await session.page.evaluate(
        `(() => {
          const canvas = document.querySelector('[data-board-canvas]');
          if (!canvas) throw new Error('Missing canvas');
          const mkTouch = (id, x, y) => new Touch({ identifier: id, target: canvas, clientX: x, clientY: y, pageX: x, pageY: y });
          const t0 = mkTouch(1, ${b0.x}, ${b0.y});
          const t1 = mkTouch(2, ${b1.x}, ${b1.y});
          canvas.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t0], targetTouches: [t0], changedTouches: [t0] }));
          canvas.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t0, t1], targetTouches: [t0, t1], changedTouches: [t1] }));
          canvas.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t0, t1] }));
        })()`
      );

      const stepsAfterCancel = await session.page.evaluate<string | null>(
        'document.querySelector("[data-steps-display]")?.getAttribute("data-steps") ?? null'
      );
      expect(stepsAfterCancel).toBe('0');

      // Active mouse drag + visibilitychange(hidden=true) -> auto-pause
      await session.page.mouse.move(b0.x, b0.y);
      await session.page.mouse.down();
      await session.page.mouse.move(b1.x, b1.y, { steps: 4 });
      await session.triggerVisibilityChange(true);
      await session.page.mouse.up();

      await session.waitScreen('pause');
      const stepsOnPause = await session.page.evaluate<string | null>(
        'document.querySelector("[data-steps-display]")?.getAttribute("data-steps") ?? null'
      );
      expect(stepsOnPause).toBe('0');

      await session.page.click('[data-pause-btn="resume"]');
      await session.waitScreen('game');

      for (const vp of [
        { width: 360, height: 640 },
        { width: 390, height: 844 },
        { width: 750, height: 1334 },
      ]) {
        await session.page.setViewportSize(vp);
        await sleep(60);
        const layout = await session.page.evaluate<{
          overflow: boolean;
          boardW: number;
          boardH: number;
        }>(
          '(() => { const c = document.querySelector("[data-board-canvas]"); const r = c ? c.getBoundingClientRect() : { width: 0, height: 0 }; return { overflow: document.documentElement.scrollWidth > window.innerWidth + 1, boardW: r.width, boardH: r.height }; })()'
        );
        expect(layout.overflow).toBe(false);
        expect(layout.boardW).toBeGreaterThanOrEqual(220);
        expect(layout.boardH).toBeGreaterThanOrEqual(220);
      }

      expect(session.consoleErrors).toEqual([]);
      expect(session.pageErrors).toEqual([]);
    } finally {
      await session.close();
    }
  }, 45_000);

  it('C7: recovers cleanly from 5 corrupt localStorage payloads and caps footer at 120/120 stars', async () => {
    const corruptPayloads: Array<string | Record<string, unknown>> = [
      '{not-json',
      '[]',
      '123',
      {
        version: 1,
        hasSeenIntro: true,
        highestUnlockedLevel: 3,
        levels: {},
        dailyCompletedDates: [],
        tutorialsSeen: {},
        settings: {},
        activeLevel: { levelId: 'NON_EXISTENT', blocks: 'corrupt', slots: null },
      },
      {
        version: 1,
        hasSeenIntro: true,
        highestUnlockedLevel: 999,
        levels: {},
        dailyCompletedDates: [],
        tutorialsSeen: {},
        settings: {},
        activeLevel: null,
      },
    ];

    for (const payload of corruptPayloads) {
      const s = await driver.openSession({
        url: sharedUrl,
        viewport: 'mobile',
        storageSeed: { cbj_save_v1: payload },
      });
      try {
        await sleep(120);
        const activeScreen = await s.page.evaluate<string | null>(
          'document.querySelector(".screen.active")?.getAttribute("data-screen") ?? null'
        );
        expect(activeScreen === 'game' || activeScreen === 'main').toBe(true);
        expect(s.consoleErrors).toEqual([]);
        expect(s.pageErrors).toEqual([]);
      } finally {
        await s.close();
      }
    }

    // 40x 3★ + daily completed today -> 120 / 120 and daily-dot hidden
    const fullLevels: Record<string, { completed: boolean; bestStars: number; bestSteps: number }> = {};
    for (const lvl of CAMPAIGN_LEVELS) {
      fullLevels[lvl.id] = { completed: true, bestStars: 3, bestSteps: lvl.par };
    }
    const todayKey = formatLocalDateKey(new Date());
    const fullSession = await driver.openSession({
      url: sharedUrl,
      viewport: 'mobile',
      storageSeed: {
        cbj_save_v1: {
          version: 1,
          hasSeenIntro: true,
          highestUnlockedLevel: 40,
          levels: fullLevels,
          dailyCompletedDates: [todayKey],
          tutorialsSeen: {},
          settings: {
            bgmEnabled: true,
            sfxEnabled: true,
            hapticsEnabled: true,
            colorblindMode: false,
            leftHandedMode: false,
          },
          activeLevel: null,
        },
      },
    });
    try {
      await fullSession.waitScreen('main');
      const mainInfo = await fullSession.page.evaluate<{
        footer: string;
        dotVisible: string | null;
      }>(
        '({ footer: document.querySelector("[data-main-footer]")?.textContent ?? "", dotVisible: document.querySelector("[data-daily-dot]")?.getAttribute("data-visible") ?? null })'
      );
      expect(mainInfo.footer).toContain('120 / 120');
      expect(mainInfo.footer).toContain('5 / 5');
      expect(mainInfo.dotVisible).toBe('false');
      expect(fullSession.consoleErrors).toEqual([]);
      expect(fullSession.pageErrors).toEqual([]);
    } finally {
      await fullSession.close();
    }
  }, 60_000);
});
