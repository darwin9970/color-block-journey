import { cellKey, evaluateTopology } from './geometry';
import { checkWin, validateMove } from './rules';
import {
  Block,
  Cell,
  GameState,
  LevelFile,
  MoveRecord,
  MoveValidationResult,
  Slot,
  TelemetryEvent,
} from './types';

function cloneCell(c: Cell): Cell {
  return [c[0], c[1]];
}

export function createGameState(
  level: LevelFile,
  nowMs: number = Date.now()
): GameState {
  const blocks: Block[] = [];
  for (let i = 0; i < level.blocks.length; i++) {
    const b = level.blocks[i];
    blocks.push({
      id: b.id,
      color: b.color,
      cell: cloneCell(b.cell),
      type: b.type,
      linkGroup: b.linkGroup,
      placed: b.placed === true,
    });
  }

  const slots: Slot[] = [];
  for (let i = 0; i < level.slots.length; i++) {
    const s = level.slots[i];
    slots.push({
      id: s.id,
      cell: cloneCell(s.cell),
      accepts: s.accepts,
      filled: s.filled === true,
    });
  }

  // Sync pre-placed blocks with slots on the same cell
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.placed) continue;
    const bKey = cellKey(b.cell);
    for (let j = 0; j < slots.length; j++) {
      if (cellKey(slots[j].cell) === bKey) {
        slots[j].filled = true;
      }
    }
  }

  const topology = evaluateTopology(level.threads, blocks);

  const state: GameState = {
    level,
    blocks,
    slots,
    revealedGhosts: [],
    strands: topology.strands,
    knots: topology.knots,
    steps: 0,
    undoCount: 0,
    undoStack: [],
    won: false,
    startTimeMs: nowMs,
  };

  state.won = checkWin(state);
  return state;
}

export function applyMove(
  state: GameState,
  blockId: string,
  to: Cell
): {
  state: GameState;
  validation: MoveValidationResult;
  moveRecord?: MoveRecord;
} {
  const validation = validateMove(state, blockId, to);
  if (!validation.valid) {
    return { state, validation };
  }

  const blocks: Block[] = state.blocks.map((b) => ({
    id: b.id,
    color: b.color,
    cell: cloneCell(b.cell),
    type: b.type,
    linkGroup: b.linkGroup,
    placed: b.placed,
  }));

  const slots: Slot[] = state.slots.map((s) => ({
    id: s.id,
    cell: cloneCell(s.cell),
    accepts: s.accepts,
    filled: s.filled,
  }));

  const blockMap = new Map<string, Block>();
  for (let i = 0; i < blocks.length; i++) {
    blockMap.set(blocks[i].id, blocks[i]);
  }

  const slotMap = new Map<string, Slot>();
  for (let i = 0; i < slots.length; i++) {
    slotMap.set(slots[i].id, slots[i]);
  }

  const primary = blockMap.get(blockId)!;
  const fromCell = cloneCell(primary.cell);
  primary.cell = cloneCell(to);

  const moveRecord: MoveRecord = {
    blockId,
    from: fromCell,
    to: cloneCell(to),
  };

  if (validation.targetSlotId !== undefined) {
    primary.placed = true;
    const targetSlot = slotMap.get(validation.targetSlotId);
    if (targetSlot) {
      targetSlot.filled = true;
    }
    moveRecord.placed = { slotId: validation.targetSlotId };
  }

  if (validation.linkedMoves && validation.linkedMoves.length > 0) {
    moveRecord.linkedWith = [];
    for (let i = 0; i < validation.linkedMoves.length; i++) {
      const lm = validation.linkedMoves[i];
      const lb = blockMap.get(lm.blockId);
      if (lb) {
        lb.cell = cloneCell(lm.to);
        if (lm.placed) {
          lb.placed = true;
          const lSlot = slotMap.get(lm.placed.slotId);
          if (lSlot) {
            lSlot.filled = true;
          }
        }
      }
      moveRecord.linkedWith.push({
        blockId: lm.blockId,
        from: cloneCell(lm.from),
        to: cloneCell(lm.to),
        placed: lm.placed ? { slotId: lm.placed.slotId } : undefined,
      });
    }
  }

  const revealedGhosts = state.revealedGhosts.slice();
  if (
    validation.newlyRevealedGhosts &&
    validation.newlyRevealedGhosts.length > 0
  ) {
    const existing = new Set<string>(revealedGhosts);
    const newlyRecorded: Cell[] = [];
    for (let i = 0; i < validation.newlyRevealedGhosts.length; i++) {
      const gCell = validation.newlyRevealedGhosts[i];
      const gKey = cellKey(gCell);
      if (!existing.has(gKey)) {
        existing.add(gKey);
        revealedGhosts.push(gKey);
        newlyRecorded.push(cloneCell(gCell));
      }
    }
    if (newlyRecorded.length > 0) {
      moveRecord.revealedGhosts = newlyRecorded;
    }
  }

  const undoStack = state.undoStack.slice();
  undoStack.push(moveRecord);

  const topology = evaluateTopology(state.level.threads, blocks);

  const nextState: GameState = {
    level: state.level,
    blocks,
    slots,
    revealedGhosts,
    strands: topology.strands,
    knots: topology.knots,
    steps: state.steps + 1,
    undoCount: state.undoCount,
    undoStack,
    won: false,
    startTimeMs: state.startTimeMs,
  };
  nextState.won = checkWin(nextState);

  return { state: nextState, validation, moveRecord };
}

