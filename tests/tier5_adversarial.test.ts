import { describe, expect, it } from 'vitest';
import {
  applyMove,
  calculateCampaignTotalStars,
  calculateStars,
  checkWin,
  createGameState,
  createMemoryStorage,
  evaluateTopology,
  expandThreadSegments,
  isCampaignLevelId,
  loadSaveData,
  restoreGameStateFromSnapshot,
  SAVE_KEY,
  SaveStorage,
  snapshotGameState,
  solveFromState,
  undoMove,
  validateDrop,
  validateMove,
} from '../assets/scripts/core';
import { SaveManager } from '../assets/scripts/cocos/managers/SaveManager';
import { CAMPAIGN_LEVELS, getLevelById } from '../assets/scripts/levels';
import type { Block, GameState, LevelFile, Thread } from '../assets/scripts/core/types';

function mkBlock(
  id: string,
  x: number,
  y: number,
  opts: Partial<Block> = {}
): Block {
  return {
    id,
    color: opts.color ?? 'pink',
    cell: [x, y],
    type: opts.type ?? 'normal',
    linkGroup: opts.linkGroup,
    placed: opts.placed ?? false,
  };
}

function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === 'object') {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

describe('Tier 5 White-Box Adversarial Core Suite (C1-C4 & B2)', () => {
  describe('C1: geometry.ts self-intersections, bend collapse & malformed waypoints', () => {
    it('locks non-adjacent same-strand collinear overlap and T-junction self-intersections', () => {
      // Collinear overlap between subIdx 0 ((0,0)->(4,0)) and subIdx 4 ((1,0)->(3,0))
      const collinearBlocks: Block[] = [
        mkBlock('b0', 0, 0),
        mkBlock('b1', 4, 0),
        mkBlock('b2', 4, 1),
        mkBlock('b3', 1, 1),
        mkBlock('b4', 1, 0),
        mkBlock('b5', 3, 0),
      ];
      const collinearThread: Thread[] = [
        {
          id: 't_col',
          color: 'pink',
          style: 'single',
          through: ['b0', 'b1', 'b2', 'b3', 'b4', 'b5'],
        },
      ];
      const colTopo = evaluateTopology(collinearThread, collinearBlocks);
      expect(colTopo.strands.t_col).toBe('locked');
      expect(colTopo.knots.length).toBeGreaterThanOrEqual(1);
      expect(colTopo.knots.some((k) => k.collinear)).toBe(true);

      // T-junction self-intersection: subIdx 0 ((0,1)->(4,1)) touched at interior (2,1) by subIdx 2 ((2,3)->(2,1))
      const tjBlocks: Block[] = [
        mkBlock('a0', 0, 1),
        mkBlock('a1', 4, 1),
        mkBlock('a2', 4, 3),
        mkBlock('a3', 2, 3),
        mkBlock('a4', 2, 1),
      ];
      const tjThread: Thread[] = [
        {
          id: 't_tj',
          color: 'mint',
          style: 'single',
          through: ['a0', 'a1', 'a2', 'a3', 'a4'],
        },
      ];
      const tjTopo = evaluateTopology(tjThread, tjBlocks);
      expect(tjTopo.strands.t_tj).toBe('locked');
      expect(tjTopo.knots.some((k) => k.x === 2 && k.y === 1)).toBe(true);
    });

    it('detects single-segment 3-bend self-intersection', () => {
      const blocks: Block[] = [
        mkBlock('b1', 0, 0),
        mkBlock('b2', 0, 2),
      ];
      // Path: (0,0) -> (2,2) -> (2,0) -> (0,2) via 2 bends, wait 3 bends: (0,0)->(3,0)->(3,2)->(1,2)->(1,-1)?
      // Use 3 bends in 0..3 grid: (0,0) -> (2,2) -> (2,0) -> (1,1) -> (0,2): seg 0 crosses seg 2 & seg 3
      const threads: Thread[] = [
        {
          id: 't_3bend',
          color: 'butter',
          style: 'double',
          through: ['b1', 'b2'],
          bends: {
            0: [
              [2, 2],
              [2, 0],
              [1, 1],
            ],
          },
        },
      ];
      const segs = expandThreadSegments(threads, blocks);
      expect(segs.map((s) => s.subIdx)).toEqual([0, 1, 2, 3]);
      const topo = evaluateTopology(threads, blocks);
      expect(topo.strands.t_3bend).toBe('locked');
      expect(topo.knots.length).toBeGreaterThanOrEqual(1);
    });

    it('collapses zero-length bend sub-segments with contiguous subIdx and tolerates duplicate/unknown IDs', () => {
      const blocks: Block[] = [
        mkBlock('p1', 0, 0),
        mkBlock('p2', 2, 0),
        mkBlock('p3', 4, 0),
      ];
      const threads: Thread[] = [
        {
          id: 't_dup',
          color: 'lav',
          style: 'single',
          through: ['p1', 'p2', 'p3'],
          bends: {
            0: [
              [1, 0],
              [1, 0], // duplicate consecutive waypoint
              [2, 0], // matches p2 -> collapses last sub-segment to p2
            ],
          },
        },
        {
          id: 't_unknown',
          color: 'sky',
          style: 'single',
          through: ['p1', 'missing_block', 'p2', 'p3'],
        },
      ];
      const segs = expandThreadSegments(threads, blocks);
      const tDupSegs = segs.filter((s) => s.strandId === 't_dup');
      expect(tDupSegs.map((s) => s.subIdx)).toEqual([0, 1, 2]);
      expect(tDupSegs[0].a).toEqual([0, 0]);
      expect(tDupSegs[0].b).toEqual([1, 0]);
      expect(tDupSegs[1].a).toEqual([1, 0]);
      expect(tDupSegs[1].b).toEqual([2, 0]);
      expect(tDupSegs[2].a).toEqual([2, 0]);
      expect(tDupSegs[2].b).toEqual([4, 0]);

      const tUnknownSegs = segs.filter((s) => s.strandId === 't_unknown');
      expect(tUnknownSegs).toHaveLength(1);
      expect(tUnknownSegs[0].subIdx).toBe(0);
      expect(tUnknownSegs[0].a).toEqual([2, 0]);
      expect(tUnknownSegs[0].b).toEqual([4, 0]);

      const topo = evaluateTopology(threads, blocks);
      expect(topo.strands.t_dup).toBe('free');
      expect(topo.strands.t_unknown).toBe('free');
      expect(topo.knots).toHaveLength(0);
    });
  });

  describe('C2: rules.ts asymmetric linked rejections, oneway, relay, validateDrop, checkWin & stars', () => {
    function makeRulesSandbox(overrides: Partial<LevelFile> = {}): LevelFile {
      return {
        id: 'L_rules_adv',
        chapter: 4,
        index: 30,
        name: 'RulesAdv',
        size: [6, 6],
        par: 3,
        blocks: [
          { id: 'p_main', color: 'pink', cell: [1, 2], type: 'linked', linkGroup: 'g1' },
          { id: 'p_partner', color: 'mint', cell: [3, 2], type: 'linked', linkGroup: 'g1' },
          { id: 'b_other', color: 'butter', cell: [4, 2], type: 'normal' },
          { id: 'b_lock_a', color: 'lav', cell: [0, 0], type: 'normal' },
          { id: 'b_lock_b', color: 'sky', cell: [2, 0], type: 'normal' },
        ],
        threads: [],
        slots: [
          { id: 's_mint', cell: [3, 3], accepts: 'mint' },
          { id: 's_wrong', cell: [3, 1], accepts: 'butter' },
          { id: 's_filled', cell: [3, 4], accepts: 'mint' },
        ],
        walls: [],
        relays: [[4, 2]],
        oneways: [{ cell: [2, 4], dir: 'right' }],
        ...overrides,
      };
    }

    it('normalizes asymmetric linked partner rejections to linked_blocked', () => {
      // 1. Partner strand_locked when landing on matching slot
      const lockedLvl = makeRulesSandbox({
        threads: [
          { id: 't_p', color: 'mint', style: 'single', through: ['p_partner', 'b_lock_a'] },
          { id: 't_c', color: 'sky', style: 'single', through: ['b_lock_b', 'b_other'] },
        ],
        // Crosses: p_partner(3,2)->b_lock_a(0,0) and b_lock_b(2,0)->b_other(4,2)? wait: (3,2)-(0,0) vs (2,0)-(4,2) don't cross;
        // Let's make them cross cleanly: p_partner(3,2)->(0,0), and b_lock_b(0,2)->b_other(3,0)
        blocks: [
          { id: 'p_main', color: 'pink', cell: [1, 2], type: 'linked', linkGroup: 'g1' },
          { id: 'p_partner', color: 'mint', cell: [3, 2], type: 'linked', linkGroup: 'g1' },
          { id: 'b_other', color: 'butter', cell: [3, 0], type: 'normal' },
          { id: 'b_lock_a', color: 'lav', cell: [0, 0], type: 'normal' },
          { id: 'b_lock_b', color: 'sky', cell: [0, 2], type: 'normal' },
        ],
      });
      const sLocked = createGameState(lockedLvl);
      expect(sLocked.strands.t_p).toBe('locked');
      expect(validateMove(sLocked, 'p_main', [1, 3])).toMatchObject({
        valid: false,
        reason: 'linked_blocked',
        blockedCell: [3, 3],
      });

      // 2. Partner slot_wrong_color
      const sBase = createGameState(makeRulesSandbox());
      expect(validateMove(sBase, 'p_main', [1, 1])).toMatchObject({
        valid: false,
        reason: 'linked_blocked',
        blockedCell: [3, 1],
      });

      // 3. Partner slot_already_filled
      const sFilled: GameState = {
        ...sBase,
        slots: sBase.slots.map((s) =>
          s.id === 's_filled' ? { ...s, filled: true } : s
        ),
      };
      expect(validateMove(sFilled, 'p_main', [1, 4])).toMatchObject({
        valid: false,
        reason: 'linked_blocked',
        blockedCell: [3, 4],
      });

      // 4. Partner relay_occupied (partner lands on occupied relay [4,2])
      expect(validateMove(sBase, 'p_main', [2, 2])).toMatchObject({
        valid: false,
        reason: 'linked_blocked',
        blockedCell: [4, 2],
      });

      // 5. Partner oneway_blocked (partner moves down into right-only oneway [2,4] from [3,4]? Wait: partner at [3,2] -> [2,4] crosses [2,4] down-left)
      const owLvl = makeRulesSandbox({
        blocks: [
          { id: 'p_main', color: 'pink', cell: [1, 4], type: 'linked', linkGroup: 'g1' },
          { id: 'p_partner', color: 'mint', cell: [3, 4], type: 'linked', linkGroup: 'g1' },
        ],
      });
      const sOw = createGameState(owLvl);
      // Moving p_main left to [0,4] moves p_partner left into [2,4] (dir='right', stepDx=-1 != 1)
      expect(validateMove(sOw, 'p_main', [0, 4])).toMatchObject({
        valid: false,
        reason: 'linked_blocked',
        blockedCell: [2, 4],
      });
    });

    it('enforces diagonal oneway entry rejection, exit dot-product, and relay passthrough vs stop', () => {
      const lvl = makeRulesSandbox({
        blocks: [
          { id: 'b1', color: 'pink', cell: [1, 3], type: 'normal' },
          { id: 'b_ow', color: 'mint', cell: [2, 4], type: 'normal' },
          { id: 'b_rel', color: 'butter', cell: [3, 1], type: 'normal' },
        ],
        relays: [[3, 1]],
        oneways: [{ cell: [2, 4], dir: 'right' }],
        slots: [],
      });
      const st = createGameState(lvl);

      // Diagonal entry into right-only oneway [2,4] from [1,3] (stepDx=1, stepDy=1) is rejected
      expect(validateMove(st, 'b1', [2, 4])).toMatchObject({
        valid: false,
        reason: 'oneway_blocked',
        blockedCell: [2, 4],
      });

      // Exit from right-only oneway [2,4]:
      // Orthogonal up [2,3] has dot-product 0*1 + (-1)*0 = 0 >= 0 -> allowed
      expect(validateMove(st, 'b_ow', [2, 3]).valid).toBe(true);
      // Forward right [3,4] has dot-product 1 > 0 -> allowed
      expect(validateMove(st, 'b_ow', [3, 4]).valid).toBe(true);
      // Reverse left [1,4] has dot-product -1 < 0 -> rejected
      expect(validateMove(st, 'b_ow', [1, 4])).toMatchObject({
        valid: false,
        reason: 'oneway_blocked',
        blockedCell: [2, 4],
      });

      // Occupied relay [3,1]: stopping on [3,1] -> relay_occupied; passing through [3,1] to [4,1] -> block_occupied
      const stMover = createGameState({
        ...lvl,
        blocks: [
          { id: 'b1', color: 'pink', cell: [2, 1], type: 'normal' },
          { id: 'b_rel', color: 'butter', cell: [3, 1], type: 'normal' },
        ],
      });
      expect(validateMove(stMover, 'b1', [3, 1])).toMatchObject({
        valid: false,
        reason: 'relay_occupied',
      });
      expect(validateMove(stMover, 'b1', [4, 1])).toMatchObject({
        valid: false,
        reason: 'block_occupied',
      });
    });

    it('handles validateDrop NaN/Infinity, filled-slot proximity, 0.41 drop_too_far, Ch3+ anchor checkWin, and par <= 3 stars', () => {
      const lvl: LevelFile = {
        id: 'L_drop',
        chapter: 3,
        index: 20,
        name: 'Drop',
        size: [5, 5],
        par: 2,
        blocks: [
          { id: 'b1', color: 'pink', cell: [0, 0], type: 'normal' },
          { id: 'b2', color: 'mint', cell: [2, 2], type: 'normal' },
          { id: 'a1', color: 'lav', cell: [0, 4], type: 'anchor' },
          { id: 'a2', color: 'sky', cell: [4, 0], type: 'anchor' },
        ],
        threads: [
          { id: 't1', color: 'lav', style: 'single', through: ['a1', 'a2'] },
          { id: 't2', color: 'sky', style: 'single', through: ['b1', 'b2'] },
        ],
        slots: [
          { id: 's1', cell: [3, 0], accepts: 'pink' },
          { id: 's2', cell: [2, 2], accepts: 'mint' },
        ],
        walls: [],
      };
      const base = createGameState(lvl);
      const withFilled: GameState = {
        ...base,
        blocks: base.blocks.map((b) => (b.id === 'b2' ? { ...b, placed: true } : b)),
        slots: base.slots.map((s) => (s.id === 's2' ? { ...s, filled: true } : s)),
      };

      // NaN / Infinity drop snaps safely to [0,0] (same_cell) or out_of_bounds without throwing
      expect(validateDrop(withFilled, 'b1', Number.NaN, Number.NaN).reason).toBe('same_cell');
      expect(validateDrop(withFilled, 'b1', Number.POSITIVE_INFINITY, 0).reason).toBe('out_of_bounds');

      // Drop within 0.41 of unfilled slot [3,0] -> drop_too_far
      expect(validateDrop(withFilled, 'b1', 3.41, 0)).toMatchObject({
        valid: false,
        reason: 'drop_too_far',
      });

      // Drop near already-filled slot [2,2] occupied by b2 -> block_occupied (not slot_already_filled)
      expect(validateDrop(withFilled, 'b1', 2.1, 2.0)).toMatchObject({
        valid: false,
        reason: 'block_occupied',
      });

      // Ch3+ checkWin: when all slots are filled, wins even if anchor threads cross
      const allFilled: GameState = {
        ...withFilled,
        slots: withFilled.slots.map((s) => ({ ...s, filled: true })),
      };
      expect(checkWin(withFilled)).toBe(false);
      expect(checkWin(allFilled)).toBe(true);

      // Stars at par <= 3
      expect(calculateStars(2, 2)).toBe(3);
      expect(calculateStars(4, 2)).toBe(3); // <= par + 2 (4), even though ceil(2*1.6)=4
      expect(calculateStars(5, 2)).toBe(1); // > max(4, 4)
      expect(calculateStars(5, 3)).toBe(3); // par=3 -> 3★<=5, ceil(3*1.6)=5
      expect(calculateStars(6, 3)).toBe(1);
    });
  });

  describe('C3: state.ts & storage.ts immutability, shared ghost rollback & malformed save resilience', () => {
    it('preserves deep-frozen GameState across applyMove and undoMove and rolls back co-revealed ghosts', () => {
      const lvl: LevelFile = {
        id: 'L_ghost_freeze',
        chapter: 5,
        index: 38,
        name: 'FreezeGhost',
        size: [5, 5],
        par: 3,
        blocks: [
          { id: 'l1', color: 'pink', cell: [0, 0], type: 'linked', linkGroup: 'g' },
          { id: 'l2', color: 'mint', cell: [1, 0], type: 'linked', linkGroup: 'g' },
        ],
        threads: [],
        slots: [
          { id: 's1', cell: [2, 0], accepts: 'pink' },
          { id: 's2', cell: [3, 0], accepts: 'mint' },
        ],
        walls: [[2, 0]],
        ghosts: [[2, 0]],
      };

      const s0 = deepFreeze(createGameState(lvl, 1000));
      // Linked pair moves right by +2: l1 -> [2,0] (passes/lands on ghost), l2 passes through [2,0] to [3,0]
      // Both co-reveal ghost '2,0' once without duplication
      const { state: s1, moveRecord } = applyMove(s0, 'l1', [2, 0]);
      expect(s1.revealedGhosts).toEqual(['2,0']);
      expect(moveRecord?.revealedGhosts).toEqual([[2, 0]]);
      expect(s1.won).toBe(true);

      deepFreeze(s1);
      const { state: u1, undone } = undoMove(s1);
      expect(undone?.blockId).toBe('l1');
      expect(u1.revealedGhosts).toEqual([]);
      expect(u1.won).toBe(false);
      expect(u1.blocks.map((b) => b.cell)).toEqual([
        [0, 0],
        [1, 0],
      ]);
    });

    it('falls back safely on snapshot mismatch/OOB and sanitizes malformed saved JSON', () => {
      const l01 = getLevelById('L01')!;
      const validSnap = snapshotGameState(createGameState(l01, 5000), false, 8000);
      expect(validSnap.elapsedMs).toBe(3000);

      // Restoring with valid snapshot preserves elapsedMs within 1ms
      const restored = restoreGameStateFromSnapshot(l01, validSnap, 20_000);
      expect(20_000 - restored.startTimeMs).toBe(3000);

      // Missing block ID / OOB cell / levelId mismatch all fall back cleanly to fresh level
      const missingIdSnap = { ...validSnap, blocks: validSnap.blocks.slice(1) };
      expect(restoreGameStateFromSnapshot(l01, missingIdSnap, 20_000).blocks).toHaveLength(
        l01.blocks.length
      );

      const oobSnap = {
        ...validSnap,
        blocks: validSnap.blocks.map((b, idx) =>
          idx === 0 ? { ...b, cell: [99, 99] as const } : b
        ),
      };
      expect(restoreGameStateFromSnapshot(l01, oobSnap, 20_000).blocks[0].cell).toEqual(
        l01.blocks[0].cell
      );

      const mismatchSnap = { ...validSnap, levelId: 'L02' };
      expect(restoreGameStateFromSnapshot(l01, mismatchSnap, 20_000).level.id).toBe('L01');

      // Malformed JSON payloads in loadSaveData
      const mem = createMemoryStorage();
      for (const bad of ['{not-json', '[]', '"string"', '123']) {
        mem.setItem(SAVE_KEY, bad);
        const loaded = loadSaveData(mem);
        expect(loaded.highestUnlockedLevel).toBe(1);
        expect(loaded.levels).toEqual({});
      }

      // Out-of-range bestStars (99, -2) and negative bestSteps
      mem.setItem(
        SAVE_KEY,
        JSON.stringify({
          version: 1,
          highestUnlockedLevel: 3,
          levels: {
            L01: { completed: true, bestStars: 99, bestSteps: -5 },
            L02: { completed: true, bestStars: -2, bestSteps: 3 },
          },
        })
      );
      const sanitized = loadSaveData(mem);
      expect(sanitized.levels.L01).toEqual({
        completed: true,
        bestStars: 0,
        bestSteps: null,
      });
      expect(sanitized.levels.L02).toEqual({
        completed: true,
        bestStars: 0,
        bestSteps: 3,
      });
    });
  });

  describe('C4: solver.ts boundary inputs & partially-placed linked groups', () => {
    it('handles already-won states, mid-game partial states, maxDepth/timeout 0, and L30 partially-placed linked group', () => {
      const l01 = getLevelById('L01')!;
      const s0 = createGameState(l01);
      const solved0 = solveFromState(s0, { maxDepth: 20, timeoutMs: 2000 });
      expect(solved0.solvable).toBe(true);
      expect(solved0.solutionMoves.length).toBe(l01.par);

      // Apply first move -> mid-game partial state
      const mid = applyMove(
        s0,
        solved0.solutionMoves[0].blockId,
        solved0.solutionMoves[0].to
      ).state;
      const solvedMid = solveFromState(mid, { maxDepth: 20, timeoutMs: 2000 });
      expect(solvedMid.solvable).toBe(true);
      expect(solvedMid.optimalSteps).toBe(l01.par - 1);

      // Apply remaining move -> already-won state
      const won = applyMove(
        mid,
        solvedMid.solutionMoves[0].blockId,
        solvedMid.solutionMoves[0].to
      ).state;
      expect(won.won).toBe(true);
      const solvedWon = solveFromState(won);
      expect(solvedWon.solvable).toBe(true);
      expect(solvedWon.optimalSteps).toBe(0);
      expect(solvedWon.nextHintMove).toBeNull();

      // maxDepth: 0 and timeoutMs: 0 fail gracefully without throwing
      expect(solveFromState(s0, { maxDepth: 0 }).solvable).toBe(false);
      expect(solveFromState(s0, { timeoutMs: 0 }).solvable).toBe(false);

      // L30 partially-placed linked group (pair_a: b_butter placed in s_butter, b_sky unplaced)
      const l30 = getLevelById('L30')!;
      const l30State = createGameState(l30);
      const partialLinked: GameState = {
        ...l30State,
        blocks: l30State.blocks.map((b) =>
          b.id === 'b_butter'
            ? { ...b, cell: [0, 5], placed: true }
            : b.id === 'b_sky'
              ? { ...b, cell: [4, 2], placed: false }
              : b
        ),
        slots: l30State.slots.map((s) =>
          s.id === 's_butter' ? { ...s, filled: true } : s
        ),
      };
      const partialRes = solveFromState(partialLinked, { maxDepth: 12, timeoutMs: 1500 });
      expect(typeof partialRes.solvable).toBe('boolean');
      expect(partialRes.exploredStates).toBeGreaterThan(0);
    });
  });

  describe('B2: SaveManager daily completion star isolation & campaign 120-star cap', () => {
    it('isolates daily completions from campaign levels and caps getTotalStars() at 120', () => {
      const storage = new SaveStorage(createMemoryStorage());
      const sm = new SaveManager(storage);

      for (const lvl of CAMPAIGN_LEVELS) {
        sm.recordLevelComplete(lvl.id, lvl.index, 3, lvl.par, false);
      }
      expect(sm.getTotalStars()).toBe(120);
      expect(sm.data.highestUnlockedLevel).toBe(40);

      // Completing daily puzzle must NOT write into saveData.levels or push stars past 120
      sm.recordLevelComplete('D01', 1, 3, 1, true, '2026-12-07');
      expect(sm.data.levels['D01']).toBeUndefined();
      expect(sm.isDailyCompleted('2026-12-07')).toBe(true);
      expect(sm.getTotalStars()).toBe(120);

      // Even if a legacy save already had daily/bogus keys in levels, calculateCampaignTotalStars ignores them
      expect(isCampaignLevelId('L01')).toBe(true);
      expect(isCampaignLevelId('L40')).toBe(true);
      expect(isCampaignLevelId('L41')).toBe(false);
      expect(isCampaignLevelId('D01')).toBe(false);

      const pollutedStars = calculateCampaignTotalStars({
        ...sm.data.levels,
        D01: { completed: true, bestStars: 3, bestSteps: 1 },
        D14: { completed: true, bestStars: 3, bestSteps: 8 },
        L99: { completed: true, bestStars: 3, bestSteps: 1 },
      });
      expect(pollutedStars).toBe(120);
    });
  });
});
