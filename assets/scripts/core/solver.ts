import { cellKey, cellsEqual } from './geometry';
import { isBlockFree, validateMove } from './rules';
import { applyMove, createGameState } from './state';
import {
  Cell,
  GameState,
  LevelFile,
  SolverMove,
  SolverOptions,
  SolverResult,
} from './types';

interface SearchNode {
  state: GameState;
  g: number;
  h: number;
  f: number;
  parentIdx: number;
  moveFromParent: SolverMove | null;
}

class MinHeap {
  private readonly items: Array<{ nodeIdx: number; f: number; h: number }> = [];

  get length(): number {
    return this.items.length;
  }

  push(item: { nodeIdx: number; f: number; h: number }): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): { nodeIdx: number; f: number; h: number } | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.items[i], this.items[parent]) < 0) {
        const tmp = this.items[i];
        this.items[i] = this.items[parent];
        this.items[parent] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(idx: number): void {
    let i = idx;
    const n = this.items.length;
    while (true) {
      let smallest = i;
      const left = 2 * i + 1;
      const right = 2 * i + 2;
      if (left < n && this.compare(this.items[left], this.items[smallest]) < 0) {
        smallest = left;
      }
      if (
        right < n &&
        this.compare(this.items[right], this.items[smallest]) < 0
      ) {
        smallest = right;
      }
      if (smallest === i) break;
      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }

  private compare(
    a: { f: number; h: number; nodeIdx: number },
    b: { f: number; h: number; nodeIdx: number }
  ): number {
    if (a.f !== b.f) return a.f - b.f;
    if (a.h !== b.h) return a.h - b.h;
    return a.nodeIdx - b.nodeIdx;
  }
}

function stateKey(state: GameState): string {
  const parts: string[] = [];
  for (let i = 0; i < state.blocks.length; i++) {
    const b = state.blocks[i];
    parts.push(`${b.cell[0]},${b.cell[1]},${b.placed ? 1 : 0}`);
  }
  return parts.join(';');
}

function heuristic(state: GameState): number {
  if (state.won) return 0;
  if (state.slots.length === 0) {
    return state.knots.length > 0 ? 1 : 0;
  }

  let unfilled = 0;
  for (let i = 0; i < state.slots.length; i++) {
    if (!state.slots[i].filled) unfilled++;
  }
  if (unfilled === 0) return 0;

  const groupSizes = new Map<string, number>();
  for (let i = 0; i < state.blocks.length; i++) {
    const b = state.blocks[i];
    if (!b.placed && b.type === 'linked' && b.linkGroup) {
      groupSizes.set(b.linkGroup, (groupSizes.get(b.linkGroup) ?? 0) + 1);
    }
  }

  let minPlacementMoves = unfilled;
  if (groupSizes.size > 0) {
    const sizes: number[] = [];
    groupSizes.forEach((sz) => sizes.push(sz));
    sizes.sort((a, b) => b - a);
    let remaining = unfilled;
    let moves = 0;
    for (let i = 0; i < sizes.length && remaining > 0; i++) {
      remaining -= sizes[i];
      moves++;
    }
    if (remaining > 0) {
      moves += remaining;
    }
    minPlacementMoves = moves;
  }

  let anyFree = false;
  for (let i = 0; i < state.blocks.length; i++) {
    if (isBlockFree(state, state.blocks[i].id)) {
      anyFree = true;
      break;
    }
  }

  return minPlacementMoves + (anyFree ? 0 : 1);
}

interface LevelPrecomputed {
  cols: number;
  rows: number;
  blockedWallSet: Set<string>;
}

function precomputeLevel(level: LevelFile): LevelPrecomputed {
  const ghostSet = new Set<string>();
  if (level.ghosts) {
    for (let i = 0; i < level.ghosts.length; i++) {
      ghostSet.add(cellKey(level.ghosts[i]));
    }
  }

  const blockedWallSet = new Set<string>();
  for (let i = 0; i < level.walls.length; i++) {
    const k = cellKey(level.walls[i]);
    if (!ghostSet.has(k)) {
      blockedWallSet.add(k);
    }
  }

  return {
    cols: level.size[0],
    rows: level.size[1],
    blockedWallSet,
  };
}

function generateMoves(
  state: GameState,
  pre: LevelPrecomputed
): SolverMove[] {
  const moves: SolverMove[] = [];
  const seenLinkGroups = new Set<string>();

  for (let i = 0; i < state.blocks.length; i++) {
    const block = state.blocks[i];
    if (block.type === 'anchor' || block.placed) {
      continue;
    }
    if (block.type === 'linked' && block.linkGroup) {
      if (seenLinkGroups.has(block.linkGroup)) {
        continue;
      }
      seenLinkGroups.add(block.linkGroup);
    }

    const free = isBlockFree(state, block.id);
    const prioritizedTargets: Cell[] = [];
    const regularTargets: Cell[] = [];
    const prioritizedKeys = new Set<string>();

    for (let s = 0; s < state.slots.length; s++) {
      const slot = state.slots[s];
      if (!slot.filled && free && slot.accepts === block.color) {
        prioritizedTargets.push(slot.cell);
        prioritizedKeys.add(cellKey(slot.cell));
      }
    }

    for (let r = 0; r < pre.rows; r++) {
      for (let c = 0; c < pre.cols; c++) {
        const cell: Cell = [c, r];
        if (cellsEqual(cell, block.cell)) continue;
        const k = cellKey(cell);
        if (prioritizedKeys.has(k)) continue;
        if (pre.blockedWallSet.has(k)) continue;
        regularTargets.push(cell);
      }
    }

    const candidates = prioritizedTargets.concat(regularTargets);
    for (let t = 0; t < candidates.length; t++) {
      const to = candidates[t];
      const res = validateMove(state, block.id, to);
      if (res.valid) {
        const move: SolverMove = {
          blockId: block.id,
          to: [to[0], to[1]],
        };
        if (res.targetSlotId !== undefined) {
          move.placeSlotId = res.targetSlotId;
        }
        moves.push(move);
      }
    }
  }

  return moves;
}

export function solveFromState(
  initialState: GameState,
  options: SolverOptions = {}
): SolverResult {
  const maxStates = options.maxStates ?? 100000;
  const maxDepth = options.maxDepth ?? 60;
  const timeoutMs = options.timeoutMs ?? 5000;
  const startMs = Date.now();

  if (initialState.won) {
    return {
      solvable: true,
      initialDeadlocked: false,
      optimalSteps: 0,
      solutionMoves: [],
      nextHintMove: null,
      exploredStates: 1,
      timedOut: false,
    };
  }

  const pre = precomputeLevel(initialState.level);
  const initialMoves = generateMoves(initialState, pre);
  const initialDeadlocked = initialMoves.length === 0;

  if (initialDeadlocked) {
    return {
      solvable: false,
      initialDeadlocked: true,
      optimalSteps: null,
      solutionMoves: [],
      nextHintMove: null,
      exploredStates: 1,
      timedOut: false,
    };
  }

  const h0 = heuristic(initialState);
  const nodes: SearchNode[] = [
    {
      state: initialState,
      g: 0,
      h: h0,
      f: h0,
      parentIdx: -1,
      moveFromParent: null,
    },
  ];

  const heap = new MinHeap();
  heap.push({ nodeIdx: 0, f: h0, h: h0 });

  const bestG = new Map<string, number>();
  bestG.set(stateKey(initialState), 0);

  let exploredStates = 0;

  while (heap.length > 0) {
    if (exploredStates >= maxStates || Date.now() - startMs >= timeoutMs) {
      return {
        solvable: false,
        initialDeadlocked: false,
        optimalSteps: null,
        solutionMoves: [],
        nextHintMove: null,
        exploredStates,
        timedOut: true,
      };
    }

    const top = heap.pop()!;
    const node = nodes[top.nodeIdx];
    const key = stateKey(node.state);
    const recordedG = bestG.get(key);
    if (recordedG !== undefined && node.g > recordedG) {
      continue;
    }

    exploredStates++;

    if (node.state.won) {
      const solutionMoves: SolverMove[] = [];
      let curIdx = top.nodeIdx;
      while (curIdx !== -1) {
        const cur = nodes[curIdx];
        if (cur.moveFromParent) {
          solutionMoves.push(cur.moveFromParent);
        }
        curIdx = cur.parentIdx;
      }
      solutionMoves.reverse();
      return {
        solvable: true,
        initialDeadlocked: false,
        optimalSteps: node.g,
        solutionMoves,
        nextHintMove: solutionMoves.length > 0 ? solutionMoves[0] : null,
        exploredStates,
        timedOut: false,
      };
    }

    if (node.g >= maxDepth) {
      continue;
    }

    const moves = node.g === 0 ? initialMoves : generateMoves(node.state, pre);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const next = applyMove(node.state, m.blockId, m.to);
      if (!next.validation.valid) continue;

      const nextG = node.g + 1;
      const nextKey = stateKey(next.state);
      const prevBest = bestG.get(nextKey);
      if (prevBest !== undefined && nextG >= prevBest) {
        continue;
      }

      bestG.set(nextKey, nextG);
      const nextH = heuristic(next.state);
      const nextIdx = nodes.length;
      nodes.push({
        state: next.state,
        g: nextG,
        h: nextH,
        f: nextG + nextH,
        parentIdx: top.nodeIdx,
        moveFromParent: m,
      });
      heap.push({ nodeIdx: nextIdx, f: nextG + nextH, h: nextH });
    }
  }

  return {
    solvable: false,
    initialDeadlocked: false,
    optimalSteps: null,
    solutionMoves: [],
    nextHintMove: null,
    exploredStates,
    timedOut: false,
  };
}

export function solveLevel(
  level: LevelFile,
  options: SolverOptions = {}
): SolverResult {
  const initialState = createGameState(level);
  return solveFromState(initialState, options);
}
