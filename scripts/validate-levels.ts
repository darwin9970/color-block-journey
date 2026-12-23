import {
  applyMove,
  calculateStars,
  cellKey,
  createGameState,
  resetLevel,
  solveLevel,
  undoMove,
} from '../assets/scripts/core';
import type {
  BlockType,
  Cell,
  Color,
  Direction,
  LevelFile,
  ThreadStyle,
} from '../assets/scripts/core/types';
import {
  CAMPAIGN_LEVELS,
  CHAPTERS,
  DAILY_PUZZLES,
} from '../assets/scripts/levels';

const VALID_COLORS = new Set<Color>([
  'pink',
  'mint',
  'butter',
  'lav',
  'sky',
  'cream',
]);
const VALID_BLOCK_TYPES = new Set<BlockType>(['normal', 'anchor', 'linked']);
const VALID_DIRECTIONS = new Set<Direction>(['up', 'down', 'left', 'right']);
const VALID_THREAD_STYLES = new Set<ThreadStyle>(['single', 'double']);

function isInBounds(cell: Cell, cols: number, rows: number): boolean {
  return (
    Number.isInteger(cell[0]) &&
    Number.isInteger(cell[1]) &&
    cell[0] >= 0 &&
    cell[0] < cols &&
    cell[1] >= 0 &&
    cell[1] < rows
  );
}

