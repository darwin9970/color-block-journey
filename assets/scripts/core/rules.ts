import { cellKey, cellsEqual } from './geometry';
import {
  Block,
  Cell,
  Direction,
  GameState,
  LinkedMoveDiff,
  MoveRejectReason,
  MoveValidationResult,
  Slot,
} from './types';

export function bresenhamLine(from: Cell, to: Cell): Cell[] {
  if (cellsEqual(from, to)) {
    return [];
  }

  let x0 = from[0];
  let y0 = from[1];
  const x1 = to[0];
  const y1 = to[1];

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  const result: Cell[] = [];
  while (x0 !== x1 || y0 !== y1) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    result.push([x0, y0]);
  }
  return result;
}

export function directionVector(dir: Direction): readonly [number, number] {
  switch (dir) {
    case 'up':
      return [0, -1];
    case 'down':
      return [0, 1];
    case 'left':
      return [-1, 0];
    case 'right':
      return [1, 0];
  }
}

export function isBlockFree(state: GameState, blockId: string): boolean {
  let block: Block | undefined;
  for (let i = 0; i < state.blocks.length; i++) {
    if (state.blocks[i].id === blockId) {
      block = state.blocks[i];
      break;
    }
  }
  if (!block || block.type === 'anchor' || block.placed) {
    return false;
  }

  const threads = state.level.threads;
  for (let i = 0; i < threads.length; i++) {
    const thread = threads[i];
    if (thread.through.indexOf(blockId) !== -1) {
      if (state.strands[thread.id] !== 'free') {
        return false;
      }
    }
  }
  return true;
}

export function canSummonAnt(state: GameState, blockId: string): boolean {
  return isBlockFree(state, blockId);
}

export function validateMove(
  state: GameState,
  blockId: string,
  to: Cell
): MoveValidationResult {
  let primary: Block | undefined;
  for (let i = 0; i < state.blocks.length; i++) {
    if (state.blocks[i].id === blockId) {
      primary = state.blocks[i];
      break;
    }
  }

  if (!primary) {
    return { valid: false, reason: 'block_not_found' };
  }
  if (primary.type === 'anchor') {
    return { valid: false, reason: 'block_anchor', blockedCell: primary.cell };
  }
  if (primary.placed) {
    return { valid: false, reason: 'block_placed', blockedCell: primary.cell };
  }
  if (cellsEqual(primary.cell, to)) {
    return { valid: false, reason: 'same_cell' };
  }

  const movingBlocks: Block[] = [];
  if (primary.type === 'linked' && primary.linkGroup) {
    for (let i = 0; i < state.blocks.length; i++) {
      const b = state.blocks[i];
      if (b.type === 'linked' && b.linkGroup === primary.linkGroup && !b.placed) {
        movingBlocks.push(b);
      }
    }
  } else {
    movingBlocks.push(primary);
  }

  const movingIds = new Set<string>();
  for (let i = 0; i < movingBlocks.length; i++) {
    movingIds.add(movingBlocks[i].id);
  }

  const staticOccupied = new Map<string, string>();
  for (let i = 0; i < state.blocks.length; i++) {
    const b = state.blocks[i];
    if (!movingIds.has(b.id)) {
      staticOccupied.set(cellKey(b.cell), b.id);
    }
  }

  const cols = state.level.size[0];
  const rows = state.level.size[1];

  const wallSet = new Set<string>();
  for (let i = 0; i < state.level.walls.length; i++) {
    wallSet.add(cellKey(state.level.walls[i]));
  }

  const ghostSet = new Set<string>();
  if (state.level.ghosts) {
    for (let i = 0; i < state.level.ghosts.length; i++) {
      ghostSet.add(cellKey(state.level.ghosts[i]));
    }
  }

  const relaySet = new Set<string>();
  if (state.level.relays) {
    for (let i = 0; i < state.level.relays.length; i++) {
      relaySet.add(cellKey(state.level.relays[i]));
    }
  }

  const onewayMap = new Map<string, Direction>();
  if (state.level.oneways) {
    for (let i = 0; i < state.level.oneways.length; i++) {
      const ow = state.level.oneways[i];
      onewayMap.set(cellKey(ow.cell), ow.dir);
    }
  }

  const slotMap = new Map<string, Slot>();
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    slotMap.set(cellKey(s.cell), s);
  }

  const revealedSet = new Set<string>(state.revealedGhosts);
  const newlyRevealedMap = new Map<string, Cell>();

  const dx = to[0] - primary.cell[0];
  const dy = to[1] - primary.cell[1];

  let targetSlotId: string | undefined;
  const linkedMoves: LinkedMoveDiff[] = [];

  for (let i = 0; i < movingBlocks.length; i++) {
    const m = movingBlocks[i];
    const isPrimary = m.id === primary.id;
    const mTo: Cell = [m.cell[0] + dx, m.cell[1] + dy];

    const fail = (
      reason: MoveRejectReason,
      blockedCell: Cell,
      blockedByBlockId?: string
    ): MoveValidationResult => ({
      valid: false,
      reason: isPrimary ? reason : 'linked_blocked',
      blockedCell,
      blockedByBlockId,
    });

    if (
      !Number.isInteger(mTo[0]) ||
      !Number.isInteger(mTo[1]) ||
      Math.abs(mTo[0] - m.cell[0]) > 1000 ||
      Math.abs(mTo[1] - m.cell[1]) > 1000
    ) {
      return fail('out_of_bounds', mTo);
    }

    const path = bresenhamLine(m.cell, mTo);
    let prev: Cell = m.cell;

    for (let stepIdx = 0; stepIdx < path.length; stepIdx++) {
      const cell = path[stepIdx];

      if (
        cell[0] < 0 ||
        cell[0] >= cols ||
        cell[1] < 0 ||
        cell[1] >= rows
      ) {
        return fail('out_of_bounds', cell);
      }

      const stepDx = cell[0] - prev[0];
      const stepDy = cell[1] - prev[1];

      // One-way exit check on prev
      const prevKey = cellKey(prev);
      const exitDir = onewayMap.get(prevKey);
      if (exitDir !== undefined) {
        const vec = directionVector(exitDir);
        if (stepDx * vec[0] + stepDy * vec[1] < 0) {
          return fail('oneway_blocked', prev);
        }
      }

      // One-way entry check on cell
      const k = cellKey(cell);
      const entryDir = onewayMap.get(k);
      if (entryDir !== undefined) {
        const vec = directionVector(entryDir);
        if (stepDx !== vec[0] || stepDy !== vec[1]) {
          return fail('oneway_blocked', cell);
        }
      }

      // Ghost passability & reveal vs Wall check
      if (ghostSet.has(k)) {
        if (!revealedSet.has(k) && !newlyRevealedMap.has(k)) {
          newlyRevealedMap.set(k, [cell[0], cell[1]]);
        }
      } else if (wallSet.has(k)) {
        return fail('wall_blocked', cell);
      }

      // Static block occupancy check
      const occupierId = staticOccupied.get(k);
      if (occupierId !== undefined) {
        const reason: MoveRejectReason =
          relaySet.has(k) && cellsEqual(cell, mTo)
            ? 'relay_occupied'
            : 'block_occupied';
        return fail(reason, cell, occupierId);
      }

      prev = cell;
    }

    // Target slot check on mTo (intermediate unfilled slots can be passed over)
    const destSlot = slotMap.get(cellKey(mTo));
    let placedSlotId: string | undefined;
    if (destSlot !== undefined) {
      if (destSlot.filled) {
        return fail('slot_already_filled', mTo);
      }
      if (!isBlockFree(state, m.id)) {
        return fail('strand_locked', mTo);
      }
      if (destSlot.accepts !== m.color) {
        return fail('slot_wrong_color', mTo);
      }
      placedSlotId = destSlot.id;
      if (isPrimary) {
        targetSlotId = destSlot.id;
      }
    }

    if (!isPrimary) {
      const diff: LinkedMoveDiff = {
        blockId: m.id,
        from: [m.cell[0], m.cell[1]],
        to: mTo,
      };
      if (placedSlotId !== undefined) {
        diff.placed = { slotId: placedSlotId };
      }
      linkedMoves.push(diff);
    }
  }

  const newlyRevealedGhosts: Cell[] = [];
  newlyRevealedMap.forEach((cell) => {
    newlyRevealedGhosts.push(cell);
  });

  const result: MoveValidationResult = {
    valid: true,
    reason: 'none',
  };
  if (linkedMoves.length > 0) {
    result.linkedMoves = linkedMoves;
  }
  if (targetSlotId !== undefined) {
    result.targetSlotId = targetSlotId;
  }
  if (newlyRevealedGhosts.length > 0) {
    result.newlyRevealedGhosts = newlyRevealedGhosts;
  }
  return result;
}