export function undoMove(state: GameState): {
  state: GameState;
  undone: MoveRecord | null;
} {
  if (state.undoStack.length === 0) {
    return { state, undone: null };
  }

  const undoStack = state.undoStack.slice();
  const rec = undoStack.pop()!;

  const blocks: Block[] = state.blocks.map((b) => ({
    id: b.id,
    color: b.color,
    cell: cloneCell(b.cell),
    type: b.type,
    linkGroup: b.linkGroup,
    placed: b.placed,
  }));

  const slots: Slot[] = state.slots.map((s) => ({
    id: s.id,
    cell: cloneCell(s.cell),
    accepts: s.accepts,
    filled: s.filled,
  }));

  const blockMap = new Map<string, Block>();
  for (let i = 0; i < blocks.length; i++) {
    blockMap.set(blocks[i].id, blocks[i]);
  }

  const slotMap = new Map<string, Slot>();
  for (let i = 0; i < slots.length; i++) {
    slotMap.set(slots[i].id, slots[i]);
  }

  const primary = blockMap.get(rec.blockId);
  if (primary) {
    primary.cell = cloneCell(rec.from);
    if (rec.placed) {
      primary.placed = false;
    }
  }
  if (rec.placed) {
    const s = slotMap.get(rec.placed.slotId);
    if (s) {
      s.filled = false;
    }
  }

  if (rec.linkedWith) {
    for (let i = 0; i < rec.linkedWith.length; i++) {
      const lm = rec.linkedWith[i];
      const lb = blockMap.get(lm.blockId);
      if (lb) {
        lb.cell = cloneCell(lm.from);
        if (lm.placed) {
          lb.placed = false;
        }
      }
      if (lm.placed) {
        const ls = slotMap.get(lm.placed.slotId);
        if (ls) {
          ls.filled = false;
        }
      }
    }
  }

  let revealedGhosts = state.revealedGhosts.slice();
  if (rec.revealedGhosts && rec.revealedGhosts.length > 0) {
    const removeKeys = new Set<string>();
    for (let i = 0; i < rec.revealedGhosts.length; i++) {
      removeKeys.add(cellKey(rec.revealedGhosts[i]));
    }
    revealedGhosts = revealedGhosts.filter((k) => !removeKeys.has(k));
  }

  const topology = evaluateTopology(state.level.threads, blocks);

  const nextState: GameState = {
    level: state.level,
    blocks,
    slots,
    revealedGhosts,
    strands: topology.strands,
    knots: topology.knots,
    steps: Math.max(0, state.steps - 1),
    undoCount: state.undoCount + 1,
    undoStack,
    won: false,
    startTimeMs: state.startTimeMs,
  };
  nextState.won = checkWin(nextState);

  return { state: nextState, undone: rec };
}

export function resetLevel(
  state: GameState,
  nowMs: number = Date.now()
): GameState {
  return createGameState(state.level, nowMs);
}

export interface TelemetryQueue {
  push(event: TelemetryEvent): void;
  getEvents(): TelemetryEvent[];
  clear(): void;
  size(): number;
}

export function createTelemetryQueue(maxSize = 200): TelemetryQueue {
  const capacity = Number.isFinite(maxSize)
    ? Math.max(1, Math.floor(maxSize))
    : 200;
  const buffer: TelemetryEvent[] = [];

  return {
    push(event: TelemetryEvent): void {
      if (buffer.length >= capacity) {
        buffer.shift();
      }
      buffer.push(event);
    },
    getEvents(): TelemetryEvent[] {
      return buffer.slice();
    },
    clear(): void {
      buffer.length = 0;
    },
    size(): number {
      return buffer.length;
    },
  };
}