function validateStructure(
  level: LevelFile,
  expectedKind: 'campaign' | 'daily',
  expectedIndex: number
): string[] {
  const errors: string[] = [];
  const [cols, rows] = level.size;

  if (!Number.isInteger(cols) || cols <= 0 || !Number.isInteger(rows) || rows <= 0) {
    errors.push(`Invalid size [${cols}, ${rows}]`);
  }
  if (!Number.isInteger(level.par) || level.par <= 0) {
    errors.push(`Invalid par ${level.par}`);
  }
  if (level.index !== expectedIndex) {
    errors.push(`Expected index ${expectedIndex}, got ${level.index}`);
  }

  if (expectedKind === 'campaign') {
    if (level.chapter < 1 || level.chapter > 5) {
      errors.push(`Invalid campaign chapter ${level.chapter}`);
    }
    if (level.chapter === 1) {
      if (level.slots.length !== 0 || level.threads.length === 0) {
        errors.push(`Ch1 must have slots=[] and threads.length>=1`);
      }
    } else if (level.chapter === 2) {
      if (level.threads.length !== 0 || level.slots.length === 0) {
        errors.push(`Ch2 must have threads=[] and slots.length>0`);
      }
    } else {
      if (level.slots.length === 0) {
        errors.push(`Ch${level.chapter} must have slots.length>0`);
      }
    }
  } else {
    if (level.chapter !== 0) {
      errors.push(`Daily puzzle expected chapter=0, got ${level.chapter}`);
    }
    if (level.slots.length === 0) {
      errors.push(`Daily puzzle must have slots.length>0`);
    }
  }

  if (level.id === 'L01' && level.tutorial !== 'L01') {
    errors.push(`L01 missing tutorial: 'L01'`);
  }
  if (level.id === 'L02' && level.tutorial !== 'L02') {
    errors.push(`L02 missing tutorial: 'L02'`);
  }
  if (level.id === 'L04') {
    if (level.tutorial !== 'L04') errors.push(`L04 missing tutorial: 'L04'`);
    if (level.par !== 4) errors.push(`L04 par must be 4, got ${level.par}`);
  }
  if (level.id === 'L09' && level.tutorial !== 'L09') {
    errors.push(`L09 missing tutorial: 'L09'`);
  }
  if (level.id === 'L21') {
    const placedCount = level.blocks.filter((b) => b.placed === true).length;
    if (placedCount !== 2) {
      errors.push(`L21 must have 2 pre-placed blocks, got ${placedCount}`);
    }
  }
  if (level.id === 'L22' && level.par !== 7) {
    errors.push(`L22 par must be 7, got ${level.par}`);
  }
  if (level.id === 'L26' && level.isRecovery !== true) {
    errors.push(`L26 must have isRecovery: true`);
  }
  if (level.id === 'L30' && level.par !== 9) {
    errors.push(`L30 par must be 9, got ${level.par}`);
  }
  if (level.id === 'L38' && level.isRecovery !== true) {
    errors.push(`L38 must have isRecovery: true`);
  }

  const blockIds = new Set<string>();
  const blockCells = new Set<string>();
  for (const b of level.blocks) {
    if (blockIds.has(b.id)) errors.push(`Duplicate block id ${b.id}`);
    blockIds.add(b.id);
    if (!VALID_COLORS.has(b.color)) errors.push(`Invalid block color ${b.color}`);
    if (!VALID_BLOCK_TYPES.has(b.type)) errors.push(`Invalid block type ${b.type}`);
    if (b.type === 'linked' && !b.linkGroup) {
      errors.push(`Linked block ${b.id} missing linkGroup`);
    }
    if (!isInBounds(b.cell, cols, rows)) {
      errors.push(`Block ${b.id} out of bounds [${b.cell}]`);
    }
    const ck = cellKey(b.cell);
    if (blockCells.has(ck)) errors.push(`Overlapping initial block at ${ck}`);
    blockCells.add(ck);
  }

  const slotIds = new Set<string>();
  const slotCells = new Set<string>();
  for (const s of level.slots) {
    if (slotIds.has(s.id)) errors.push(`Duplicate slot id ${s.id}`);
    slotIds.add(s.id);
    if (!VALID_COLORS.has(s.accepts)) errors.push(`Invalid slot color ${s.accepts}`);
    if (!isInBounds(s.cell, cols, rows)) {
      errors.push(`Slot ${s.id} out of bounds [${s.cell}]`);
    }
    const sk = cellKey(s.cell);
    if (slotCells.has(sk)) errors.push(`Overlapping slot at ${sk}`);
    slotCells.add(sk);
  }

  const threadIds = new Set<string>();
  if (level.threads.length === 1) {
    const t = level.threads[0];
    const hasBends =
      t.bends !== undefined &&
      Object.values(t.bends).some((pts) => pts.length > 0);
    if (t.through.length === 2 && !hasBends) {
      errors.push(
        `Single thread ${t.id} has only 2 blocks and 0 bends (mathematically unknottable)`
      );
    }
  }
  for (const t of level.threads) {
    if (threadIds.has(t.id)) errors.push(`Duplicate thread id ${t.id}`);
    threadIds.add(t.id);
    if (!VALID_COLORS.has(t.color)) errors.push(`Invalid thread color ${t.color}`);
    if (!VALID_THREAD_STYLES.has(t.style)) errors.push(`Invalid thread style ${t.style}`);
    if (t.through.length < 2) {
      errors.push(`Thread ${t.id} must connect >=2 blocks`);
    }
    for (const ref of t.through) {
      if (!blockIds.has(ref)) errors.push(`Thread ${t.id} references unknown block ${ref}`);
    }
    if (t.bends) {
      for (const [segIdxStr, pts] of Object.entries(t.bends)) {
        const segIdx = Number(segIdxStr);
        if (!Number.isInteger(segIdx) || segIdx < 0 || segIdx >= t.through.length - 1) {
          errors.push(`Thread ${t.id} invalid bend segment index ${segIdxStr}`);
        }
        for (const pt of pts) {
          if (!isInBounds(pt, cols, rows)) {
            errors.push(`Thread ${t.id} bend [${pt}] out of bounds`);
          }
        }
      }
    }
  }

  const wallSet = new Set<string>();
  for (const w of level.walls) {
    if (!isInBounds(w, cols, rows)) errors.push(`Wall [${w}] out of bounds`);
    const wk = cellKey(w);
    if (wallSet.has(wk)) errors.push(`Duplicate wall at ${wk}`);
    wallSet.add(wk);
  }

  if (level.oneways) {
    const owSet = new Set<string>();
    for (const ow of level.oneways) {
      if (!isInBounds(ow.cell, cols, rows)) errors.push(`Oneway [${ow.cell}] out of bounds`);
      if (!VALID_DIRECTIONS.has(ow.dir)) errors.push(`Invalid oneway dir ${ow.dir}`);
      const ok = cellKey(ow.cell);
      if (owSet.has(ok)) errors.push(`Duplicate oneway at ${ok}`);
      owSet.add(ok);
    }
  }

  if (level.relays) {
    const rSet = new Set<string>();
    for (const r of level.relays) {
      if (!isInBounds(r, cols, rows)) errors.push(`Relay [${r}] out of bounds`);
      const rk = cellKey(r);
      if (rSet.has(rk)) errors.push(`Duplicate relay at ${rk}`);
      rSet.add(rk);
    }
  }

  if (level.ghosts) {
    const gSet = new Set<string>();
    for (const g of level.ghosts) {
      if (!isInBounds(g, cols, rows)) errors.push(`Ghost [${g}] out of bounds`);
      const gk = cellKey(g);
      if (gSet.has(gk)) errors.push(`Duplicate ghost at ${gk}`);
      gSet.add(gk);
      if (!wallSet.has(gk)) {
        errors.push(`Ghost cell [${g}] must also be listed in walls`);
      }
    }
  }

  return errors;
}