export function validateDrop(
  state: GameState,
  blockId: string,
  dropX: number,
  dropY: number,
  slotRadius = 0.4
): MoveValidationResult & { targetCell: Cell } {
  const nearestCell: Cell = [Math.round(dropX) || 0, Math.round(dropY) || 0];

  let matchedSlot: Slot | undefined;
  let bestDist = Infinity;
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (s.filled) {
      continue;
    }
    const dist = Math.hypot(dropX - s.cell[0], dropY - s.cell[1]);
    if (dist <= slotRadius + 1e-9 && dist < bestDist) {
      bestDist = dist;
      matchedSlot = s;
    }
  }

  if (matchedSlot) {
    const res = validateMove(state, blockId, matchedSlot.cell);
    return {
      valid: res.valid,
      reason: res.reason,
      blockedCell: res.blockedCell,
      blockedByBlockId: res.blockedByBlockId,
      linkedMoves: res.linkedMoves,
      targetSlotId: res.targetSlotId,
      newlyRevealedGhosts: res.newlyRevealedGhosts,
      targetCell: [matchedSlot.cell[0], matchedSlot.cell[1]],
    };
  }

  // If dropped inside an unfilled slot's rounded cell but outside slotRadius
  for (let i = 0; i < state.slots.length; i++) {
    const s = state.slots[i];
    if (!s.filled && cellsEqual(s.cell, nearestCell)) {
      return {
        valid: false,
        reason: 'drop_too_far',
        blockedCell: nearestCell,
        targetCell: nearestCell,
      };
    }
  }

  const res = validateMove(state, blockId, nearestCell);
  return {
    valid: res.valid,
    reason: res.reason,
    blockedCell: res.blockedCell,
    blockedByBlockId: res.blockedByBlockId,
    linkedMoves: res.linkedMoves,
    targetSlotId: res.targetSlotId,
    newlyRevealedGhosts: res.newlyRevealedGhosts,
    targetCell: nearestCell,
  };
}

export function checkWin(state: GameState): boolean {
  if (state.slots.length === 0) {
    if (state.level.threads.length === 0) {
      return false;
    }
    for (let i = 0; i < state.level.threads.length; i++) {
      const t = state.level.threads[i];
      if (state.strands[t.id] !== 'free') {
        return false;
      }
    }
    return true;
  }

  for (let i = 0; i < state.slots.length; i++) {
    if (!state.slots[i].filled) {
      return false;
    }
  }
  return true;
}

export function calculateStars(steps: number, par: number): 1 | 2 | 3 {
  if (steps <= par + 2) {
    return 3;
  }
  if (steps <= Math.ceil(par * 1.6)) {
    return 2;
  }
  return 1;
}
