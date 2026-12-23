import {
  createTelemetryQueue,
} from '../assets/scripts/core/state';
import {
  createDefaultSaveData,
  loadSaveData,
  restoreGameStateFromSnapshot,
  saveSaveData,
  SaveStorage,
  snapshotGameState,
} from '../assets/scripts/core/storage';
import type {
  GameState,
  LevelFile,
  SaveData,
  SettingsData,
  TelemetryEvent,
} from '../assets/scripts/core/types';
import {
  CHAPTERS,
  formatLocalDateKey,
  getChapterById,
  getChapterLevels,
  getChapterShardProgress,
  getLevelById,
  selectDailyPuzzle,
} from '../assets/scripts/levels/index';
import { MOTION, PALETTE } from '../assets/scripts/theme/tokens';
import { PreviewAudioController } from './audio';
import { PreviewBoardController, renderBoardSnapshotToContext } from './board';

type ScreenName =
  | 'startup'
  | 'main'
  | 'level-select'
  | 'game'
  | 'pause'
  | 'result'
  | 'gallery'
  | 'settings';

type WinResult = {
  state: GameState;
  stars: 1 | 2 | 3;
  durationMs: number;
  reward: 'new' | 'replay' | 'daily';
  dailyAlreadyCompleted: boolean;
};

declare global {
  interface Window {
    __cbjTelemetry?: TelemetryEvent[];
    __getCbjTelemetry?: () => TelemetryEvent[];
  }
}

const storage = new SaveStorage();
let saveData: SaveData = loadSaveData(storage.getBackend());
const telemetry = createTelemetryQueue(200);

function emitTelemetry(ev: TelemetryEvent): void {
  telemetry.push(ev);
  window.__cbjTelemetry = telemetry.getEvents();
}

window.__cbjTelemetry = telemetry.getEvents();
window.__getCbjTelemetry = () => telemetry.getEvents();

function mustEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return el;
}

function setButtonLabel(button: HTMLButtonElement, label: string): void {
  const labelEl = button.querySelector('[data-button-label]') ?? button;
  labelEl.textContent = label;
}

const bgmAudioEl = mustEl<HTMLAudioElement>('[data-bgm-audio]');
const audio = new PreviewAudioController(bgmAudioEl);

const screens: Record<ScreenName, HTMLElement> = {
  startup: mustEl<HTMLElement>('[data-screen="startup"]'),
  main: mustEl<HTMLElement>('[data-screen="main"]'),
  'level-select': mustEl<HTMLElement>('[data-screen="level-select"]'),
  game: mustEl<HTMLElement>('[data-screen="game"]'),
  pause: mustEl<HTMLElement>('[data-screen="pause"]'),
  result: mustEl<HTMLElement>('[data-screen="result"]'),
  gallery: mustEl<HTMLElement>('[data-screen="gallery"]'),
  settings: mustEl<HTMLElement>('[data-screen="settings"]'),
};

const boardStageEl = mustEl<HTMLElement>('[data-board-stage]');
const boardCanvasEl = mustEl<HTMLCanvasElement>('[data-board-canvas]');
const hintBtnEl = mustEl<HTMLButtonElement>('[data-hud-btn="hint"]');
const tutorialBoxEl = mustEl<HTMLElement>('[data-tutorial-box]');
const tutorialFingerEl = mustEl<HTMLImageElement>('[data-tutorial-finger]');
const tutorialCaptionEl = mustEl<HTMLElement>('[data-tutorial-caption]');
const idleBubbleEl = mustEl<HTMLElement>('[data-idle-bubble]');

const shareModalEl = mustEl<HTMLElement>('[data-modal="share"]');
const shareCanvasEl = mustEl<HTMLCanvasElement>('[data-share-canvas]');
const tapestryZoomModalEl = mustEl<HTMLElement>('[data-modal="tapestryZoom"]');
const resetConfirmModalEl = mustEl<HTMLElement>('[data-modal="resetConfirm"]');

let currentScreen: ScreenName = 'startup';
let activeChapterId = 1;
let currentLevel: LevelFile = getLevelById('L01')!;
let isCurrentDaily = false;
let hintCount = 0;
let hintCooldownTimer: number | null = null;
let idleTimer40: number | null = null;
let stuckTimer300: number | null = null;
let winTransitionTimer: number | null = null;
let pendingWinResult: WinResult | null = null;
const resultStarTimers: number[] = [];
let currentZoomTapestry: { id: string; chapterId: number; name: string; imgUrl: string } | null = null;

function persistSave(): void {
  saveSaveData(storage.getBackend(), saveData);
}

function showScreen(name: ScreenName, keepGameUnderPause = false): void {
  currentScreen = name;
  for (const key of Object.keys(screens) as ScreenName[]) {
    const el = screens[key];
    const shouldShow =
      key === name || (name === 'pause' && keepGameUnderPause && key === 'game');
    el.classList.toggle('active', shouldShow);
    el.inert = key !== name;
  }
}

function clearIdleTimers(): void {
  if (idleTimer40 !== null) {
    window.clearTimeout(idleTimer40);
    idleTimer40 = null;
  }
  if (stuckTimer300 !== null) {
    window.clearTimeout(stuckTimer300);
    stuckTimer300 = null;
  }
  idleBubbleEl.style.display = 'none';
  idleBubbleEl.removeAttribute('data-stuck-hint');
}

function scheduleIdleTimers(): void {
  clearIdleTimers();
  if (currentScreen !== 'game') return;

  idleTimer40 = window.setTimeout(() => {
    if (currentScreen !== 'game') return;
    const st = board.state;
    const knots = st ? st.knots.length : 0;
    idleBubbleEl.textContent =
      knots > 0
        ? `还有 ${knots} 处交叉：试试点击提示（不消耗步数）`
        : '点击提示可看下一步（不消耗步数）';
    idleBubbleEl.removeAttribute('data-stuck-hint');
    idleBubbleEl.style.display = 'block';
  }, MOTION.idleHintSec * 1000);

  stuckTimer300 = window.setTimeout(() => {
    if (currentScreen !== 'game') return;
    idleBubbleEl.textContent = '要看提示吗？（点击可看下一步，不消耗步数）';
    idleBubbleEl.setAttribute('data-stuck-hint', 'true');
    idleBubbleEl.style.display = 'block';
  }, MOTION.stuckHintSec * 1000);
}