function validateAndCertifyLevel(
  level: LevelFile,
  kind: 'campaign' | 'daily',
  expectedIndex: number
): { ok: boolean; errors: string[]; explored: number; optimal: number | null; durationMs: number } {
  const start = Date.now();
  const errors = validateStructure(level, kind, expectedIndex);
  const initialState = createGameState(level);

  if (initialState.won) {
    errors.push(`Level starts already won (knots=${initialState.knots.length})`);
  }
  if (level.chapter === 1 && initialState.knots.length < 1) {
    errors.push(`Ch1 level must start with >= 1 knot`);
  }

  const res = solveLevel(level, { maxStates: 100000, maxDepth: 60, timeoutMs: 5000 });
  if (res.initialDeadlocked) errors.push(`initialDeadlocked === true`);
  if (res.timedOut) errors.push(`Solver timedOut === true`);
  if (!res.solvable || res.optimalSteps === null) {
    errors.push(`Level is not solvable`);
  } else {
    if (res.optimalSteps !== level.par) {
      errors.push(`optimalSteps (${res.optimalSteps}) !== par (${level.par})`);
    }
    const stars = calculateStars(res.optimalSteps, level.par);
    if (stars !== 3) {
      errors.push(`Expected 3 stars at optimalSteps, got ${stars}`);
    }

    // Replay solutionMoves via applyMove
    let cur = createGameState(level);
    for (let i = 0; i < res.solutionMoves.length; i++) {
      const m = res.solutionMoves[i];
      const stepRes = applyMove(cur, m.blockId, m.to);
      if (!stepRes.validation.valid) {
        errors.push(`Replay move ${i} (${m.blockId} -> [${m.to}]) invalid: ${stepRes.validation.reason}`);
        break;
      }
      cur = stepRes.state;
    }
    if (!cur.won) {
      errors.push(`After replaying solutionMoves, won === false`);
    }
    if (cur.steps !== res.optimalSteps) {
      errors.push(`After replay, steps (${cur.steps}) !== optimalSteps (${res.optimalSteps})`);
    }

    // Undo all moves back to initial state
    let undoing = cur;
    for (let i = 0; i < res.solutionMoves.length; i++) {
      const u = undoMove(undoing);
      if (!u.undone) {
        errors.push(`Undo failed at reverse step ${i}`);
        break;
      }
      undoing = u.state;
    }
    if (undoing.steps !== 0 || undoing.undoStack.length !== 0 || undoing.won !== initialState.won) {
      errors.push(`After full undo, state not restored cleanly`);
    }
    if (undoing.revealedGhosts.length !== 0) {
      errors.push(`After full undo, revealedGhosts not empty`);
    }
    for (let i = 0; i < initialState.blocks.length; i++) {
      const b0 = initialState.blocks[i];
      const b1 = undoing.blocks[i];
      if (b0.cell[0] !== b1.cell[0] || b0.cell[1] !== b1.cell[1] || b0.placed !== b1.placed) {
        errors.push(`After full undo, block ${b0.id} mismatch`);
      }
    }
    for (let i = 0; i < initialState.slots.length; i++) {
      if (initialState.slots[i].filled !== undoing.slots[i].filled) {
        errors.push(`After full undo, slot ${initialState.slots[i].id} filled mismatch`);
      }
    }

    // Verify resetLevel
    const reset = resetLevel(cur);
    if (
      reset.steps !== 0 ||
      reset.undoCount !== 0 ||
      reset.undoStack.length !== 0 ||
      reset.revealedGhosts.length !== 0 ||
      reset.won !== initialState.won
    ) {
      errors.push(`resetLevel did not restore clean initial state`);
    }

    // Mechanic non-bypass / non-inertness per-element ablation checks
    const ablationOpts = { maxStates: 100000, maxDepth: 60, timeoutMs: 8000 };
    if (level.oneways && level.oneways.length > 0) {
      const flipDir = (d: Direction): Direction =>
        d === 'up' ? 'down' : d === 'down' ? 'up' : d === 'left' ? 'right' : 'left';
      for (let i = 0; i < level.oneways.length; i++) {
        const ow = level.oneways[i];
        const owRes = solveLevel(
          {
            ...level,
            oneways: level.oneways.filter((_, idx) => idx !== i),
            walls: [...level.walls, ow.cell],
          },
          ablationOpts
        );
        if (owRes.timedOut) {
          errors.push(`Oneway[${i}] [${ow.cell}] wall-ablation timedOut`);
        } else if (owRes.solvable && owRes.optimalSteps! <= level.par) {
          errors.push(
            `Oneway[${i}] [${ow.cell}] bypassed: walling it still solves in ${owRes.optimalSteps} <= par (${level.par})`
          );
        }

        const revRes = solveLevel(
          {
            ...level,
            oneways: level.oneways.map((o, idx) =>
              idx === i ? { ...o, dir: flipDir(o.dir) } : o
            ),
          },
          ablationOpts
        );
        if (revRes.timedOut) {
          errors.push(`Oneway[${i}] [${ow.cell}] reverse-ablation timedOut`);
        } else if (revRes.solvable && revRes.optimalSteps! <= level.par) {
          errors.push(
            `Oneway[${i}] [${ow.cell}] direction-inert: reversing it still solves in ${revRes.optimalSteps} <= par (${level.par})`
          );
        }
      }
    }

    if (level.relays && level.relays.length > 0) {
      for (let i = 0; i < level.relays.length; i++) {
        const rel = level.relays[i];
        const rk = cellKey(rel);
        const relayStops = res.solutionMoves.filter(
          (m) => cellKey(m.to) === rk
        ).length;
        if (relayStops < 1) {
          errors.push(
            `Relay[${i}] [${rel}] unused: optimal solution has 0 stops on it`
          );
        }
        const relRes = solveLevel(
          {
            ...level,
            relays: level.relays.filter((_, idx) => idx !== i),
            walls: [...level.walls, rel],
          },
          ablationOpts
        );
        if (relRes.timedOut) {
          errors.push(`Relay[${i}] [${rel}] wall-ablation timedOut`);
        } else if (relRes.solvable && relRes.optimalSteps! <= level.par) {
          errors.push(
            `Relay[${i}] [${rel}] bypassed: walling it still solves in ${relRes.optimalSteps} <= par (${level.par})`
          );
        }
      }
    }

    if (level.ghosts && level.ghosts.length > 0) {
      if (cur.revealedGhosts.length !== level.ghosts.length) {
        errors.push(
          `Ghosts unused: optimal solution revealed ${cur.revealedGhosts.length}/${level.ghosts.length} ghost cells`
        );
      }
      const revealedSet = new Set(cur.revealedGhosts);
      for (let i = 0; i < level.ghosts.length; i++) {
        const gh = level.ghosts[i];
        if (!revealedSet.has(cellKey(gh))) {
          errors.push(`Ghost[${i}] [${gh}] unused: not revealed on optimal path`);
        }
        const ghRes = solveLevel(
          {
            ...level,
            ghosts: level.ghosts.filter((_, idx) => idx !== i),
          },
          ablationOpts
        );
        if (ghRes.timedOut) {
          errors.push(`Ghost[${i}] [${gh}] solidify-ablation timedOut`);
        } else if (ghRes.solvable && ghRes.optimalSteps! <= level.par) {
          errors.push(
            `Ghost[${i}] [${gh}] bypassed: solidifying it still solves in ${ghRes.optimalSteps} <= par (${level.par})`
          );
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    explored: res.exploredStates,
    optimal: res.optimalSteps,
    durationMs: Date.now() - start,
  };
}

function main(): void {
  const failures: Array<{ id: string; errors: string[] }> = [];

  if (CAMPAIGN_LEVELS.length !== 40) {
    failures.push({
      id: 'CAMPAIGN_COUNT',
      errors: [`Expected 40 campaign levels, got ${CAMPAIGN_LEVELS.length}`],
    });
  }
  if (DAILY_PUZZLES.length < 14) {
    failures.push({
      id: 'DAILY_COUNT',
      errors: [`Expected >= 14 daily puzzles, got ${DAILY_PUZZLES.length}`],
    });
  }

  const chapterCounts = new Map<number, number>();
  for (const lvl of CAMPAIGN_LEVELS) {
    chapterCounts.set(lvl.chapter, (chapterCounts.get(lvl.chapter) ?? 0) + 1);
  }
  for (const ch of CHAPTERS) {
    const count = chapterCounts.get(ch.id) ?? 0;
    if (count !== ch.levelCount) {
      failures.push({
        id: `CHAPTER_${ch.id}`,
        errors: [`Chapter ${ch.id} expected ${ch.levelCount} levels, got ${count}`],
      });
    }
  }

  const seenIds = new Set<string>();
  const seenSignatures = new Map<string, string>();
  console.log('ID   | Ch | Par | Opt | States | Time(ms) | Status');
  console.log('-----|----|-----|-----|--------|----------|-------');

  const checkUniqueSig = (lvl: LevelFile, errors: string[]) => {
    const sig = JSON.stringify({
      size: lvl.size,
      blocks: lvl.blocks,
      threads: lvl.threads,
      slots: lvl.slots,
      walls: lvl.walls,
      oneways: lvl.oneways ?? [],
      relays: lvl.relays ?? [],
      ghosts: lvl.ghosts ?? [],
    });
    const prev = seenSignatures.get(sig);
    if (prev !== undefined) {
      errors.push(`Duplicate structural signature matching ${prev}`);
    } else {
      seenSignatures.set(sig, lvl.id);
    }
  };

  for (let i = 0; i < CAMPAIGN_LEVELS.length; i++) {
    const lvl = CAMPAIGN_LEVELS[i];
    const expectedId = `L${i + 1 < 10 ? '0' : ''}${i + 1}`;
    const r = validateAndCertifyLevel(lvl, 'campaign', i + 1);
    if (lvl.id !== expectedId) r.errors.push(`Expected id ${expectedId}, got ${lvl.id}`);
    if (seenIds.has(lvl.id)) r.errors.push(`Duplicate id ${lvl.id}`);
    seenIds.add(lvl.id);
    checkUniqueSig(lvl, r.errors);

    const ok = r.ok && r.errors.length === 0;
    console.log(
      `${lvl.id.padEnd(4)} | ${String(lvl.chapter).padStart(2)} | ${String(lvl.par).padStart(3)} | ${String(r.optimal ?? '-').padStart(3)} | ${String(r.explored).padStart(6)} | ${String(r.durationMs).padStart(8)} | ${ok ? 'PASS' : 'FAIL'}`
    );
    if (!ok) failures.push({ id: lvl.id, errors: r.errors });
  }

  const l36 = CAMPAIGN_LEVELS.find((l) => l.id === 'L36');
  const l37 = CAMPAIGN_LEVELS.find((l) => l.id === 'L37');
  const l38 = CAMPAIGN_LEVELS.find((l) => l.id === 'L38');
  const l40 = CAMPAIGN_LEVELS.find((l) => l.id === 'L40');
  if (l36 && l37 && l38 && !(l38.par < l36.par && l38.par < l37.par)) {
    failures.push({
      id: 'L38_RECOVERY_PAR',
      errors: [`Expected L38 par (${l38.par}) < L36 (${l36.par}) and L37 (${l37.par})`],
    });
  }
  if (l40 && l40.par < 10) {
    failures.push({
      id: 'L40_FINALE_PAR',
      errors: [`Expected finale L40 par >= 10, got ${l40.par}`],
    });
  }

  for (let i = 0; i < DAILY_PUZZLES.length; i++) {
    const lvl = DAILY_PUZZLES[i];
    const expectedId = `D${i + 1 < 10 ? '0' : ''}${i + 1}`;
    const r = validateAndCertifyLevel(lvl, 'daily', i + 1);
    if (lvl.id !== expectedId) r.errors.push(`Expected id ${expectedId}, got ${lvl.id}`);
    if (seenIds.has(lvl.id)) r.errors.push(`Duplicate id ${lvl.id}`);
    seenIds.add(lvl.id);
    checkUniqueSig(lvl, r.errors);

    const ok = r.ok && r.errors.length === 0;
    console.log(
      `${lvl.id.padEnd(4)} | ${String(lvl.chapter).padStart(2)} | ${String(lvl.par).padStart(3)} | ${String(r.optimal ?? '-').padStart(3)} | ${String(r.explored).padStart(6)} | ${String(r.durationMs).padStart(8)} | ${ok ? 'PASS' : 'FAIL'}`
    );
    if (!ok) failures.push({ id: lvl.id, errors: r.errors });
  }

  if (failures.length > 0) {
    console.error('\nValidation FAILED:');
    for (const f of failures) {
      console.error(`  ${f.id}: ${f.errors.join('; ')}`);
    }
    process.exit(1);
  }

  console.log(
    `\nALL ${CAMPAIGN_LEVELS.length} CAMPAIGN + ${DAILY_PUZZLES.length} DAILY PUZZLES CERTIFIED (0 deadlocks, 100% solvable, exact par).`
  );
}

main();