function clearWinAndStarTimers(): void {
  if (winTransitionTimer !== null) {
    window.clearTimeout(winTransitionTimer);
    winTransitionTimer = null;
  }
  while (resultStarTimers.length > 0) {
    const t = resultStarTimers.pop()!;
    window.clearTimeout(t);
  }
}

function getTapestryImagePath(chapterId: number, tapestryId: string): string {
  return `/assets/gallery/tapestries/tapestry_ch${chapterId}_${tapestryId}.png`;
}

function getTotalStars(): number {
  let total = 0;
  for (const ch of CHAPTERS) {
    for (const lid of ch.levelIds) {
      const rec = saveData.levels[lid];
      if (rec && typeof rec.bestStars === 'number') {
        total += rec.bestStars;
      }
    }
  }
  return total;
}

function getCompletedTapestriesCount(): number {
  let count = 0;
  for (const ch of CHAPTERS) {
    if (getChapterShardProgress(ch.id, saveData.levels).completed) {
      count++;
    }
  }
  return count;
}

function getHighestUnlockedChapter(): number {
  const lvlNum = Math.max(1, Math.min(40, saveData.highestUnlockedLevel));
  for (const ch of CHAPTERS) {
    const firstIdx = Number(ch.levelIds[0].slice(1));
    const lastIdx = Number(ch.levelIds[ch.levelIds.length - 1].slice(1));
    if (lvlNum >= firstIdx && lvlNum <= lastIdx) {
      return ch.id;
    }
  }
  return 1;
}

function isChapterUnlocked(chapterId: number): boolean {
  const ch = getChapterById(chapterId);
  if (!ch) return false;
  const firstIdx = Number(ch.levelIds[0].slice(1));
  return saveData.highestUnlockedLevel >= firstIdx;
}

function getCampaignTargetLevel(): LevelFile {
  const index = Math.min(40, Math.max(1, saveData.highestUnlockedLevel));
  return getLevelById(`L${String(index).padStart(2, '0')}`) ?? getLevelById('L01')!;
}

function getResumableLevel() {
  const snapshot = saveData.activeLevel;
  if (!snapshot) return null;
  const level = getLevelById(snapshot.levelId);
  if (!level || (snapshot.isDaily && level.id !== selectDailyPuzzle().id)) return null;
  return { level, snapshot };
}

function getCurrentCampaignChapter(): number {
  const active = getResumableLevel();
  return active && !active.snapshot.isDaily && isChapterUnlocked(active.level.chapter)
    ? active.level.chapter
    : getHighestUnlockedChapter();
}

function resumeSavedLevel(active: NonNullable<ReturnType<typeof getResumableLevel>>): void {
  enterGameLevel(active.level, {
    isDaily: active.snapshot.isDaily,
    restoredState: restoreGameStateFromSnapshot(active.level, active.snapshot),
  });
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function applyA11yAttributes(): void {
  const cb = saveData.settings.colorblindMode;
  const lh = saveData.settings.leftHandedMode;
  document.documentElement.setAttribute('data-colorblind', String(cb));
  document.documentElement.setAttribute('data-left-handed', String(lh));
  screens.game.setAttribute('data-colorblind', String(cb));
  screens.game.setAttribute('data-left-handed', String(lh));
  screens.game.classList.toggle('colorblind', cb);
  screens.game.classList.toggle('left-handed', lh);
  board.setColorblindMode(cb);
}

// --- Board Controller ---
const board = new PreviewBoardController(boardCanvasEl, audio, {
  onUserInteraction: () => {
    scheduleIdleTimers();
  },
  onStateChanged: (state) => {
    updateGameHud(state);
    updateTutorialOverlay(state);
  },
  onMoveCommitted: (state) => {
    if (state.level.tutorial === 'L01' && !saveData.tutorialsSeen.L01) {
      saveData.tutorialsSeen.L01 = true;
    }
    if (state.level.tutorial === 'L04' && !saveData.tutorialsSeen.L04) {
      saveData.tutorialsSeen.L04 = true;
    }
    if (state.level.tutorial === 'L09' && !saveData.tutorialsSeen.L09 && state.slots.some((s) => s.filled)) {
      saveData.tutorialsSeen.L09 = true;
    }
    if (!state.won) {
      saveData.activeLevel = snapshotGameState(state, isCurrentDaily, Date.now());
      persistSave();
    }
    scheduleIdleTimers();
  },
  onKnotCreated: (state) => {
    emitTelemetry({
      type: 'knot_created',
      timestamp: Date.now(),
      levelId: state.level.id,
      knotCount: state.knots.length,
    });
  },
  onHintUsed: (move) => {
    hintCount++;
    screens.game.setAttribute('data-hint-count', String(hintCount));
    screens.game.setAttribute('data-hint-active', 'true');
    screens.game.setAttribute('data-hint-block', move.blockId);
    hintBtnEl.setAttribute('data-cooldown', 'true');
    if (hintCooldownTimer !== null) {
      window.clearTimeout(hintCooldownTimer);
    }
    hintCooldownTimer = window.setTimeout(() => {
      hintBtnEl.setAttribute('data-cooldown', 'false');
      hintCooldownTimer = null;
    }, MOTION.hintCooldownSec * 1000);

    emitTelemetry({
      type: 'hint_click',
      timestamp: Date.now(),
      levelId: currentLevel.id,
      steps: board.state?.steps ?? 0,
    });
  },
  onLevelWon: (state, stars, durationMs) => {
    clearIdleTimers();
    handleLevelVictory(state, stars, durationMs);
  },
});

function updateGameHud(state: GameState): void {
  const placedCount = state.slots.filter((s) => s.filled).length;
  screens.game.setAttribute('data-level-id', state.level.id);
  screens.game.setAttribute('data-placed-count', String(placedCount));
  screens.game.setAttribute('data-knot-count', String(state.knots.length));

  mustEl<HTMLElement>('[data-game-level-title]').textContent = `${state.level.id} · ${state.level.name}`;
  const ch = getChapterById(state.level.chapter);
  mustEl<HTMLElement>('[data-game-chapter-label]').textContent = isCurrentDaily
    ? '每日谜题'
    : ch
      ? `第 ${ch.id} 章 · ${ch.title}`
      : '';
  const stepsEl = mustEl<HTMLElement>('[data-steps-display]');
  stepsEl.textContent = String(state.steps);
  stepsEl.setAttribute('data-steps', String(state.steps));

  const placementStrip = mustEl<HTMLElement>('[data-placement-strip]');
  const squaresContainer = mustEl<HTMLElement>('[data-placement-squares]');
  const placementLabel = mustEl<HTMLElement>('[data-placement-label]');
  squaresContainer.innerHTML = '';

  if (state.slots.length === 0) {
    placementStrip.style.visibility = 'hidden';
  } else {
    placementStrip.style.visibility = 'visible';
    placementLabel.textContent = `就位 ${placedCount} / ${state.slots.length}`;
    for (const slot of state.slots) {
      const sq = document.createElement('span');
      sq.className = `placement-square${slot.filled ? ' filled' : ''}`;
      sq.setAttribute('data-placement-square', slot.id);
      sq.setAttribute('data-filled', String(slot.filled));
      if (slot.filled) {
        sq.style.backgroundColor = PALETTE.colors[slot.accepts].main;
      } else {
        sq.style.borderColor = PALETTE.colors[slot.accepts].main;
      }
      squaresContainer.appendChild(sq);
    }
  }
}

function updateTutorialOverlay(state: GameState): void {
  const tut = state.level.tutorial;
  const seen = Boolean(tut && saveData.tutorialsSeen[state.level.id]);

  boardCanvasEl.removeAttribute('data-zoom-scale');
  tutorialBoxEl.removeAttribute('data-tutorial');
  tutorialBoxEl.removeAttribute('data-zoom-scale');
  tutorialFingerEl.style.display = 'none';

  if (!tut || seen || state.won) {
    tutorialBoxEl.style.display = 'none';
    return;
  }

  if (tut === 'L01') {
    if (state.steps > 0) {
      tutorialBoxEl.style.display = 'none';
      return;
    }
    tutorialBoxEl.setAttribute('data-tutorial', 'L01');
    tutorialCaptionEl.textContent = '手指拖动粉色色块解开毛线，松手落位';
    tutorialFingerEl.style.display = 'block';
    tutorialFingerEl.style.top = '32%';
    tutorialFingerEl.style.left = '36%';
    tutorialBoxEl.style.display = 'flex';
    return;
  }

  if (tut === 'L02') {
    if (state.knots.length === 0) {
      tutorialBoxEl.style.display = 'none';
      return;
    }
    tutorialBoxEl.setAttribute('data-tutorial', 'L02');
    tutorialBoxEl.setAttribute('data-zoom-scale', String(MOTION.tutorialKnotZoomScale));
    boardCanvasEl.setAttribute('data-zoom-scale', String(MOTION.tutorialKnotZoomScale));
    tutorialCaptionEl.textContent = '红结出现！毛线缠住了，动一动旁边的色块';
    tutorialBoxEl.style.display = 'flex';
    return;
  }

  if (tut === 'L04') {
    if (state.knots.length === 0 || state.steps > 0) {
      tutorialBoxEl.style.display = 'none';
      return;
    }
    tutorialBoxEl.setAttribute('data-tutorial', 'L04');
    tutorialCaptionEl.textContent = '沿着虚线拖动色块，先解开交叉红结';
    tutorialBoxEl.style.display = 'flex';
    return;
  }

  if (tut === 'L09') {
    if (state.slots.some((s) => s.filled)) {
      tutorialBoxEl.style.display = 'none';
      return;
    }
    tutorialBoxEl.setAttribute('data-tutorial', 'L09');
    tutorialCaptionEl.textContent = '小蚂蚁来搬运！把色块拖入同色凹槽归位';
    tutorialBoxEl.style.display = 'flex';
  }
}

function enterGameLevel(
  level: LevelFile,
  options: { isDaily?: boolean; restoredState?: GameState | null } = {}
): void {
  clearWinAndStarTimers();
  pendingWinResult = null;
  currentLevel = level;
  isCurrentDaily = Boolean(options.isDaily);

  screens.game.removeAttribute('data-hint-active');
  screens.game.removeAttribute('data-hint-block');
  hintBtnEl.setAttribute('data-cooldown', 'false');
  screens.game.setAttribute('data-hint-count', String(hintCount));

  showScreen('game');
  applyA11yAttributes();

  const rect = boardStageEl.getBoundingClientRect();
  const availW = rect.width > 120 ? rect.width : Math.min(window.innerWidth - 24, 660);
  const availH = rect.height > 120 ? rect.height : Math.max(240, window.innerHeight - 190);

  const showL09Demo = level.tutorial === 'L09' && !saveData.tutorialsSeen.L09 && !options.restoredState;
  board.loadLevel(level, availW, availH, options.restoredState ?? null, showL09Demo);

  audio.setInLevelDucking(true);
  audio.playBgmForChapter(level.chapter);

  emitTelemetry({
    type: 'level_start',
    timestamp: Date.now(),
    levelId: level.id,
  });

  scheduleIdleTimers();
}

function handleLevelVictory(state: GameState, stars: 1 | 2 | 3, durationMs: number): void {
  const lvl = state.level;
  const prev = saveData.levels[lvl.id];
  const todayKey = formatLocalDateKey(new Date());
  const dailyAlreadyCompleted = isCurrentDaily && saveData.dailyCompletedDates.includes(todayKey);
  const result: WinResult = {
    state,
    stars,
    durationMs,
    reward: isCurrentDaily ? 'daily' : prev?.completed ? 'replay' : 'new',
    dailyAlreadyCompleted,
  };

  if (lvl.id === 'L01') {
    saveData.hasSeenIntro = true;
  }
  if (lvl.tutorial) {
    saveData.tutorialsSeen[lvl.id] = true;
  }

  if (isCurrentDaily) {
    if (!dailyAlreadyCompleted) {
      saveData.dailyCompletedDates.push(todayKey);
    }
  } else {
    const bestStars = Math.max(prev?.bestStars ?? 0, stars);
    const bestSteps =
      prev?.bestSteps !== null && prev?.bestSteps !== undefined
        ? Math.min(prev.bestSteps, state.steps)
        : state.steps;
    saveData.levels[lvl.id] = {
      completed: true,
      bestStars,
      bestSteps,
    };
    const nextIdx = Math.min(40, lvl.index + 1);
    if (nextIdx > saveData.highestUnlockedLevel) {
      saveData.highestUnlockedLevel = nextIdx;
    }
  }

  saveData.activeLevel = null;
  persistSave();

  emitTelemetry({
    type: 'level_finish',
    timestamp: Date.now(),
    levelId: lvl.id,
    steps: state.steps,
    par: lvl.par,
    undo_count: state.undoCount,
    duration: durationMs,
  });

  pendingWinResult = result;
  winTransitionTimer = window.setTimeout(() => {
    winTransitionTimer = null;
    openResultScreen(result);
  }, 220);
}

function openResultScreen(result: WinResult): void {
  const { state, stars, durationMs, reward, dailyAlreadyCompleted } = result;
  if (currentScreen !== 'game' || board.state !== state || !state.won) {
    return;
  }
  pendingWinResult = null;
  const lvl = state.level;
  const ch = getChapterById(lvl.chapter) ?? CHAPTERS[0];
  const daily = reward === 'daily';
  const nextIdx = lvl.index + 1;
  const showNext = !daily && nextIdx <= 40;

  screens.result.setAttribute('data-stars', String(stars));
  screens.result.dataset.resultKind = daily ? 'daily' : showNext ? 'campaign' : 'final';
  mustEl<HTMLElement>('[data-result-chapter]').textContent = daily
    ? '每日谜题'
    : `第 ${ch.id} 章 · ${ch.title}`;
  mustEl<HTMLElement>('[data-result-subtitle]').textContent = daily
    ? dailyAlreadyCompleted ? '今日谜题 · 重玩完成' : '今日编织完成'
    : reward === 'new' ? '织画碎片 +1' : '本关重玩完成';
  mustEl<HTMLElement>('[data-result-par]').textContent = `${state.steps} 步完成　最优 ${lvl.par} 步`;
  mustEl<HTMLElement>('[data-result-steps]').textContent = String(state.steps);
  mustEl<HTMLElement>('[data-result-undos]').textContent = String(state.undoCount);
  mustEl<HTMLElement>('[data-result-time]').textContent = formatDuration(durationMs);

  const rewardImg = mustEl<HTMLImageElement>('[data-result-tapestry-img]');
  rewardImg.hidden = daily;
  if (daily) {
    rewardImg.removeAttribute('src');
    rewardImg.alt = '';
  } else {
    rewardImg.src = getTapestryImagePath(ch.id, ch.tapestryId);
    rewardImg.alt = ch.tapestryName;
  }

  const progress = daily ? null : getChapterShardProgress(ch.id, saveData.levels);
  const rewardName = daily ? '每日谜题' : ch.tapestryName;
  const rewardStatus = progress
    ? `已织 ${progress.lit} / ${progress.total} 块碎片`
    : dailyAlreadyCompleted ? '今日完成记录已保留' : '已计入今日完成记录';
  const rewardNameEl = mustEl<HTMLElement>('[data-result-tapestry-name]');
  const rewardStatusEl = document.querySelector<HTMLElement>('[data-result-reward-status]');
  rewardNameEl.textContent = rewardStatusEl ? rewardName : `${rewardName} · ${rewardStatus}`;
  if (rewardStatusEl) rewardStatusEl.textContent = rewardStatus;

  const weaveWrap = mustEl<HTMLElement>('[data-reward-weave]');
  weaveWrap.dataset.weaveState = reward;
  weaveWrap.style.setProperty('--weave-progress', `${(progress?.ratio ?? 0) * 100}%`);
  weaveWrap.classList.remove('weaving');
  if (reward === 'new') {
    void weaveWrap.offsetWidth;
    weaveWrap.classList.add('weaving');
  }

  const nextBtn = mustEl<HTMLButtonElement>('[data-result-btn="next"]');
  nextBtn.style.display = showNext ? '' : 'none';
  nextBtn.dataset.primaryAction = String(showNext);
  mustEl<HTMLButtonElement>('[data-result-btn="home"]').dataset.primaryAction = String(!showNext);
  mustEl<HTMLButtonElement>('[data-result-btn="list"]').style.display = daily ? 'none' : '';
  if (showNext) {
    const nextId = `L${String(nextIdx).padStart(2, '0')}`;
    setButtonLabel(nextBtn, `下一关 · ${nextId}`);
  }

  const starGroup = mustEl<HTMLElement>('[data-result-stars]');
  starGroup.setAttribute('aria-label', `获得 ${stars} 星，共 3 星`);
  const starEls = [...starGroup.querySelectorAll<HTMLElement>('.star')];
  for (const el of starEls) {
    el.classList.remove('lit');
    el.setAttribute('data-star', 'empty');
    el.setAttribute('data-lit', 'false');
    el.setAttribute('data-star-lit', 'false');
  }

  shareModalEl.style.display = 'none';
  showScreen('result');
  audio.setInLevelDucking(false);

  for (let i = 0; i < stars; i++) {
    const timer = window.setTimeout(() => {
      const el = starEls[i];
      if (!el) return;
      el.classList.add('lit');
      el.setAttribute('data-star', 'lit');
      el.setAttribute('data-lit', 'true');
      el.setAttribute('data-star-lit', 'true');
      audio.playStarSfx((i + 1) as 1 | 2 | 3);
    }, i * MOTION.starStaggerMs);
    resultStarTimers.push(timer);
  }
}

function renderMainScreen(): void {
  const chId = getCurrentCampaignChapter();
  const ch = getChapterById(chId) ?? CHAPTERS[0];
  const prog = getChapterShardProgress(ch.id, saveData.levels);
  const pct = Math.round(prog.ratio * 100);

  mustEl<HTMLElement>('[data-main-chapter]').textContent = `第 ${ch.id} 章 · ${ch.title}`;
  mustEl<HTMLElement>('[data-main-tapestry-name]').textContent = ch.tapestryName;
  mustEl<HTMLElement>('[data-main-tapestry-stat]').textContent = `收集 ${pct}% (${prog.lit} / ${prog.total})`;

  const img = mustEl<HTMLImageElement>('[data-main-tapestry-img]');
  img.src = getTapestryImagePath(ch.id, ch.tapestryId);
  img.alt = ch.tapestryName;
  const weaveWrap = img.closest<HTMLElement>('[data-main-weave], .tapestry-preview-card');
  weaveWrap?.style.setProperty('--weave-progress', `${prog.ratio * 100}%`);
  const veil = mustEl<HTMLElement>('[data-main-tapestry-veil]');
  veil.style.opacity = String(Math.max(0, 1 - prog.ratio));

  const segs = document.querySelectorAll<HTMLElement>('[data-chapter-segment]');
  segs.forEach((seg) => {
    const id = Number(seg.getAttribute('data-chapter-segment'));
    const done = getChapterShardProgress(id, saveData.levels).completed;
    seg.setAttribute('data-completed', String(done));
    seg.setAttribute('data-current', String(id === ch.id));
    seg.classList.toggle('completed', done);
  });

  const active = getResumableLevel();
  const target = getCampaignTargetLevel();
  const targetLabel = saveData.levels[target.id]?.completed
    ? `重玩 · 第 ${target.index} 关`
    : target.index === 1 ? '开始 · 第 1 关' : `继续 · 第 ${target.index} 关`;
  setButtonLabel(mustEl('[data-main-btn="continue"]'), active
    ? active.snapshot.isDaily ? '继续 · 每日谜题' : `继续 · ${active.level.id}`
    : targetLabel);
  const todayKey = formatLocalDateKey(new Date());
  const dailyDone = saveData.dailyCompletedDates.includes(todayKey);
  const dailyBtn = mustEl<HTMLButtonElement>('[data-main-btn="daily"]');
  dailyBtn.dataset.completed = String(dailyDone);
  const dailyLabel = dailyBtn.querySelector<HTMLElement>('[data-button-label]');
  if (dailyLabel) {
    dailyLabel.textContent = active?.snapshot.isDaily
      ? '继续每日谜题'
      : dailyDone ? '重玩每日谜题' : '每日谜题';
  }
  const dot = mustEl<HTMLElement>('[data-daily-dot]');
  dot.setAttribute('data-unread', String(!dailyDone));
  dot.setAttribute('data-visible', String(!dailyDone));

  const totalStars = getTotalStars();
  const completedTapestries = getCompletedTapestriesCount();
  mustEl<HTMLElement>('[data-main-footer]').textContent =
    `总星数 ${totalStars} / 120　·　已织 ${completedTapestries} / 5 幅`;
}

function goToMain(): void {
  clearIdleTimers();
  clearWinAndStarTimers();
  pendingWinResult = null;
  saveData.hasSeenIntro = true;
  persistSave();
  renderMainScreen();
  showScreen('main');
  audio.setInLevelDucking(false);
  audio.playBgm('morning');
}

function renderLevelSelect(chapterId: number): void {
  activeChapterId = chapterId;
  const ch = getChapterById(chapterId) ?? CHAPTERS[0];
  mustEl<HTMLElement>('[data-ls-chapter-title]').textContent = `第 ${ch.id} 章 · ${ch.title}`;
  mustEl<HTMLElement>('[data-ls-total-stars]').textContent = `★ ${getTotalStars()}`;

  const capsules = document.querySelectorAll<HTMLButtonElement>('[data-chapter-capsule]');
  capsules.forEach((cap) => {
    const id = Number(cap.getAttribute('data-chapter-capsule'));
    const unlocked = isChapterUnlocked(id);
    cap.classList.toggle('active', id === ch.id);
    cap.classList.toggle('locked', !unlocked);
    cap.setAttribute('aria-current', String(id === ch.id));
    cap.setAttribute('aria-disabled', String(!unlocked));
  });

  const grid = mustEl<HTMLElement>('[data-level-grid]');
  grid.innerHTML = '';
  const active = getResumableLevel();
  const chLevels = getChapterLevels(ch.id);
  for (const lvl of chLevels) {
    const rec = saveData.levels[lvl.id];
    const isCompleted = Boolean(rec?.completed);
    const isUnlocked = lvl.index <= saveData.highestUnlockedLevel;
    const canResume = active?.level.id === lvl.id && !active.snapshot.isDaily && isUnlocked;
    const isCurrent = canResume || (isUnlocked && !isCompleted && lvl.index === saveData.highestUnlockedLevel);
    const nodeState = isCompleted
      ? 'completed'
      : isCurrent
        ? 'current'
        : isUnlocked
          ? 'unlocked'
          : 'locked';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `level-node${nodeState === 'locked' ? ' locked' : ''}`;
    btn.setAttribute('data-level-node', lvl.id);
    btn.setAttribute('data-state', nodeState);
    btn.setAttribute('data-stars', String(rec?.bestStars ?? 0));
    if (canResume) {
      btn.setAttribute('data-resume', 'true');
      btn.setAttribute('aria-label', `继续第 ${lvl.index} 关 · ${lvl.name}`);
    }
    if (lvl.isRecovery) {
      btn.setAttribute('data-recovery', 'true');
    }
    if (nodeState === 'locked') {
      btn.setAttribute('aria-disabled', 'true');
    }

    const numSpan = document.createElement('span');
    numSpan.className = 'level-node-num';
    numSpan.textContent = String(lvl.index);
    btn.appendChild(numSpan);

    const starSpan = document.createElement('span');
    starSpan.className = 'level-node-stars';
    if (isCompleted) {
      const s = rec?.bestStars ?? 1;
      starSpan.textContent = '★'.repeat(s) + '☆'.repeat(3 - s);
    } else if (nodeState === 'locked') {
      starSpan.textContent = '锁';
    } else {
      starSpan.textContent = canResume ? '继续' : lvl.name;
    }
    btn.appendChild(starSpan);

    if (lvl.isRecovery) {
      const badge = document.createElement('span');
      badge.className = 'level-node-badge';
      badge.textContent = '憩';
      btn.appendChild(badge);
    }

    btn.addEventListener('click', () => {
      audio.unlockOnGesture();
      if (nodeState === 'locked') {
        audio.playSfx('reject');
        btn.classList.remove('shake');
        void btn.offsetWidth;
        btn.classList.add('shake');
        return;
      }
      audio.playSfx('ui_click');
      if (canResume) {
        resumeSavedLevel(active);
      } else {
        enterGameLevel(lvl);
      }
    });

    grid.appendChild(btn);
  }

  const prog = getChapterShardProgress(ch.id, saveData.levels);
  mustEl<HTMLImageElement>('[data-ls-tapestry-img]').src = getTapestryImagePath(ch.id, ch.tapestryId);
  mustEl<HTMLElement>('[data-ls-tapestry-name]').textContent = ch.tapestryName;
  mustEl<HTMLElement>('[data-ls-tapestry-shards]').textContent = `${prog.lit} / ${prog.total} 块就位`;
}

function openLevelSelect(preferredChapterId?: number): void {
  clearIdleTimers();
  const targetCh = preferredChapterId ?? getCurrentCampaignChapter();
  renderLevelSelect(isChapterUnlocked(targetCh) ? targetCh : getHighestUnlockedChapter());
  showScreen('level-select');
  audio.setInLevelDucking(false);
  audio.playBgm('morning');
}

function renderGallery(): void {
  const completedCount = getCompletedTapestriesCount();
  mustEl<HTMLElement>('[data-gallery-count]').textContent = `${completedCount} / 5`;

  const grid = mustEl<HTMLElement>('[data-gallery-grid]');
  grid.innerHTML = '';

  for (const ch of CHAPTERS) {
    const prog = getChapterShardProgress(ch.id, saveData.levels);
    const state: 'completed' | 'in-progress' | 'locked' = prog.completed
      ? 'completed'
      : prog.lit > 0
        ? 'in-progress'
        : 'locked';

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'gallery-card';
    card.setAttribute('data-tapestry-card', String(ch.id));
    card.setAttribute('data-gallery-card', ch.tapestryId);
    card.setAttribute('data-state', state);
    card.style.setProperty('--weave-progress', `${prog.ratio * 100}%`);

    const media = document.createElement('div');
    media.className = 'gallery-card-media';
    const imgUrl = getTapestryImagePath(ch.id, ch.tapestryId);

    const img = document.createElement('img');
    img.className = 'gallery-card-img';
    img.src = imgUrl;
    img.alt = '';
    media.appendChild(img);
    if (state === 'locked') {
      const lock = document.createElement('span');
      lock.setAttribute('data-gallery-lock', '');
      lock.setAttribute('aria-hidden', 'true');
      lock.textContent = '未解锁';
      media.appendChild(lock);
    }
    card.appendChild(media);

    const nameEl = document.createElement('strong');
    nameEl.className = 'gallery-card-name';
    nameEl.textContent = ch.tapestryName;
    card.appendChild(nameEl);

    const statusEl = document.createElement('span');
    statusEl.className = 'gallery-card-state';
    const pct = Math.round(prog.ratio * 100);
    statusEl.textContent =
      state === 'completed'
        ? '已完成 100%'
        : state === 'in-progress'
          ? `进行中 ${pct}% (${prog.lit}/${prog.total})`
          : `未解锁 0/${prog.total}`;
    if (state === 'locked') {
      statusEl.setAttribute('aria-live', 'polite');
    }
    card.appendChild(statusEl);

    card.addEventListener('click', () => {
      audio.unlockOnGesture();
      if (state === 'locked') {
        audio.playSfx('reject');
        statusEl.textContent = `通关第 ${ch.id} 章任意一关即可解锁`;
        card.classList.remove('shake');
        void card.offsetWidth;
        card.classList.add('shake');
        return;
      }
      audio.playSfx('ui_click');
      openTapestryZoom(ch.id, ch.tapestryId, ch.tapestryName, statusEl.textContent ?? '');
    });

    grid.appendChild(card);
  }

  // Ch6 placeholder card
  const placeholder = document.createElement('div');
  placeholder.className = 'gallery-card';
  placeholder.setAttribute('data-tapestry-card', '6');
  placeholder.setAttribute('data-gallery-card', 'placeholder');
  placeholder.setAttribute('data-gallery-placeholder', '');
  placeholder.setAttribute('data-state', 'locked');

  const pMedia = document.createElement('div');
  pMedia.className = 'gallery-card-media';
  pMedia.textContent = '第 6 章';
  placeholder.appendChild(pMedia);

  const pName = document.createElement('strong');
  pName.className = 'gallery-card-name';
  pName.textContent = '敬请期待';
  placeholder.appendChild(pName);

  const pState = document.createElement('span');
  pState.className = 'gallery-card-state';
  pState.textContent = '新织画筹备中';
  placeholder.appendChild(pState);

  grid.appendChild(placeholder);
}

function openTapestryZoom(
  chapterId: number,
  tapestryId: string,
  name: string,
  statusText: string
): void {
  const imgUrl = getTapestryImagePath(chapterId, tapestryId);
  currentZoomTapestry = { id: tapestryId, chapterId, name, imgUrl };
  mustEl<HTMLElement>('[data-zoom-title]').textContent = name;
  mustEl<HTMLElement>('[data-zoom-status]').textContent = statusText;
  const img = mustEl<HTMLImageElement>('[data-zoom-img]');
  img.src = imgUrl;
  screens.gallery.classList.add('modal-open');
  tapestryZoomModalEl.style.display = 'flex';
}

function openGallery(): void {
  clearIdleTimers();
  screens.gallery.classList.remove('modal-open');
  tapestryZoomModalEl.style.display = 'none';
  renderGallery();
  showScreen('gallery');
  audio.setInLevelDucking(false);
  audio.playBgm('gallery');
}

function renderSettings(): void {
  const keys: Array<keyof SettingsData> = [
    'bgmEnabled',
    'sfxEnabled',
    'hapticsEnabled',
    'colorblindMode',
    'leftHandedMode',
  ];
  for (const key of keys) {
    const btn = document.querySelector<HTMLButtonElement>(`[data-setting-toggle="${key}"]`);
    if (!btn) continue;
    const val = saveData.settings[key];
    btn.setAttribute('aria-checked', String(val));
    btn.setAttribute('data-checked', String(val));
    btn.setAttribute('data-enabled', String(val));
  }
}

function openSettings(): void {
  clearIdleTimers();
  resetConfirmModalEl.style.display = 'none';
  renderSettings();
  showScreen('settings');
  audio.setInLevelDucking(false);
  audio.playBgm('morning');
}

function openPauseOverlay(): void {
  if (currentScreen !== 'game') return;
  clearWinAndStarTimers();
  board.cancelDragOnHide();
  clearIdleTimers();
  const st = board.state;
  mustEl<HTMLElement>('[data-pause-subtitle]').textContent =
    `${currentLevel.id} · ${currentLevel.name}　步数 ${st?.steps ?? 0}`;
  setButtonLabel(mustEl('[data-pause-btn="resume"]'), st?.won ? '查看结算' : '继续游戏');
  setButtonLabel(mustEl('[data-pause-btn="quit"]'), st?.won
    ? isCurrentDaily ? '返回首页' : '返回选关'
    : isCurrentDaily ? '保存进度并返回首页' : '保存进度并返回选关');
  updatePauseAudioLabel();
  showScreen('pause', true);
}

function updatePauseAudioLabel(): void {
  const audioBtn = mustEl<HTMLButtonElement>('[data-pause-btn="audio"]');
  const sfx = saveData.settings.sfxEnabled ? '开' : '关';
  const haptics = saveData.settings.hapticsEnabled ? '开' : '关';
  setButtonLabel(audioBtn, `音效 ${sfx} · 震动 ${haptics}`);
}

function resumeFromPause(): void {
  if (currentScreen !== 'pause') return;
  showScreen('game');
  if (pendingWinResult && pendingWinResult.state === board.state) {
    openResultScreen(pendingWinResult);
    return;
  }
  scheduleIdleTimers();
}

function openShareCard(): void {
  const st = board.state;
  const stars = Number(screens.result.getAttribute('data-stars') || '3');
  mustEl<HTMLElement>('[data-share-level]').textContent = `${currentLevel.id} · ${currentLevel.name}`;
  mustEl<HTMLElement>('[data-share-stats]').textContent =
    `${'★'.repeat(stars)} · ${st?.steps ?? 0} 步完成`;
  const ctx = shareCanvasEl.getContext('2d');
  if (ctx && st) {
    renderBoardSnapshotToContext(
      ctx,
      st,
      shareCanvasEl.width,
      shareCanvasEl.height,
      saveData.settings.colorblindMode
    );
  }
  shareModalEl.style.display = 'flex';
}

// --- Event Wiring ---
function bindUiEvents(): void {
  document.addEventListener(
    'pointerdown',
    () => {
      audio.unlockOnGesture();
    },
    { passive: true }
  );

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
    if (currentScreen === 'pause') {
      resumeFromPause();
    } else if (currentScreen === 'game') {
      openPauseOverlay();
    } else if (currentScreen === 'result' && shareModalEl.style.display === 'flex') {
      mustEl<HTMLButtonElement>('[data-share-close]').click();
    } else if (currentScreen === 'gallery' && tapestryZoomModalEl.style.display === 'flex') {
      mustEl<HTMLButtonElement>('[data-zoom-close]').click();
    } else if (currentScreen === 'settings' && resetConfirmModalEl.style.display === 'flex') {
      mustEl<HTMLButtonElement>('[data-reset-cancel]').click();
    } else if (currentScreen !== 'main' && currentScreen !== 'startup') {
      goToMain();
    } else {
      return;
    }
    event.preventDefault();
  });

  // Main Screen
  document.querySelectorAll<HTMLElement>('[data-chapter-segment]').forEach((seg) => {
    seg.addEventListener('click', () => {
      audio.unlockOnGesture();
      audio.playSfx('ui_click');
      const id = Number(seg.getAttribute('data-chapter-segment'));
      openLevelSelect(isChapterUnlocked(id) ? id : undefined);
    });
  });

  mustEl<HTMLButtonElement>('[data-main-btn="continue"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    const active = getResumableLevel();
    if (active) {
      resumeSavedLevel(active);
    } else {
      enterGameLevel(getCampaignTargetLevel());
    }
  });

  mustEl<HTMLButtonElement>('[data-main-btn="level-select"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    openLevelSelect();
  });

  mustEl<HTMLButtonElement>('[data-main-btn="daily"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    const active = getResumableLevel();
    if (active?.snapshot.isDaily) {
      resumeSavedLevel(active);
    } else {
      enterGameLevel(selectDailyPuzzle(), { isDaily: true });
    }
  });

  mustEl<HTMLButtonElement>('[data-main-btn="gallery"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    openGallery();
  });

  mustEl<HTMLButtonElement>('[data-main-btn="settings"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    openSettings();
  });

  // Level Select
  screens['level-select']
    .querySelector<HTMLButtonElement>('[data-nav="back"]')!
    .addEventListener('click', () => {
      audio.unlockOnGesture();
      audio.playSfx('ui_click');
      goToMain();
    });

  document.querySelectorAll<HTMLButtonElement>('[data-chapter-capsule]').forEach((cap) => {
    cap.addEventListener('click', () => {
      audio.unlockOnGesture();
      const chId = Number(cap.getAttribute('data-chapter-capsule'));
      if (!isChapterUnlocked(chId)) {
        audio.playSfx('reject');
        cap.classList.remove('shake');
        void cap.offsetWidth;
        cap.classList.add('shake');
        return;
      }
      audio.playSfx('ui_click');
      renderLevelSelect(chId);
    });
  });

  // Horizontal swipe on Level Select (pointer + touch)
  let swipeStartX: number | null = null;
  let lastSwipeProcessedAt = 0;

  const commitSwipe = (endX: number): void => {
    if (swipeStartX === null) return;
    const now = Date.now();
    const dx = endX - swipeStartX;
    swipeStartX = null;
    if (now - lastSwipeProcessedAt < 120) return;
    if (Math.abs(dx) < 40) return;
    lastSwipeProcessedAt = now;

    if (dx < -40) {
      const next = Math.min(5, activeChapterId + 1);
      if (next !== activeChapterId && isChapterUnlocked(next)) {
        renderLevelSelect(next);
      }
    } else if (dx > 40) {
      const prev = Math.max(1, activeChapterId - 1);
      if (prev !== activeChapterId && isChapterUnlocked(prev)) {
        renderLevelSelect(prev);
      }
    }
  };

  screens['level-select'].addEventListener('pointerdown', (e) => {
    swipeStartX = e.clientX;
  });
  screens['level-select'].addEventListener('pointerup', (e) => {
    commitSwipe(e.clientX);
  });
  screens['level-select'].addEventListener(
    'touchstart',
    (e) => {
      if (e.changedTouches[0]) swipeStartX = e.changedTouches[0].clientX;
    },
    { passive: true }
  );
  screens['level-select'].addEventListener(
    'touchend',
    (e) => {
      if (e.changedTouches[0]) commitSwipe(e.changedTouches[0].clientX);
    },
    { passive: true }
  );

  // Game HUD
  mustEl<HTMLButtonElement>('[data-hud-btn="pause"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    audio.playSfx('ui_click');
    openPauseOverlay();
  });

  mustEl<HTMLButtonElement>('[data-hud-btn="undo"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    clearWinAndStarTimers();
    pendingWinResult = null;
    scheduleIdleTimers();
    screens.game.removeAttribute('data-hint-active');
    screens.game.removeAttribute('data-hint-block');
    if (board.undo() && board.state) {
      saveData.activeLevel = snapshotGameState(board.state, isCurrentDaily, Date.now());
      persistSave();
    }
  });

  hintBtnEl.addEventListener('click', () => {
    audio.unlockOnGesture();
    scheduleIdleTimers();
    board.requestHint();
  });

  mustEl<HTMLButtonElement>('[data-hud-btn="reset"]').addEventListener('click', () => {
    audio.unlockOnGesture();
    clearWinAndStarTimers();
    pendingWinResult = null;
    scheduleIdleTimers();
    screens.game.removeAttribute('data-hint-active');
    screens.game.removeAttribute('data-hint-block');
    if (board.reset() && board.state) {
      saveData.activeLevel = snapshotGameState(board.state, isCurrentDaily, Date.now());
      persistSave();
    }
  });

  // Pause Overlay
  screens.pause.addEventListener('click', (e) => {
    if (e.target === screens.pause) {
      audio.playSfx('ui_click');
      resumeFromPause();
    }
  });

  mustEl<HTMLButtonElement>('[data-pause-btn="resume"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    resumeFromPause();
  });

  mustEl<HTMLButtonElement>('[data-pause-btn="restart"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    clearWinAndStarTimers();
    pendingWinResult = null;
    showScreen('game');
    if (board.reset() && board.state) {
      saveData.activeLevel = snapshotGameState(board.state, isCurrentDaily, Date.now());
      persistSave();
    }
    scheduleIdleTimers();
  });

  mustEl<HTMLButtonElement>('[data-pause-btn="audio"]').addEventListener('click', () => {
    const next = !saveData.settings.sfxEnabled;
    saveData.settings.sfxEnabled = next;
    saveData.settings.hapticsEnabled = next;
    persistSave();
    audio.applySettings(saveData.settings);
    updatePauseAudioLabel();
    renderSettings();
  });

  mustEl<HTMLButtonElement>('[data-pause-btn="quit"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    clearWinAndStarTimers();
    pendingWinResult = null;
    const st = board.state;
    if (st) {
      emitTelemetry({
        type: 'level_quit',
        timestamp: Date.now(),
        levelId: st.level.id,
        steps: st.steps,
        remaining_slots: st.slots.filter((s) => !s.filled).length,
      });
    }
    if (st && !st.won) {
      saveData.activeLevel = snapshotGameState(st, isCurrentDaily);
    }
    if (isCurrentDaily) {
      goToMain();
    } else {
      saveData.hasSeenIntro = true;
      persistSave();
      openLevelSelect(currentLevel.chapter);
    }
  });

  // Result Screen & Share Modal
  mustEl<HTMLButtonElement>('[data-result-btn="next"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    if (isCurrentDaily || currentLevel.index >= 40) {
      goToMain();
      return;
    }
    const nextIdx = currentLevel.index + 1;
    const nextLvl = getLevelById(`L${String(nextIdx).padStart(2, '0')}`);
    if (nextLvl) {
      enterGameLevel(nextLvl, { isDaily: false });
    } else {
      goToMain();
    }
  });

  mustEl<HTMLButtonElement>('[data-result-btn="list"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    openLevelSelect(currentLevel.chapter);
  });

  mustEl<HTMLButtonElement>('[data-result-btn="home"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    goToMain();
  });

  mustEl<HTMLButtonElement>('[data-result-btn="share"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    openShareCard();
  });

  mustEl<HTMLButtonElement>('[data-share-close]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    shareModalEl.style.display = 'none';
  });

  // Gallery
  screens.gallery
    .querySelector<HTMLButtonElement>('[data-nav="back"]')!
    .addEventListener('click', () => {
      audio.playSfx('ui_click');
      goToMain();
    });

  mustEl<HTMLButtonElement>('[data-zoom-close]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    screens.gallery.classList.remove('modal-open');
    tapestryZoomModalEl.style.display = 'none';
  });

  mustEl<HTMLButtonElement>('[data-tapestry-save]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    if (!currentZoomTapestry) return;
    try {
      const a = document.createElement('a');
      a.href = currentZoomTapestry.imgUrl;
      a.download = `tapestry_ch${currentZoomTapestry.chapterId}_${currentZoomTapestry.id}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      // Ignore download restriction in headless env
    }
  });

  // Settings
  mustEl<HTMLButtonElement>('[data-settings-btn="close"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    goToMain();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-setting-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlockOnGesture();
      const key = btn.getAttribute('data-setting-toggle') as keyof SettingsData | null;
      if (!key) return;
      saveData.settings[key] = !saveData.settings[key];
      persistSave();
      audio.applySettings(saveData.settings);
      audio.playSfx('ui_click');
      renderSettings();
      applyA11yAttributes();
    });
  });

  mustEl<HTMLButtonElement>('[data-setting-btn="clear-progress"]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    resetConfirmModalEl.style.display = 'flex';
  });

  mustEl<HTMLButtonElement>('[data-reset-cancel]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    resetConfirmModalEl.style.display = 'none';
  });

  mustEl<HTMLButtonElement>('[data-reset-confirm]').addEventListener('click', () => {
    audio.playSfx('ui_click');
    const preservedSettings = { ...saveData.settings };
    saveData = {
      ...createDefaultSaveData(),
      settings: preservedSettings,
    };
    persistSave();
    resetConfirmModalEl.style.display = 'none';
    applyA11yAttributes();
    const l01 = getLevelById('L01')!;
    enterGameLevel(l01, { isDaily: false });
  });

  // Background auto-pause (visibilitychange / pagehide)
  const onBackgroundHide = (): void => {
    if (currentScreen !== 'game') return;
    board.cancelDragOnHide();
    audio.stopDragRustle();
    openPauseOverlay();
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || document.visibilityState === 'hidden') {
      onBackgroundHide();
    }
  });
  window.addEventListener('pagehide', onBackgroundHide);

  window.addEventListener('resize', () => {
    if (currentScreen === 'game' || currentScreen === 'pause') {
      const rect = boardStageEl.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        board.resize(rect.width, rect.height);
      }
    }
  });
}

function bootstrap(): void {
  audio.applySettings(saveData.settings);
  applyA11yAttributes();
  bindUiEvents();

  if (!saveData.hasSeenIntro) {
    const l01 = getLevelById('L01')!;
    const restored =
      saveData.activeLevel && saveData.activeLevel.levelId === 'L01'
        ? restoreGameStateFromSnapshot(l01, saveData.activeLevel, Date.now())
        : null;
    enterGameLevel(l01, { isDaily: false, restoredState: restored });
  } else {
    renderMainScreen();
    showScreen('main');
    audio.setInLevelDucking(false);
    audio.playBgm('morning');
  }
}

bootstrap();
